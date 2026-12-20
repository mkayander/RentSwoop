import { useState } from "react";
import { alertFor, defaultPolicy } from "@rentswoop/housing";

const homes = [
  ["Sunlit terrace", 1450, 45, 2],
  ["Courtyard studio", 1150, 30, 1],
  ["Harbour loft", 1750, 20, 2],
] as const;
export default function Demo() {
  const [budget, setBudget] = useState(1600);
  const [minutes, setMinutes] = useState(50);
  const rows = homes.map(([title, rent, office, beds]) => {
    const hit = alertFor(
      {
        id: title,
        url: "https://example.com",
        properties: {
          Apartment: { title: [{ plain_text: title }] },
          "Listing ID": { rich_text: [{ plain_text: title }] },
          URL: { url: "https://example.com" },
          Stage: { select: { name: "New" } },
          Check: { select: { name: "Verified" } },
          Score: { number: 88 },
          "First seen": { date: { start: "2026-01-01" } },
          Rent: { number: rent },
          Fees: { number: 0 },
          Garage: { select: { name: "Included" } },
          Beds: { number: beds },
          "Office transit": { number: office },
        },
      },
      0,
      { ...defaultPolicy, budget, officeMinutes: minutes, beachMinutes: null },
    );
    return { title, rent, office, beds, hit };
  });
  return (
    <div className="demo">
      <div>
        <label>
          Monthly budget <b>€{budget}</b>
          <input
            type="range"
            min="1000"
            max="2200"
            step="50"
            value={budget}
            onChange={(e) => setBudget(+e.target.value)}
          />
        </label>
        <label>
          Max commute <b>{minutes} min</b>
          <input
            type="range"
            min="10"
            max="60"
            step="5"
            value={minutes}
            onChange={(e) => setMinutes(+e.target.value)}
          />
        </label>
      </div>
      <div aria-live="polite">
        <strong>{rows.filter((x) => x.hit).length} of 3 listings match</strong>
        {rows.map((x) => (
          <div key={x.title} className="listing">
            <div>
              <b>{x.title}</b>
              <small>
                €{x.rent} / month · {x.beds} bed · {x.office} min
              </small>
            </div>
            <span className={x.hit ? "hit" : ""}>
              {x.hit ? "✓ Alert" : x.rent > budget ? "Over budget" : "Too far"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
