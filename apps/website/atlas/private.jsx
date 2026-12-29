import { enrich } from "./enrichment.mjs";
import React, { useEffect, useRef, useState } from "react";
import { parseAtlas } from "@rentswoop/housing/atlas";
import { projectHome } from "./model.mjs";
import { emptyHistory, observe } from "./history.mjs";
import { Timeline, Signal, Changes, Journal } from "./timeline.jsx";

export default function Viewer({ App, districts }) {
  const [catalog, set] = useState(null);
  const [log, update] = useState(emptyHistory);
  const [message, status] = useState("");
  const file = useRef();
  const generation = useRef(0);
  function fail() {
    status(
      "Unable to open this catalog. Check the Atlas v1 file or reopen your secure link.",
    );
  }
  function receive(snapshot, key, extras) {
    const data = parseAtlas(snapshot);
    if (key != null && !data.homes.some((h) => h.key === key))
      throw Error("Unavailable");
    set({
      ...data,
      key,
      homes: data.homes.map((h, i) => ({
        ...enrich(projectHome(h, i, districts), extras?.[h.key]?.enrichment),
        photo:
          extras?.[h.key]?.photo && !key ? "/api/atlas/photo/" + h.key : null,
        insights: extras?.[h.key]?.insights,
      })),
      timeline: (home) => <Timeline home={home} />,
      signal: (home) => <Signal home={home} />,
      changes: (open) => <Changes open={open} />,
    });
    update((previous) => observe(previous, data));
    status("");
  }
  async function load(source, authenticated = false) {
    const id = ++generation.current;
    status("Opening catalog…");
    try {
      const contents = await source();
      if (id !== generation.current) return;
      const body = JSON.parse(contents);
      if (authenticated && body?.snapshot)
        receive(body.snapshot, undefined, body.extras);
      else receive(body);
    } catch {
      if (id === generation.current) fail();
    }
  }
  const remote = new URLSearchParams(location.search).get("private") === "1";
  function refresh() {
    void load(async () => {
      const response = await fetch("/api/atlas", {
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
      });
      if (!response.ok) throw Error();
      return response.text();
    }, true);
  }
  useEffect(() => {
    const clear = () => {
      generation.current++;
      set(null);
      update(emptyHistory());
      status("");
    };
    window.addEventListener("pagehide", clear);
    if (new URLSearchParams(location.hash.slice(1)).has("tgWebAppData")) {
      status("Checking Telegram launch…");
      const script = document.createElement("script");
      script.src = "/atlas-launch.js";
      script.onerror = fail;
      window.addEventListener("atlas-error", fail, { once: true });
      window.addEventListener(
        "atlas-ready",
        (e) => {
          try {
            if (!e.detail.key) throw Error();
            receive(e.detail.snapshot, e.detail.key, e.detail.extras);
          } catch {
            fail();
          }
        },
        { once: true },
      );
      document.head.append(script);
    } else if (remote) {
      refresh();
    }
    return () => window.removeEventListener("pagehide", clear);
  }, []);
  const controls = (
    <>
      <input
        hidden
        ref={file}
        type="file"
        accept=".json,application/json"
        onChange={(e) => {
          const selected = e.target.files[0];
          e.target.value = "";
          if (selected)
            void load(() => {
              if (selected.size > 4194304) throw Error();
              return selected.text();
            });
        }}
      />
      <button className="cta" onClick={() => file.current.click()}>
        Open local snapshot
      </button>
      <p>
        This file can reveal private locations and costs. Keep it outside the
        web root. It stays in this tab, with no uploads or browser storage.
      </p>
      {catalog && (
        <>
          <p>
            {catalog.coverage} catalog ·{" "}
            {new Date(catalog.asOf).toLocaleString()}
          </p>
          <button
            className="link"
            onClick={() => {
              generation.current++;
              if (history.state?.atlasSheet) history.back();
              set(null);
              update(emptyHistory());
              status("");
            }}
          >
            Clear private catalog
          </button>
        </>
      )}
      <p role="status">{message}</p>
      {remote && (
        <button className="link" onClick={refresh}>
          {catalog ? "Refresh catalog" : "Retry"}
        </button>
      )}
    </>
  );
  return catalog ? (
    <Journal.Provider value={{ catalog, log, update }}>
      <App catalog={catalog} controls={controls} />
    </Journal.Provider>
  ) : (
    <div
      className={
        matchMedia("(prefers-color-scheme: dark)").matches
          ? "atlas night"
          : "atlas"
      }
    >
      <section className="import">
        <h1>RentSwoop Atlas</h1>
        <p>Private viewer · JSON up to 4 MiB</p>
        {controls}
      </section>
    </div>
  );
}
