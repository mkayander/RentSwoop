import { notion, type Env } from "./transport.ts";
import type { Apartment } from "@rentswoop/housing";
import { scanProperties } from "./notion-schema.ts";

// Notion 2026-12-01 returns title only unless properties are explicitly requested.
export const queryFields = Object.keys(scanProperties)
  .map((name) => "filter_properties=" + encodeURIComponent(name))
  .join("&");

export function scanCutoff(start: string, now = Date.now()) {
  return Math.max(Date.parse(start), now - 7 * 86400000);
}

export function scanQuery(
  source: string,
  since: number,
  cursor?: string | null,
) {
  return {
    path: "data_sources/" + source + "/query?" + queryFields,
    body: {
      start_cursor: cursor,
      page_size: 50,
      filter: {
        property: "First seen",
        date: { on_or_after: new Date(since).toISOString().slice(0, 10) },
      },
      sorts: [{ property: "First seen", direction: "descending" }],
    },
  };
}

export class IncompleteInventory extends Error {}

// Inventory, queue and queue discovery all need an explicit terminal page.
export async function readPages<T extends Apartment>(
  e: Pick<Env, "NOTION">,
  path: string,
  query: object,
  incomplete: Error,
  expectedSource?: string,
) {
  const rows: T[] = [];
  const seen = new Set<string>();
  let start_cursor: string | undefined;
  const normalize = (id: string) => id.replaceAll("-", "").toLowerCase();
  for (let i = 0; i < 20; i++) {
    const page = await notion<{
      results: (T & { parent?: { data_source_id?: string } })[];
      has_more: boolean;
      next_cursor?: string | null;
    }>(e, path, {
      ...query,
      page_size: 100,
      start_cursor,
    }).catch((error: unknown) => {
      if (start_cursor) throw incomplete;
      throw error;
    });
    if (!Array.isArray(page?.results) || page.results.length > 100) break;
    for (const row of page.results) {
      if (!row || typeof row !== "object") throw incomplete;
      if (expectedSource && row.parent !== undefined) {
        const source = row.parent?.data_source_id;
        if (
          typeof source !== "string" ||
          normalize(source) !== normalize(expectedSource)
        )
          throw incomplete;
      }
      rows.push(row);
    }
    const cursor = page.next_cursor;
    if (page.has_more === false && cursor == null) return rows;
    if (
      page.has_more !== true ||
      typeof cursor !== "string" ||
      !cursor.trim() ||
      seen.has(cursor)
    )
      break;
    seen.add(cursor);
    start_cursor = cursor;
  }
  throw incomplete;
}

export function apartments(
  e: Pick<
    Env,
    "NOTION" | "NOTION_SOURCE" | "RATING_PROPERTY" | "SEARCH_POLICY" | "catalog"
  >,
  email = false,
  personalize = false,
  facts: boolean | "optional" = false,
): Promise<Apartment[]> {
  if (e.catalog)
    return e.catalog
      .read()
      .then(({ rows }) =>
        rows.filter(
          (r) =>
            !r.archived &&
            !r.in_trash &&
            ["New", "Review", "Shortlist"].includes(
              r.properties.Stage?.select?.name ?? "",
            ),
        ),
      );
  // Legacy schemas may have either optional field independently. Never
  // retry failed pagination, access denial, or drop required workspace evidence.
  const read = (housing: boolean, location: boolean, rental = false) =>
    readPages<Apartment>(
      e,
      "data_sources/" +
        e.NOTION_SOURCE +
        "/query?" +
        queryFields +
        (location ? "&filter_properties=Location%20evidence" : "") +
        (housing || e.SEARCH_POLICY?.workspaceException
          ? "&filter_properties=Housing%20facts"
          : "") +
        (rental ? "&filter_properties=Rental%20evidence" : "") +
        (email || rental ? "&filter_properties=Notes" : "") +
        (personalize
          ? "&filter_properties=" +
            encodeURIComponent(e.RATING_PROPERTY || "Rating")
          : ""),
      {
        filter: {
          or: ["New", "Review", "Shortlist"].map((equals) => ({
            property: "Stage",
            select: { equals },
          })),
        },
      },
      new IncompleteInventory("Incomplete lead list"),
      e.NOTION_SOURCE,
    );

  const schema = (e: unknown) => e instanceof Error && e.message === "HTTP 400";
  if (personalize)
    return read(true, true, true).catch((error: unknown) => {
      if (!schema(error)) throw error;
      return legacy();
    });
  return legacy();
  function legacy() {
    if (facts !== "optional") return read(facts, false);
    return read(true, true).catch(async (error: unknown) => {
      if (!schema(error)) throw error;
      try {
        return await read(true, false);
      } catch (second) {
        if (!schema(second) || e.SEARCH_POLICY?.workspaceException)
          throw second;
      }
      try {
        return await read(false, true);
      } catch (third) {
        if (!schema(third)) throw third;
        return read(false, false);
      }
    });
  }
}
