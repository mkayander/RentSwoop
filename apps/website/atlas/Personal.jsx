import React, { useRef, useState } from "react";
import { networkModes, parseAreas, matchingArea } from "./areas.mjs";
const colors = ["#bc3859", "#007669", "#b06400", "#8541bf", "#1e78d2"];
export function Priority({ d, onChange }) {
  return (
    <select
      aria-label={d.name + " priority"}
      value={d.priority ?? "required"}
      onChange={(e) => onChange({ priority: e.target.value })}
    >
      <option value="required">Required</option>
      <option value="preferred">Preferred</option>
    </select>
  );
}

function Place({ d, edit, remove }) {
  const [error, setError] = useState(false);
  const token = useRef(0);
  const active = matchingArea(d);
  async function load(file) {
    const id = ++token.current;
    try {
      if (file.size > 1048576) throw Error();
      const network = parseAreas(JSON.parse(await file.text()));
      if (id !== token.current) return;
      const { mode, time } = network.contours[0];
      edit({ network, mode, time });
      setError(false);
    } catch {
      if (id === token.current) setError(true);
    }
  }
  return (
    <fieldset className="personal" style={{ "--tone": d.color }}>
      <legend>{d.name || "Personal destination"}</legend>
      <label>
        Name
        <input
          type="text"
          maxLength="36"
          autoComplete="off"
          spellCheck={false}
          value={d.name}
          onChange={(e) => edit({ name: e.target.value })}
        />
      </label>
      <div>
        <Priority d={d} onChange={edit} />
        <select
          aria-label={d.name + " mode"}
          value={d.mode}
          onChange={(e) => edit({ mode: e.target.value })}
        >
          {networkModes.map((mode) => (
            <option key={mode}>{mode}</option>
          ))}
        </select>
      </div>
      <label>
        Maximum · {d.time} min
        <input
          type="range"
          min="1"
          max="180"
          value={d.time}
          aria-label={d.name + " maximum minutes"}
          onChange={(e) => edit({ time: +e.target.value })}
        />
      </label>
      <label>
        Import inbound GeoJSON
        <input
          type="file"
          accept=".geojson,.json"
          onChange={(e) => {
            const file = e.target.files[0];
            e.target.value = "";
            if (file) void load(file);
          }}
        />
      </label>
      {error && (
        <p role="alert">
          Cannot read those areas. Choose a valid inbound file up to 1 MiB.
        </p>
      )}
      {d.network && (
        <div className="contours">
          {d.network.contours.map((c) => (
            <button
              key={c.mode + c.time}
              aria-pressed={c === active}
              onClick={() => edit({ mode: c.mode, time: c.time })}
            >
              {c.mode} · {c.time} min
            </button>
          ))}
        </div>
      )}
      <small>
        {active
          ? active.source +
            " · " +
            new Date(active.at).toLocaleString() +
            (active.arriveBy ? " · arrive by " + active.arriveBy : "")
          : "Unknown · no area for this mode and limit"}
      </small>
      <div>
        <label>
          <input
            type="checkbox"
            checked={d.enabled}
            onChange={() => edit({ enabled: !d.enabled })}
          />{" "}
          Active
        </label>
        <button className="link" onClick={remove}>
          Remove
        </button>
      </div>
    </fieldset>
  );
}

export function Personal({ dest, change }) {
  const personal = dest.filter((d) => d.personal);
  function add() {
    const color = colors.find((c) => !personal.some((d) => d.color === c));
    change((old) => [
      ...old,
      {
        key: crypto.randomUUID(),
        personal: true,
        name: "Place " + (colors.indexOf(color) + 1),
        enabled: true,
        priority: "required",
        color,
        mode: "cycle",
        time: 15,
      },
    ]);
  }
  return (
    <>
      <h3>Personal destinations</h3>
      <p>
        Required places filter homes. Preferred places rank matches. Import one
        file per destination, kept in this tab. Choose an exact mode and time
        from its contours. Unknown locations stay in All homes.
      </p>
      {personal.map((d) => (
        <Place
          key={d.key}
          d={d}
          edit={(delta) =>
            change((old) =>
              old.map((p) => (p.key === d.key ? { ...p, ...delta } : p)),
            )
          }
          remove={() => change((old) => old.filter((p) => p.key !== d.key))}
        />
      ))}
      {personal.length < colors.length && (
        <button className="zonecount add-place" onClick={add}>
          + Add destination
        </button>
      )}
    </>
  );
}

export function NetworkLayers({ areas }) {
  const required = areas.filter((a) => a.required);
  let overlap =
    required.length > 1 && required.every((a) => a.contour) ? (
      <rect width="100%" height="100%" fill="#67ff9a" opacity=".58" />
    ) : null;
  if (overlap)
    for (const a of required)
      overlap = <g clipPath={"url(#limit-" + a.index + ")"}>{overlap}</g>;
  return (
    <>
      {areas.map(
        ({ index, contour, color, required }) =>
          contour && (
            <g key={index}>
              <defs>
                <clipPath id={"limit-" + index}>
                  {contour.polygons.map((_, j) => (
                    <path
                      key={j}
                      className={"area-" + index + "-" + j}
                      clipRule="evenodd"
                    />
                  ))}
                </clipPath>
              </defs>
              {contour.polygons.map((_, j) => (
                <path
                  key={j}
                  className={"area-" + index + "-" + j}
                  fillRule="evenodd"
                  fill={color}
                  fillOpacity=".18"
                  stroke={color}
                  strokeWidth="2"
                  strokeDasharray={required ? "none" : "6 4"}
                />
              ))}
            </g>
          ),
      )}
      {overlap}
    </>
  );
}
