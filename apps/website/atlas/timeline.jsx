import React, { createContext, useContext, useRef, useState } from "react";
import { History, ArrowUpRight, Download, Upload } from "lucide-react";
import { changes, decide, restoredHistory, parseHistory } from "./history.mjs";

export const Journal = createContext(null);
const money = new Intl.NumberFormat("en", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 0,
});
function label(event) {
  if (event.type === "total" || event.type === "rent")
    return (
      (event.type === "total" ? "Monthly" : "Rent") +
      " · " +
      money.format(event.from) +
      " → " +
      money.format(event.to)
    );
  return {
    eligible: "Newly eligible to pursue",
    new: "New to shortlist",
    visit: "Now ready for a visit",
    dismiss: "Dismissed",
    undo: "Decision cleared",
    pursue: "Pursuing",
  }[event.type];
}
function highlights(result) {
  return [
    ...(result.decision === "undo" ? [] : [label({ type: result.decision })]),
    ...result.recent.map(label),
  ];
}

export function Signal({ home }) {
  const { log, catalog } = useContext(Journal);
  const text = highlights(changes(log, home, catalog))[0];
  return text ? (
    <small style={{ color: "var(--link)", fontWeight: 650 }}>{text}</small>
  ) : null;
}
export function Timeline({ home }) {
  const { log, update, catalog } = useContext(Journal);
  const { decision, events } = changes(log, home, catalog);
  return (
    <section>
      <h3>Decision history</h3>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {["pursue", "dismiss", "undo"].map((item, i) => (
          <button
            type="button"
            key={item}
            aria-pressed={item === decision && item !== "undo"}
            disabled={item === "undo" && decision === item}
            style={{
              borderRadius: 12,
              padding: "11px 15px",
              background:
                decision === item && item !== "undo"
                  ? "var(--blue)"
                  : "var(--subtle)",
              color:
                decision === item && item !== "undo" ? "white" : "var(--ink)",
            }}
            onClick={() => update((old) => decide(old, home.key, item))}
          >
            {["Pursue", "Dismiss", "Clear"][i]}
          </button>
        ))}
      </div>
      <p>
        Local only. Save history in Catalog to keep your choices across
        sessions.
      </p>
      {events.length > 0 && (
        <details open>
          <summary style={{ cursor: "pointer", fontSize: 13 }}>
            Changes · {events.length}
          </summary>
          <div style={{ maxHeight: 175, overflowY: "auto", padding: "5px 0" }}>
            {events.map((event, i) => (
              <div
                key={i}
                style={{
                  padding: "8px 0",
                  fontSize: 13,
                  borderBottom: "1px solid var(--stroke)",
                }}
              >
                {label(event)}
                <small>{new Date(event.at).toLocaleString()}</small>
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
export function Changes({ open }) {
  const { log, update, catalog } = useContext(Journal);
  const file = useRef();
  const [message, set] = useState("");
  const items = catalog.homes
    .map((home) => ({ home, lines: highlights(changes(log, home, catalog)) }))
    .filter((row) => row.lines.length);
  const fresh =
    log.samples.at(-1)?.at === Date.parse(catalog.asOf) &&
    catalog.coverage === "complete";
  function save() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(log)], { type: "application/json" }),
    );
    a.download = "atlas-history.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  async function restore(file) {
    if (!file) return;
    try {
      if (file.size > 4194304) throw Error();
      const previous = parseHistory(await file.text());
      const restored = restoredHistory(previous, catalog);
      update((current) => (current === log ? restored : current));
      set("History restored.");
    } catch {
      set(
        "Choose a valid earlier history file with at least one matching home.",
      );
    }
  }
  return (
    <section>
      <h3>Decision history</h3>
      <p>
        {log.samples.length} complete snapshots · {log.actions.length} choices
        and corrections.{" "}
        {fresh
          ? "Compare the latest two for price and eligibility changes."
          : "Comparisons paused for older or incomplete catalogs."}
      </p>
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
        <button type="button" className="link" onClick={save}>
          <Download /> Save history
        </button>
        <button
          type="button"
          className="link"
          disabled={log.actions.length > 0 || log.samples.length > 1}
          onClick={() => file.current.click()}
        >
          <Upload /> Restore history
        </button>
      </div>
      <input
        hidden
        ref={file}
        type="file"
        accept=".json,application/json"
        onChange={(e) => {
          void restore(e.target.files[0]);
          e.target.value = "";
        }}
      />
      <p>
        Keep this file private. Restore it just after opening a catalog, before
        making choices.
      </p>
      <small role="status">{message}</small>
      {items.length > 0 && (
        <>
          <h3>Changed or decided · {items.length}</h3>
          {items.map(({ home, lines }) => (
            <button
              type="button"
              key={home.key}
              style={{
                textAlign: "left",
                width: "100%",
                padding: "12px 0",
                borderBottom: "1px solid var(--stroke)",
              }}
              onClick={() => open(home)}
            >
              <History />
              <span style={{ flex: 1 }}>
                {home.name}
                <small>{lines.join(" · ")}</small>
              </span>
              <ArrowUpRight />
            </button>
          ))}
        </>
      )}
    </section>
  );
}
