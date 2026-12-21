import { defaultPolicy, evaluateListing } from "@rentswoop/housing";

// Parking is included in every example. Only the pending flat has unknown fees.
const homes = [
  { title: "Sunlit terrace", rent: 1450, office: 45, score: 88, fees: 0 },
  { title: "Courtyard flat", rent: 1600, office: 30, score: null, fees: null },
  { title: "Harbour loft", rent: 1750, office: 20, score: 83, fees: 0 },
];

export function demoListings(budget: number, minutes: number) {
  const policy = {
    ...defaultPolicy,
    budget,
    officeMinutes: minutes,
    beachMinutes: null,
    earlyBeachMinutes: null,
  };
  return homes.map(({ title, rent, office, score, fees }) => {
    const decision = evaluateListing(
      {
        id: title,
        url: "https://example.com",
        properties: {
          Apartment: { title: [{ plain_text: title }] },
          "Listing ID": { rich_text: [{ plain_text: title }] },
          URL: { url: "https://example.com" },
          Stage: { select: { name: "New" } },
          Check: { select: { name: score === null ? "Pending" : "Verified" } },
          Score: { number: score },
          "First seen": { date: { start: "2026-01-01" } },
          Rent: { number: rent },
          Fees: { number: fees },
          Garage: { select: { name: "Included" } },
          Beds: { number: 2 },
          "Office transit": { number: office },
        },
      },
      0,
      policy,
    );
    const partial =
      decision.status === "matched"
        ? decision.cost === "partial"
        : fees === null;
    const price = (partial ? "From " : "") + "€" + rent;
    let reason: string;
    if (decision.status === "matched") {
      const room =
        budget === rent ? "At budget" : `€${budget - rent} under budget`;
      reason =
        decision.kind === "early"
          ? `${room} before fees. Fees unknown.`
          : `${room} · Score ${score}/100`;
    } else if (decision.reason === "over_budget") {
      reason = `€${rent - budget} over budget`;
    } else if (decision.reason === "office_too_far") {
      reason = `${office - minutes} min over commute limit`;
    } else {
      throw new Error("Unexpected demo decision: " + decision.reason);
    }
    return { title, price, office, decision, reason };
  });
}
