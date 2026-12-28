import { fillLocations } from "./location-fill.ts";
import { pathToFileURL } from "node:url";
import { listingOrigin } from "@rentswoop/housing/location";
import { apartments } from "../src/scan-query.ts";
import { notion, type Env } from "../src/transport.ts";
import { credentialStore } from "./credentials.ts";

type Source = Pick<Env, "NOTION" | "NOTION_SOURCE" | "SEARCH_POLICY">;
export async function inspectSchema(e: Source) {
  const { properties } = await notion<{
    properties: Record<string, { type: string }>;
  }>(e, "data_sources/" + e.NOTION_SOURCE, undefined, "GET");
  if (
    !properties ||
    typeof properties !== "object" ||
    Array.isArray(properties)
  )
    throw Error("Missing schema");
  const check = (name: string) =>
    !Object.hasOwn(properties, name)
      ? "missing"
      : properties[name]?.type === "rich_text"
        ? "ok"
        : "wrong_type";
  return {
    housing: check("Housing facts"),
    location: check("Location evidence"),
  };
}
export async function auditLocations(e: Source, now: number, upgrade = false) {
  const path = "data_sources/" + e.NOTION_SOURCE;
  let schema = await inspectSchema(e);
  if (upgrade) {
    if (Object.values(schema).includes("wrong_type"))
      throw Error("Resolve existing property type");
    const missing = Object.entries(schema)
      .filter(([, state]) => state === "missing")
      .map(([key]) =>
        key === "housing" ? "Housing facts" : "Location evidence",
      );
    if (missing.length) {
      await notion(
        e,
        path,
        {
          properties: Object.fromEntries(
            missing.map((k) => [k, { rich_text: {} }]),
          ),
        },
        "PATCH",
      );
      schema = await inspectSchema(e);
      if (Object.values(schema).some((s) => s !== "ok"))
        throw Error("Upgrade unconfirmed");
    }
  }
  const rows = await apartments(e, false, false, "optional");
  const counts: Record<string, number> = {};
  for (const row of rows) {
    const { reason } = listingOrigin(row, now);
    counts[reason] = (counts[reason] ?? 0) + 1;
  }
  return { schema, active: rows.length, counts };
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  void runLocation();
}
async function runLocation() {
  try {
    const [mode, ...extra] = process.argv.slice(2);
    if (
      extra.length ||
      !["--audit", "--upgrade", "--plan-fill", "--fill-empty"].includes(mode)
    )
      throw Error();
    const { liveProfile } = await import("./assistant.ts");
    const e = {
      ...liveProfile(),
      NOTION:
        process.env.RENTSWOOP_NOTION?.trim().replace(/^Bearer\s+/i, "") ||
        credentialStore().load("notion").trim(),
    };
    if (!e.NOTION) throw Error();
    if (mode === "--plan-fill" || mode === "--fill-empty") {
      const schema = await inspectSchema(e);
      if (schema.housing !== "ok" || schema.location !== "ok") throw Error();
      console.log(
        JSON.stringify(
          await fillLocations(e, Date.now(), mode === "--fill-empty"),
        ),
      );
      return;
    }
    console.log(
      JSON.stringify(await auditLocations(e, Date.now(), mode === "--upgrade")),
    );
  } catch {
    console.error(
      "Location audit incomplete. Check source, schema and permissions in docs/product/location.md. Recheck the read-only plan before retrying any write.",
    );
    process.exitCode = 1;
  }
}
