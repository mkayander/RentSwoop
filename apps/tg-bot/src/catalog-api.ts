import {
  catalogPath,
  execute,
  Rejected,
  roles,
  type Role,
  type Target,
  type Command,
  type CatalogStore,
  type Item,
  type Edit,
} from "../lib/catalog-api.ts";
import { catalogCall, type Grant } from "./catalog-client.ts";
import { compact, keyOf, type Catalog, type SourcePage } from "./catalog.ts";
import { isScanProperty } from "./notion-schema.ts";
import { bounded, TooLarge } from "./bounded.ts";

type Credentials = {
  actor: string;
  role: Role;
  digest: string;
  expires: number;
  revoked?: boolean;
};
type Config = Target & {
  origin: string;
  ratingProperty: string;
  grants: Credentials[];
  shadowOnly?: boolean;
};
type Bindings = { CATALOG_DB: D1Database; CATALOG_TRIAL?: string };
const inventory = {
  discovery: "intake",
  mail: "intake",
  recovery: "intake",
  photo: "photo",
  housing: "housing",
  analysis: "analysis",
  enrichment: "enrichment",
  reviewer: "review",
  operator: "operator",
} as const;
const safeId = (value: unknown) =>
  typeof value === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
function configuration(raw: string): Config {
  const cfg: Config = JSON.parse(raw);
  if (
    ![cfg.installation, cfg.workspace, cfg.household].every(safeId) ||
    !Number.isSafeInteger(cfg.epoch) ||
    cfg.epoch < 1 ||
    typeof cfg.ratingProperty !== "string" ||
    !cfg.ratingProperty.trim() ||
    isScanProperty(cfg.ratingProperty) ||
    [
      "Notes",
      "__proto__",
      "constructor",
      "prototype",
      "Built",
      "Checked",
    ].includes(cfg.ratingProperty) ||
    (cfg.shadowOnly !== undefined && typeof cfg.shadowOnly !== "boolean") ||
    !Array.isArray(cfg.grants) ||
    cfg.grants.length > 32 ||
    new Set(cfg.grants.map((g) => g.actor)).size !== cfg.grants.length ||
    new Set(cfg.grants.map((g) => g.digest)).size !== cfg.grants.length ||
    cfg.grants.some(
      (g) =>
        (cfg.shadowOnly && !["housing", "analysis"].includes(g.role)) ||
        !safeId(g.actor) ||
        typeof g.role !== "string" ||
        !Object.hasOwn(roles, g.role) ||
        typeof g.digest !== "string" ||
        !/^[a-f0-9]{64}$/.test(g.digest) ||
        !Number.isSafeInteger(g.expires),
    )
  )
    throw new Rejected(503);
  return cfg;
}
async function authenticate(req: Request, cfg: Config) {
  const token = /^Bearer (rsc1_[a-f0-9]{64})$/.exec(
    req.headers.get("authorization") ?? "",
  )?.[1];
  if (!token) throw new Rejected(401);
  const encoder = new TextEncoder();
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", encoder.encode(token)),
  );
  const matches = cfg.grants.filter((g) =>
    crypto.subtle.timingSafeEqual(
      digest,
      Uint8Array.from(g.digest.match(/../g)!, (x) => parseInt(x, 16)),
    ),
  );
  const client = matches[0];
  if (
    !client ||
    (client.revoked !== undefined && client.revoked !== false) ||
    client.expires <= Date.now()
  )
    throw new Rejected(401);
  return client;
}
function intake(input: Extract<Edit, { op: "intake" }>): SourcePage {
  const s = input.source;
  return {
    id: input.page,
    url: "",
    created_time: s.created,
    last_edited_time: s.edited,
    properties: {
      "Listing ID": { rich_text: [{ plain_text: input.listing }] },
      Apartment: { title: [{ plain_text: s.title }] },
      URL: { url: s.url },
      "First seen": {
        date: s.firstSeen === null ? null : { start: s.firstSeen },
      },
      Rent: { number: s.rent },
      Fees: { number: s.fees },
      Parking: { number: s.parking },
      Beds: { number: s.beds },
      Useful: { number: s.useful },
    },
  };
}
function item(
  {
    row,
    home,
    version,
    owner,
  }: { row: SourcePage; home: string; version: number; owner?: string | null },
  queue: boolean,
): Item {
  const fields: Item["fields"] = {};
  for (const [name, value] of Object.entries(row.properties)) {
    if (
      queue &&
      ![
        "Batch",
        "Request",
        "Apartment",
        "State",
        "Result",
        "Listing ID",
      ].includes(name)
    )
      continue;
    const scalar =
      value.number ??
      value.url ??
      value.select?.name ??
      value.date?.start ??
      (value.rich_text ?? value.title)?.map((x) => x.plain_text).join("") ??
      null;
    if (
      scalar !== null &&
      typeof scalar !== "string" &&
      typeof scalar !== "number"
    )
      throw new Rejected(409);
    fields[name] = scalar;
  }
  return {
    page: compact(row.id),
    listing: keyOf(row),
    home,
    version,
    created: row.created_time,
    edited: row.last_edited_time,
    inactive: !!(row.archived || row.in_trash),
    fields,
    owner,
  };
}
function storage(
  c: Catalog,
  cfg: Config,
  { actor, role }: Credentials,
): CatalogStore {
  const grant: Grant = {
    workspace: c.workspace,
    actor: "api:" + role + ":" + actor,
    inventory: inventory[role],
    operations: new Set(roles[role]),
    ratingProperty: cfg.ratingProperty,
  };
  const target = { workspace: c.workspace, epoch: c.epoch };
  const call = (cmd: Parameters<typeof catalogCall>[3]) =>
    catalogCall(
      c,
      async () => grant,
      "",
      cmd,
      cfg.shadowOnly ? "shadow" : "d1",
    );
  return {
    async page({ op, after, exact }) {
      const result = await call({ ...target, op, after, exact });
      if (typeof result === "number") throw new Rejected(503);
      return {
        ...result,
        items: result.items.map((x) => item(x, op === "queue")),
      };
    },
    async apply(edit) {
      const command =
        edit.op === "intake" ? { ...edit, source: intake(edit) } : edit;
      const result = await call({ ...target, ...command });
      if (typeof result !== "number") throw new Rejected(503);
      return result;
    },
    async receipt(replay) {
      return c.db
        .prepare(
          "SELECT page,version,replay FROM catalog_events JOIN catalog_control USING(workspace,epoch) WHERE workspace=? AND epoch=? AND mode='d1' AND actor=? AND replay=?",
        )
        .bind(c.workspace, c.epoch, grant.actor, replay)
        .first<{ page: string; version: number; replay: string }>();
    },
  };
}

