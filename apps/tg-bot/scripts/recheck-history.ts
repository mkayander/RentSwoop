import { isDeepStrictEqual } from "node:util";
import type { TermSource } from "@rentswoop/housing/terms";

const priorities = {
  suspicious: 0,
  withdrawn: 1,
  terms: 2,
  blocked: 3,
  transient: 3,
  ambiguous: 3,
  redirect: 3,
  copy: 3,
  published: 4,
} as const;
export type Access = {
  kind: "blocked" | "transient" | "ambiguous" | "redirect" | "copy";
  at: number;
  status: number;
  attempt: 1 | 2;
  retryAfter?: number;
};
export type Finding = TermSource & {
  observedId?: string;
  at: number;
  kind: keyof typeof priorities;
  facts: { kind: string; observedId?: string; status?: number; costs?: object };
  priority: number;
  retryAfter?: number;
  access?: Access;
};

export class HistoryError extends Error {
  constructor() {
    super(
      "Invalid previous report. Use the complete private recheck --details JSON for this review.",
    );
  }
}

export const key = ({ page, providerId }: TermSource) =>
  page + "/" + providerId;
export function validIdentity(s: TermSource) {
  return (
    typeof s?.page === "string" &&
    /^[a-f0-9]{32}$/.test(s.page) &&
    typeof s.providerId === "string" &&
    s.providerId.length <= 200 &&
    /^[\w.-]+:[\w.-]+$/.test(s.providerId)
  );
}
const only = (x: object, fields: string[]) =>
  !!x &&
  typeof x === "object" &&
  !Array.isArray(x) &&
  Object.keys(x).every((k) => fields.includes(k));
const validStatus = (n: number) => Number.isInteger(n) && n >= 0 && n <= 599;
const validTime = (n: number, now: number) =>
  Number.isSafeInteger(n) && n >= 0 && n <= now;
const cents = (n: unknown) =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 10000000;
function validCosts(value: object) {
  const c = value as {
    fees: number | null;
    parking: number | null;
    once: number | null;
    restriction?: string;
    price?: { old: number; rent: number; delta: number };
  };
  return (
    only(c, ["price", "fees", "parking", "once", "restriction"]) &&
    [c.fees, c.parking, c.once].every((n) => n === null || cents(n)) &&
    [undefined, "pets", "lease", "none"].includes(c.restriction) &&
    (c.price === undefined ||
      (only(c.price, ["old", "rent", "delta"]) &&
        cents(c.price.old) &&
        cents(c.price.rent) &&
        c.price.delta === c.price.rent - c.price.old))
  );
}

function validateAccess(f: Finding, now: number, legacy: boolean) {
  // Before v1, a seven-day placeholder meant no further automatic retry.
  if (legacy && f.priority === 3 && !f.access) {
    const retry =
      f.kind === "transient" &&
      f.retryAfter !== undefined &&
      f.retryAfter < f.at + 7 * 86400000;
    f.access = {
      kind: f.kind as Access["kind"],
      at: f.at,
      status: f.facts.status!,
      attempt: retry ? 1 : 2,
      retryAfter: retry ? f.retryAfter : undefined,
    };
    f.retryAfter = f.access.retryAfter;
  }
  const a = f.access;
  if (!a) {
    if (f.priority === 3) throw new HistoryError();
    return;
  }
  if (
    !only(a, ["kind", "at", "status", "attempt", "retryAfter"]) ||
    typeof a.kind !== "string" ||
    priorities[a.kind] !== 3 ||
    (a.kind === "transient" &&
      ![0, 408, 429].includes(a.status) &&
      a.status < 500) ||
    ([401, 403].includes(a.status) && a.kind !== "blocked") ||
    !validTime(a.at, now) ||
    !validStatus(a.status) ||
    ![1, 2].includes(a.attempt) ||
    f.priority === 4 ||
    (f.priority === 3 &&
      (f.kind !== a.kind ||
        f.at !== a.at ||
        f.facts.status !== a.status ||
        f.retryAfter !== a.retryAfter)) ||
    (a.kind === "transient" && a.attempt === 1
      ? !Number.isSafeInteger(a.retryAfter) || a.retryAfter! < a.at + 60000
      : a.retryAfter !== undefined)
  )
    throw new HistoryError();
}

export function reviewAction(f: Finding) {
  if (f.priority === 0) return "do_not_contact";
  if (f.access)
    return f.access.retryAfter ? "retry_after" : "stop_manual_review";
  if (f.priority === 1) return "hold";
  return f.priority === 2 ? "review_terms" : "availability_unknown";
}

export function readHistory(previous: unknown, now: number) {
  const findings = new Map<string, Finding>();
  if (previous === undefined) return findings;
  const p = previous as {
    historyVersion?: number;
    version?: number;
    findings: (Finding & { next?: string; change?: string })[];
    references?: unknown[];
    plan?: unknown[];
  };
  const legacy = p?.historyVersion === undefined;
  if (
    !Array.isArray(p?.findings) ||
    p.findings.length > 2000 ||
    p.version !== undefined ||
    (legacy
      ? !Array.isArray(p.plan) || !Array.isArray(p.references)
      : p.historyVersion !== 1)
  )
    throw new HistoryError();
  for (const raw of p.findings) {
    if (
      !validIdentity(raw) ||
      !only(raw, [
        "page",
        "providerId",
        "at",
        "kind",
        "facts",
        "priority",
        "observedId",
        "retryAfter",
        "access",
        "change",
        "next",
      ]) ||
      !validTime(raw.at, now) ||
      typeof raw.kind !== "string" ||
      !Object.hasOwn(priorities, raw.kind) ||
      raw.priority !== priorities[raw.kind] ||
      !only(raw.facts, ["kind", "observedId", "status", "costs"]) ||
      raw.kind !== raw.facts.kind ||
      raw.observedId !== raw.facts.observedId ||
      (raw.observedId !== undefined &&
        (typeof raw.observedId !== "string" || raw.observedId.length > 200)) ||
      (!(raw.kind === "suspicious" && raw.facts.status === undefined) &&
        !validStatus(raw.facts.status!)) ||
      (raw.facts.costs !== undefined && !validCosts(raw.facts.costs)) ||
      (raw.retryAfter !== undefined &&
        (!Number.isSafeInteger(raw.retryAfter) || raw.retryAfter < raw.at)) ||
      (raw.access !== undefined && !raw.access)
    )
      throw new HistoryError();
    const {
      page,
      providerId,
      at,
      kind,
      facts,
      priority,
      observedId,
      retryAfter,
      access,
    } = raw;
    const f = {
      page,
      providerId,
      at,
      kind,
      facts,
      priority,
      observedId,
      retryAfter,
      access,
    };
    validateAccess(f, now, legacy);
    if (
      (raw.next !== undefined &&
        raw.next !== reviewAction(f) &&
        !(legacy && f.priority === 3 && raw.next === "respect_backoff")) ||
      ![undefined, "new", "changed", "open", "resolved", "unchanged"].includes(
        raw.change,
      )
    )
      throw new HistoryError();
    const old = findings.get(key(f));
    if (old && !isDeepStrictEqual(old, f)) throw new HistoryError();
    findings.set(key(f), f);
  }
  return findings;
}

export function accessHold(a: Access | undefined, at: number) {
  if (!a) return;
  if (a.kind !== "transient") return a.kind;
  if (a.attempt === 2) return "retry_exhausted";
  if (at < a.retryAfter!) return "retry_pending";
}
