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

export async function apartments(
  e: Pick<
    Env,
    "NOTION" | "NOTION_SOURCE" | "RATING_PROPERTY" | "SEARCH_POLICY"
  >,
  email = false,
  personalize = false,
  facts = false,
) {
  const rows: Apartment[] = [];
  let cursor: string | undefined;
  const seen = new Set<string>();
  do {
    const data: {
      results: Apartment[];
      has_more: boolean;
      next_cursor: string | null;
    } = await notion(
      e,
      "data_sources/" +
        e.NOTION_SOURCE +
        "/query?" +
        queryFields +
        (facts || e.SEARCH_POLICY?.workspaceException
          ? "&filter_properties=Housing%20facts"
          : "") +
        (email ? "&filter_properties=Notes" : "") +
        (personalize
          ? "&filter_properties=" +
            encodeURIComponent(e.RATING_PROPERTY || "Rating")
          : ""),
      {
        start_cursor: cursor,
        page_size: 100,
        filter: {
          or: ["New", "Review", "Shortlist"].map((equals) => ({
            property: "Stage",
            select: { equals },
          })),
        },
      },
    );
    rows.push(...data.results);
    if (data.has_more === false && !data.next_cursor) break;
    if (
      data.has_more !== true ||
      typeof data.next_cursor !== "string" ||
      !data.next_cursor ||
      seen.has(data.next_cursor) ||
      seen.size >= 19
    )
      throw new IncompleteInventory("Incomplete lead list");
    cursor = data.next_cursor;
    seen.add(cursor);
  } while (cursor);
  return rows;
}
