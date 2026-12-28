import type { Apartment } from "@rentswoop/housing";
import { listingOrigin } from "@rentswoop/housing/location";
import { notion, type Env } from "../src/transport.ts";
import { readPages } from "../src/scan-query.ts";
import { primaryIdentity, words } from "./primary-page.ts";

type Row = Apartment & { parent?: { data_source_id?: string } };
type Source = Pick<Env, "NOTION" | "NOTION_SOURCE">;
const districts = [
  "Ciutat Vella",
  "Eixample",
  "Sants-Montjuïc",
  "Les Corts",
  "Sarrià-Sant Gervasi",
  "Gràcia",
  "Horta-Guinardó",
  "Nou Barris",
  "Sant Andreu",
  "Sant Martí",
];
const neighborhoods = [
  "El Born",
  "Poblenou",
  "El Clot",
  "Barceloneta",
  "Gòtic",
  "Sant Antoni",
  "Fort Pienc",
  "Dreta de l’Eixample",
  "Vila de Gràcia",
  "Sagrada Família",
  "El Raval",
  "Sants",
  "La Sagrera",
  "Diagonal Mar",
];
const compact = (id: string) => id.replaceAll("-", "").toLowerCase();
const value = (row: Row, k: string) =>
  row.properties[k]?.rich_text?.map((t) => t.plain_text).join("") ?? "";
const listing = (row: Row) => value(row, "Listing ID").trim();
const column = "Location evidence";

