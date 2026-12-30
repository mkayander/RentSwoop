import { isDeepStrictEqual } from "node:util";
import { compact, identity, keyOf } from "../src/catalog.ts";
import { collect, discoverQueue } from "../src/evidence.ts";
import { sourceSnapshot, type Snapshot } from "./catalog-shadow.ts";
import { liveProfile } from "./assistant.ts";
import { credentialStore } from "./credentials.ts";

export function sourcePreflight(
  first: Snapshot,
  second: Snapshot,
  now: number,
) {
  const ordered = (rows: Snapshot["inventory"]) =>
    rows.toSorted((a, b) => a.id.localeCompare(b.id, "en"));
  if (
    ![first.started, second.started, now].every(Number.isSafeInteger) ||
    first.started > second.started ||
    second.started > now ||
    now - first.started > 900000
  )
    return { status: "stale" };
  for (const key of ["inventory", "reviews"] as const) {
    if (
      first[key].length > 2000 ||
      !isDeepStrictEqual(ordered(first[key]), ordered(second[key]))
    )
      return { status: "drift" };
  }
  const { inventory, reviews } = second;
  const pages = new Map<string, string>(),
    keys = new Set<string>(),
    requests = new Set<string>();
  const gaps = {
    emptyInventory: Number(!inventory.length),
    missingKeys: 0,
    invalidListings: 0,
    duplicates: 0,
    invalidRequests: 0,
    orphaned: 0,
  };
  for (const row of inventory) {
    const key = keyOf(row),
      page = compact(row.id);
    if (pages.has(page) || (key && keys.has(key))) gaps.duplicates++;
    pages.set(page, key);
    if (!key) {
      gaps.missingKeys++;
      continue;
    }
    keys.add(key);
    try {
      identity(row, false);
    } catch {
      gaps.invalidListings++;
    }
  }
  for (const row of reviews) {
    try {
      const { page, listing, target, request } = identity(row, true);
      if (pages.has(page) || requests.has(request!)) gaps.duplicates++;
      requests.add(request!);
      if (pages.get(target!) !== listing) gaps.orphaned++;
    } catch {
      gaps.invalidRequests++;
    }
  }
  const e = collect(inventory, reviews, now);
  const blockers = {
    ...gaps,
    invalidEvidence: e.invalid,
    pending: e.pending,
    emptyResults: e.emptyResults,
  };
  return {
    status: Object.values(blockers).some(Boolean)
      ? "hold"
      : "source_consistent",
    inventory: inventory.length,
    reviews: reviews.length,
    blockers,
    rejections: e.validation.reasons,
  };
}

if (import.meta.main) {
  try {
    if (process.argv.length !== 3 || process.argv[2] !== "--live")
      throw Error();
    const profile = liveProfile();
    const source = {
      NOTION_SOURCE: profile.NOTION_SOURCE,
      NOTION:
        process.env.RENTSWOOP_NOTION?.trim().replace(/^Bearer\s+/i, "") ||
        credentialStore().load("notion").trim(),
      VERIFICATION_SOURCE:
        process.env.VERIFICATION_SOURCE || profile.VERIFICATION_SOURCE,
    };
    source.VERIFICATION_SOURCE ??= await discoverQueue(source);
    const capture = () => sourceSnapshot(source, profile.RATING_PROPERTY);
    const result = sourcePreflight(
      await capture(),
      await capture(),
      Date.now(),
    );
    console.log(JSON.stringify(result));
    if (result.status !== "source_consistent") process.exitCode = 2;
  } catch {
    console.error(
      "Hold. Check the source selection, schema, credentials and pagination.",
    );
    process.exitCode = 1;
  }
}
