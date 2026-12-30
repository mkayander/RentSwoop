import { test, expect } from "vitest";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { URL } from "node:url";
import { example, hash, schemas } from "../scripts/installation.ts";

test("private host rechecks grants and plan, performs one approved action and resumes from readback", () => {
  const root = mkdtempSync(join(tmpdir(), "rs-agent-"));
  try {
    const cwd = join(root, "apps", "tg-bot"),
      dir = join(cwd, ".rentswoop");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(root, ".nvmrc"), process.versions.node);
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ packageManager: "pnpm@12.30.1" }),
    );
    const profile = {
      ...example,
      rights: true,
      mode: "base",
      mailFilter: "private-filter",
    };
    writeFileSync(join(dir, "profile.json"), JSON.stringify(profile), {
      mode: 0o600,
    });
    const script = `
 import {hostStep} from ${JSON.stringify(new URL("../scripts/install.ts", import.meta.url).href)};
 const profile="${hash(profile)}";
 let writes=0, granted=true, drift=false, calls=0;
 const source="b".repeat(32);
 const properties=Object.fromEntries(Object.entries(${JSON.stringify(schemas.inventory)}).map(([k,type])=>[k,{type}]));
 globalThis.fetch=async (url,options)=>{
   calls++;
   if(url.includes("/children?"))return Response.json({has_more:false, results:drift?[{type:"child_database"}]:[]});
   if(url.endsWith("/databases")&&options.method==="POST"){
     writes++; return Response.json({data_sources:[{id:source}]});
   }
   if(url.endsWith("/data_sources/"+source)&&writes)return Response.json({id:source,properties});
   throw Error("unavailable");
 };
 const host={profile,allowed:["inventory"],authorized:async(p,s)=>p===profile&&(s==="inspect"||granted),confirm:async r=>r.digest};
 const outcomes=[];
 outcomes.push(await hostStep({...host,profile:"f".repeat(64),authorized:async()=>true}));
 if(calls) throw Error("cross household");
 outcomes.push(await hostStep({...host,allowed:[]}));
 outcomes.push(await hostStep({...host,confirm:async()=>null}));
 outcomes.push(await hostStep({...host,confirm:async()=>"bogus"}));
 outcomes.push(await hostStep({...host,confirm:async r=>{granted=false;return r.digest}}));
 granted=true;
 outcomes.push(await hostStep({...host,confirm:async r=>{drift=true;return r.digest}}));
 drift=false;
 if(writes)throw Error("premature");
 outcomes.push(await hostStep(host));
 outcomes.push(await hostStep(host));
 console.log(JSON.stringify({outcomes,writes}));
 `;
    const r = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", script],
      {
        cwd,
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          npm_config_user_agent: "pnpm/12.30.1",
          CLOUDFLARE_ACCOUNT_ID: profile.account,
          RENTSWOOP_NOTION: "sentinel",
        },
      },
    );
    expect(r.status).toBe(0);
    for (const sensitive of [
      "sentinel",
      profile.mailFilter,
      profile.account,
      hash(profile),
    ])
      expect(r.stdout + r.stderr).not.toContain(sensitive);
    const result = JSON.parse(r.stdout);
    expect(
      result.outcomes.map((item: { status: string }) => item.status),
    ).toEqual([
      "reconcile",
      "manual",
      "declined",
      "blocked",
      "reconcile",
      "reconcile",
      "verified",
      "reconcile",
    ]);
    expect(result.writes).toBe(1);
    expect(
      JSON.parse(readFileSync(join(dir, "state.json"), "utf8")),
    ).toMatchObject({
      verified: ["inventory"],
      sources: { inventory: "b".repeat(32) },
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
