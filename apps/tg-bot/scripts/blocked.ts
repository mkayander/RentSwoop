import type { Ranked } from "@rentswoop/housing/ranking";
import type { TermSource } from "@rentswoop/housing/terms";
import { key, validIdentity } from "./recheck-history.ts";

type Alternative = TermSource & {
  kind: "email" | "owner_copy" | "alias" | "possible";
  source: TermSource;
  observed: string;
  rent?: number;
  pets?: "allowed" | "forbidden";
  lease?: "residential" | "seasonal";
};
export function alternatives(input: unknown, now: number) {
  const groups = new Map<string, Alternative[]>();
  const aliases = new Map<string, string>();
  if (input === undefined) return { groups, aliases };
  if (!Array.isArray(input) || input.length > 200)
    throw Error("Invalid alternatives");
  for (const a of input as Alternative[]) {
    const at = Date.parse(a?.observed);
    if (
      !validIdentity(a) ||
      !validIdentity(a.source) ||
      Object.keys(a).some(
        (k) =>
          ![
            "kind",
            "source",
            "observed",
            "rent",
            "pets",
            "lease",
            "page",
            "providerId",
          ].includes(k),
      ) ||
      Object.keys(a.source).some((k) => !["page", "providerId"].includes(k)) ||
      !["email", "owner_copy", "alias", "possible"].includes(a.kind) ||
      !Number.isFinite(at) ||
      at > now ||
      new Date(at).toISOString() !== a.observed ||
      (a.rent !== undefined &&
        !(
          typeof a.rent === "number" &&
          a.rent > 0 &&
          a.rent <= 100000 &&
          Number(a.rent.toFixed(2)) === a.rent
        )) ||
      ![undefined, "allowed", "forbidden"].includes(a.pets) ||
      ![undefined, "residential", "seasonal"].includes(a.lease)
    )
      throw Error("Invalid alternative");
    const id = key(a),
      source = key(a.source);
    if (a.kind === "alias" || a.kind === "possible") {
      if (
        a.source.page === a.page ||
        a.providerId === a.source.providerId ||
        (a.kind === "alias" &&
          (a.providerId.split(":")[0] === a.source.providerId.split(":")[0] ||
            (aliases.has(source) && aliases.get(source) !== id)))
      )
        throw Error("Invalid independent source");
      if (a.kind === "alias") aliases.set(source, id);
    } else if (source !== id) throw Error("Invalid source identity");
    const list = groups.get(id) ?? [];
    list.push(a);
    groups.set(id, list);
  }
  for (const id of groups.keys())
    if (aliases.has(id)) throw Error("Overlapping aliases");
  return { groups, aliases };
}
export function blockedHome(
  x: Ranked,
  reason: string,
  safety: boolean,
  now: number,
  evidence: Alternative[] = [],
) {
  const expires = Number.isFinite(x.first) ? x.first + 7 * 86400000 : null;
  const questions = new Set([
    "publication",
    "availability",
    "current_rent",
    "pets",
    "lease",
  ]);
  const sources = evidence.map(
    ({ kind, source, observed, rent, pets, lease }) => {
      const ageMs = now - Date.parse(observed);
      const stale = ageMs > 86400000;
      const confidence =
        kind === "possible"
          ? "unconfirmed"
          : stale
            ? "historical"
            : kind === "email"
              ? "lead"
              : kind === "alias"
                ? "confirmed_alias"
                : "owner_copy";
      if (kind === "possible")
        return { kind, source, observed, ageMs, confidence, stale };
      if (pets === "forbidden") questions.add("pet_ban");
      if (lease === "seasonal") questions.add("seasonal_restriction");
      if (
        rent !== undefined &&
        x.monthly.rent != null &&
        rent !== x.monthly.rent
      )
        questions.add("rent_conflict");
      return {
        kind,
        source,
        observed,
        ageMs,
        confidence,
        stale,
        rent,
        pets,
        lease,
      };
    },
  );
  const expired = expires !== null && now > expires;
  return {
    page: x.row.id.replaceAll("-", "").toLowerCase(),
    providerId: x.id,
    reason,
    safety,
    expiresAt: expires === null ? null : new Date(expires).toISOString(),
    manualDecisionBeforeExpiry: expires === null ? null : !expired,
    next: safety
      ? "do_not_contact"
      : expired
        ? "expired"
        : expires === null
          ? "verify_first_seen"
          : "manual_review_authorized_evidence",
    publication: "unknown",
    availability: "unknown",
    questions: [...questions],
    sources,
    recoveredInformation: sources.some(
      (s) =>
        s.kind !== "possible" &&
        (s.rent !== undefined || s.pets !== undefined || s.lease !== undefined),
    ),
  };
}

export function recoverySummary(
  recovery: ReturnType<typeof blockedHome>[],
  details: boolean,
) {
  recovery.sort(
    (a, b) =>
      Number(b.safety) - Number(a.safety) || a.page.localeCompare(b.page),
  );
  return {
    blockedCount: recovery.length,
    recoveredInformationCount: recovery.filter((r) => r.recoveredInformation)
      .length,
    ...(details ? { recovery } : {}),
  };
}
