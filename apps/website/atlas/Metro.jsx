import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { TrainFront, Map, Box, LocateFixed, Minus, Plus } from "lucide-react";
import metro from "./assets/metro.json";
import transit from "./assets/transit.json";
import { RegionDetail } from "./RegionDetail.jsx";
import { money } from "./model.mjs";
import { Stroke } from "./Journeys.jsx";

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
const path = (list, screen) =>
  list
    .map(
      (p, i) =>
        (i ? "L" : "M") +
        screen(p)
          .map((n) => n.toFixed(1))
          .join(" "),
    )
    .join("");
function frame(points, width, height) {
  const xs = points.map((p) => p.x),
    zs = points.map((p) => p.z);
  const left = Math.min(...xs),
    top = Math.min(...zs);
  const w = Math.max(...xs) - left,
    h = Math.max(...zs) - top;
  const scale = Math.min(
    (width - 154) / Math.max(w, 4900),
    (height - 240) / Math.max(h, 4900),
  );
  return { x: left + w / 2, z: top + h / 2, k: Math.max(0.001, scale) };
}
function nearby(home) {
  if (!home || !(home.placed || home.regional)) return;
  const distance = (s) => Math.hypot(s.x - home.x, s.z - home.z);
  const closest = stations.reduce((a, b) =>
    distance(a) < distance(b) ? a : b,
  );
  return { ...closest, distance: Math.round(distance(closest) / 10) * 10 };
}

