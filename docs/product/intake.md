# Can an alert supply enough information for a match?

**Hold live integration.** See the [import decision](import-decision.md) for alternatives and the evidence required to revisit this hold. This offline experiment starts after a fictional email template has been converted into fields. It tests the handoff into the housing rules. It cannot establish how reliably a provider email can be parsed or how much time a renter saves. No provider format has been validated.

## Run locally

From the repository root with the pinned Node version and dependencies installed, run the bundled example.

```bash
node apps/tg-bot/scripts/email.ts --demo
```

The bundled demo collapses three records into two candidates and recovers 10 of 12 possible fields. Neither qualifies. One lacks an office route and the other lacks rent. Even with all six fields supplied, a new listing still needs travel and check information under the default policy. A verified match also requires a score.

To explore a counterexample, pipe two fictional records with the same identity and different tracking parameters into the adapter.

```bash
today=$(date -u +%F)
printf '42\thttps://rentals.example/listing/42?ref=%s\tRiver flat\t%s\t1400\t2\n' a "$today" b "$today" |
  node apps/tg-bot/scripts/email.ts
```

The two lines should produce one candidate. Changing the rent on just one copy should quarantine the conflicting identity. An unambiguous price does not establish a complete monthly cost.

## Input boundary

Use fictional UTF-8 tab-separated rows only, with no header, up to 64 KiB. Do not pipe raw email or personal data into this tool. Each row has six fields in order.

| Field    | Fictional example                    | Interpretation                                                           |
| -------- | ------------------------------------ | ------------------------------------------------------------------------ |
| Identity | 42                                   | Stable numeric ID for the synthetic source                               |
| URL      | `https://rentals.example/listing/42` | Must agree with the ID. Tracking parameters and fragments are discarded. |
| Title    | River flat                           | Plain text                                                               |
| Observed | 2026-01-15                           | UTC calendar date. Use today to test current eligibility.                |
| Rent     | 1400                                 | Base euros per month, without separators or currency symbols             |
| Beds     | 2                                    | Bedroom count                                                            |

The report contains aggregate counts. No URL is fetched. Stage New is a simulation assumption. Missing fees and parking remain unknown. Only the ID and URL are required to accept a candidate. Leave missing fields empty, preserving all five tabs. A route, score or verification status cannot be inferred from rent or bedroom count. The evaluator reports the first failing rule, so missing-field counts can exceed the number of skipped homes.

## Decide whether to proceed

A field present in a synthetic input is an upper bound on typing avoided. Preparing these rows by hand is itself work. Do not count parsing time as time saved.

For a future operator-approved format, use the [paired pilot](pilot.md) and [worksheet](worksheet.md). Compare the same distinct homes in both passes. Count correct fields preserved without edits, required corrections, missing routes and missing verification separately. Include preparing the input and correcting errors in active entry minutes. Track residual enrichment minutes separately. For each pair calculate 100 × (manual entry minutes per attempted home − assisted entry minutes per attempted home) / manual entry minutes per attempted home. Treat zero denominators as unavailable.

Do not pursue a writer unless the pilot shows at least 50% median entry savings without invented costs or verification. If enrichment takes most of the time, investigate reviewing incomplete listings before adding sources. Real format coverage, correction time and saved minutes remain unmeasured.

## Additional direct rental links

The offline six-column adapter also accepts a full lowercase provider key in the ID column paired with the direct HTTPS detail link. Habitaclia uses habitaclia:UUID and /alquiler/ followed by descriptive path segments, the UUID and /d. Yaencontre uses yaencontre:123-456 and /alquiler/piso/inmueble-123-456. Preserve both numeric parts as strings. The parser normalizes optional www and trailing slash, rejects parameters, redirects, mismatched identities and unproven formats. Never derive unit equivalence from a shared suffix or image host.

Existing provider IDs require no migration. Use the same key for private CLI lookup, Notion, verification and D1. A direct detail URL does not prove availability. A shared Fotocasa CDN URL alone cannot establish a Habitaclia unit. Until a same-unit image family has been validated for either new provider, cards fall back to text under the [photo contract](photo-contract.md). The native importer remains on hold.
