import { AtlasExtras } from "./atlas-extras.ts";
import { randomBytes } from "node:crypto";
import { writeFileSync, realpathSync } from "node:fs";
import { isAbsolute, dirname, sep } from "node:path";
import { URL, pathToFileURL, fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { defaultPolicy, type Apartment } from "@rentswoop/housing";
import { rank } from "@rentswoop/housing/ranking";
import { projectAtlas } from "@rentswoop/housing/atlas";
import { readAnalysis, analysisClient } from "./catalog-analysis.ts";
import { liveProfile } from "./assistant.ts";
import { credentialStore } from "./credentials.ts";
import { apartments } from "../src/scan-query.ts";
import { loadEvidence } from "../src/evidence.ts";
import { atlasIdentity } from "../src/atlas-link.ts";
import { atlasServer, encode, mac } from "./atlas-server.ts";

export function fixtures(now: number): Apartment[] {
  return [
    "building",
    "neighborhood",
    "unknown",
    "conflict",
    "incomplete",
    "expired",
  ].map((kind, i) => {
    const page = (i + 1).toString().repeat(32),
      listing = "demo:" + i;
    const observed = new Date(
      now - (i === 5 ? 31 : 0) * 86400000,
    ).toISOString();
    const location = {
      version: 1,
      page,
      listing,
      source: "operator",
      confirmed: true,
      observed,
      conflict: i === 3,
      name: "Eixample",
      precision: i === 1 ? kind : "building",
      point: i === 1 ? undefined : { latitude: 41.39, longitude: 2.16 },
    };
    return {
      id: page,
      url: "https://example.test/" + i,
      properties: {
        Apartment: { title: [{ plain_text: kind }] },
        URL: { url: "https://example.test/" + i },
        "Listing ID": { rich_text: [{ plain_text: listing }] },
        "Location evidence": {
          rich_text: [{ plain_text: i === 2 ? "" : JSON.stringify(location) }],
        },
        Stage: { select: { name: "New" } },
        "First seen": { date: { start: new Date(now).toISOString() } },
        Check: { select: { name: "Verified" } },
        Rent: { number: 800 + i * 50 },
        Fees: { number: i === 4 ? null : 30 },
        Garage: { select: { name: "Included" } },
        Beds: { number: 3 },
        Useful: { number: 80 },
        "Office transit": { number: 15 },
        "Beach transit": { number: 10 },
      },
    };
  });
}
// A running listener must never follow a profile change into another
// household with its old browser credentials or Telegram launch secret.
export function atlasSource(secret: string) {
  const identity = (profile: ReturnType<typeof liveProfile>) =>
    mac(
      secret,
      JSON.stringify([
        profile,
        process.env.VERIFICATION_SOURCE,
        process.env.RENTSWOOP_CATALOG_ORIGIN,
        process.env.RENTSWOOP_INSTALLATION,
        process.env.RENTSWOOP_HOUSEHOLD,
        process.env.RENTSWOOP_ANALYSIS_TOKEN,
        process.env.RENTSWOOP_NOTION,
      ]),
    );
  const pinned = identity(liveProfile(true));
  let stopped = false;
  function check() {
    if (stopped) throw Error("Atlas source changed");
    stopped = true;
    const profile = liveProfile(true);
    if (identity(profile) !== pinned) throw Error("Atlas source changed");
    stopped = false;
    return profile;
  }
  async function authorizePhoto() {
    const profile = check();
    if (profile.CATALOG_SELECTION)
      await analysisClient(
        profile.CATALOG_SELECTION,
        profile.RATING_PROPERTY,
        1,
      );
    check();
  }
  return { check, authorizePhoto };
}
export async function snapshot(
  live: boolean,
  secret: string,
  now = Date.now(),
  extras?: AtlasExtras,
  sourceGuard?: ReturnType<typeof atlasSource>,
) {
  if (secret.length < 32) throw Error("Missing Atlas key");
  const profile = live
    ? (sourceGuard?.check() ?? liveProfile(true))
    : undefined;
  const analysis = profile?.CATALOG_SELECTION
    ? await readAnalysis(
        profile.CATALOG_SELECTION,
        profile.RATING_PROPERTY,
        now,
      )
    : undefined;
  const source =
    profile && !analysis
      ? {
          ...profile,
          VERIFICATION_SOURCE:
            process.env.VERIFICATION_SOURCE || profile.VERIFICATION_SOURCE,
          NOTION:
            process.env.RENTSWOOP_NOTION?.trim().replace(/^Bearer\s+/i, "") ||
            credentialStore().load("notion").trim(),
        }
      : undefined;
  if (source && !source.NOTION) throw Error("Missing token");
  const rows = analysis
    ? analysis.rows
    : source
      ? await apartments(source, false, true, "optional")
      : fixtures(now);
  const evidence = analysis
    ? analysis.evidence
    : source
      ? await loadEvidence(source, rows, now)
      : undefined;
  const ranked = rank(
    rows,
    { ...defaultPolicy, ...profile?.SEARCH_POLICY },
    now,
    profile?.RATING_PROPERTY || "Rating",
    evidence?.reviews,
  );
  const inventory = new Map<string, Apartment>();
  const data = projectAtlas(
    ranked,
    now,
    !evidence || (evidence.status === "ok" && !evidence.invalid),
    (x) => {
      const key = mac(secret, atlasIdentity(x.row.id, x.id)).slice(0, 32);
      if (extras) inventory.set(key, x.row);
      return key;
    },
    (x) => evidence?.status === "ok" && evidence.held(x.row),
  );
  sourceGuard?.check();
  extras?.prepare(data, inventory, now, rows);
  return data;
}
export function save(path: string, json: string) {
  if (!isAbsolute(path)) throw Error("Use an absolute path");
  const root =
    realpathSync(fileURLToPath(new URL("../../../", import.meta.url))) + sep;
  if ((realpathSync(dirname(path)) + sep).startsWith(root))
    throw Error("Choose a private directory outside the checkout");
  writeFileSync(path, json, { mode: 0o600, flag: "wx" });
}
async function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { live: { type: "boolean" }, out: { type: "string" } },
  });
  const live = !!values.live;
  const e = process.env;
  const secret = e.ATLAS_KEY || (live ? "" : randomBytes(32).toString("hex"));
  if (secret.length < 32 || positionals.length !== 1) throw Error();
  const photos = live && e.ATLAS_PHOTOS === "on";
  const extras =
    positionals[0] === "serve" && (photos || e.ATLAS_INSIGHTS)
      ? new AtlasExtras(photos, e.ATLAS_INSIGHTS)
      : undefined;
  const source = live ? atlasSource(secret) : undefined;
  const load = () => snapshot(live, secret, Date.now(), extras, source);
  if (positionals[0] === "export" && values.out) {
    save(values.out, encode(await load()));
    console.log("Atlas export saved.");
    return;
  }
  if (positionals[0] !== "serve" || values.out) throw Error();
  const server = atlasServer(
    {
      extras,
      source,
      origin: e.ATLAS_ORIGIN || "http://127.0.0.1:4180",
      user: e.ATLAS_USER ?? "",
      password: e.ATLAS_PASSWORD ?? "",
      telegram: e.ATLAS_TOKEN
        ? { token: e.ATLAS_TOKEN, owner: e.ATLAS_OWNER ?? "", secret }
        : undefined,
    },
    load,
  );
  server.on("error", () => {
    console.error("Atlas listener unavailable.");
    process.exitCode = 1;
  });
  server.listen(4180, "127.0.0.1", () =>
    console.log(
      live ? "Private Atlas listening." : "Synthetic Atlas listening.",
    ),
  );
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run().catch(() => {
    console.error(
      "Atlas failed. Check credentials, source and output path. See docs/product/atlas.md.",
    );
    process.exitCode = 1;
  });