export function ModeSwitch({ mode, setMode }) {
  return (
    <div className="map-switch" role="group" aria-label="Map style">
      {[
        [Box, "City"],
        [Map, "Region"],
      ].map(([Icon, name]) => (
        <button
          key={name}
          aria-pressed={mode === name}
          onClick={() => setMode(name)}
        >
          <Icon />
          {name}
        </button>
      ))}
    </div>
  );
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

export function RegionMap({
  network,
  toggleNetwork,
  homes,
  current,
  lines,
  sites = [],
  choose,
  details,
  cluster,
}) {
  const host = useRef(),
    drag = useRef();
  const [[w, h, left], size] = useState([720, 720, 0]);
  const [custom, move] = useState(null);
  const [line, focus] = useState(null);
  const [station, pick] = useState(null);
  const [wholeNetwork, showAll] = useState(false);
  const visible = homes.filter((x) => x.placed || x.regional);
  const active = current?.placed || current?.regional;
  const closest = nearby(current);
  // The drawing surface fills the screen. Only the camera and labels
  // reserve room for the floating card. The mobile sheet is below the map.
  useLayoutEffect(() => {
    const node = host.current;
    const toolbar = node.parentElement.querySelector(".map-switch");
    const update = () =>
      size([
        node.clientWidth,
        node.clientHeight,
        node.clientWidth < 760 ? 0 : toolbar.offsetLeft,
      ]);
    const ob = new ResizeObserver(update);
    ob.observe(node);
    update();
    return () => ob.disconnect();
  }, []);
  function fitHomes() {
    move(null);
    pick(null);
    focus(null);
    showAll(false);
  }
  useEffect(fitHomes, [current?.key]);
  function fitLine(next) {
    focus(next);
    showAll(!next);
    pick(null);
    move(null);
  }
  const extent = line
    ? line.stations
    : wholeNetwork
      ? stations
      : [...visible, ...sites, ...lines.flatMap((d) => d.points)];
  const fit = frame(extent.length ? extent : stations, w - left, h);
  const { x, z, k } = custom ?? fit;
  const tx = (w + left) / 2 - x * k,
    ty = h / 2 - z * k - 20;
  const screen = (p) => [p.x * k + tx, p.z * k + ty];
  const zoom = (factor) =>
    move({ x, z, k: Math.min(0.6, Math.max(0.001, k * factor)) });
  const reserved = [];
  function reserve(a, b, width, height) {
    if (
      a < left + width / 2 ||
      b < 60 ||
      (b < 79 && a - width / 2 < left + 190) ||
      a > w - width / 2 ||
      (a + width / 2 > w - 76 && b > h - 330) ||
      b > h - (network ? 132 : 65) ||
      reserved.some(
        ([px, py, pw, ph]) =>
          Math.abs(a - px) < (pw + width) / 2 &&
          Math.abs(b - py) < (ph + height) / 2,
      )
    )
      return false;
    reserved.push([a, b, width, height]);
    return true;
  }
  const groups = [];
  for (const home of visible.toSorted(
    (a, b) => Number(b === current) - Number(a === current),
  )) {
    const [a, b] = screen(home);
    if (a < 0 || b < 0 || a > w || b > h) continue;
    const existing = groups.find(
      (g) => Math.abs(g.a - a) < 76 && Math.abs(g.b - b) < 38,
    );
    if (existing) existing.homes.push(home);
    else {
      groups.push({ a, b, homes: [home] });
      reserve(a, b, 85, 40);
    }
  }
  const highlight = station ?? (!line ? closest : null);
  // A transfer can have a separate stop node for each line. Keep all
  // clickable stops but only label the first unobstructed one per name.
  const labelled = new Set();
  const stopLabels = [];
  if (network)
    for (const s of line?.stations ?? stations) {
      if (labelled.has(s.name)) continue;
      const [a, b] = screen(s);
      if (!reserve(a, b - 13, s.name.length * 6 + 14, 21)) continue;
      labelled.add(s.name);
      stopLabels.push(
        <text key={s.name} x={a} y={b - 10} className="station-label">
          {s.name}
        </text>,
      );
    }
  return (
    <div className="metro-view" ref={host}>
      <svg
        className="region-map"
        role="img"
        aria-label={
          network ? "Metro lines and stations" : "Barcelona metropolitan area"
        }
        viewBox={"0 0 " + w + " " + h}
        width="100%"
        height="100%"
        onPointerDown={(e) => {
          if (e.target.closest("[data-stop]")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { a: e.clientX, b: e.clientY, x, z, k };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d)
            move({
              x: d.x - (e.clientX - d.a) / d.k,
              z: d.z - (e.clientY - d.b) / d.k,
              k: d.k,
            });
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onWheel={(e) => zoom(e.deltaY < 0 ? 1.18 : 0.85)}
      >
        <g transform={"translate(" + tx + " " + ty + ") scale(" + k + ")"}>
          <path
            d={metro.land}
            className="region-land"
            vectorEffect="non-scaling-stroke"
          />
          <RegionDetail tx={tx} ty={ty} k={k} w={w} h={h} />
          <path
            d={metro.roads}
            className="region-roads"
            vectorEffect="non-scaling-stroke"
          />
        </g>
        {active && current.uncertainty && (
          <circle
            cx={screen(current)[0]}
            cy={screen(current)[1]}
            r={current.uncertainty * k}
            stroke="var(--link)"
            strokeDasharray="5 4"
            fill="var(--blue)"
            fillOpacity=".15"
          />
        )}
        {metro.labels.map(([name, x, z]) => {
          const [a, b] = screen({ x, z });
          return reserve(a, b, name.length * 8 + 8, 26) ? (
            <text key={name} className="town-label" x={a} y={b}>
              {name.toUpperCase()}
            </text>
          ) : null;
        })}
        {network &&
          rail.map((l) => (
            <g key={l.name} opacity={line && l !== line ? 0.15 : 1}>
              {l.paths.map((list, i) => {
                const d = path(list, screen);
                return (
                  <g
                    key={i}
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path
                      d={d}
                      stroke="var(--paper)"
                      strokeWidth={line === l ? 8 : 5.7}
                    />
                    <path
                      d={d}
                      stroke={l.color}
                      strokeWidth={line === l ? 5 : 3.3}
                    />
                  </g>
                );
              })}
            </g>
          ))}
        {lines.map((d) => (
          <Stroke
            key={d.key}
            line={{ ...d, path: path(d.points, screen) }}
            preview
          />
        ))}
        {network &&
          rail
            .filter((l) => !line || line === l)
            .map((l) => (
              <g key={l.name}>
                {l.stations.map((s, i) => {
                  const [a, b] = screen(s);
                  return (
                    <g
                      key={i}
                      data-stop="true"
                      className="station-dot"
                      onClick={() => pick({ ...s, line: l })}
                    >
                      <title>{l.name + " · " + s.name}</title>
                      <circle
                        cx={a}
                        cy={b}
                        fill="white"
                        r={line ? 4 : 2.6}
                        stroke={l.color}
                        strokeWidth="1.7"
                      />
                      <circle cx={a} cy={b} r="9" fill="transparent" />
                    </g>
                  );
                })}
              </g>
            ))}
        {stopLabels}
        {sites.map((site) => (
          <circle
            key={site.key}
            cx={screen(site)[0]}
            cy={screen(site)[1]}
            r="6"
            stroke="white"
            strokeWidth="2"
            fill={site.color}
          >
            <title>{site.detail}</title>
          </circle>
        ))}
        {network && highlight && (
          <circle
            cx={screen(highlight)[0]}
            cy={screen(highlight)[1]}
            r="7"
            stroke="white"
            strokeWidth="2"
            fill={highlight.line.color}
            pointerEvents="none"
          />
        )}
      </svg>
      {groups.map((g) => {
        const home = g.homes[0];
        const single = g.homes.length === 1;
        const selected = home === current;
        return (
          <button
            key={home.key}
            className={
              "region-price" + (home.precision === "area" ? " fuzzy" : "")
            }
            aria-pressed={selected}
            style={{ left: g.a, top: g.b }}
            onClick={() =>
              single
                ? selected
                  ? details()
                  : choose(home.key)
                : cluster(g.homes)
            }
          >
            {selected
              ? money(home)
              : single
                ? money(home)
                : g.homes.length + " homes"}
            {selected && !single ? " +" + (g.homes.length - 1) : ""}
          </button>
        );
      })}
      {network && (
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
                  pick(stop ? { ...stop, line } : null);
                  move(stop ? { x: stop.x, z: stop.z, k: 0.16 } : null);
                }}
              >
                <option value="">
                  {line.name} · {line.stations.length} stops
                </option>
                {line.stations.map((s, i) => (
                  <option key={i}>{s.name}</option>
                ))}
              </select>
            ) : highlight ? (
              <>
                <strong style={{ color: "var(--ink)" }}>
                  {highlight.line.name} · {highlight.name}
                </strong>
                {!station && (
                  <div>
                    {current?.precision === "area"
                      ? "From area center"
                      : "Straight line"}{" "}
                    · {highlight.distance.toLocaleString("en-US")} m
                  </div>
                )}
              </>
            ) : (
              <>Select a station or line</>
            )}
          </div>
        </div>
      )}
      <div className="region-controls">
        <MetroToggle enabled={network} onClick={toggleNetwork} />
        <button aria-label="Fit region" onClick={fitHomes}>
          <LocateFixed />
        </button>
        <button aria-label="Zoom region in" onClick={() => zoom(1.5)}>
          <Plus />
        </button>
        <button aria-label="Zoom region out" onClick={() => zoom(0.67)}>
          <Minus />
        </button>
      </div>
      <div className="region-credit">
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
        >
          © OpenStreetMap contributors
        </a>{" "}
        ·{" "}
        <a
          href="https://opendata-ajuntament.barcelona.cat/"
          target="_blank"
          rel="noreferrer"
        >
          Open Data BCN
        </a>
      </div>
    </div>
  );
}
