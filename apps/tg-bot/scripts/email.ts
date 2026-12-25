import {
  evaluateListing,
  rentalDetail,
  type Apartment,
  type SkipReason,
} from "@rentswoop/housing";

// Synthetic inputs only. A real provider's message format has not been validated.
const limit = 64 * 1024;
const fields = ["Listing ID", "URL", "Apartment", "First seen", "Rent", "Beds"];
const enrichment = [
  "Fees",
  "Parking",
  "Office route",
  "Beach route",
  "Score",
  "Check",
];

// A Promo link can point at a development. Its suffix does not identify a unit.
const promo =
  /^https:\/\/(?:www\.)?yaencontre\.com\/alquiler\/piso\/inmueble-[1-9]\d{0,19}-Promo-[1-9]\d{0,19}-[1-9]\d{0,19}\/?$/;

// The synthetic template supplies structural boundaries before link extraction.
// Return only redacted ledger fields. Even a direct detail still needs review.
export function yaencontreDigest(
  blocks: readonly {
    kind: "property" | "navigation";
    links: readonly unknown[];
  }[],
) {
  const properties = blocks.filter((block) => block.kind === "property");
  if (properties.length > 100) throw Error("Too many digest cards");
  const cards = properties.map(({ links }, position) => {
    const ids = new Set<string>();
    let ambiguous = false;
    for (const link of links) {
      if (typeof link !== "string") continue;
      const detail = rentalDetail(link);
      if (detail?.provider === "yaencontre")
        ids.add(detail.listing.split(":")[1]);
      else if (detail || promo.test(link)) ambiguous = true;
    }
    if (ambiguous || ids.size > 1)
      return { position, outcome: "unmatched", reason: "identity" } as const;
    if (!ids.size)
      return { position, outcome: "unmatched", reason: "parse" } as const;
    return {
      position,
      id: [...ids][0],
      outcome: "deferred",
      reason: "review",
    } as const;
  });
  return { provider: "yaencontre", expectedCards: properties.length, cards };
}

function parseRow(line: string): Apartment | undefined {
  const parts = line.split("\t");
  if (parts.length !== 6) return;
  const [id, link, title, observed, rent, beds] = parts.map((value) =>
    value.trim(),
  );
  const detail = rentalDetail(link);
  const canonical = detail?.url ?? "https://rentals.example/listing/" + id;
  if (
    detail
      ? id !== detail.listing
      : !/^[1-9]\d{0,17}$/.test(id) || link.split(/[?#]/, 1)[0] !== canonical
  )
    return;
  if (title.length > 160 || /[<>\p{Cc}]/u.test(title)) return;
  if (
    observed &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(observed) ||
      !Number.isFinite(Date.parse(observed)) ||
      new Date(observed).toISOString().slice(0, 10) !== observed)
  )
    return;
  if (rent && !/^[1-9]\d{0,8}$/.test(rent)) return;
  if (beds && !/^(0|[1-9]\d?)$/.test(beds)) return;
  const listing = detail?.listing ?? "synthetic:" + id;
  const properties: Apartment["properties"] = {
    "Listing ID": { rich_text: [{ plain_text: listing }] },
    URL: { url: canonical },
    Stage: { select: { name: "New" } },
  };
  if (title) properties.Apartment = { title: [{ plain_text: title }] };
  if (observed) properties["First seen"] = { date: { start: observed } };
  if (rent) properties.Rent = { number: Number(rent) };
  if (beds) properties.Beds = { number: Number(beds) };
  return { id: listing, url: canonical, properties };
}

export function parseBatch(input: string) {
  if (Buffer.byteLength(input) > limit) throw Error("Input exceeds 64 KiB");
  const unique = new Map<string, Apartment>();
  const conflicts = new Set<string>();
  let rejected = 0,
    duplicates = 0;
  for (const line of input.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = parseRow(line);
    if (!row) {
      rejected++;
      continue;
    }
    const existing = unique.get(row.id);
    if (!existing) unique.set(row.id, row);
    else if (JSON.stringify(existing) === JSON.stringify(row)) duplicates++;
    else conflicts.add(row.id);
  }
  for (const id of conflicts) unique.delete(id);
  return {
    rows: [...unique.values()],
    rejected,
    duplicates,
    conflictingIds: conflicts.size,
  };
}

export function summarize(input: string, now: number) {
  const { rows, ...counts } = parseBatch(input);
  const missing: Record<string, number> = {};
  let recoveredFields = 0,
    matched = 0;
  const skipped: Partial<Record<SkipReason, number>> = {};
  for (const row of rows) {
    for (const key of fields) {
      if (row.properties[key]) recoveredFields++;
      else missing[key] = (missing[key] ?? 0) + 1;
    }
    const result = evaluateListing(row, now - 7 * 86400000);
    if (result.status === "matched") matched++;
    else skipped[result.reason] = (skipped[result.reason] ?? 0) + 1;
  }
  return {
    format: "Synthetic TSV only. Provider validation blocked.",
    ...counts,
    candidates: rows.length,
    recoveredFields,
    possibleFields: rows.length * fields.length,
    missing,
    enrichmentNeededPerCandidate: enrichment,
    matched,
    skipped,
    correctionMinutes: null,
    recommendation:
      "Hold integration pending representative samples and measured savings.",
  };
}

async function readInput() {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > limit) throw Error("Input exceeds 64 KiB");
    chunks.push(chunk);
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(
    Buffer.concat(chunks),
  );
}

if (import.meta.main) {
  const demo = process.argv[2] === "--demo";
  if (
    (process.argv.length !== 2 && !(demo && process.argv.length === 3)) ||
    (!demo && process.stdin.isTTY)
  ) {
    console.error("Use --demo or pipe a redacted synthetic TSV on stdin.");
    process.exitCode = 1;
  } else {
    const first =
      "42\thttps://rentals.example/listing/42\tExample flat\t2026-01-03\t1500\t2";
    const sample = [
      first,
      first.replace("/42", "/42?utm_source=demo"),
      "43\thttps://rentals.example/listing/43\tAnother flat\t2026-01-03\t\t",
    ].join("\n");
    try {
      const report = demo
        ? summarize(sample, Date.parse("2026-01-04"))
        : summarize(await readInput(), Date.now());
      console.log(JSON.stringify(report, null, 2));
    } catch {
      console.error(
        "Unable to process input. Use UTF-8 synthetic TSV up to 64 KiB.",
      );
      process.exitCode = 1;
    }
  }
}
