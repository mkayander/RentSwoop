import {
  classifyObservation,
  type Observation,
} from "@rentswoop/housing/observation";
import { freshReview } from "@rentswoop/housing/evidence";
import type { Ranked } from "@rentswoop/housing/ranking";
import { verifiedWindow } from "@rentswoop/housing/verified";
import {
  accessHold,
  key,
  readHistory,
  reviewAction,
  validIdentity,
  type Finding,
  type Access,
} from "./recheck-history.ts";
import { alternatives, blockedHome, recoverySummary } from "./blocked.ts";

const day = 86400000;
type Sample = Observation & {
  page: string;
  observed: string;
  fees?: number;
  parking?: number;
  once?: number;
  restriction?: "pets" | "lease" | "none";
};
type Input = {
  observations?: Sample[];
  previous?: unknown;
  alternatives?: unknown;
};
const cents = (n: number | null | undefined) =>
  n == null ? null : Math.round(n * 100);
export function validateObservation(sample: Sample, now: number) {
  const at = Date.parse(sample.observed);
  if (
    !Number.isFinite(at) ||
    new Date(at).toISOString() !== sample.observed ||
    at > now ||
    at < now - day ||
    !validIdentity(sample) ||
    sample.status < 0 ||
    sample.status > 599 ||
    (sample.observedId !== undefined &&
      (typeof sample.observedId !== "string" ||
        sample.observedId.length > 200)) ||
    !Number.isInteger(sample.status) ||
    ![undefined, 1, 2].includes(sample.attempt) ||
    ![undefined, "warning", "withdrawn", "suspicious"].includes(
      sample.notice,
    ) ||
    ![undefined, "pets", "lease", "none"].includes(sample.restriction) ||
    !["detail", "search", "challenge", "copy", "other"].includes(
      sample.destination,
    ) ||
    ![sample.rental, sample.layoutMatches, sample.areaMatches].every(
      (v) => v === undefined || typeof v === "boolean",
    ) ||
    ![
      sample.rent,
      sample.fees,
      sample.parking,
      sample.once,
      sample.retryAfterSeconds,
    ].every(
      (v) =>
        v === undefined ||
        (typeof v === "number" &&
          v >= 0 &&
          v <= 100000 &&
          Number(v.toFixed(2)) === v),
    )
  )
    throw Error("Invalid observation");
  return at;
}
function finding(x: Ranked | undefined, s: Sample, at: number): Finding {
  const result = classifyObservation({ ...s, rentMatches: true });
  const published = result.outcome === "published";
  const old = cents(x?.monthly.rent),
    rent = cents(s.rent);
  const price =
    published && old !== null && rent !== null && old !== rent
      ? { old, rent, delta: rent - old }
      : undefined;
  const costs = published
    ? {
        price,
        fees: cents(s.fees),
        parking: cents(s.parking),
        once: cents(s.once),
        restriction: s.restriction,
      }
    : undefined;
  const changed =
    costs &&
    (price ||
      (costs.fees !== null && costs.fees !== cents(x?.monthly.fees)) ||
      (costs.parking !== null && costs.parking !== cents(x?.monthly.parking)) ||
      costs.once ||
      ["pets", "lease"].includes(s.restriction ?? ""));
  const kind = changed ? "terms" : result.outcome;
  const priority =
    kind === "suspicious"
      ? 0
      : kind === "withdrawn"
        ? 1
        : changed
          ? 2
          : published
            ? 4
            : 3;
  const access: Access | undefined =
    priority === 3
      ? {
          kind: kind as Access["kind"],
          status: s.status,
          at,
          attempt: s.attempt ?? 1,
          retryAfter: result.retryAfterSeconds
            ? at + Math.ceil(1000 * result.retryAfterSeconds)
            : undefined,
        }
      : undefined;
  return {
    access,
    page: s.page,
    providerId: s.providerId,
    observedId: s.observedId,
    at,
    kind,
    priority,
    facts: {
      kind,
      observedId: s.observedId,
      status: s.status,
      costs,
    },
    retryAfter: access ? access.retryAfter : at + day,
  };
}
export function recheck(
  rows: Ranked[],
  since: number,
  now: number,
  busy: Set<string>,
  complete: boolean,
  limit: number,
  details: boolean,
  input: unknown,
) {
  const file = (input === undefined ? {} : input) as Input;
  if (
    !file ||
    typeof file !== "object" ||
    Array.isArray(file) ||
    Object.keys(file).some(
      (k) => !["observations", "previous", "alternatives"].includes(k),
    )
  )
    throw Error("Invalid recheck file");
  const { observations = [], previous } = file;
  if (!Array.isArray(observations) || observations.length > limit)
    throw Error("Invalid recheck file");
  const prior = readHistory(previous, now);
  const { groups, aliases } = alternatives(file.alternatives, now);
  const samples = new Map(
    observations.map((s) => [key(s), { s, at: validateObservation(s, now) }]),
  );
  if (samples.size !== observations.length)
    throw Error("Duplicate observation");
  const findings = new Map(prior);
  // A missing inventory page cannot erase an explicit warning or an access stop.
  let premature = 0;
  const ignored = new Set<string>();
  for (const [id, { s, at }] of samples) {
    const old = prior.get(id);
    const hold = accessHold(old?.access, at);
    const outcome = classifyObservation({ ...s, rentMatches: true }).outcome;
    if (outcome === "suspicious") {
      if (old?.priority !== 0 || old.at < at)
        findings.set(id, { ...finding(undefined, s, at), access: old?.access });
    } else if (
      (outcome === "blocked" && old?.access?.kind !== "blocked") ||
      (!hold &&
        !["published", "withdrawn"].includes(outcome) &&
        at > Math.max(old?.at ?? 0, old?.access?.at ?? 0))
    ) {
      const stop = finding(
        undefined,
        old?.access?.kind === "transient" ? { ...s, attempt: 2 } : s,
        at,
      );
      findings.set(
        id,
        old && old.priority < 3 ? { ...old, access: stop.access } : stop,
      );
    } else if (hold) {
      ignored.add(id);
      if (hold === "retry_pending" && at > old!.access!.at) premature++;
    }
  }
  const changes = { new: 0, changed: 0, resolved: 0, open: 0 };
  const queue = [],
    references = [];
  let skipped = 0,
    expired = 0,
    missing = 0,
    stale = 0,
    avoided = 0,
    unknown = 0,
    reviewed = 0;
  for (const x of rows) {
    const page = x.row.id.replaceAll("-", "").toLowerCase(),
      providerId = x.id;
    if (
      x.check !== "Verified" ||
      !validIdentity({ page, providerId }) ||
      x.row.archived ||
      x.row.in_trash ||
      x.blockers.some((b) =>
        ["duplicate", "inactive", "invalid_identity"].includes(b),
      )
    ) {
      skipped++;
      continue;
    }
    const id = key({ page, providerId }),
      priorFinding = prior.get(id),
      sample = samples.get(id);
    const window = verifiedWindow(x.row, since, now);
    const ref = {
      page,
      providerId,
      source: x.row.properties.URL?.url,
      apartment: x.row.url,
      ageMs: x.review ? now - x.review.at : null,
      window,
    };
    references.push(ref);
    const aliasWarning = groups
      .get(id)
      ?.find(
        (a) =>
          a.kind === "alias" && findings.get(key(a.source))?.priority === 0,
      );
    const safety = x.risks.includes("safety") || !!aliasWarning;
    if (safety) {
      findings.set(id, {
        page,
        providerId,
        at: aliasWarning
          ? findings.get(key(aliasWarning.source))!.at
          : x.review!.at,
        access: findings.get(id)?.access,
        priority: 0,
        kind: "suspicious",
        facts: { kind: "suspicious" },
      });
      avoided++;
      continue;
    }
    if (window !== "current") {
      if (window === "expired") expired++;
      else skipped++;
      continue;
    }
    if (
      busy.has(page) ||
      x.review?.malformed ||
      x.risks.includes("unavailable")
    ) {
      skipped++;
      continue;
    }
    if (!x.review) missing++;
    else if (!freshReview(x.review, now)) stale++;
    if (
      sample &&
      !ignored.has(id) &&
      complete &&
      sample.at >= (x.review?.at ?? 0) &&
      sample.at > Math.max(priorFinding?.at ?? 0, priorFinding?.access?.at ?? 0)
    ) {
      const next = finding(x, sample.s, sample.at);
      reviewed++;
      // Stops and warnings were recorded before checking coverage.
      if (next.priority === 3) {
        unknown++;
        continue;
      }
      if (next.priority === 0 || priorFinding?.priority === 0) continue;
      if (
        priorFinding?.priority === 2 &&
        next.priority === 4 &&
        (!sample.s.restriction ||
          sample.s.fees == null ||
          sample.s.parking == null ||
          sample.s.once == null)
      ) {
        findings.set(id, { ...priorFinding, access: undefined });
      } else findings.set(id, next);
      continue;
    }
    const current = findings.get(id);
    if (
      !complete ||
      current?.priority === 0 ||
      aliases.has(id) ||
      (current?.access
        ? accessHold(current.access, now)
        : (current?.retryAfter ?? 0) > now || freshReview(x.review, now))
    ) {
      avoided++;
      continue;
    }
    const urgent =
      x.row.properties.Stage?.select?.name === "Shortlist"
        ? 0
        : !x.blockers.length && x.first <= now - 6 * day
          ? 1
          : 2;
    queue.push({
      ...ref,
      urgent,
      at: Math.max(x.review?.at ?? 0, priorFinding?.at ?? 0),
    });
  }
  queue.sort(
    (a, b) =>
      a.urgent - b.urgent || a.at - b.at || a.page.localeCompare(b.page),
  );
  const results = [...findings.values()]
    .sort((a, b) => a.priority - b.priority || a.page.localeCompare(b.page))
    .map((f) => {
      const old = prior.get(key(f));
      const change =
        f.priority === 4
          ? old && old.priority !== 4
            ? "resolved"
            : "unchanged"
          : !old || old.priority === 4
            ? "new"
            : JSON.stringify(old.facts) === JSON.stringify(f.facts)
              ? "open"
              : "changed";
      if (change !== "unchanged") changes[change]++;
      return { ...f, change, next: reviewAction(f) };
    });
  const recovery = rows.flatMap((x) => {
    const id = key({
      page: x.row.id.replaceAll("-", "").toLowerCase(),
      providerId: x.id,
    });
    const f = findings.get(id);
    const stop = f?.access;
    if (
      (x.check !== "Blocked" && stop?.kind !== "blocked") ||
      x.row.archived ||
      x.row.in_trash ||
      x.blockers.some((b) =>
        ["inactive", "duplicate", "invalid_identity"].includes(b),
      )
    )
      return [];
    const reason =
      stop?.kind !== "blocked"
        ? "stored_block"
        : [401, 403].includes(stop.status)
          ? "http_" + stop.status
          : "challenge";
    return [
      blockedHome(
        x,
        reason,
        f?.priority === 0 || x.risks.includes("safety"),
        now,
        groups.get(id),
      ),
    ];
  });
  const material = changes.new + changes.changed + changes.resolved;
  return {
    complete,
    limit,
    homes: references.length,
    requests: samples.size,
    premature,
    do_not_contact: results.filter((f) => f.priority === 0).length,
    ...recoverySummary(recovery, details),
    reviewed,
    unknown,
    skipped,
    expired,
    missing,
    stale,
    avoided,
    backlog: queue.length,
    truncated: Math.max(0, queue.length - limit),
    changes,
    rechecksPerChange: material ? reviewed / material : null,
    ...(details
      ? {
          historyVersion: 1,
          plan: queue.slice(0, limit),
          findings: results,
          references,
        }
      : {}),
  };
}
