import { defaultPolicy, evaluateListing, type SearchPolicy } from "./index.ts";

export type SearchDraft = {
  version: 1;
  areas: string[];
  budget: number;
  officeMinutes: number | null;
  beachMinutes: number | null;
  requirePets: boolean;
  language: "en" | "ru";
  zone: string;
  mode: "base" | "automated";
};

const keys = [
  "version",
  "areas",
  "budget",
  "officeMinutes",
  "beachMinutes",
  "requirePets",
  "language",
  "zone",
  "mode",
] as const;

export function parseDraft(input: unknown): SearchDraft {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(input, key))
  )
    throw Error("draft");
  const draft = input as SearchDraft;
  const {
    areas,
    zone,
    budget,
    officeMinutes,
    beachMinutes,
    requirePets,
    language,
    mode,
  } = draft;
  if (
    draft.version !== 1 ||
    !Array.isArray(areas) ||
    !areas.length ||
    areas.length > 20 ||
    !areas.every(
      (area) =>
        typeof area === "string" &&
        area.length <= 80 &&
        area === area.trim() &&
        /^[\p{L}\p{M}\d .\u2019'()-]+$/u.test(area) &&
        /\p{L}/u.test(area),
    ) ||
    new Set(areas.map((a) => a.toLowerCase())).size !== areas.length
  )
    throw Error("areas");
  if (!Number.isSafeInteger(budget) || budget <= 0 || budget > 1000000)
    throw Error("budget");
  for (const limit of [officeMinutes, beachMinutes]) {
    if (
      limit !== null &&
      (!Number.isInteger(limit) || limit < 1 || limit > 1440)
    )
      throw Error("minutes");
  }
  if (
    typeof requirePets !== "boolean" ||
    (language !== "en" && language !== "ru") ||
    (mode !== "base" && mode !== "automated")
  )
    throw Error("choices");
  if (
    typeof zone !== "string" ||
    zone.length > 80 ||
    !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z_0-9+-]+)+)$/.test(zone)
  )
    throw Error("zone");
  new Intl.DateTimeFormat("en", { timeZone: zone });
  return draft;
}

// The automated search uses areas. Worker matching operates on the resulting shortlist.
export function previewDraft(input: unknown) {
  const draft = parseDraft(input);
  const {
    language,
    budget,
    officeMinutes,
    beachMinutes,
    requirePets,
    areas,
    zone,
    mode,
  } = draft;
  const policy: SearchPolicy = {
    language,
    budget,
    officeMinutes,
    beachMinutes,
    requirePets,
    earlyBudget: Math.min(budget, defaultPolicy.earlyBudget),
    earlyBeachMinutes:
      beachMinutes === null
        ? null
        : Math.min(
            beachMinutes,
            defaultPolicy.earlyBeachMinutes ?? beachMinutes,
          ),
  };
  const office = Math.min(25, officeMinutes ?? 25);
  const beach = Math.min(12, beachMinutes ?? 12);
  const examples = [
    { rent: Math.max(1, budget - 50), office, beach, pets: "Yes" },
    { rent: budget + 100, office, beach, pets: "Yes" },
    { rent: budget, office: 45, beach: 30, pets: "No" },
  ].map(({ rent, office, beach, pets }, index) => {
    const title = "Demo " + (index + 1);
    const decision = evaluateListing(
      {
        id: title,
        url: "https://example.com",
        properties: {
          Apartment: { title: [{ plain_text: title }] },
          "Listing ID": { rich_text: [{ plain_text: title }] },
          URL: { url: "https://example.com" },
          "First seen": { date: { start: "2026-01-01" } },
          Stage: { select: { name: "New" } },
          Check: { select: { name: "Verified" } },
          Score: { number: 88 },
          Rent: { number: rent },
          Fees: { number: 0 },
          Garage: { select: { name: "Included" } },
          "Office transit": { number: office },
          "Beach car": { number: beach },
          Pets: { select: { name: pets } },
        },
      },
      0,
      policy,
    );
    return {
      rent,
      office,
      beach,
      pets,
      result: decision.status === "matched" ? "matched" : decision.reason,
    };
  });
  return { profile: { areas, zone, mode, policy }, examples };
}
