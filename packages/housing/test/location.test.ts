import { expect, test } from "vitest";
import { assessOrigin, type LocationEvidence } from "../src/location";

const building: LocationEvidence = {
  source: "operator",
  precision: "building",
  confirmed: true,
  point: { latitude: 0, longitude: 0 },
};

test("a confirmed building pin is ready without exposing evidence", () => {
  expect(assessOrigin([building, { ...building, source: "listing" }])).toEqual({
    status: "ready",
  });
});
test.each(["street", "neighborhood", "municipality"] as const)(
  "a confirmed %s pin is approximate",
  (precision) => {
    expect(assessOrigin([{ ...building, precision }])).toEqual({
      status: "review",
      reason: "approximate",
    });
  },
);
test("neither title digits nor coordinates establish provenance or precision", () => {
  for (const evidence of [
    [],
    [{ ...building, source: "title" }],
    [{ ...building, precision: "unknown" }],
    [{ precision: "building", confirmed: true, point: building.point }],
  ] satisfies LocationEvidence[][])
    expect(assessOrigin(evidence)).toEqual({
      status: "unresolved",
      reason: "missing_evidence",
    });
});
test("confirmation of a description cannot transfer to another source's unconfirmed pin", () => {
  const description: LocationEvidence = {
    source: "operator",
    precision: "building",
    confirmed: true,
  };
  expect(assessOrigin([description])).toEqual({
    status: "review",
    reason: "missing_pin",
  });
  expect(
    assessOrigin([
      description,
      { ...building, source: "geocoder", confirmed: false },
    ]),
  ).toEqual({ status: "review", reason: "unconfirmed" });
});
test.each([
  [91, 0],
  [-91, 0],
  [0, 181],
  [0, -181],
  [NaN, 0],
  [0, Infinity],
])("reject malformed pin %s %s", (latitude, longitude) => {
  expect(
    assessOrigin([{ ...building, point: { latitude, longitude } }]),
  ).toEqual({ status: "unresolved", reason: "invalid_pin" });
});
test("contradictions require resolution, regardless of order", () => {
  for (const item of [
    { ...building, conflict: true },
    { ...building, point: { latitude: 0, longitude: 1 } },
    { ...building, point: { latitude: 1, longitude: 0 } },
  ]) {
    for (const pair of [
      [building, item],
      [item, building],
    ])
      expect(assessOrigin(pair)).toEqual({
        status: "unresolved",
        reason: "conflict",
      });
  }
});
