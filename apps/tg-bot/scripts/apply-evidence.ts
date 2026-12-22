import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  statSync,
  appendFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { eligibilityBlockers } from "@rentswoop/housing";
import { preview, observedRecently } from "@rentswoop/housing/preview";
import { fieldStore, type FieldPatch } from "../src/field-store.ts";
import { listingMedia } from "../src/listing-media.ts";
import { scanCutoff } from "../src/scan-query.ts";
import { credentialStore } from "./credentials.ts";
import { validatePolicy } from "./policy.ts";

type Selection = {
  page: string;
  listing: string;
  fields: string[];
  score?: Fact;
  routes?: Record<string, Fact>;
};
type Fact = { observed: string; reference: string };
type Input = { version: 1; records: Selection[] };
type Store = ReturnType<typeof fieldStore>;
const digest = (data: unknown) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
function verify(value: unknown): asserts value {
  if (!value) throw Error("Refresh evidence plan");
}
async function inspect(store: Store, item: Selection, clock: () => number) {
  const page = item.page.replaceAll("-", "").toLowerCase();
  verify(
    /^[a-f0-9]{32}$/.test(page) &&
      Array.isArray(item.fields) &&
      item.fields.length &&
      new Set(item.fields).size === item.fields.length,
  );
  const { rows, row, ...binding } = await store.snapshot(page);
  const now = clock(),
    since = scanCutoff(binding.START, now);
  validatePolicy(binding.policy);
  const detail = preview(
    rows,
    { version: 1, records: [item] },
    binding.policy,
    now,
    since,
    true,
  ).plans![0];
  const url = listingMedia(row, page, item.listing).listing;
  verify(
    url &&
      !new URL(url).port &&
      !url.includes("?") &&
      !url.includes("#") &&
      !new URL(url).search &&
      !new URL(url).hash &&
      /^(idealista|fotocasa):[1-9]\d*$/.test(item.listing),
  );
  const patch: FieldPatch = {};
  for (const name of item.fields) {
    const field = detail.fields.find((x) => x.name === name);
    const fact = name === "Score" ? item.score : item.routes?.[name];
    verify(
      fact &&
        observedRecently(fact.observed, now) &&
        typeof fact.reference === "string" &&
        fact.reference.trim(),
    );
    verify(
      field?.confidence === "confirmed" &&
        field.observedValue !== undefined &&
        field.reason !== "manual_disagreement",
    );
    if (field.proposed !== undefined) {
      verify(row.properties[name]?.number === null);
      patch[name] = { number: field.proposed };
    }
  }
  const after = eligibilityBlockers(
    { ...row, properties: { ...row.properties, ...patch } },
    since,
    binding.policy,
  );
  return {
    page,
    listing: item.listing,
    source: binding.NOTION_SOURCE,
    state: digest({
      binding,
      lastEdited: row.last_edited_time,
      properties: binding.columns.map(([name]) => row.properties[name]),
      item,
    }),
    patch,
    before: detail.blockers,
    after,
    potentialDelivery: !!detail.blockers.length && !after.length,
    partialCost: detail.partialCost,
  };
}
export async function makePlan(store: Store, input: Input, clock = Date.now) {
  verify(
    input.version === 1 &&
      Array.isArray(input.records) &&
      input.records.length > 0 &&
      input.records.length <= 20,
  );
  const issued = clock(),
    changes = [];
  for (const item of input.records)
    changes.push(await inspect(store, item, clock));
  verify(new Set(changes.map((x) => x.page)).size === changes.length);
  return { issued, evidence: digest(input), changes };
}
type Plan = Awaited<ReturnType<typeof makePlan>>;
type Claim = (key: string, index: number) => (result: string) => void;
export async function execute(
  store: Store,
  input: Input,
  plan: Plan,
  confirmation: string,
  exclusive: boolean,
  claim: Claim,
  clock = Date.now,
) {
  verify(
    Number.isFinite(plan.issued) &&
      input.version === 1 &&
      input.records.length > 0 &&
      input.records.length <= 20 &&
      plan.evidence === digest(input) &&
      confirmation === digest(plan) &&
      plan.changes.length === input.records.length,
  );
  const counts = {
    applied: 0,
    unchanged: 0,
    skipped: 0,
    conflicted: 0,
    uncertain: 0,
  };
  for (const [index, entry] of plan.changes.entries()) {
    if (!exclusive || clock() < plan.issued || clock() - plan.issued > 300000) {
      counts.skipped++;
      continue;
    }
    try {
      const current = await inspect(store, input.records[index], clock);
      if (!Object.keys(current.patch).length) {
        counts.unchanged++;
        continue;
      }
      verify(
        digest(current) === digest(entry) && clock() - plan.issued <= 300000,
      );
    } catch {
      counts.conflicted++;
      continue;
    }
    let finish;
    try {
      finish = claim(digest([entry.source, entry.page]), index);
    } catch {
      counts.skipped++;
      continue;
    }
    // A timeout may occur after the update. Never repeat the PATCH.
    try {
      await store.patch(entry.page, entry.patch, entry.source);
    } catch {
      /* reconcile below */
    }
    let confirmed = false;
    try {
      const read = await store.read(entry.page);
      confirmed =
        read.properties["Listing ID"]?.rich_text
          ?.map((t) => t.plain_text)
          .join("")
          .trim() === entry.listing &&
        Object.entries(entry.patch).every(
          ([key, v]) => read.properties[key]?.number === v.number,
        );
    } catch {
      /* unresolved */
    }
    if (confirmed) counts.applied++;
    else counts.uncertain++;
    finish(confirmed ? "applied" : "uncertain");
    if (!confirmed) {
      counts.skipped += plan.changes.length - index - 1;
      break;
    }
  }
  return counts;
}
function json(path: string) {
  const stat = statSync(path);
  verify(stat.isFile() && stat.size <= 262144);
  return JSON.parse(readFileSync(path, "utf8"));
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    const { values } = parseArgs({
      options: {
        file: { type: "string" },
        plan: { type: "string" },
        confirm: { type: "string" },
        exclusive: { type: "boolean" },
      },
    });
    verify(values.file && values.plan);
    const input = json(values.file);
    const store = fieldStore(
      () => json("wrangler.live.json").vars,
      credentialStore().load("notion"),
    );
    if (values.confirm === undefined) {
      const plan = await makePlan(store, input);
      writeFileSync(values.plan, JSON.stringify(plan, null, 2), {
        flag: "wx",
        mode: 0o600,
      });
      console.log({
        dryRun: true,
        records: plan.changes.length,
        potentialDeliveries: plan.changes.filter((x) => x.potentialDelivery)
          .length,
        confirmation: digest(plan),
      });
    } else {
      verify(process.env.RENTSWOOP_APPLY_EVIDENCE === "on" && values.exclusive);
      const dir = join(homedir(), ".config", "rentswoop", "claims");
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const result = await execute(
        store,
        input,
        json(values.plan),
        values.confirm,
        true,
        (key, index) => {
          const path = join(dir, key);
          writeFileSync(
            path,
            JSON.stringify({ plan: values.confirm, index, time: Date.now() }) +
              "\n",
            { flag: "wx", mode: 0o600 },
          );
          return (state) => appendFileSync(path, state + "\n");
        },
      );
      console.log(result);
      if (result.skipped || result.conflicted || result.uncertain)
        process.exitCode = 1;
    }
  } catch {
    console.error(
      "Check private plan, approval, profile and claims. Reconcile before retrying.",
    );
    process.exitCode = 1;
  }
}
