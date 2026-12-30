import { readFileSync } from "node:fs";
import { defaultPolicy, type SearchPolicy } from "@rentswoop/housing";
import { trial } from "@rentswoop/housing/promising";
import { blockers, type Checks } from "../src/catalog.ts";
import { auditTriggers, type TriggerPins } from "./catalog-triggers.ts";
import { compareReport, type Snapshot } from "./catalog-shadow.ts";
import { sourcePreflight } from "./catalog-preflight.ts";
import { capacity } from "./hosted-capacity.ts";
import { restorePair } from "./restore-pair.ts";
import { validatePolicy } from "./policy.ts";

type Target = TriggerPins["target"];
type Actors = {
  pins: TriggerPins;
  inventory: Parameters<typeof auditTriggers>[1];
  proofs: Parameters<typeof auditTriggers>[2];
  source: "original" | "simulated";
};
type Comparison = {
  target: Target;
  watermark: number;
  policyDigest: string;
  first: Snapshot;
  second: Snapshot;
  shadow: Snapshot;
  since: number;
  delivered: string[];
  policy: SearchPolicy;
  rating: string;
  floor: number;
  cap: number;
};
type Bundle = {
  version: 1;
  target: Target;
  origin: string;
  actors?: Actors;
  comparison?: Comparison;
  capacity?: { target: Target; report: unknown };
  restore?: {
    target: Target;
    freeze: Parameters<typeof restorePair>[2];
    current: Parameters<typeof restorePair>[3];
  };
};
function same(a: Target, b: Target) {
  return (
    a.installation === b.installation &&
    a.household === b.household &&
    a.workspace === b.workspace &&
    a.epoch === b.epoch
  );
}
function scoped(x: Bundle) {
  const { target: t, origin } = x;
  return (
    x.version === 1 &&
    typeof origin === "string" &&
    origin.startsWith("https://") &&
    new URL(origin).origin === origin &&
    Number.isSafeInteger(t.epoch) &&
    t.epoch > 0 &&
    [t.household, t.workspace, t.installation].every(
      (v) => typeof v === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(v),
    )
  );
}
export function actorReport(input: unknown, now = Date.now()) {
  try {
    const bundle = input as Bundle;
    const a = bundle.actors;
    if (
      scoped(bundle) &&
      a &&
      same(bundle.target, a.pins.target) &&
      bundle.origin === a.pins.origin &&
      Number.isSafeInteger(now) &&
      now - a.pins.since <= 3600000
    )
      return auditTriggers(a.pins, a.inventory, a.proofs, a.source, now);
  } catch {
    // Invalid private input must not appear in diagnostics.
  }
  return { state: "blocked" as const, ownership: "unchanged" as const };
}

// Run independent checks even when another check has failed. No input can
// satisfy the external lock, operator access or final reconciliation gates.
export async function readiness(
  input: unknown,
  images?: [string, string],
  now = Date.now(),
) {
  const checks: Checks = {};
  const actors = actorReport(input, now);
  checks.actors = actors.state === "original";
  const bundle = input as Bundle;
  let source = "missing",
    comparison = "missing",
    restore = "missing";
  let reasons = ["missing"];
  try {
    if (!scoped(bundle)) throw Error();
  } catch {
    return {
      decision: "hold",
      blockers: blockers(checks),
      scope: "invalid",
      actors,
    };
  }
  const { target, comparison: c, capacity: h, restore: r } = bundle;
  if (c) {
    try {
      source = "invalid";
      if (
        !same(target, c.target) ||
        c.first.started >= c.second.started ||
        !Number.isSafeInteger(c.shadow.started) ||
        c.shadow.started > now
      )
        throw Error();
      source = sourcePreflight(c.first, c.second, now).status;
      comparison = "invalid";
      if (
        source !== "source_consistent" ||
        !Number.isSafeInteger(c.watermark) ||
        c.watermark < 0 ||
        typeof c.policyDigest !== "string" ||
        !/^[a-f0-9]{64}$/.test(c.policyDigest) ||
        !Number.isSafeInteger(c.since) ||
        c.since < 0 ||
        c.since > now ||
        !Array.isArray(c.delivered) ||
        !c.delivered.every((id) => typeof id === "string" && id.trim()) ||
        !Number.isInteger(c.floor) ||
        !Number.isInteger(c.cap) ||
        typeof c.rating !== "string" ||
        !c.rating.trim() ||
        !Object.keys(defaultPolicy).every((key) => Object.hasOwn(c.policy, key))
      )
        throw Error();
      validatePolicy(c.policy);
      const result = compareReport(
        c.second,
        c.shadow,
        c.policy,
        now,
        c.since,
        new Set(c.delivered),
        c.rating,
        trial(c.floor, c.cap),
      );
      comparison = result.status;
      checks.parity = result.status === "equal";
    } catch {
      comparison = "invalid";
    }
  }
  if (h) {
    try {
      if (!same(target, h.target)) throw Error();
      const result = capacity(h.report, now);
      checks.headroom = result.headroom;
      reasons = result.reasons;
    } catch {
      reasons = ["invalid"];
    }
  }
  if (r && images) {
    try {
      const catalog = r.freeze.catalog;
      if (
        !same(target, r.target) ||
        catalog.workspace !== target.workspace ||
        catalog.epoch !== target.epoch + 1 ||
        !checks.parity ||
        !c ||
        c.policyDigest !== r.freeze.policy ||
        catalog.watermark !== c.watermark ||
        catalog.listings !== c.shadow.inventory.length ||
        catalog.reviews !== c.shadow.reviews.length
      )
        throw Error();
      const result = await restorePair(
        images[0],
        images[1],
        r.freeze,
        r.current,
        now,
      );
      restore = result.scan;
      checks.backup =
        checks.restore =
        checks.schema =
          result.paired && result.scan === "matched";
    } catch {
      restore = "invalid";
    }
  }
  return {
    decision: "hold",
    blockers: blockers(checks),
    actors,
    source,
    comparison,
    restore,
    capacityReasons: reasons,
  };
}
if (import.meta.main) {
  try {
    const [mode, ...paths] = process.argv.slice(2);
    if (
      process.stdin.isTTY ||
      !(
        (mode === "actors" && !paths.length) ||
        (mode === "report" && (paths.length === 0 || paths.length === 2))
      )
    )
      throw Error();
    const input = JSON.parse(readFileSync(0, "utf8"));
    if (mode === "actors") {
      const result = actorReport(input);
      console.log(JSON.stringify(result));
      if (result.state !== "original") process.exitCode = 2;
    } else {
      console.log(
        JSON.stringify(
          await readiness(
            input,
            paths.length ? [paths[0], paths[1]] : undefined,
          ),
        ),
      );
      process.exitCode = 2;
    }
  } catch {
    console.error("Hold. Check the private evidence bundle.");
    process.exitCode = 2;
  }
}
