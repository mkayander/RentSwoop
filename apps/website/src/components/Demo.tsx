import { useState } from "react";
import { demoListings } from "./demoListings";

export default function Demo() {
  const [budget, setBudget] = useState(1600);
  const [minutes, setMinutes] = useState(50);
  const rows = demoListings(budget, minutes);
  const hits = rows.filter((row) => row.decision.status === "matched").length;
  return (
    <div className="demo">
      <div>
        <label>
          Monthly budget <b aria-hidden="true">€{budget}</b>
          <input
            type="range"
            min="1000"
            max="2200"
            step="50"
            aria-valuetext={`€${budget} per month`}
            value={budget}
            onChange={(e) => setBudget(+e.target.value)}
          />
        </label>
        <label>
          Max commute <b aria-hidden="true">{minutes} min</b>
          <input
            type="range"
            min="10"
            max="60"
            step="5"
            aria-valuetext={`${minutes} minutes`}
            value={minutes}
            onChange={(e) => setMinutes(+e.target.value)}
          />
        </label>
      </div>
      <div>
        <div role="status">
          <strong>
            {hits} of {rows.length} match
          </strong>
        </div>
        {rows.map(({ title, price, office, decision, reason }) => (
          <div key={title} className="listing">
            <div className="listingHeading">
              <b>{title}</b>
              <span className={decision.status === "matched" ? "hit" : ""}>
                {decision.status === "skipped"
                  ? "Skip"
                  : decision.kind === "early"
                    ? "Pending match"
                    : "Verified match"}
              </span>
            </div>
            <small>
              {price} / month · 2 beds · {office} min
            </small>
            <small>{reason}</small>
          </div>
        ))}
      </div>
    </div>
  );
}