function propose(row: Row, now: number) {
  const p = row.properties;
  if (
    row.archived ||
    row.in_trash ||
    !["New", "Review", "Shortlist"].includes(p.Stage?.select?.name ?? "") ||
    !["Verified", "Pending"].includes(p.Check?.select?.name ?? "")
  )
    return { reason: "inactive_or_held" };
  if (
    !Array.isArray(p.Notes?.rich_text) ||
    !Array.isArray(p["Housing facts"]?.rich_text) ||
    !Array.isArray(p[column]?.rich_text) ||
    p[column].rich_text.length ||
    value(row, "Housing facts").trim()
  )
    return { reason: "existing_or_missing_property" };
  const page = compact(row.id),
    id = listing(row),
    url = p.URL?.url ?? "";
  if (!/^[a-f0-9]{32}$/.test(page) || !id || primaryIdentity(url) !== id)
    return { reason: "identity" };
  const first = p["First seen"]?.date?.start ?? "";
  const at = Date.parse(first);
  if (
    !Number.isFinite(at) ||
    at > now ||
    now - at > 30 * 86400000 ||
    new Date(at).toISOString().slice(0, 10) !== first.slice(0, 10)
  )
    return { reason: "stale" };
  // Only the literal district slot before Barcelona capital is supported.
  // Neither a street slug nor a Fotocasa amenity segment is a locality.
  const slug = id.startsWith("habitaclia:")
    ? /^\/alquiler\/[a-z-]+\/(?:[a-z0-9-]+\/)?([a-z-]+)\/barcelona-capital\/[a-f0-9-]+\/d\/?$/.exec(
        new URL(url).pathname,
      )?.[1]
    : undefined;
  const district =
    slug && districts.find((d) => words(d).replaceAll(" ", "-") === slug);
  const notes = value(row, "Notes");
  const labels = notes
    .split(/\r?\n/)
    .filter((line) =>
      /^\s*(?:neighbou?rhood|barrio|barri|район|district|distrito|districte)\s*[:=]/iu.test(
        line,
      ),
    );
  const named =
    labels.length === 1 &&
    (id.startsWith("idealista:") ||
      id.startsWith("yaencontre:") ||
      (id.startsWith("fotocasa:") &&
        url.includes("/vivienda/barcelona-capital/")))
      ? /^\s*(?:neighbou?rhood|barrio|barri)\s*[:=]\s*([\p{L} ’'-]{2,64}),\s*Barcelona\s*$/iu.exec(
          labels[0],
        )?.[1]
      : undefined;
  const neighborhood =
    named && neighborhoods.find((name) => words(name) === words(named));
  if (
    (labels.length && (!neighborhood || district)) ||
    /(?:location|district|address|район|адрес)\s+(?:conflict|disputed|конфликт)/iu.test(
      notes,
    )
  )
    return { reason: "conflict_or_unsupported_label" };
  const name = district || neighborhood;
  if (!name) return { reason: "unsupported" };
  const record = {
    version: 1,
    page,
    listing: id,
    source: "listing",
    precision: district ? "district" : "neighborhood",
    name,
    observed: new Date(at).toISOString(),
    confirmed: false,
    conflict: false,
  };
  const text = JSON.stringify(record);
  const candidate = {
    ...row,
    properties: { ...p, [column]: { rich_text: [{ plain_text: text }] } },
  };
  if (listingOrigin(candidate, now).reason !== "approximate")
    return { reason: "unresolved" };
  return {
    reason: district ? "habitaclia_district" : "explicit_neighborhood",
    text,
  };
}

export async function fillLocations(e: Source, now: number, apply = false) {
  const fields = [
    "Listing ID",
    "URL",
    "First seen",
    "Stage",
    "Check",
    "Housing facts",
    column,
    "Notes",
  ];
  const query = fields
    .map((k) => "filter_properties=" + encodeURIComponent(k))
    .join("&");
  const rows = await readPages<Row>(
    e,
    "data_sources/" + e.NOTION_SOURCE + "/query?" + query,
    {
      filter: {
        or: ["New", "Review", "Shortlist"].map((equals) => ({
          property: "Stage",
          select: { equals },
        })),
      },
    },
    Error("Incomplete inventory"),
    e.NOTION_SOURCE,
  );
  const frequencies = new Map<string, number>();
  for (const row of rows)
    for (const key of [compact(row.id), listing(row)])
      frequencies.set(key, (frequencies.get(key) ?? 0) + 1);
  const counts: Record<string, number> = {};
  const planned = [];
  for (const row of rows) {
    const result =
      frequencies.get(listing(row)) !== 1 ||
      frequencies.get(compact(row.id)) !== 1
        ? { reason: "duplicate", text: undefined }
        : propose(row, now);
    counts[result.reason] = (counts[result.reason] ?? 0) + 1;
    if (result.text) planned.push({ row, text: result.text });
  }
  let verified = 0,
    changed = 0;
  if (apply)
    for (const { row, text } of planned) {
      const page = compact(row.id);
      const path = "pages/" + page;
      const read = async () => {
        const fresh = await notion<Row>(e, path, undefined, "GET");
        if (
          compact(fresh.id) !== page ||
          compact(fresh.parent?.data_source_id ?? "") !==
            compact(e.NOTION_SOURCE) ||
          listing(fresh) !== listing(row) ||
          fresh.archived ||
          fresh.in_trash
        )
          throw Error("Changed identity");
        return fresh;
      };
      const fresh = await read();
      if (
        propose(fresh, now).text !== text ||
        fresh.properties.URL?.url !== row.properties.URL?.url ||
        value(fresh, "Notes") !== value(row, "Notes")
      ) {
        changed++;
        continue;
      }
      await notion(
        e,
        path,
        {
          properties: {
            [column]: {
              rich_text: [{ type: "text", text: { content: text } }],
            },
          },
        },
        "PATCH",
      );
      const after = await read();
      if (
        value(after, column) !== text ||
        listingOrigin(after, now).reason !== "approximate" ||
        after.properties.URL?.url !== row.properties.URL?.url
      )
        throw Error("Unconfirmed evidence");
      verified++;
    }
  return {
    mode: apply ? "fill_empty" : "dry_run",
    active: rows.length,
    counts,
    eligible: planned.length,
    verified,
    changed,
  };
}
