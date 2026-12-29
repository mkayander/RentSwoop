import { spawnSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { URL, fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { setTimeout as wait } from "node:timers/promises";
import type { Apartment } from "@rentswoop/housing";
import {
  binding,
  compact,
  day,
  field,
  rental,
  rentalColumn as column,
  type Place,
  type StoredRental,
  type Rides,
} from "@rentswoop/housing/enrichment";
import { gyms, beaches as bundledBeaches } from "@rentswoop/housing/sites";
import { listingOrigin } from "@rentswoop/housing/location";
import { costEvidence, garageRange } from "@rentswoop/housing/cost-evidence";
import { apartments } from "../src/scan-query.ts";
import { notion } from "../src/transport.ts";
import { loadEvidence } from "../src/evidence.ts";
import { enrichmentSession } from "./catalog-enrichment.ts";
import { readAnalysis } from "./catalog-analysis.ts";
import { liveProfile } from "./assistant.ts";
import { credentialStore } from "./credentials.ts";
import { placeInputs } from "./place-input.ts";
import { loadGeocoder, type Geocoder } from "./geocoder.ts";
import { primaryIdentity } from "./primary-page.ts";

type Row = Apartment & { parent?: { data_source_id?: string } };
type Source = {
  NOTION: string;
  NOTION_SOURCE: string;
  VERIFICATION_SOURCE?: string;
};
type Schema = { properties: Record<string, { type: string }> };
const root = join(homedir(), ".config", "rentswoop");
const geo = join(root, "geo");
const listing = (r: Apartment) => field(r, "Listing ID").trim();
const first = (r: Apartment) => r.properties["First seen"]?.date?.start ?? "";

export function resolvePlace(
  row: Apartment,
  g: Geocoder,
  now: number,
): Place | undefined {
  if (
    !["missing_evidence", "missing_schema"].includes(
      listingOrigin(row, now).reason,
    )
  )
    return;
  const inputs = placeInputs(row, undefined, g);
  for (const x of inputs) {
    const point =
      x.kind === "area"
        ? g.area(x.name, x.precision, x.city)
        : ((x.kind === "address"
            ? g.exact(x.street, x.number, x.city)
            : null) ?? g.street(x.street, x.city));
    if (!point) continue;
    const { latitude, longitude, radius, source, name } = point;
    // Reject a street or door that is clearly outside a separately mapped locality.
    if (
      x.kind !== "area" &&
      inputs.some((candidate) => {
        if (candidate.kind !== "area") return false;
        const zone = g.area(
          candidate.name,
          candidate.precision,
          candidate.city,
        );
        return (
          zone &&
          Math.hypot(
            (zone.latitude - latitude) * 111400,
            (zone.longitude - longitude) * 84500,
          ) >
            zone.radius + radius + 200
        );
      })
    )
      return;
    return {
      latitude,
      longitude,
      radius,
      source,
      name,
      input: x.source,
      precision:
        point.precision === "area"
          ? x.kind === "area"
            ? x.precision
            : "neighborhood"
          : point.precision,
    };
  }
}
export function officeDestination(
  key: Buffer,
  point: { longitude: number; latitude: number },
  name = "Configured office",
) {
  const ref = createHmac("sha256", key)
    .update(JSON.stringify(["office", point.longitude, point.latitude]))
    .digest("hex")
    .slice(0, 32);
  return { name, source: "Private office profile", ref };
}
function drive(places: Place[], g: Geocoder, key: Buffer) {
  const brief = join(root, "brief.md");
  const match =
    existsSync(brief) &&
    readFileSync(brief, "utf8").match(/office at (.+?) (\d+) and the nearest/i);
  const address = process.env.RENTSWOOP_OFFICE;
  const office = address
    ? g.exact(address)
    : match
      ? g.exact(match[1], match[2])
      : null;
  if ((address || match) && !office) throw Error("office");
  const coordinates = ({
    longitude,
    latitude,
  }: {
    longitude: number;
    latitude: number;
  }) => [longitude, latitude];
  const beaches = bundledBeaches.map(coordinates);
  const work = office
    ? officeDestination(
        key,
        office,
        process.env.RENTSWOOP_OFFICE_LABEL?.trim() || undefined,
      )
    : undefined;
  const origins = places.map((p) => ({
    lat: p.latitude,
    lon: p.longitude,
    radius: p.radius,
  }));
  const child = spawnSync(
    join(geo, "road-env/bin/python"),
    [fileURLToPath(new URL("./roads.py", import.meta.url))],
    {
      input: JSON.stringify({
        office: office ? coordinates(office) : null,
        beaches,
        gyms: gyms.map(coordinates),
        nearest: true,
        compare: true,
        origins,
      }),
      encoding: "utf8",
      timeout: 180000,
      maxBuffer: 16000000,
      env: { HOME: homedir(), PATH: "/usr/bin:/bin" },
    },
  );
  if (child.status !== 0) throw Error("roads");
  const rides = JSON.parse(child.stdout);
  if (!Array.isArray(rides) || rides.length !== places.length)
    throw Error("roads");
  return rides.map(
    ({
      nearest,
      nearestGym,
      different,
      ...pair
    }: Rides & {
      nearest: { index: number; km: number };
      nearestGym: { index: number; km: number };

      different?: boolean;
    }) => {
      return {
        pair,
        office: work,
        beach: { id: bundledBeaches[nearest.index].id, km: nearest.km },
        gym: { id: gyms[nearestGym.index].id, km: nearestGym.km },
        different,
      };
    },
  );
}

function seal(key: Buffer, data: StoredRental) {
  const tag = createHmac("sha256", key)
    .update(JSON.stringify(data))
    .digest("hex");
  return JSON.stringify({ ...data, tag });
}
export function update(
  row: Apartment,
  now: number,
  place: Place,
  rides: Rides,
  key: Buffer,
  beach?: StoredRental["beach"],
  gym?: StoredRental["gym"],
  office?: StoredRental["office"],
) {
  const old = field(row, column);
  const data: StoredRental = {
    version: 1,
    page: compact(row.id),
    listing: listing(row),
    rent: row.properties.Rent?.number ?? 0,
    first: first(row),
    binding: binding(row),
    at: now,
    place,
    rides,
    beach,
    gym,
    office,
  };
  if (old) {
    try {
      const { tag, ...prior } = JSON.parse(old);
      if (
        !tag ||
        prior.page !== data.page ||
        prior.listing !== data.listing ||
        seal(key, prior) !== old
      )
        return;
      if (
        now - prior.at < 6 * day &&
        rental(row, now) &&
        JSON.stringify({ ...prior, at: now }) === JSON.stringify(data)
      )
        return;
    } catch {
      return;
    }
  }
  const next = seal(key, data);
  if (
    !rental(
      {
        ...row,
        properties: {
          ...row.properties,
          [column]: { rich_text: [{ plain_text: next }] },
        },
      },
      now,
    )
  )
    throw Error("validation");
  return next;
}
type Change = {
  row: Row;
  text?: string;
  costs: { Parking?: number; Fees?: number };
};
function fingerprint(row: Row) {
  const p = row.properties;
  return JSON.stringify([
    binding(row),
    listing(row),
    field(row, column),
    first(row),
    p.Stage?.select?.name,
    p.Check?.select?.name,
    p.Rent?.number,
    p.Fees?.number,
    p.Parking?.number,
    p.Garage?.select?.name,
  ]);
}
export async function publish(
  e: Source,
  { row, text, costs }: Change,
  delay = 360,
) {
  const page = compact(row.id);
  const path = "pages/" + page;
  const read = async () => {
    await wait(delay);
    const fresh = await notion<Row>(e, path, undefined, "GET");
    if (
      compact(fresh.id) !== page ||
      compact(fresh.parent?.data_source_id ?? "") !==
        compact(e.NOTION_SOURCE) ||
      fresh.archived ||
      fresh.in_trash ||
      listing(fresh) !== listing(row)
    )
      throw Error("identity");
    return fresh;
  };
  const fresh = await read();
  if (
    fingerprint(fresh) !== fingerprint(row) ||
    !Array.isArray(fresh.properties[column]?.rich_text)
  )
    return false;
  const properties: Record<string, unknown> = {};
  if (text)
    properties[column] = {
      rich_text: text
        .match(/.{1,1800}/gu)
        ?.map((content) => ({ type: "text", text: { content } })),
    };
  for (const [k, v] of Object.entries(costs)) {
    if (fresh.properties[k]?.number !== null) return false;
    properties[k] = { number: v };
  }
  await wait(delay);
  await notion(e, path, { properties }, "PATCH");
  const after = await read();
  if (
    (text && field(after, column) !== text) ||
    Object.entries(costs).some(([k, v]) => after.properties[k]?.number !== v)
  )
    throw Error("readback");
  return true;
}

export async function runEnrichment(args = process.argv.slice(2)) {
  const { values } = parseArgs({
    args,
    options: {
      live: { type: "boolean" },
      apply: { type: "boolean" },
      upgrade: { type: "boolean" },
      "prepare-d1": { type: "string" },
      "check-d1": { type: "boolean" },
      page: { type: "string" },
    },
  });
  if (
    !values.live ||
    (values.apply && values.upgrade) ||
    (values["check-d1"] && (!values["prepare-d1"] || values.apply))
  )
    throw Error("usage");
  const profile = liveProfile(true);
  const file = values["prepare-d1"];
  if (
    (file !== undefined || values.page !== undefined) &&
    (!profile.CATALOG_SELECTION ||
      !file ||
      values.upgrade ||
      (values.apply || values["check-d1"]
        ? values.page !== undefined
        : !values.page || !/^[a-f0-9]{32}$/.test(values.page)))
  )
    throw Error("usage");
  if (profile.CATALOG_SELECTION) {
    if (values.upgrade || (values.apply && !file))
      throw Error("D1 preview only");
    const now = Date.now();
    const session = file
      ? enrichmentSession(profile.CATALOG_SELECTION, file)
      : undefined;
    if ((values.apply || values["check-d1"]) && session) {
      if (process.stdin.isTTY) throw Error("approval");
      return session.apply(
        readFileSync(0, "utf8").trim(),
        Date.now(),
        values["check-d1"],
      );
    }
    const { rows, evidence, items, watermark } = await readAnalysis(
      profile.CATALOG_SELECTION,
      profile.RATING_PROPERTY,
      now,
    );
    const planned: Change[] = [];
    const stats = await plan(rows, evidence, now, false, undefined, {
      page: values.page,
      stage: session ? (change) => planned.push(change) : undefined,
    });
    let approval;
    if (session) {
      const before = items.find((r) => r.page === values.page);
      const change = planned[0];
      if (
        !before ||
        planned.length !== 1 ||
        change.row.id !== before.page ||
        listing(change.row) !== before.listing
      )
        throw Error("no eligible change");
      approval = await session.prepare(
        before,
        {
          op: "enrich",
          costs: change.costs,
          text: change.text ?? null,
          watermark,
        },
        now,
      );
    }
    return {
      ...stats,
      approval,
      source: "d1",
      writeEnabled: false,
    };
  }
  const e = {
    ...profile,
    NOTION:
      process.env.RENTSWOOP_NOTION?.trim().replace(/^Bearer\s+/i, "") ||
      credentialStore().load("notion").trim(),
  };
  if (!e.NOTION) throw Error("access");
  const path = "data_sources/" + e.NOTION_SOURCE;
  const schema = () => notion<Schema>(e, path, undefined, "GET");
  const before = await schema();
  const installed = before.properties[column];
  if (
    (installed && installed.type !== "rich_text") ||
    (!installed && values.apply)
  )
    throw Error("schema");
  const rows = await apartments(e, true, true, "optional");
  if (
    installed &&
    rows.some((r) => !Array.isArray(r.properties[column]?.rich_text))
  )
    throw Error("projection");
  const now = Date.now();
  if (values.upgrade || values.apply) {
    const dir = join(root, "backups");
    mkdirSync(dir, { mode: 0o700, recursive: true });
    if (values.upgrade) backup({ before, rows }, now);
  }
  if (values.upgrade) {
    if (!installed)
      await notion(
        e,
        path,
        { properties: { [column]: { rich_text: {} } } },
        "PATCH",
      );
    if ((await schema()).properties[column]?.type !== "rich_text")
      throw Error("schema");
    return { mode: "upgrade", active: rows.length, created: !installed };
  }
  const evidence = await loadEvidence(e, rows, now);
  if (evidence.status !== "ok") throw Error("reviews");
  return plan(rows, evidence, now, !!installed, values.apply ? e : undefined);
}

async function plan(
  rows: Apartment[],
  evidence: Extract<Awaited<ReturnType<typeof loadEvidence>>, { status: "ok" }>,
  now: number,
  installed: boolean,
  writer?: Source,
  trial?: { page?: string; stage?: (c: Change) => void },
) {
  const keyFile = join(root, "enrich.key");
  const key = existsSync(keyFile) ? readFileSync(keyFile) : randomBytes(32);
  if (key.length !== 32) throw Error("key");
  if ((writer || trial?.stage) && !existsSync(keyFile))
    writeFileSync(keyFile, key, { mode: 0o600, flag: "wx" });
  const g = await loadGeocoder();
  const seen = new Set<string>(),
    dupes = new Set<string>();
  for (const row of rows)
    for (const id of [listing(row), compact(row.id)]) {
      if (seen.has(id)) dupes.add(id);
      seen.add(id);
    }
  const changes = new Map<Row, Change>();
  const located = new Map<Row, Place>();
  const metrics = {
    active: rows.length,
    held: 0,
    protectedLocation: 0,
    noSafeInput: 0,
    unmatched: 0,
    addedLocations: 0,
    upgradedToBuilding: 0,
    building: 0,
    street: 0,
    neighborhood: 0,
    district: 0,
    office: 0,
    beach: 0,
    workPaths: 0,
    beachPaths: 0,
    gym: 0,
    gymPaths: 0,
    fees: 0,
    parking: 0,
    unknownFees: 0,
    unknownParking: 0,
    current: 0,
    verified: 0,
    changed: 0,
  };
  for (const row of rows) {
    if (trial?.page && trial.page !== row.id) continue;
    const p = row.properties;
    if (
      trial &&
      (evidence.busy.has(row.id) ||
        evidence.providerStops.has(row.id) ||
        ["Blocked", "Conflict"].includes(p.Check?.select?.name ?? ""))
    ) {
      metrics.held++;
      continue;
    }
    if (p.Fees?.number == null) metrics.unknownFees++;
    if (p.Parking?.number == null) metrics.unknownParking++;
    const previous = rental(row, now);
    if (previous) metrics.current++;
    const age = now - Date.parse(first(row));
    if (
      !/^[a-f0-9]{32}$/.test(compact(row.id)) ||
      dupes.has(listing(row)) ||
      dupes.has(compact(row.id)) ||
      primaryIdentity(p.URL?.url ?? "") !== listing(row) ||
      !Number.isFinite(age) ||
      age < 0 ||
      age > 30 * day ||
      evidence.held(row) ||
      !p.Rent?.number
    ) {
      metrics.held++;
      continue;
    }
    const place = resolvePlace(row, g, now);
    if (place) {
      located.set(row, place);
      metrics[place.precision]++;
      if (!previous) metrics.addedLocations++;
      else if (
        place.precision === "building" &&
        previous.place.precision !== "building"
      )
        metrics.upgradedToBuilding++;
    } else if (
      !["missing_schema", "missing_evidence"].includes(
        listingOrigin(row, now).reason,
      )
    )
      metrics.protectedLocation++;
    else if (placeInputs(row, undefined, g).length) metrics.unmatched++;
    else metrics.noSafeInput++;
    if (p.Check?.select?.name === "Blocked") continue;
    const { patch: costs, state } = costEvidence(
      row,
      evidence.reviews.get(row.id),
      now,
    );
    if (state === "supported") {
      if (costs.Fees !== undefined) metrics.fees++;
      if (costs.Parking !== undefined) metrics.parking++;
      changes.set(row, { row, costs });
    }
  }
  const rides = located.size ? drive([...located.values()], g, key) : [];
  let i = 0;
  for (const [row, place] of located) {
    const { pair, beach, gym, office } = rides[i++];
    if (pair.gym) metrics.gym++;
    if (pair.gym?.path.length) metrics.gymPaths++;
    if (pair.office) metrics.office++;
    if (pair.beach) metrics.beach++;
    if (pair.office?.path.length) metrics.workPaths++;
    if (pair.beach?.path.length) metrics.beachPaths++;
    const text = update(row, now, place, pair, key, beach, gym, office);
    if (text)
      changes.set(row, { row, text, costs: changes.get(row)?.costs ?? {} });
  }
  if (trial?.stage) for (const change of changes.values()) trial.stage(change);
  if (writer && changes.size) {
    backup([...changes.keys()], now);
    for (const change of changes.values()) {
      if (await publish(writer, change)) metrics.verified++;
      else metrics.changed++;
    }
  }
  return {
    mode: writer ? "apply" : "preview",
    installed: !!installed,
    ...metrics,
    gymNames: new Set(rides.map((r) => r.gym.id)).size,
    beachNames: new Set(rides.map((r) => r.beach.id)).size,
    quickerAlternative: rides.filter((r) => r.different && r.pair.beach).length,
    planned: changes.size,
    garage: garageRange(rows, now),
  };
}
function backup(data: unknown, now: number) {
  const file = join(root, "backups", "enrich-" + now + ".json");
  const raw = JSON.stringify(data);
  writeFileSync(file, raw, { mode: 0o600, flag: "wx" });
  if (readFileSync(file, "utf8") !== raw) throw Error("backup");
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  runEnrichment()
    .then((result) => console.log(JSON.stringify(result)))
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : "";
      console.error(
        "Enrichment stopped",
        /^(usage|approval|expired|no eligible change|office|beaches|roads|identity|readback|validation|schema|access|projection|reviews|key|backup|HTTP \d{3})$/.test(
          message,
        )
          ? message
          : "check installation",
      );
      process.exitCode = 1;
    });
}
