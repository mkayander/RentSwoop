import { expect, test } from "vitest";
import {
  classifyObservation,
  observationCounts,
  type Observation,
} from "../src/observation.ts";
import { parseReview } from "../src/evidence.ts";
const live: Observation = {
  providerId: "demo:42",
  observedId: "demo:42",
  status: 200,
  destination: "detail",
  areaMatches: true,
  rent: 1200,
  rentMatches: true,
  layoutMatches: true,
  rental: true,
};
test.each([
  ["Live rental / alquiler publicado", {}, "published", "Done"],
  [
    "Search / propertyNotFound",
    { destination: "search", notice: "withdrawn" },
    "redirect",
    "Manual",
  ],
  ["Access denied / acceso denegado", { status: 403 }, "blocked", "Blocked"],
  [
    "Challenge / verifica tu identidad",
    { destination: "challenge" },
    "blocked",
    "Blocked",
  ],
  [
    "Rate limit / demasiadas solicitudes",
    { status: 429 },
    "transient",
    "Working",
  ],
  [
    "Service unavailable / no disponible",
    { status: 503, attempt: 2 },
    "transient",
    "Failed",
  ],
  ["Bare 404 / página no encontrada", { status: 404 }, "ambiguous", "Manual"],
  [
    "Removed / anuncio retirado",
    { status: 404, notice: "withdrawn" },
    "withdrawn",
    "Done",
  ],
  [
    "Suspicious listing removed / anuncio sospechoso retirado",
    { notice: "suspicious" },
    "suspicious",
    "Done",
  ],
  [
    "Stale copy / copia antigua",
    { destination: "copy", notice: "withdrawn" },
    "copy",
    "Manual",
  ],
  [
    "Replacement / otro inmueble",
    { observedId: "demo:45", notice: "withdrawn" },
    "ambiguous",
    "Manual",
  ],
  ["Missing ID", { observedId: undefined }, "ambiguous", "Manual"],
  ["Unknown area", { areaMatches: false }, "ambiguous", "Manual"],
  ["Price changed", { rentMatches: false }, "ambiguous", "Manual"],
  ["Layout mismatch", { layoutMatches: false }, "ambiguous", "Manual"],
  ["For sale", { rental: false }, "ambiguous", "Manual"],
  ["No detail", { destination: "other" }, "ambiguous", "Manual"],
  ["Missing rent", { rent: undefined }, "ambiguous", "Manual"],
  ["Warning alone", { notice: "warning" }, "suspicious", "Manual"],
  [
    "Warning without terms",
    { rent: undefined, notice: "suspicious" },
    "suspicious",
    "Manual",
  ],
  [
    "Withdrawal without terms",
    { rent: undefined, notice: "withdrawn" },
    "withdrawn",
    "Manual",
  ],
] as const)("%s", (_, delta, outcome, state) => {
  const result = classifyObservation({ ...live, ...delta });
  expect(result).toMatchObject({
    outcome,
    state,
    mayAdvanceChecked: outcome === "published",
  });
  expect(!!result.original).toBe(state === "Done");
  expect(outcome !== "suspicious" || result.risks.includes("conflict")).toBe(
    true,
  );
  const parsed = parseReview(
    "Facts: reviewer summary\nRS2:" +
      JSON.stringify({ r: result.risks, original: result.original }),
    0,
    state,
  );
  expect(parsed.malformed).toBe(false);
  expect(parsed.original?.available).toBe(
    state === "Done" && outcome !== "published" ? false : undefined,
  );
});
test("retry once with backoff and separate attempted requests from latest per-ID status", () => {
  const failed = { ...live, status: 429, retryAfterSeconds: 120 };
  expect(classifyObservation(failed).retryAfterSeconds).toBe(120);
  expect(
    classifyObservation({ ...failed, attempt: 2 }).retryAfterSeconds,
  ).toBeUndefined();
  expect(
    observationCounts([
      failed,
      live,
      { ...live, providerId: "demo:7", status: 403 },
    ]),
  ).toEqual({
    attempts: 3,
    requests: { transient: 1, published: 1, blocked: 1 },
    ids: 2,
    unique: { published: 1, blocked: 1 },
    unknown: 1,
  });
});
