import React, { useEffect, useRef, useState } from "react";
import { parseAtlas } from "@rentswoop/housing/atlas";
import { projectHome } from "./model.mjs";

export default function Viewer({ App, districts }) {
  const [catalog, set] = useState(null);
  const [message, status] = useState("");
  const file = useRef();
  const generation = useRef(0);
  function fail() {
    status(
      "Unable to open this catalog. Check the Atlas v1 file or reopen your secure link.",
    );
  }
  function receive(snapshot, key) {
    const data = parseAtlas(snapshot);
    if (key != null && !data.homes.some((h) => h.key === key))
      throw Error("Unavailable");
    set({
      ...data,
      key,
      homes: data.homes.map((h, i) => projectHome(h, i, districts)),
    });
    status("");
  }
  async function load(source) {
    const id = ++generation.current;
    status("Opening catalog…");
    try {
      const contents = await source();
      if (id !== generation.current) return;
      receive(JSON.parse(contents));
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
    });
  }
  useEffect(() => {
    const clear = () => {
      generation.current++;
      set(null);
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
            receive(e.detail.snapshot, e.detail.key);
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
    <App catalog={catalog} controls={controls} />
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
