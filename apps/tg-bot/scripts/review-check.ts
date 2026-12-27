import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  parseReview,
  reviewWriterLimit,
  safetyPrefix,
  validReviewKey,
} from "@rentswoop/housing/evidence";
import { classifyObservation } from "@rentswoop/housing/observation";
import { validateObservation } from "./recheck.ts";

type Proposal = {
  expected: {
    batch: string;
    page: string;
    listing: string;
    rent?: number;
    created: string;
  };
  request: string;
  state: string;
  result: string;
  observation: Parameters<typeof validateObservation>[0] & {
    available?: boolean;
    residential?: boolean;
  };
};

// Compare the proposed write with an independent queue key and primary
// observation. Consistency cannot establish the truth of a reviewer claim.
export function preflight(input: unknown, now = Date.now()) {
  const {
    expected,
    request,
    state,
    result,
    observation: o,
  } = input as Proposal;
  if (
    !expected ||
    !o ||
    typeof expected.batch !== "string" ||
    typeof o.providerId !== "string" ||
    !validReviewKey(request, expected.batch, o.page, o.providerId) ||
    expected.page !== o.page ||
    expected.listing !== o.providerId
  )
    return "identity";
  const created = Date.parse(expected.created);
  try {
    if (
      !Number.isFinite(created) ||
      new Date(created).toISOString() !== expected.created ||
      created < 0 ||
      validateObservation(o, now) < created
    )
      return "history";
  } catch {
    return "observation";
  }
  if (typeof result !== "string" || !result.trim()) return "envelope";
  if (result.length > reviewWriterLimit) return "length";
  const review = parseReview(result, created, state);
  if (review.format !== "rs2") return review.rejection ?? "envelope";
  const source = classifyObservation({
    ...o,
    rentMatches: o.rent === expected.rent,
  });
  if (!["Done", "Manual", "Blocked"].includes(state) || state !== source.state)
    return "state";
  if (
    (source.outcome === "suspicious" || review.risks.includes("safety")) &&
    !safetyPrefix.test(result)
  )
    return "warning";
  const terms = review.original;
  if (
    terms &&
    (terms.rent !== source.original?.rent ||
      terms.rent !== expected.rent ||
      (terms.available !== undefined &&
        terms.available !== (source.original?.available ?? o.available)) ||
      (terms.residential !== undefined &&
        terms.residential !== o.residential) ||
      (terms.fees !== undefined && terms.fees !== o.fees) ||
      (terms.parking !== undefined && terms.parking !== o.parking))
  )
    return "terms";
  if (source.original?.available === false && terms?.available !== false)
    return "withdrawal";
  if (
    terms?.available &&
    (review.risks.includes("availability") || review.risks.includes("safety"))
  )
    return "source";
  // Check explicit risk codes, independently of fallback cues added by the reader.
  const marker = result.split("\n").find((line) => line.startsWith("RS2:"))!;
  const risks: string[] = JSON.parse(marker.slice(4)).r;
  if (
    source.risks.some(
      (key) =>
        !(key === "availability" && terms?.available) && !risks.includes(key),
    )
  )
    return "risks";
  return "consistent";
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  let check = "input";
  try {
    check = preflight(JSON.parse(readFileSync(0, "utf8")));
  } catch {
    // Never echo raw input or parser errors.
  }
  console.log(JSON.stringify({ check }));
  if (check !== "consistent") process.exitCode = 1;
}
