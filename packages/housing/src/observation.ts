import type { Terms } from "./evidence.ts";

// Sanitized reviewer observations. Never inspect a URL or make a request here.
export type Observation = {
  providerId: string;
  observedId?: string;
  destination: "detail" | "search" | "challenge" | "copy" | "other";
  status: number;
  areaMatches?: boolean;
  rent?: number;
  rentMatches?: boolean;
  layoutMatches?: boolean;
  rental?: boolean;
  notice?: "withdrawn" | "suspicious" | "warning";
  attempt?: 1 | 2;
  retryAfterSeconds?: number;
};
type Outcome =
  | "published"
  | "withdrawn"
  | "suspicious"
  | "redirect"
  | "blocked"
  | "transient"
  | "ambiguous"
  | "copy";
type Decision = {
  outcome: Outcome;
  state: "Done" | "Manual" | "Blocked" | "Failed" | "Working";
  mayAdvanceChecked: boolean;
  risks: string[];
  original?: Terms;
  retryAfterSeconds?: number;
};
export function classifyObservation(o: Observation): Decision {
  const unknown: Decision = {
    outcome: "ambiguous",
    state: "Manual",
    mayAdvanceChecked: false,
    risks: ["availability", "conflict"],
  };
  if (o.destination === "challenge" || [401, 403].includes(o.status))
    return {
      ...unknown,
      outcome: "blocked",
      state: "Blocked",
      risks: ["availability"],
    };
  if (
    o.status === 429 ||
    o.status === 408 ||
    o.status >= 500 ||
    o.status === 0
  ) {
    const retry = (o.attempt ?? 1) === 1;
    return {
      ...unknown,
      outcome: "transient",
      state: retry ? "Working" : "Failed",
      retryAfterSeconds: retry
        ? Math.max(60, o.retryAfterSeconds ?? 0)
        : undefined,
      risks: ["availability"],
    };
  }
  if (o.destination === "search" || o.destination === "copy")
    return {
      ...unknown,
      outcome: o.destination === "search" ? "redirect" : "copy",
      risks: ["availability"],
    };
  if (
    o.destination !== "detail" ||
    !o.providerId.trim() ||
    o.observedId !== o.providerId
  )
    return unknown;
  const rent = o.rent;
  const priced =
    rent !== undefined &&
    rent > 0 &&
    rent <= 100000 &&
    Number(rent.toFixed(2)) === rent;
  if (o.notice && [200, 404, 410].includes(o.status)) {
    if (o.notice === "warning") return { ...unknown, outcome: "suspicious" };
    const original =
      priced && o.rental ? { rent, available: false } : undefined;
    return {
      ...unknown,
      outcome: o.notice,
      state: original ? "Done" : "Manual",
      original,
      risks:
        o.notice === "suspicious" || !original
          ? ["conflict", "availability"]
          : ["availability"],
    };
  }
  if (
    o.status !== 200 ||
    !priced ||
    !o.rental ||
    !o.areaMatches ||
    !o.rentMatches ||
    !o.layoutMatches
  )
    return unknown;
  return {
    outcome: "published",
    state: "Done",
    mayAdvanceChecked: true,
    risks: ["availability"],
    original: { rent },
  };
}

// Input is chronological. All IDs, including unresolved ones, remain in the denominator.
export function observationCounts(attempts: readonly Observation[]) {
  const requests: Partial<Record<Outcome, number>> = {};
  const latest = new Map<string, Outcome>();
  for (const attempt of attempts) {
    const { outcome } = classifyObservation(attempt);
    requests[outcome] = (requests[outcome] ?? 0) + 1;
    if (attempt.providerId.trim()) latest.set(attempt.providerId, outcome);
  }
  const unique: Partial<Record<Outcome, number>> = {};
  let unknown = 0;
  for (const outcome of latest.values()) {
    unique[outcome] = (unique[outcome] ?? 0) + 1;
    if (!["published", "withdrawn", "suspicious"].includes(outcome)) unknown++;
  }
  return {
    attempts: attempts.length,
    requests,
    ids: latest.size,
    unique,
    unknown,
  };
}
