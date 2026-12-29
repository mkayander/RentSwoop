import { cities, inCity } from "./extent.mjs";
import { ModeSwitch, Metro, rail } from "./Metro.jsx";
import { JourneyDetails, JourneyLayers } from "./Journeys.jsx";
import { projections } from "./enrichment.mjs";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PrivatePhoto, Insights } from "./Insights.jsx";
import { Priority, Personal, NetworkLayers } from "./Personal.jsx";
import { matchingArea } from "./areas.mjs";
import { createRoot } from "react-dom/client";
import {
  Map,
  Heart,
  Columns2,
  SlidersHorizontal,
  MapPin,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  X,
  Plus,
  Minus,
  LocateFixed,
  Radar,
  BriefcaseBusiness,
  Waves,
  Dumbbell,
  BedDouble,
  Bath,
  Maximize,
  Footprints,
  Bike,
  CarFront,
  ArrowUpRight,
  ArrowRight,
  Sun,
  Moon,
  Info,
  Grid2x2,
  Move,
  Eye,
  EyeOff,
  PenLine,
  House,
  TrainFront,
} from "lucide-react";
import {
  homes as examples,
  modes,
  filterHomes,
  initial,
  km,
  money,
  trip,
  reach,
  scenario,
  clusters,
  preferenceScore,
  baseline,
  destination,
} from "./model.mjs";

const icons = [BriefcaseBusiness, Waves, Dumbbell],
  transport = [Footprints, Bike, CarFront];