const headers = { "Cache-Control": "no-store" };
const fail = (status: number) => new Response(null, { status, headers });
// Separate entry point. Never fall back to the bot or journal bindings.
export default {
  async fetch(req: Request, env: Bindings) {
    try {
      if (!env.CATALOG_TRIAL || !env.CATALOG_DB) return fail(404);
      const cfg = configuration(env.CATALOG_TRIAL);
      if (
        req.method !== "POST" ||
        new URL(req.url).protocol !== "https:" ||
        req.url !== cfg.origin + catalogPath ||
        req.headers.get("content-type") !== "application/json"
      )
        return fail(404);
      const client = await authenticate(req, cfg);
      if (Number(req.headers.get("content-length")) > 65536) return fail(413);
      const input: { target: Target; command: Command } = JSON.parse(
        await bounded(req),
      );
      const target = input?.target;
      if (
        !target ||
        target.installation !== cfg.installation ||
        target.household !== cfg.household ||
        target.workspace !== cfg.workspace
      )
        return fail(403);
      if (target.epoch !== cfg.epoch) return fail(409);
      if (!input.command || typeof input.command.op !== "string")
        return fail(400);
      const c = {
        db: env.CATALOG_DB,
        workspace: cfg.workspace,
        epoch: cfg.epoch,
      };
      const mode = cfg.shadowOnly ? "shadow" : "d1";
      if ((req.headers.get("x-catalog-mode") ?? "d1") !== mode)
        return fail(409);
      const ready = await c.db
        .prepare(
          `SELECT 1 FROM catalog_control WHERE workspace=? AND epoch=? AND mode=?
 AND NOT EXISTS(SELECT 1 FROM catalog_control WHERE workspace<>?)
 AND (SELECT count(*) FROM catalog_versions)=1 AND EXISTS(SELECT 1 FROM catalog_versions WHERE version=1)
 AND (SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('catalog_listings','catalog_events','catalog_reviews','catalog_cursor'))=4
 AND EXISTS(SELECT 1 FROM sqlite_master WHERE type='index' AND name='catalog_watermark')`,
        )
        .bind(c.workspace, c.epoch, mode, c.workspace)
        .first();
      if (!ready) return fail(409);
      const result = await execute(
        storage(c, cfg, client),
        client.role,
        input.command,
      );
      if (
        (client.role === "operator" || client.role === "analysis") &&
        input.command.op === "capabilities"
      )
        return Response.json(
          { ...result, ratingProperty: cfg.ratingProperty },
          { headers },
        );
      return Response.json(result, { headers });
    } catch (error) {
      if (error instanceof Rejected) return fail(error.status);
      if (error instanceof TooLarge) return fail(413);
      if (error instanceof SyntaxError) return fail(400);
      if (
        error instanceof Error &&
        /^(Invalid|Conflict|Stale|Fenced|Claimed|Replay|Photo|Unconfirmed|Recovery|Unsettled|Catalog mismatch)/.test(
          error.message,
        )
      )
        return fail(409);
      return fail(503);
    }
  },
};
