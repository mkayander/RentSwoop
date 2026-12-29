import React from "react";
import { miniRoute, projections } from "./enrichment.mjs";
import { money } from "./model.mjs";

export function Stroke({ line, preview = false }) {
  const props = {
    className: preview ? undefined : "road-" + line.key,
    d: line.path,
    fill: "none",
    strokeLinejoin: "round",
    strokeLinecap: "round",
  };
  return (
    <g>
      <path
        {...props}
        stroke="var(--paper)"
        strokeOpacity=".87"
        strokeWidth="7"
      />
      <path {...props} stroke={line.color} strokeWidth="4.3" />
      <path
        {...props}
        className={(props.className ?? "") + " flow"}
        stroke="white"
        strokeDasharray="2 17"
        strokeWidth="2"
      />
    </g>
  );
}
export function JourneyLayers({ home, lines }) {
  if (!home?.placed) return null;
  return (
    <>
      {home.uncertainty && (
        <path
          className="origin-area"
          fill="var(--blue)"
          fillOpacity=".11"
          stroke="var(--link)"
          strokeWidth="2"
          strokeDasharray="5 5"
        />
      )}
      {lines.map((line) => (
        <Stroke key={line.key} line={line} />
      ))}
    </>
  );
}
export function JourneyDetails({ h, places, compact = false }) {
  const lines = projections(h, places);
  const garage = h.garage;
  return (
    <div className="local-evidence">
      {h.uncertainty && (
        <div>Approximate area · {Math.ceil(h.uncertainty)} m radius</div>
      )}
      {h.beachName && (
        <>
          <strong>Nearest listed bathing beach</strong>
          <div>
            {h.beachName} ·{" "}
            {h.beachKm.toLocaleString("en-US", { maximumFractionDigits: 2 })} km
          </div>
          <small>
            Straight line{h.uncertainty ? " from the area center" : ""}. Driving
            paths are illustrative. Check access and conditions before visiting.
          </small>
        </>
      )}
      {h.gymName && (
        <>
          <strong>Nearest listed gym</strong>
          <div>
            {h.gymName} ·{" "}
            {h.gymKm.toLocaleString("en-US", { maximumFractionDigits: 2 })} km
          </div>
          <small>
            Straight line{h.uncertainty ? " from the area center" : ""}. Check
            opening hours, equipment and membership.
          </small>
        </>
      )}
      {lines.length > 0 && (
        <>
          <strong>Driving estimates</strong>
          {!compact && (
            <svg
              viewBox="0 0 320 124"
              role="img"
              aria-label="Estimated car routes with private ends omitted"
            >
              {miniRoute(lines).map((line) => (
                <Stroke key={line.key} line={line} preview />
              ))}
            </svg>
          )}
          <div className="journey-key">
            {lines.map((line) => (
              <div key={line.key}>
                <i style={{ background: line.color }} />
                {line.name}
              </div>
            ))}
          </div>
          <small>
            Private ends omitted ·{" "}
            {h.method?.replaceAll("_", " ") || "Estimated road paths"}
          </small>
        </>
      )}
      {garage && (
        <>
          <strong>Parking across the catalog</strong>
          <div>
            {money({ price: garage.low })}–{money({ price: garage.high })} /
            month
          </div>
          <small>
            {garage.samples} {garage.samples === 1 ? "sample" : "samples"} ·
            last 30 days · actual cost unknown
          </small>
        </>
      )}
      {h.monthly?.parking == null && !garage && (
        <small>Parking cost unknown</small>
      )}
    </div>
  );
}
