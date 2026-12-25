import {
  classifyObservation,
  type Observation,
} from "@rentswoop/housing/observation";
import { freshReview } from "@rentswoop/housing/evidence";
import type { Ranked } from "@rentswoop/housing/ranking";
import { verifiedWindow } from "@rentswoop/housing/verified";

const day = 86400000;
type Sample = Observation & {
  page: string;
  observed: string;
  fees?: number;
  parking?: number;
  once?: number;
  restriction?: "pets" | "lease" | "none";
};
type Finding = {
  page: string;
  providerId: string;
  observedId?: string;
  at: number;
  kind: string;
  facts: object;
  priority: number;
  retryAfter?: number;
};
type Input = { observations?: Sample[]; previous?: { findings: Finding[] } };
const cents = (n: number | null | undefined) =>
  n == null ? null : Math.round(n * 100);
export function validateObservation(sample: Sample, now: number) {
  const at = Date.parse(sample.observed);
  if (
    !Number.isFinite(at) ||
    new Date(at).toISOString() !== sample.observed ||
    at > now ||
    at < now - day ||
    ![sample.page, sample.providerId].every(
      (v) => typeof v === "string" && v.length > 0 && v.length <= 200,
    ) ||
    (sample.observedId !== undefined &&
      typeof sample.observedId !== "string") ||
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
function finding(x: Ranked, s: Sample, at: number): Finding {
  const result = classifyObservation({ ...s, rentMatches: true });
  const published = result.outcome === "published";
  const old = cents(x.monthly.rent),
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
      (costs.fees !== null && costs.fees !== cents(x.monthly.fees)) ||
      (costs.parking !== null && costs.parking !== cents(x.monthly.parking)) ||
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
  return {
    page: s.page,
    providerId: x.id,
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
    retryAfter:
      at +
      (result.retryAfterSeconds
        ? 1000 * result.retryAfterSeconds
        : priority === 3
          ? 7 * day
          : day),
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
  const { observations = [], previous } = (input ?? {}) as Input;
  if (
    !Array.isArray(observations) ||
    observations.length > limit ||
    (previous && !Array.isArray(previous.findings))
  )
    throw Error("Invalid recheck file");
  const key = (s: { page: string; providerId: string }) =>
    JSON.stringify([s.page, s.providerId]);
  const prior = new Map((previous?.findings ?? []).map((f) => [key(f), f]));
  for (const f of prior.values())
    if (
      !Number.isSafeInteger(f.at) ||
      f.at > now ||
      typeof f.facts !== "object" ||
      !Number.isInteger(f.priority) ||
      f.priority < 0 ||
      f.priority > 4
    )
      throw Error("Invalid previous report");
  const samples = new Map(
    observations.map((s) => [key(s), { s, at: validateObservation(s, now) }]),
  );
  if (samples.size !== observations.length)
    throw Error("Duplicate observation");
  const findings = new Map(prior);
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
      x.row.archived ||
      x.row.in_trash ||
      !/^[a-f0-9]{32}$/.test(page) ||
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
    const safety = x.risks.includes("safety");
    if (safety) {
      findings.set(id, {
        page,
        providerId,
        at: x.review!.at,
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
    if (busy.has(page) || x.risks.includes("unavailable")) {
      skipped++;
      continue;
    }
    if (!x.review) missing++;
    else if (!freshReview(x.review, now)) stale++;
    if (
      sample &&
      complete &&
      sample.at >= (x.review?.at ?? 0) &&
      sample.at > (priorFinding?.at ?? 0)
    ) {
      const next = finding(x, sample.s, sample.at);
      reviewed++;
      if (next.priority === 3) unknown++;
      // Inconclusive checks cannot clear a material finding, and a publication cannot clear safety.
      if (
        !priorFinding ||
        (priorFinding.priority !== 0 &&
          (next.priority !== 3 || priorFinding.priority >= 3) &&
          !(
            priorFinding.priority === 2 &&
            next.priority === 4 &&
            (!sample.s.restriction ||
              sample.s.fees == null ||
              sample.s.parking == null ||
              sample.s.once == null)
          ))
      )
        findings.set(id, next);
      continue;
    }
    if (
      !complete ||
      priorFinding?.priority === 0 ||
      (priorFinding?.retryAfter ?? 0) > now ||
      freshReview(x.review, now)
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
      return {
        ...f,
        change,
        next: [
          "do_not_contact",
          "hold",
          "review_terms",
          "respect_backoff",
          "availability_unknown",
        ][f.priority],
      };
    });
  const material = changes.new + changes.changed + changes.resolved;
  return {
    complete,
    limit,
    homes: references.length,
    requests: samples.size,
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
      ? { plan: queue.slice(0, limit), findings: results, references }
      : {}),
  };
}
