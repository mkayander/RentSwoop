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
