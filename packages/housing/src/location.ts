export type LocationEvidence = {
  source?: "operator" | "listing" | "geocoder" | "title";
  precision:
    "building" | "street" | "neighborhood" | "municipality" | "unknown";
  confirmed: boolean;
  point?: { latitude: number; longitude: number };
  /** A reviewer found contradictory descriptions, even without two pins. */
  conflict?: boolean;
};

export type OriginReadiness =
  | { status: "ready" }
  | { status: "review"; reason: "approximate" | "unconfirmed" | "missing_pin" }
  | {
      status: "unresolved";
      reason: "missing_evidence" | "invalid_pin" | "conflict";
    };

/** Classify active evidence for a single listing. Return no identifying data. */
export function assessOrigin(
  evidence: readonly LocationEvidence[],
): OriginReadiness {
  const first = evidence[0];
  if (!first) return { status: "unresolved", reason: "missing_evidence" };
  let pin: LocationEvidence["point"];
  for (const item of evidence) {
    if (item.conflict) return { status: "unresolved", reason: "conflict" };
    if (!item.source || item.precision === "unknown" || item.source === "title")
      return { status: "unresolved", reason: "missing_evidence" };
    if (!item.point) continue;
    const { latitude, longitude } = item.point;
    if (
      !Number.isFinite(latitude) ||
      Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) ||
      Math.abs(longitude) > 180
    )
      return { status: "unresolved", reason: "invalid_pin" };
    if (pin && (latitude !== pin.latitude || longitude !== pin.longitude))
      return { status: "unresolved", reason: "conflict" };
    pin = item.point;
  }
  if (evidence.some((item) => item.precision !== "building"))
    return { status: "review", reason: "approximate" };
  if (!pin) return { status: "review", reason: "missing_pin" };
  if (!evidence.some((item) => item.point && item.confirmed === true))
    return { status: "review", reason: "unconfirmed" };
  return { status: "ready" };
}
