import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  defaultPolicy,
  type SearchPolicy,
  type Apartment,
} from "@rentswoop/housing";
import { rank, shortlist, modelVersion } from "@rentswoop/housing/ranking";
import { listingMedia } from "../src/listing-media.ts";
import { apartments } from "../src/scan-query.ts";
import { credentialStore } from "./credentials.ts";
import { validatePolicy } from "./policy.ts";
import { isScanProperty } from "../src/notion-schema.ts";

function examples(now: number): Apartment[] {
  return [1200, 1550, 1900].map((rent, i) => ({
    id: String(i),
    url: "https://example.org/" + i,
    properties: {
      Apartment: { title: [{ plain_text: "Example " + i }] },
      "Listing ID": { rich_text: [{ plain_text: "demo:" + i }] },
      URL: { url: "https://example.org/" + i },
      "First seen": { date: { start: new Date(now).toISOString() } },
      Stage: { select: { name: "New" } },
      Check: { select: { name: i ? "Pending" : "Verified" } },
      Rent: { number: rent },
      Fees: { number: i ? null : 30 },
      Garage: { select: { name: "Included" } },
      Beds: { number: 3 },
      Useful: { number: 80 },
      "Beach transit": { number: 12 },
      "Office transit": { number: 20 },
    },
  }));
}
type Profile = {
  NOTION_SOURCE: string;
  RATING_PROPERTY?: string;
  SEARCH_POLICY?: SearchPolicy;
};
export async function assistant(args: string[], now = Date.now()) {
  const {
    values,
    positionals: [mode, ...ids],
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      live: { type: "boolean" },
      details: { type: "boolean" },
      budget: { type: "string" },
      limit: { type: "string" },
      query: { type: "string" },
    },
  });
  const limit = Number(
    values.limit ?? (mode === "recommend" ? 1 : mode === "compare" ? 3 : 5),
  );
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 50 ||
    ![
      "search",
      "score",
      "verify",
      "pick",
      "compare",
      "recommend",
      "analyze",
      "status",
    ].includes(mode) ||
    new Set(ids).size !== ids.length ||
    ids.length > 50
  )
    throw Error("Invalid request");
  const profile: Profile = values.live
    ? JSON.parse(readFileSync("wrangler.live.json", "utf8")).vars
    : { NOTION_SOURCE: "fixture" };
  const policy = { ...defaultPolicy, ...profile.SEARCH_POLICY };
  if (values.budget !== undefined) policy.budget = Number(values.budget);
  validatePolicy(policy);
  const rating = profile.RATING_PROPERTY || "Rating";
  if (
    !/^[a-zA-Z0-9-]+$/.test(profile.NOTION_SOURCE || "") ||
    isScanProperty(rating) ||
    policy.budget <= 0
  )
    throw Error("Invalid profile");
  const rows = values.live
    ? await apartments(
        {
          NOTION_SOURCE: profile.NOTION_SOURCE,
          RATING_PROPERTY: rating,
          NOTION:
            process.env.RENTSWOOP_NOTION?.trim().replace(/^Bearer\s+/i, "") ||
            credentialStore().load("notion"),
        },
        false,
        true,
      )
    : examples(now);
  const ranked = rank(rows, policy, now, rating);
  if (ids.some((id) => ranked.filter((x) => x.id === id).length !== 1))
    throw Error("Missing or ambiguous selection");
  const matches = ranked.filter(
    (x) =>
      (!ids.length || ids.includes(x.id)) &&
      (!values.query ||
        x.row.properties.Apartment?.title
          ?.map((t) => t.plain_text)
          .join("")
          .toLowerCase()
          .includes(values.query.toLowerCase())),
  );
  const picks = shortlist(matches);
  const selected =
    mode === "status"
      ? []
      : mode === "verify"
        ? matches.filter((x) => x.check === "Pending" || x.check === "Blocked")
        : ["analyze", "score"].includes(mode) ||
            (ids.length && mode === "compare")
          ? matches
          : picks;
  const visible = selected.slice(
    0,
    ids.length ? Math.max(ids.length, limit) : limit,
  );
  return {
    mode,
    source: values.live ? "notion" : "fixture",
    modelVersion,
    active: rows.length,
    matched: matches.length,
    eligible: picks.length,
    contact: picks.filter((x) => x.action === "contact").length,
    verify: matches.filter(
      (x) => x.check === "Pending" || x.check === "Blocked",
    ).length,
    excluded: matches.filter((x) => x.blockers.length).length,
    selected: selected.length,
    truncated: visible.length < selected.length,
    ...(values.live && !values.details
      ? {}
      : {
          items: visible.map(({ row, ...item }) => ({
            ...item,
            url: item.blockers.includes("invalid_identity")
              ? undefined
              : listingMedia(
                  row,
                  row.id.replaceAll("-", "").toLowerCase(),
                  item.id,
                ).listing,
          })),
        }),
  };
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    console.log(JSON.stringify(await assistant(process.argv.slice(2))));
  } catch {
    console.error(
      "Check command, unique IDs, local profile, cached Notion access and connectivity. See docs/product/assistant.md.",
    );
    process.exitCode = 1;
  }
}
