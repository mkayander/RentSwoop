import { type Apartment, defaultPolicy } from "@rentswoop/housing";
import { reviewTerms } from "@rentswoop/housing/evidence";
import { loadEvidence } from "./evidence.ts";
import { apartments } from "./scan-query.ts";
import { validateNotionSchema, scanProperties } from "./notion-schema.ts";
import { notion, type Env } from "./transport.ts";

export type FieldProfile = Pick<
  Env,
  | "NOTION_SOURCE"
  | "VERIFICATION_SOURCE"
  | "START"
  | "SEARCH_POLICY"
  | "RATING_PROPERTY"
>;
export type FieldPatch = Record<string, { number: number }>;
type Page = Apartment & {
  parent: { data_source_id: string };
  last_edited_time: string;
};
const compact = (id: string) => id.replaceAll("-", "").toLowerCase();
export function fieldStore(profile: () => FieldProfile, token: string) {
  const e = () => ({ ...profile(), NOTION: token });
  async function read(page: string, config = e()) {
    const row = await notion<Page>(config, "pages/" + page, undefined, "GET");
    if (
      compact(row.id) !== page ||
      compact(row.parent.data_source_id) !== compact(config.NOTION_SOURCE) ||
      row.archived ||
      row.in_trash ||
      !row.last_edited_time
    )
      throw Error("Page changed");
    return row;
  }
  return {
    read,
    async snapshot(page: string) {
      const config = e(),
        rating = config.RATING_PROPERTY || "Rating";
      if (
        !config.VERIFICATION_SOURCE ||
        !/^[a-zA-Z0-9-]+$/.test(config.NOTION_SOURCE) ||
        !config.START ||
        !Number.isFinite(Date.parse(config.START)) ||
        !config.SEARCH_POLICY
      )
        throw Error("Missing bindings");
      const schema = await notion<{
        id: string;
        properties: Record<string, { id: string; type: string }>;
      }>(config, "data_sources/" + config.NOTION_SOURCE, undefined, "GET");
      if (compact(schema.id) !== compact(config.NOTION_SOURCE))
        throw Error("Source changed");
      validateNotionSchema(schema.properties, rating);
      const rows = await apartments(config, false, true);
      const evidence = await loadEvidence(config, rows);
      if (evidence.status !== "ok" || evidence.invalid || evidence.pending)
        throw Error("Unresolved queue");
      const row = await read(page, config);
      const index = rows.findIndex((x) => compact(x.id) === page);
      if (index < 0) throw Error("Missing page");
      const review = evidence.reviews.get(rows[index].id);
      const listing = (x: Apartment) =>
        x.properties["Listing ID"]?.rich_text
          ?.map((t) => t.plain_text)
          .join("")
          .trim();
      if (listing(row) !== listing(rows[index])) throw Error("Changed listing");
      rows[index] = row;
      const columns = [...Object.keys(scanProperties), rating].map((name) => {
        if (!row.properties[name] || !schema.properties[name].id)
          throw Error("Incomplete schema");
        return [name, schema.properties[name].id];
      });
      const { risks } = reviewTerms(
        review,
        row.properties.Rent.number ?? null,
        Date.now(),
      );
      if (risks.some((r) => !["availability", "lease_unknown"].includes(r)))
        throw Error("Review risk");
      const { NOTION_SOURCE, VERIFICATION_SOURCE, START } = config;
      return {
        rows,
        row,
        review,
        risks,
        columns,
        NOTION_SOURCE,
        VERIFICATION_SOURCE,
        START,
        policy: { ...defaultPolicy, ...config.SEARCH_POLICY },
      };
    },
    async patch(page: string, properties: FieldPatch, source: string) {
      const config = e();
      if (config.NOTION_SOURCE !== source) throw Error("Changed target");
      await notion(config, "pages/" + page, { properties }, "PATCH");
    },
  };
}
