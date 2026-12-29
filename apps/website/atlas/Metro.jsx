import React, { useLayoutEffect, useState } from "react";
import { TrainFront, X } from "lucide-react";
import transit from "./assets/transit.json";

const point = ([lon, lat]) => ({
  x: (lon - 2.19) * 83500,
  z: (41.395 - lat) * 111200,
});
export const rail = transit.lines.map((l) => ({
  ...l,
  stations: l.stations.map((s) => ({ ...s, ...point([s.lon, s.lat]) })),
  paths: l.paths.map((path) => path.map(point)),
}));
const stations = rail.flatMap((line) =>
  line.stations.map((station) => ({ ...station, line })),
);
function nearby(home) {
  if (!home?.placed) return;
  const distance = (s) => Math.hypot(s.x - home.x, s.z - home.z);
  const closest = stations.reduce((a, b) =>
    distance(a) < distance(b) ? a : b,
  );
  return { ...closest, distance: Math.round(distance(closest) / 10) * 10 };
}

export function MetroToggle({ enabled, onClick }) {
  return (
    <button
      type="button"
      className="icon tunnel-toggle"
      aria-label="Metro layer"
      title="Metro layer"
      aria-pressed={enabled}
      onClick={onClick}
    >
      <TrainFront />
    </button>
  );
}

export function MetroExplorer({ current, view, open, onClose }) {
  const [line, focus] = useState(null);
  const [station, pick] = useState(null);
  const closest = nearby(current);
  const selected = open && line;
  useLayoutEffect(() => {
    view.current?.refreshOverlay();
  }, [line, station, open, current, view]);
  function fitLine(next) {
    focus(next);
    pick(null);
    view.current?.fit(next?.stations ?? stations);
  }
  function visit(next, stop) {
    focus(next);
    pick(stop);
    view.current?.go({ x: stop.x, z: stop.z, zoom: 1.5 });
  }
  return (
    <>
      <svg
        className="metro-overlay"
        style={{ visibility: "hidden" }}
        aria-hidden="true"
        width="100%"
        height="100%"
      >
        <g
          className="metro-tracks"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {rail.map((l) => (
            <g key={l.name} opacity={selected && l !== selected ? 0.15 : 1}>
              <path
                stroke="var(--paper)"
                strokeWidth={selected === l ? 8 : 5.7}
              />
              <path stroke={l.color} strokeWidth={selected === l ? 5 : 3.3} />
            </g>
          ))}
        </g>
        <g className="metro-stations">
          {rail.map((l) => (
            <g
              key={l.name}
              display={selected && selected !== l ? "none" : undefined}
            >
              {l.stations.map((s) => {
                const highlight =
                  open &&
                  (selected
                    ? s === station
                    : closest?.line === l && closest.name === s.name);
                return (
                  <g
                    key={s.name}
                    className="station-dot"
                    style={{ pointerEvents: open ? "auto" : "none" }}
                    onClick={() => visit(l, s)}
                  >
                    <title>{l.name + " · " + s.name}</title>
                    <circle
                      fill={highlight ? l.color : "white"}
                      r={highlight ? 7 : selected ? 4 : 2.6}
                      stroke={highlight ? "white" : l.color}
                      strokeWidth="1.7"
                    />
                    <circle r="9" fill="transparent" />
                    <text y="-10" pointerEvents="none">
                      {s.name}
                    </text>
                  </g>
                );
              })}
            </g>
          ))}
        </g>
      </svg>
      {open && (
        <div className="rail-info">
          <div className="rail-chips" role="group" aria-label="Metro line">
            <button
              aria-pressed={!line}
              onClick={() => fitLine(null)}
              title="Fit all metro lines"
            >
              All
            </button>
            {rail.map((l) => (
              <button
                key={l.name}
                aria-pressed={l === line}
                onClick={() => fitLine(l === line ? null : l)}
                style={{ "--rail": l.color }}
              >
                {l.name}
              </button>
            ))}
          </div>
          <div className="rail-summary">
            {line ? (
              <select
                aria-label="Station"
                value={station?.name ?? ""}
                onChange={(e) => {
                  const stop = line.stations.find(
                    (s) => s.name === e.target.value,
                  );
                  if (stop) visit(line, stop);
                  else fitLine(line);
                }}
              >
                <option value="">
                  {line.name} · {line.stations.length} stops
                </option>
                {line.stations.map((s) => (
                  <option key={s.name}>{s.name}</option>
                ))}
              </select>
            ) : closest ? (
              <>
                <strong style={{ color: "var(--ink)" }}>
                  {closest.line.name} · {closest.name}
                </strong>
                <div>
                  {current.precision === "area"
                    ? "From area center"
                    : "Straight line"}{" "}
                  · {closest.distance.toLocaleString("en-US")} m
                </div>
              </>
            ) : (
              <>Select a station or line</>
            )}
            <button
              className="icon rail-close"
              aria-label="Close Metro lines"
              onClick={onClose}
            >
              <X />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
