import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { URL, fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { scanProperties } from "../src/notion-schema.ts";
import { defaultPolicy } from "@rentswoop/housing";

const properties = Object.fromEntries(
  Object.entries({ ...scanProperties, "My rating": "number" }).map(
    ([name, type]) => [name, { type }],
  ),
);
const day = "2026-03-15";
const mock = `
Date.now=()=>Date.parse("2026-03-16T00:00:00Z");
let calls=0;
globalThis.fetch=async (url,opts)=>{
 const resource="https://api.notion.com/v1/data_sources/private-id";
 calls++;
 if(process.env.MODE==="offline")throw Error("unexpected request");
 if(calls===1 && url===resource && opts.method==="GET" && opts.redirect==="error"){
  if(process.env.MODE==="expired")return Response.json({message:"private-error"},{status:401});
  return Response.json({properties:${JSON.stringify(properties)}});
 }
 if(!url.startsWith(resource+"/query?") || opts.method!=="POST")throw Error("unexpected action");
 const body=JSON.parse(opts.body);
 if(body.page_size!==50 ||body.filter.date.on_or_after!=="${day}" || body.start_cursor!==(calls===2?undefined:"private-cursor"))throw Error("query mismatch");
 if(process.env.MODE==="empty")return Response.json({results:[],next_cursor:null});
 if(process.env.MODE==="failed"&&calls===3)throw Error("private-error");
 const row={id:"private-id",properties:{
 Apartment:{title:[{plain_text:"private-name"}]},"Listing ID":{rich_text:[{plain_text:"private-id"}]},
 URL:{url:"https://example.com/private"},Stage:{select:{name:"New"}},Check:{select:{name:"Verified"}},
 "First seen":{date:{start:"${day}"}},Rent:{number:calls===2?1300:1500},Score:{number:88},"Office car":{number:25},"Beach transit":{number:12}
 }};
 return Response.json({results:[row],next_cursor:calls===2||process.env.MODE==="truncated"?"private-cursor":null});
};`;

function run(mode: string, start = day) {
  const cwd = mkdtempSync(join(tmpdir(), "preview-"));
  try {
    writeFileSync(
      join(cwd, "wrangler.live.json"),
      JSON.stringify({
        vars: {
          NOTION_SOURCE: "private-id",
          RATING_PROPERTY: "My rating",
          SEARCH_POLICY: { ...defaultPolicy, budget: 1400 },
        },
      }),
    );
    const args = mode === "offline" ? [] : ["--notion", "--start", start];
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "data:text/javascript," + encodeURIComponent(mock),
        fileURLToPath(new URL("../scripts/preview.ts", import.meta.url)),
        ...args,
      ],
      {
        cwd,
        encoding: "utf8",
        env: {
          MODE: mode,
          XDG_CONFIG_HOME: cwd,
          RENTSWOOP_NOTION: "private-token",
          RENTSWOOP_SAVE_NOTION: "1",
        },
      },
    );
    expect(result.stdout + result.stderr).not.toContain("private");
    expect(readdirSync(cwd)).toEqual(["wrangler.live.json"]);
    return result;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test("preview defaults to offline synthetic rows without using local policy or credentials", () => {
  const result = run("offline");
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("Eligible candidates: 2");
});
test("read-only preview uses the active policy, UTC cutoff and both pages", () => {
  const result = run("live");
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("Rows evaluated: 2");
  expect(result.stdout).toContain("Eligible candidates: 1");
  expect(result.stdout).toContain("Candidates with partial costs: 1");
  expect(result.stdout).toContain("over_budget 1");
  expect(result.stdout).not.toContain("TRUNCATED");
});
test("empty, truncated, invalid start and failed queries are distinct", () => {
  const empty = run("empty");
  expect(empty.status).toBe(0);
  expect(empty.stdout).toContain("Eligible candidates: 0");
  expect(run("truncated").stdout).toContain("TRUNCATED");
  expect(run("live", "2026-02-31").stderr).toContain("Usage");
  const expired = run("expired");
  expect(expired.status).toBe(1);
  expect(expired.stderr).toContain("HTTP 401");
  const failed = run("failed");
  expect(failed.status).toBe(1);
  expect(failed.stdout).toBe("");
});