function Photo({ h, cls = "" }) {
  const [failed, set] = useState(false);
  if (__PRIVATE__) return <PrivatePhoto h={h} cls={cls} />;
  if (failed)
    return (
      <div className={"placeholder " + cls} aria-label="No photo">
        <House />
      </div>
    );
  return (
    <img
      alt="Illustrative living space"
      className={cls}
      src={"./assets/home" + h.id + ".jpg"}
      onError={() => set(true)}
    />
  );
}
function duration(t) {
  if (!t) return "Unknown";
  if (t.kind === "network")
    return (t.inside ? "In" : "Out") + " · " + t.limit + " min";
  return (
    (t.kind === "illustrative" ? "~" : "") +
    t.low +
    (t.high !== t.low ? "–" + t.high : "") +
    " min"
  );
}
function age(at) {
  return at
    ? Math.max(0, Math.floor((Date.now() - Date.parse(at)) / 86400000)) +
        "d ago"
    : "date unknown";
}
function Evidence({ h }) {
  return (
    <p>
      {h.tier} · {h.confidence ?? "demo"} confidence ·{" "}
      {h.placed || h.regional
        ? h.method?.startsWith("Address match")
          ? "address match · unconfirmed"
          : h.precision
        : "unplaced"}
      {h.monthly && (
        <>
          {" "}
          · Reviewed {age(h.reviewedAt)}
          <br />
          Rent {money({ price: h.monthly.rent })} · Fees{" "}
          {money({ price: h.monthly.fees })} · Parking{" "}
          {money({ price: h.monthly.parking })}
        </>
      )}
      {h.risks.length > 0 && (
        <>
          <br />
          Risks · {h.risks.join(", ").replaceAll("_", " ")}
        </>
      )}
    </p>
  );
}
const districts = [
  ["EIXAMPLE", -1930, -605],
  ["EL BORN", -855, 986],
  ["POBLENOU", 1610, -360],
  ["GRÀCIA", -2620, -1480],
  ["EL CLOT", 475, -1600],
  ["BARCELONETA", -286, 2058],
  ["GÒTIC", -1490, 1390],
  ["SANT ANTONI", -2820, 1310],
  ["PORT OLÍMPIC", 740, 1420],
  ["FORT PIENC", -565, -470],
  ["SANT MARTÍ", 1700, -1800],
];
const labels = [
  ["BARCELONA", -1079, 1381, "overview"],
  ...cities.map(([name, x, z]) => [name.toUpperCase(), x, z, "city"]),
  ...districts.map((point) => [...point, "district"]),
];
const landmarks = [
  ["Sagrada Família", -1280, -943, 2.1],
  ["Torre Glòries", 30, -932, 2.3],
  ["Arc de Triomf", -741, 363, 2.8],
  ["Port Olímpic", 494, 940, 1.9],
];
function Logo() {
  return (
    <svg className="logo" viewBox="0 0 42 42" aria-hidden="true">
      <path
        fill="currentColor"
        d="M3 16.7 18.4 4.1a4.2 4.2 0 0 1 5.2 0l11.7 9.5C23.8 15.1 15.6 24.9 6.4 33A5 5 0 0 1 3 28.3Z"
      />
      <path
        fill="currentColor"
        d="M11 36c9-7.5 18-13.4 28-15.5v10a5.5 5.5 0 0 1-5.5 5.5Z"
      />
      <path
        fill="currentColor"
        d="M4.6 37c7.3-9.4 20.1-20.2 36-22.6l-2 3.6C22 21 15 31 4.6 37Z"
      />
    </svg>
  );
}
function Btn({ label, children, cls = "", ...props }) {
  return (
    <button
      className={"icon " + cls}
      aria-label={label}
      title={label}
      {...props}
    >
      {children}
    </button>
  );
}
function Specs({ h }) {
  return (
    <div className="specs">
      <span>
        <BedDouble />
        {h.beds ?? "?"} bed
      </span>
      {h.baths && (
        <span>
          <Bath />
          {h.baths} bath
        </span>
      )}
      <span>
        <Maximize />
        {h.size ?? "?"} m²
      </span>
    </div>
  );
}
function Fit({ home }) {
  return (
    <span className="fit">
      <i />
      {home.fit}% fit
    </span>
  );
}
function App({ catalog, controls }) {
  const demo = !__PRIVATE__;
  const homes = demo ? examples : catalog.homes;
  const original = baseline(demo);
  const [selected, select] = useState(catalog?.key ?? homes[0]?.key),
    [night, evening] = useState(
      () => __PRIVATE__ && matchMedia("(prefers-color-scheme: dark)").matches,
    ),
    [subway, showSubway] = useState(true),
    [style, setStyle] = useState("City"),
    [flat, flatten] = useState(false),
    [saved, save] = useState(demo ? ["1", "4"] : []),
    [filter, limit] = useState(initial),
    [draft, setDraft] = useState(initial),
    [dest, placesChange] = useState(original),
    [moving, move] = useState(null),
    [modal, show] = useState(""),
    [zone, zoning] = useState(false),
    [pair, pick] = useState([]),
    [ready, started] = useState(null),
    [fault, setFault] = useState(""),
    [group, setGroup] = useState([]);
  const active = dest.filter((d) => d.enabled);
  const { time, mode } = active[0] ?? dest[0];
  const patch = (i, delta) =>
    placesChange((old) =>
      old.map((d, k) => (k === i ? { ...d, ...delta } : d)),
    );
  const changeAll = (delta) =>
    placesChange((old) => old.map((d) => ({ ...d, ...delta })));
  const resetTrips = () => placesChange(original);
  const hidden = dest.flatMap((d, i) => (d.enabled ? [] : [i]));
  const savedIds = homes.filter((h) => saved.includes(h.key)).map((h) => h.id);
  const host = useRef(),
    view = useRef(),
    dialog = useRef(),
    snapshot = useRef();
  const filtered = filterHomes(homes, filter),
    current = filtered.find((x) => x.key === selected) || filtered[0],
    chosen = current?.id ?? -1,
    index = filtered.indexOf(current);
  const activeCount = Object.keys(filter).filter(
    (k) => filter[k] !== initial[k],
  ).length;
  const {
    within: reachable,
    gained,
    lost,
    viable,
  } = scenario(filtered, original, dest);
  const markers = clusters(filtered, chosen);
  const preferenceCount = dest.filter(
    (d) => d.enabled && d.priority === "preferred",
  ).length;
  const areas =
    demo || !zone
      ? []
      : dest.flatMap((d, index) =>
          d.personal && d.enabled
            ? [
                {
                  ...d,
                  index,
                  required: d.priority !== "preferred",
                  contour: matchingArea(d),
                },
              ]
            : [],
        );
  const targets = dest.map((d) => destination(current, d));
  const lines = demo ? [] : projections(current, dest);
  const mapped = (d) => demo || (current?.placed && inCity(d.x, d.z));
  const regionSites = targets.filter(
    (d) =>
      d.enabled &&
      !d.personal &&
      Number.isFinite(d.x) &&
      Number.isFinite(d.z) &&
      d.key !== "work",
  );
  snapshot.current = {
    demo,
    rail,
    subway,
    lines,
    areas,
    night,
    chosen,
    dest: current ? targets.map((d) => (mapped(d) ? d : null)) : [],
    moving,
    zone: demo && zone,
    homes,
  };
  useEffect(() => {
    const launched =
      catalog?.key && catalog.homes.find((h) => h.key === catalog.key);
    show(launched && !launched.placed && !launched.regional ? "All homes" : "");
    move(null);
  }, [catalog]);
  const autoRegion = useRef(false);
  useEffect(() => {
    if (current?.regional && !current.placed && style === "City") {
      autoRegion.current = true;
      setStyle("Region");
    } else if (current?.placed && autoRegion.current) {
      autoRegion.current = false;
      setStyle("City");
    }
  }, [current]);
  function changeStyle(mode) {
    autoRegion.current = false;
    setStyle(mode);
  }
  const regional = style !== "City";
  // One anonymous history entry lets the system Back button dismiss the sheet.
  useEffect(() => {
    if (!__PRIVATE__) return;
    const back = () => show("");
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  useEffect(() => {
    if (!__PRIVATE__) return;
    if (modal && !history.state?.atlasSheet)
      history.pushState({ atlasSheet: true }, "");
    if (!modal && history.state?.atlasSheet) history.back();
  }, [modal]);
  function compare(ids) {
    pick([...new Set(ids)].slice(0, 3));
    show("Compare");
  }
  function open(name) {
    if (name === "Your places" && !demo) zoning(true);
    if (name === "Filters") setDraft(filter);
    if (name === "Compare") {
      pick(
        [...new Set([chosen, ...savedIds, ...homes.map((h) => h.id)])]
          .filter((i) => i >= 0)
          .slice(0, 3),
      );
    }
    show(name);
  }
  function jump(id) {
    select(homes[id].key);
    if (!filtered.find((h) => h.id === id)) {
      limit(initial);
    }
    show("");
    move(null);
    if (homes[id].placed)
      view.current?.go({ x: homes[id].x, z: homes[id].z, zoom: 1.26 });
  }
  function focusHome() {
    if (current?.regional && !current.placed) {
      autoRegion.current = true;
      setStyle("Region");
      return;
    }
    changeStyle("City");
    view.current?.reset(current);
    flatten(ready === false);
  }
  function reset() {
    if (!demo) return focusHome();
    changeStyle("City");
    view.current?.reset();
    flatten(ready === false);
  }
  function fitHomes() {
    show("");
    if (filtered.some((h) => h.regional && !h.placed)) {
      changeStyle("Region");
      return;
    }
    changeStyle("City");
    view.current?.fit(filtered);
    flatten(true);
  }
  function visit([name, x, z, zoom]) {
    return (
      <button
        className="jump"
        key={name}
        onClick={() => {
          show("");
          changeStyle("City");
          view.current?.go({
            x,
            z: zoom > 1 ? z - 210 : z,
            zoom: zoom ?? 1.5,
            tilt: ready ? 49 : 0,
            bearing: 18,
          });
          flatten(!ready);
        }}
      >
        <MapPin />
        {name}
        <ArrowUpRight />
      </button>
    );
  }
  function like(id) {
    save((old) =>
      old.includes(id) ? old.filter((i) => i !== id) : [...old, id],
    );
  }
  function toggle(i) {
    patch(i, { enabled: !dest[i].enabled });
  }
  function cycle(by) {
    select(filtered[(index + by + filtered.length) % filtered.length].key);
  }
  useEffect(() => {
    let disposed = false;
    import("./viewport.js")
      .then(({ makeView }) =>
        makeView(host.current, (kind, data) => {
          if (kind === "ready") {
            started(data);
            flatten(!data);
          }
          if (kind === "point") {
            const i = snapshot.current.moving;
            placesChange((old) =>
              old.map((d, k) =>
                i === k
                  ? {
                      ...d,
                      x: Math.round(data.x),
                      z: Math.round(data.z),
                      detail: "Custom point",
                      nearest: false,
                    }
                  : d,
              ),
            );
            move(null);
            patch(i, { enabled: true });
          }
        }),
      )
      .then((map) => {
        if (disposed) {
          map.cleanup();
          return;
        }
        view.current = map;
        map.update(snapshot.current);
      })
      .catch(() => {
        setFault("The map could not start. You can still browse all homes.");
      });
    return () => {
      disposed = true;
      view.current?.cleanup();
    };
  }, []);
  useLayoutEffect(() => {
    view.current?.update(snapshot.current);
  });
  useEffect(() => {
    if (modal) {
      dialog.current.showModal();
      dialog.current.scrollTop = 0;
      dialog.current.querySelector("button")?.focus();
    } else dialog.current.close();
  }, [modal]);
  useEffect(() => {
    const key = (e) => {
      if (e.key === "Escape") {
        move(null);
        return;
      }
      if (
        modal ||
        moving !== null ||
        !current ||
        e.target.matches("input,select")
      )
        return;
      if (e.key === "ArrowRight") cycle(1);
      if (e.key === "ArrowLeft") cycle(-1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  function Favorite({ h }) {
    const on = saved.includes(h.key);
    return (
      <Btn
        label={on ? "Remove from saved" : "Save home"}
        aria-pressed={on}
        cls="favorite"
        onClick={() => like(h.key)}
      >
        <Heart fill={on ? "currentColor" : "none"} />
      </Btn>
    );
  }
  function trips(h) {
    return (
      <div className="trips">
        {dest.map((d, i) => {
          const Icon = icons[i] ?? MapPin;
          return (
            <button
              key={i}
              style={{ "--tone": d.color }}
              aria-label={
                (hidden.includes(i) ? "Enable " : "Disable ") +
                d.name +
                " connection"
              }
              aria-pressed={!hidden.includes(i)}
              onClick={() => toggle(i)}
            >
              <span className="symbol">
                <Icon />
              </span>
              <span className="journey-place">
                <b title={targets[i].detail}>
                  {targets[i].detail && (d.key === "gym" || d.key === "beach")
                    ? targets[i].detail
                    : d.name}
                </b>
                <span className="distance">
                  {d.enabled
                    ? demo
                      ? km(h, destination(h, d))
                      : trip(h, d)?.place?.km != null
                        ? trip(h, d).place.km + " km · drive"
                        : lines.some((line) => line.key === d.key)
                          ? "Car path"
                          : trip(h, d)?.kind
                    : "Off"}
                </span>
              </span>
              <strong>{duration(trip(h, d))}</strong>
            </button>
          );
        })}
      </div>
    );
  }
  function fields(text, key, min, max, step, label) {
    return (
      <label className="slider">
        {text}
        <b>{label}</b>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={draft[key]}
          onChange={(e) => setDraft({ ...draft, [key]: +e.target.value })}
        />
      </label>
    );
  }
  const list =
    modal === "Saved"
      ? savedIds.map((i) => homes[i])
      : modal === "Within reach"
        ? preferenceCount
          ? reachable
          : [...gained, ...reachable.filter((h) => !gained.includes(h))]
        : modal === "Nearby homes"
          ? group
          : filtered.toSorted(
              (a, b) =>
                Number(b === current) - Number(a === current) ||
                Number(b.placed) - Number(a.placed),
            );
  const match = filterHomes(homes, draft);
  return (
    <div className={"atlas" + (night ? " night" : "")}>
      <header>
        <button
          className="brand"
          aria-label="Reset Barcelona view"
          onClick={reset}
        >
          <Logo />
          RentSwoop
        </button>
        <button
          aria-label="Barcelona landmarks"
          className="city"
          onClick={() => open("Barcelona")}
        >
          <MapPin />
          Barcelona
          <ChevronDown />
        </button>
        <nav>
          <button className="selected" onClick={reset}>
            <Map />
            Explore
          </button>
          {!demo && (
            <button aria-label="Catalog" onClick={() => open("Catalog")}>
              <Grid2x2 />
              Catalog
            </button>
          )}
          <button onClick={() => open("Saved")}>
            <Heart />
            Saved<span className="counter">{savedIds.length}</span>
          </button>
          <button disabled={!homes.length} onClick={() => open("Compare")}>
            <Columns2 />
            Compare
          </button>
        </nav>
        <div className="tools">
          <Btn
            label={night ? "Day mode" : "Night mode"}
            onClick={() => evening(!night)}
          >
            {night ? <Sun /> : <Moon />}
          </Btn>
          <button
            className="filters"
            aria-label="Filters"
            onClick={() => open("Filters")}
          >
            <SlidersHorizontal />
            <span>Filters</span>
            {activeCount > 0 && <b>{activeCount}</b>}
          </button>
        </div>
      </header>
      <main ref={host} className={moving !== null ? "moving" : ""}>
        <div className={"map" + (regional ? " has-regional" : "")}>
          <ModeSwitch
            mode={style}
            setMode={(mode) => {
              changeStyle(mode);
              if (mode === "City" && current?.placed) {
                view.current?.reset(current);
                flatten(ready === false);
              }
            }}
          />
          {regional && (
            <Metro
              key={style}
              mode={style}
              current={current}
              homes={filtered}
              lines={lines}
              sites={regionSites}
              choose={select}
              details={() => open("Home details")}
              cluster={(members) => {
                setGroup(members);
                open("Nearby homes");
              }}
            />
          )}
          <canvas aria-label="Greater Barcelona city model. Drag to pan, scroll or pinch to zoom, shift-drag to rotate." />
          <div className="haze" />
          {ready == null && (
            <div className="loader" role="status">
              {fault || "Building Greater Barcelona…"}
            </div>
          )}
          <svg className="arcs" width="100%" height="100%" aria-hidden="true">
            {!demo && (
              <>
                <NetworkLayers areas={areas} />
                <JourneyLayers home={current} lines={lines} />
              </>
            )}
            {demo && zone && hidden.length < 3 && (
              <g>
                <defs>
                  {dest.map((d, i) => (
                    <clipPath id={"ring" + i} key={i}>
                      <path className={"zone" + i} />
                    </clipPath>
                  ))}
                </defs>
                <rect width="100%" height="100%" fill="#132449" opacity=".19" />
                {dest.map((d, i) => (
                  <path
                    key={i}
                    className={"zone" + i}
                    display={d.enabled ? "inline" : "none"}
                    fill={d.color}
                    fillOpacity=".15"
                    stroke={d.color}
                    strokeWidth="2.8"
                    strokeDasharray="7 4"
                  />
                ))}
                <g clipPath={dest[0].enabled ? "url(#ring0)" : undefined}>
                  <g clipPath={dest[1].enabled ? "url(#ring1)" : undefined}>
                    <g clipPath={dest[2].enabled ? "url(#ring2)" : undefined}>
                      <rect
                        width="100%"
                        height="100%"
                        fill="#8affc5"
                        opacity=".50"
                      />
                    </g>
                  </g>
                </g>
              </g>
            )}
            {demo &&
              current &&
              dest.map((d, i) =>
                hidden.includes(i) ? null : (
                  <g key={i}>
                    <g opacity={zone ? 0 : 1}>
                      <path
                        className={"route" + i}
                        fill="none"
                        stroke={night ? "#102031" : "white"}
                        strokeOpacity=".87"
                        strokeWidth="6.5"
                      />
                      <path
                        className={"route" + i}
                        fill="none"
                        stroke={d.color}
                        strokeWidth="3.9"
                      />
                      <path
                        className={"route" + i + " flow"}
                        fill="none"
                        stroke="white"
                        strokeLinecap="round"
                        strokeDasharray="1 18"
                        strokeWidth="2"
                      />
                    </g>
                    <circle
                      className={"endpoint" + i}
                      r="5.5"
                      stroke="white"
                      strokeWidth="2.5"
                      fill={d.color}
                    />
                  </g>
                ),
              )}
          </svg>
          {labels.map(([name, x, z, level]) => (
            <div
              key={name}
              data-level={level}
              data-loc={x + "," + z}
              className="label district"
            >
              {name}
            </div>
          ))}
          {current?.placed && current.precision === "building" && (
            <div className="origin" />
          )}
          {markers.map((members) => {
            const h = members[0];
            return (
              <button
                key={h.id}
                data-id={h.id}
                aria-label={
                  members.length > 1
                    ? members.length + " nearby homes"
                    : h.name + " " + money(h)
                }
                aria-pressed={chosen === h.id}
                className={
                  "label marker" +
                  (h.precision === "area" ? " approx" : "") +
                  (chosen === h.id ? " active" : "") +
                  (zone && !reachable.includes(h) ? " outside" : "")
                }
                onClick={() => {
                  if (members.length > 1) {
                    setGroup(members);
                    open("Nearby homes");
                  } else if (chosen === h.id) open("Home details");
                  else select(h.key);
                }}
              >
                {chosen === h.id ? (
                  <House fill="white" strokeWidth={1.5} />
                ) : (
                  saved.includes(h.key) && (
                    <Heart className="miniheart" fill="currentColor" />
                  )
                )}
                {h.precision === "area" ? "Area · " : ""}
                {members.length > 1 ? members.length + " homes" : money(h)}
              </button>
            );
          })}
          {current &&
            targets.map((d, i) => {
              const Icon = icons[i] ?? MapPin;
              return hidden.includes(i) || !mapped(d) ? null : (
                <button
                  key={i}
                  style={{ "--tone": d.color }}
                  title={d.detail}
                  className={"label poi poi" + i}
                  onClick={() => open("Your places")}
                >
                  <span>
                    <Icon />
                  </span>
                  <div>
                    {d.key === "gym" || d.key === "beach" ? d.detail : d.name}
                    <b>{duration(trip(current, d))}</b>
                  </div>
                </button>
              );
            })}
          {areas.map(
            (a) =>
              a.contour && (
                <button
                  className={"label poi network" + a.index}
                  key={a.key}
                  style={{ "--tone": a.color }}
                  onClick={() => open("Your places")}
                >
                  <span>
                    <MapPin />
                  </span>
                  <div>
                    {a.name}
                    <b>
                      {a.mode} · {a.time} min
                    </b>
                  </div>
                </button>
              ),
          )}
          <div className={"zones" + (zone ? " expanded" : "")}>
            <button
              aria-pressed={zone}
              className="zonetoggle"
              onClick={() => {
                zoning(!zone);
                if (!zone) {
                  reset();
                }
              }}
            >
              <Radar />
              Travel zones{zone && <X />}
            </button>
            {zone && (
              <div className="zonepane">
                <div>
                  <strong>
                    {active.every((d) => d.time === time)
                      ? time + " min"
                      : "Mixed"}
                  </strong>
                  <span>
                    {demo
                      ? active.every((d) => d.mode === mode)
                        ? modes[mode]
                        : "Mixed"
                      : "File"}{" "}
                    · {active.length} active
                  </span>
                </div>
                <input
                  aria-label="Travel time limit"
                  type="range"
                  min={demo ? 10 : 1}
                  max={demo ? 40 : 180}
                  step="1"
                  value={time}
                  onChange={(e) => changeAll({ time: +e.target.value })}
                />
                <button
                  className="zonecount"
                  onClick={() => open("Within reach")}
                >
                  {reachable.length} of {filtered.length} homes in reach{" "}
                  <ChevronRight />
                </button>
                <small>
                  {demo
                    ? "Illustrative radii & arcs · no routing"
                    : lines.length
                      ? "Estimated drives · private ends omitted"
                      : "Imported evidence only"}
                </small>
                {areas.length > 0 && (
                  <small className="network-key">
                    {areas.filter((a) => a.contour).length}/{areas.length} areas
                    · solid required, dashed preferred. Green shows shared
                    required polygons. Catalog limits also apply.
                  </small>
                )}
                <div>
                  <button
                    className="zonecount"
                    onClick={() => open("Your places")}
                  >
                    Edit places
                  </button>
                  <button className="zonecount" onClick={resetTrips}>
                    Undo
                  </button>
                </div>
                {demo && (
                  <button
                    className="link"
                    onClick={() => changeAll({ time: 20, mode: 1 })}
                  >
                    Try 20 min by bike
                  </button>
                )}
              </div>
            )}
          </div>
          {demo && (
            <div className="modes" role="group" aria-label="Travel mode">
              {modes.map((m, i) => {
                const Icon = transport[i];
                return (
                  <button
                    key={m}
                    aria-label={m}
                    aria-pressed={dest.every((d) => d.mode === i)}
                    onClick={() => changeAll({ mode: i })}
                  >
                    <Icon />
                    <span>{m}</span>
                  </button>
                );
              })}
            </div>
          )}
          <div className="map-tools">
            <button
              className="icon tunnel-toggle"
              aria-pressed={subway}
              aria-label="Underground metro"
              title="Underground metro"
              onClick={() => showSubway(!subway)}
            >
              <TrainFront />
            </button>
            <Btn label="Face north" onClick={() => view.current?.north()}>
              <svg viewBox="0 0 26 26" className="north-arrow">
                <path fill="#f35f5a" d="M13 1 19 14 13 12 7 14Z" />
                <path fill="currentColor" d="M13 25 19 14 13 12 7 14Z" />
              </svg>
            </Btn>
            {ready && (
              <Btn
                label={flat ? "View in 3D" : "View in 2D"}
                onClick={() => {
                  view.current?.go({ tilt: flat ? 49 : 0 });
                  flatten(!flat);
                }}
              >
                {flat ? "3D" : "2D"}
              </Btn>
            )}
            <Btn label="Center selected home" onClick={focusHome}>
              <LocateFixed />
            </Btn>
            <div className="zoom">
              <Btn label="Zoom in" onClick={() => view.current?.zoom(1.33)}>
                <Plus />
              </Btn>
              <Btn label="Zoom out" onClick={() => view.current?.zoom(0.75)}>
                <Minus />
              </Btn>
            </div>
          </div>
          <button className="credit" onClick={() => open("About this map")}>
            <Info /> {demo ? "Demo · illustrative arcs" : "Private"} · ©
            OpenStreetMap
          </button>
          {moving !== null && (
            <div className="tip">
              Tap the map to move {dest[moving].name}
              <Btn label="Cancel" onClick={() => move(null)}>
                <X />
              </Btn>
            </div>
          )}
        </div>
        {current ? (
          <aside className="homecard">
            <div className="gallery">
              <Photo key={chosen} h={current} />
              <Fit home={current} />
              <Favorite h={current} />
            </div>
            <div className="body">
              <div className="headrow">
                <h1>
                  {money(current)}
                  <small> / month</small>
                </h1>
                <Btn
                  label="View home details"
                  onClick={() => open("Home details")}
                >
                  <ArrowUpRight />
                </Btn>
              </div>
              <button className="title" onClick={() => open("Home details")}>
                {current.name} <i /> {current.area ?? "No area"}
                {current.placed
                  ? ""
                  : current.regional
                    ? " · Region"
                    : " · Unplaced"}
              </button>
              <Specs h={current} />
              {!demo && catalog.signal?.(current)}
              <div className="trips-head">
                <h2>Your places · {reach(current, dest).status}</h2>
                <button className="link" onClick={() => open("Your places")}>
                  <PenLine />
                  Edit
                </button>
              </div>
              {trips(current)}
              <button
                className="cta details"
                onClick={() => open("Home details")}
              >
                View details <ArrowRight />
              </button>
            </div>
            <div className="foot">
              <button className="gridlink" onClick={() => open("All homes")}>
                <Grid2x2 />
                {filtered.length} {filtered.length === 1 ? "home" : "homes"}
              </button>
              <Btn
                label="Previous home"
                disabled={filtered.length < 2}
                onClick={() => cycle(-1)}
              >
                <ChevronLeft />
              </Btn>
              <span aria-live="polite">
                {index + 1} / {filtered.length}
              </span>
              <Btn
                label="Next home"
                disabled={filtered.length < 2}
                onClick={() => cycle(1)}
              >
                <ChevronRight />
              </Btn>
            </div>
          </aside>
        ) : (
          <aside className="empty">
            <h2>{homes.length ? "No homes match" : "Empty catalog"}</h2>
            {!demo && (
              <button className="link" onClick={() => open("Catalog")}>
                Open catalog
              </button>
            )}
            <p>Try a longer trip or a higher budget.</p>
            <button
              className="cta"
              onClick={() => {
                limit(initial);
                resetTrips();

                zoning(false);
                reset();
              }}
            >
              Reset search
            </button>
          </aside>
        )}
      </main>
      <dialog
        ref={dialog}
        aria-label={modal}
        onCancel={() => show("")}
        onClick={(e) => {
          if (e.target === dialog.current) show("");
        }}
        className={modal === "Compare" ? "compare" : ""}
      >
        <div className="sheet" key={modal}>
          <div className="sheet-head">
            <h2>{modal}</h2>
            <Btn label="Close" onClick={() => show("")}>
              <X />
            </Btn>
          </div>
          {modal === "Catalog" && controls}
          {modal === "Catalog" &&
            !demo &&
            catalog.changes?.((home) => {
              limit(initial);
              select(home.key);
              open("Home details");
            })}
          {modal === "Barcelona" && (
            <>
              {filtered.some((h) => h.placed || h.regional) && (
                <button className="cta" onClick={fitHomes}>
                  <Maximize /> Fit visible homes
                </button>
              )}
              <h3>Greater Barcelona</h3>
              {visit(["Barcelona center", -190, 360, 1])}
              {cities.map(visit)}
              <h3>Landmarks</h3>
              {landmarks.map(visit)}
            </>
          )}
          {modal === "Filters" && (
            <>
              {fields(
                "Max monthly cost",
                "rent",
                0,
                Math.max(
                  3000,
                  ...homes.map((h) => Math.ceil(h.price / 50) * 50),
                ),
                50,
                draft.rent ? money({ price: draft.rent }) : "Any",
              )}
              {fields(
                "Bedrooms",
                "beds",
                0,
                5,
                1,
                draft.beds ? draft.beds + "+" : "Any",
              )}
              <p>
                Prices marked + are minimums. Unknown charges could take a home
                over budget.
              </p>
              <div className="actions">
                <button className="link" onClick={() => setDraft(initial)}>
                  Reset
                </button>
                <button
                  className="cta"
                  onClick={() => {
                    limit(draft);
                    show("");
                    reset();
                  }}
                >
                  Show {match.length} {match.length === 1 ? "home" : "homes"}
                </button>
              </div>
            </>
          )}
          {modal === "Your places" && (
            <>
              <p>
                {demo
                  ? "Each home uses its nearest listed beach and gym. Circles follow the selected home. Move a marker to use one destination for all homes. Arcs and radii are illustrative."
                  : "Private trips use imported evidence. Gym is preferred by default. Switch to Required to filter by the upper travel estimate."}{" "}
                A disabled place does not constrain results. Changes stay in
                this tab.
              </p>
              {dest.map((d, i) => {
                if (d.personal) return null;
                const Icon = icons[i] ?? MapPin;
                return (
                  <div className="place" key={i} style={{ "--tone": d.color }}>
                    <span className="symbol">
                      <Icon />
                    </span>
                    <div>
                      <b>{d.name}</b>
                      <small>
                        {targets[i].detail ?? "From catalog"} ·{" "}
                        {d.enabled ? "On" : "Off"}
                      </small>
                      <select
                        aria-label={d.name + " mode"}
                        value={d.mode}
                        onChange={(e) => patch(i, { mode: +e.target.value })}
                      >
                        {!demo && <option value="-1">Imported</option>}
                        {modes.map((m, k) => (
                          <option key={m} value={k}>
                            {m}
                          </option>
                        ))}
                      </select>
                      {!demo && (
                        <Priority d={d} onChange={(delta) => patch(i, delta)} />
                      )}
                      <label>
                        {d.time} min
                        <input
                          type="range"
                          min={demo ? 5 : 1}
                          max={demo ? 90 : 180}
                          value={d.time}
                          aria-label={d.name + " maximum minutes"}
                          onChange={(e) => patch(i, { time: +e.target.value })}
                        />
                      </label>
                    </div>
                    {demo && (
                      <Btn
                        label={"Move " + d.name}
                        onClick={() => {
                          show("");
                          move(i);
                        }}
                      >
                        <Move />
                      </Btn>
                    )}
                    <Btn label={"Toggle " + d.name} onClick={() => toggle(i)}>
                      {hidden.includes(i) ? <EyeOff /> : <Eye />}
                    </Btn>
                  </div>
                );
              })}
              {!demo && <Personal dest={dest} change={placesChange} />}
              <div className="actions">
                <button
                  className="link"
                  onClick={() => {
                    resetTrips();
                  }}
                >
                  Reset places
                </button>
                <button className="cta" onClick={() => open("Within reach")}>
                  {reachable.length} in reach
                </button>
              </div>
            </>
          )}
          {modal === "Within reach" && (
            <>
              <p>
                {demo
                  ? "Baseline · 15 min by bike to all three places."
                  : "Baseline · 15 min to work and beach, using imported evidence."}{" "}
                Upper estimates must fit. Travel alone cannot clear a hold or
                approve a visit.
              </p>
              <h3 aria-live="polite">
                {gained.length} gained · {lost.length} lost · {viable.length}{" "}
                new to pursue or visit
              </h3>
              {lost.map((h) => (
                <p key={h.key}>
                  Lost · {h.name} · {limiter(h, dest)}
                </p>
              ))}
              <div className="actions">
                <button className="link" onClick={resetTrips}>
                  Undo changes
                </button>
                {gained.length > 0 && (
                  <button
                    className="cta"
                    onClick={() =>
                      compare(
                        [
                          reachable.find((h) => !gained.includes(h))?.id,
                          ...gained.map((h) => h.id),
                        ]
                          .filter((id) => id != null)
                          .slice(0, 2),
                      )
                    }
                  >
                    Compare two
                  </button>
                )}
              </div>
              <button className="zonecount" onClick={() => open("All homes")}>
                See all journey limits
              </button>
            </>
          )}
          {modal === "All homes" && (
            <p>
              {["within", "borderline", "outside", "unknown"]
                .map(
                  (status) =>
                    list.filter((h) => reach(h, dest).status === status)
                      .length +
                    " " +
                    status,
                )
                .join(" · ")}{" "}
              · {list.filter((h) => !h.placed && !h.regional).length} unplaced
            </p>
          )}
          {(modal === "Nearby homes" ||
            modal === "All homes" ||
            modal === "Saved" ||
            modal === "Within reach") && (
            <>
              {list.length === 0 && (
                <p>
                  {modal === "Within reach"
                    ? "Try a longer time limit or a different travel mode."
                    : "Use the heart on a home to save it here."}
                </p>
              )}
              {list.map((h) => (
                <div
                  className="listitem"
                  key={h.id}
                  aria-current={h === current}
                >
                  <button onClick={() => jump(h.id)}>
                    <Photo h={h} />
                    <div>
                      <b>
                        {gained.includes(h) ? "New · " : ""}
                        {h.name}
                      </b>
                      <small>
                        {h.placed || h.regional ? h.precision : "Unplaced"} ·{" "}
                        {h.tier} · {limiter(h, dest)}
                      </small>
                      <small>
                        {h.area} · {money(h)}{" "}
                        {preferenceCount > 0 && (
                          <>
                            {" "}
                            · {preferenceScore(h, dest)}/{preferenceCount}{" "}
                            preferred
                          </>
                        )}
                        {filtered.includes(h) ? "" : " · Outside filters"}
                      </small>
                    </div>
                  </button>
                  <Favorite h={h} />
                </div>
              ))}
              {list.some((h) => !filtered.includes(h)) && (
                <p>Opening a home outside the current filters resets them.</p>
              )}
            </>
          )}
          {modal === "Home details" && current && (
            <>
              <Photo cls="hero" h={current} />
              <div className="headrow">
                <h2>{current.name}</h2>
                <Favorite h={current} />
              </div>
              <p>
                {current.area ?? "Area unknown"} · {current.fit}% fit ·{" "}
                {money(current)} / month
              </p>
              <Specs h={current} />
              <div className="note">
                <b>Next check</b>
                {current.next.replaceAll("_", " ")}
                <Evidence h={current} />
                {current.floor && (
                  <small>Monthly total is a lower bound.</small>
                )}
              </div>
              {!demo && (
                <>
                  <JourneyDetails h={current} places={dest} />
                  <Insights h={current} />
                  {catalog.timeline?.(current)}
                </>
              )}
              <h3>Limiting journey · {limiter(current, dest)}</h3>
              {trips(current)}
              {demo ? (
                <p>
                  {targets[1].detail} · {km(current, targets[1])} straight line.{" "}
                  {targets[2].detail} · {km(current, targets[2])} straight line.{" "}
                  Fictional home. Times are rough estimates. Availability is
                  unknown.
                </p>
              ) : (
                dest.map((d, i) => (
                  <p key={d.key}>
                    {d.name}
                    {targets[i]?.detail ? " · " + targets[i].detail : ""}
                    {d.personal ? " · " + d.mode : ""} ·{" "}
                    {d.enabled ? (d.priority ?? "required") : "off"} ·{" "}
                    {trip(current, d)?.kind ?? "unknown"} ·{" "}
                    {age(trip(current, d)?.at)}
                  </p>
                ))
              )}
              <button className="zonecount" onClick={() => open("Your places")}>
                Edit places
              </button>
              <button className="cta" onClick={() => open("Compare")}>
                Compare with other homes <Columns2 />
              </button>
            </>
          )}
          {modal === "Compare" && (
            <>
              <p>Compare up to three homes · upper travel times</p>
              <div className="comparegrid">
                {pair.map((id, j) => {
                  const h = homes[id];
                  return (
                    <section key={j}>
                      <select
                        value={id}
                        aria-label={"Home " + (j + 1)}
                        onChange={(e) => {
                          const n = +e.target.value;
                          pick(
                            pair.map((p, k) =>
                              j === k ? n : p === n ? id : p,
                            ),
                          );
                        }}
                      >
                        {homes.map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.name}
                          </option>
                        ))}
                      </select>
                      <Photo h={h} />
                      {!demo && (
                        <>
                          <JourneyDetails h={h} places={dest} compact />
                          <Insights h={h} />
                        </>
                      )}
                      <Evidence h={h} />
                      <b>{money(h)}</b>
                      <small>{h.area}</small>
                      <span>
                        {h.beds ?? "?"} bed · {h.size ?? "?"} m²
                      </span>
                      <span>{h.fit}% fit</span>
                      {dest.map((d, i) => {
                        const Icon = icons[i] ?? MapPin;
                        const t = trip(h, d),
                          best =
                            d.enabled &&
                            !d.personal &&
                            t &&
                            t.high ===
                              Math.min(
                                ...pair.map(
                                  (n) => trip(homes[n], d)?.high ?? Infinity,
                                ),
                              );
                        return (
                          <span key={i} className={best ? "best" : ""}>
                            <Icon aria-label={d.name} />
                            <em>{d.name}</em> {duration(t)}
                            {best ? " ✓" : ""}
                            {destination(h, d).detail && (
                              <small>{destination(h, d).detail}</small>
                            )}
                          </span>
                        );
                      })}
                      <p>
                        {limiter(h, dest)} · {h.next.replaceAll("_", " ")}
                      </p>
                      <button className="cta" onClick={() => jump(id)}>
                        View <ArrowUpRight />
                      </button>
                    </section>
                  );
                })}
              </div>
              <p>
                ✓ marks the fastest known trip. + means the final cost is
                unknown. Opening a home outside the filters resets them.
              </p>
            </>
          )}
          {modal === "Compare" && demo && (
            <a href="/docs/setup/">Read the self-hosting guide →</a>
          )}
          {modal === "About this map" && (
            <>
              <p>
                {demo ? (
                  <>
                    Barcelona in miniature. Homes, destinations, prices and Fit
                    are illustrative. No live catalog is connected. Selections
                    stay in this tab.
                  </>
                ) : (
                  <>
                    Private catalog. Areas are approximate. Trips use imported
                    evidence only.
                  </>
                )}
              </p>
              {demo && (
                <p>
                  Distances are straight-line. The arcs connect places, not
                  streets. Time estimates use a 1.25 detour factor at 4.6, 14.2
                  or 22 km/h, plus 2 minutes for bike parking or 6 for driving.
                </p>
              )}
              <p>
                Drag or pinch to explore. Shift-drag or right-drag to turn the
                city. Open Barcelona to jump to a town or landmark, or to fit
                the homes matching your filters. The target button returns to
                your selected home. Buildings are simplified and landmarks
                exaggerated.
              </p>
              <p>
                Gyms, beaches, regional boundaries and Metro data ©
                OpenStreetMap contributors. Club membership or fees may apply.
                Check current access. Track depth is illustrative. Lines show
                geography only.
              </p>
              {!demo && (
                <p>
                  Local address matching uses{" "}
                  <a
                    href="https://opendata-ajuntament.barcelona.cat/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open Data BCN
                  </a>
                  . A matched address still needs confirmation.
                </p>
              )}
              <p>
                Map data via{" "}
                <a
                  href="https://download.geofabrik.de/europe/spain/cataluna.html"
                  target="_blank"
                  rel="noreferrer"
                >
                  Geofabrik
                </a>
                . ©{" "}
                <a
                  href="https://www.openstreetmap.org/copyright"
                  target="_blank"
                  rel="noreferrer"
                >
                  OpenStreetMap contributors
                </a>{" "}
                (ODbL). Interiors via Unsplash.
              </p>
              <a href="./credits.txt" target="_blank" rel="noreferrer">
                Sources and licenses
              </a>
            </>
          )}
        </div>
      </dialog>
    </div>
  );
}
function limiter(h, dest) {
  const { status, d, t } = reach(h, dest);
  return d
    ? status +
        " · " +
        d.name +
        " " +
        duration(t) +
        (t?.kind === "network" ? "" : " / " + d.time)
    : "No active limits";
}
const root = createRoot(document.getElementById("root"));
if (__PRIVATE__)
  void import("./private.jsx").then(({ default: Viewer }) =>
    root.render(
      <Viewer
        App={App}
        districts={[...districts, ["CIUTAT VELLA", -1300, 1230]]}
      />,
    ),
  );
else root.render(<App />);
