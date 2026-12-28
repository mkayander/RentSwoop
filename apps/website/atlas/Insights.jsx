import React, { useState } from "react";
import {
  House,
  ShoppingBasket,
  Dumbbell,
  Trees,
  TramFront,
  Volume2,
} from "lucide-react";

export function PrivatePhoto({ h, cls = "" }) {
  const [failed, setFailed] = useState(null);
  if (!h?.photo || failed === h.photo)
    return (
      <div className={"placeholder " + cls} aria-label="No photo">
        <House />
      </div>
    );
  return (
    <img
      key={h.photo}
      className={cls}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      src={h.photo}
      alt={"Listing photo for " + h.name}
      onError={() => setFailed(h.photo)}
    />
  );
}

const indicators = [
  ["shops", "Shops", ShoppingBasket],
  ["gyms", "Gyms", Dumbbell],
  ["parks", "Parks", Trees],
  ["transit", "Transit stops", TramFront],
  ["noise", "Noise", Volume2],
];
export function Insights({ h }) {
  const details = h?.insights;
  return (
    <div
      style={{ margin: "12px 0", fontSize: "12px", overflowWrap: "anywhere" }}
    >
      <strong>Neighborhood</strong>
      {!details ? (
        <div style={{ color: "var(--mute)", marginTop: 4 }}>
          No local evidence
        </div>
      ) : (
        <>
          <div style={{ color: "var(--mute)", marginTop: 4 }}>
            {details.scope === "area" ? "Area-wide counts" : "Within 800 m"}
          </div>
          <dl style={{ margin: "6px 0" }}>
            {indicators.map(([key, label, Icon]) => (
              <div
                key={key}
                style={{
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  padding: "6px 0",
                  borderBottom: "1px solid var(--stroke)",
                  gap: 4,
                }}
              >
                <dt
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 4,
                    marginRight: "auto",
                  }}
                >
                  <Icon size={15} aria-hidden="true" />
                  {label}
                </dt>
                <dd
                  style={{
                    margin: 0,
                    color: details[key] == null ? "var(--mute)" : "var(--ink)",
                    fontWeight: 600,
                    textTransform: "capitalize",
                  }}
                >
                  {details[key] ?? "Unknown"}
                </dd>
              </div>
            ))}
          </dl>
          <div style={{ color: "var(--mute)" }}>
            {details.source} · {details.observed.slice(0, 10)}
          </div>
        </>
      )}
    </div>
  );
}
