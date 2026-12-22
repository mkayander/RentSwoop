# Recover an interrupted inventory review

Use this offline plan before deciding a lead is new. The [simulation](../../apps/tg-bot/scripts/reconciliation.ts) works in memory. It has no connector, importer, delivery or production write path. Leave the five-minute Worker scan alone. Coordinate any future write adapter, concurrency guarantees and separate operator approval through #11.

Run `pnpm test --project setup reconciliation` from the checkout. The [fake adapter](../../apps/tg-bot/test/reconciliation.node.test.ts) exercises both complete and interrupted scans. In the two-page scenario the first pass defers three candidates. After reset the second page reveals an existing match. One edited row is protected and one simulated create is confirmed. Replay causes no writes.

## Build a bounded snapshot

1. Freeze a batch, choose one source and note the start time. Read the [schema](../notion.md) once, checking required property names and types. Use one stable, unfiltered traversal including inactive records. Request page ID, Listing ID, URL, First seen and only the fields needed for comparison or edit detection. The rehearsal uses rent and a synthetic note. Do not add a Notion column. Use at most 20 pages of up to 100 rows each and a 15-minute lifetime. Invalidate the snapshot on any known concurrent change.
2. Keep the source, start time, next cursor, used cursors, page count, completeness, indexes and processed operations in one private run. Retain them only in memory and discard at completion or 15 minutes, whichever comes first. Never commit or log identifiers, cursor values, page content, private links, connector responses or the checkpoint.
3. Normalize page IDs by removing hyphens and folding case. Trim provider IDs and fold the provider prefix only. Use direct HTTPS detail URLs with fragments and known campaign parameters removed. Preserve unit-specific query values. Reject invalid identities. Quarantine repeated page IDs, duplicate keys, partial matches and disagreements. Review possible [cross-posts](discovery-pilot.md) before treating an unmatched pair as new.
4. Only a terminal page after an unbroken traversal establishes complete coverage. A successful empty terminal result on the first page can mean zero. A page lookup can validate a known row but cannot establish absence. On any gap defer new records and stop batch mutations. Never fan out a failed query into per-listing retries.

## Recover by failure type

| Signal                                                               | Operator response                                                                                                                                           |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared allowance exhausted                                           | Wait for the supplied reset. A functioning page read does not clear a query limit. Do not switch accounts or connectors. Check Worker health independently. |
| Temporary throttle                                                   | Honor Retry-After. Resume at the same cursor once eligible.                                                                                                 |
| Read timeout                                                         | Retain only the last fully processed page. Retry that pending read.                                                                                         |
| Permission denied or schema drift                                    | Stop, verify access or compare the current schema with the contract. Restart after resolution.                                                              |
| Missing, inconsistent or repeated cursor, invalid identity, page cap | Report incomplete coverage. Investigate pagination or scope before restarting. Never silently narrow the inventory.                                         |
| Source changed, clock reversed or snapshot expired                   | Discard and rebuild the snapshot from the first page.                                                                                                       |
| Unknown response or failed direct verification                       | Stop. Resolve the outcome before replay.                                                                                                                    |

Use at most two retries across the entire traversal, waiting at least one then two seconds and always until any later supplied retry time. If an allowance reset is unknown, stop until it is confirmed. The simulator accepts absolute retry times in milliseconds and never sleeps or loops on failure. Call the same plan again after the wait only while it remains fresh.

## Verify changes and replay safely

The simulation assumes an isolated inventory. For any future authorized update, reread the page by ID immediately before changing it. Compare identity, affected values, First seen and human edit indicators. Skip drift. Restrict changes to approved fields and preserve all manual values. Before any create, require a fresh complete inventory, recheck both keys and rule out concurrent insertion. If a safe conditional change or exclusive writer cannot be guaranteed, leave a proposal for human review.

Read each result by page ID and compare both keys and intended values. After a lost update receipt check the known page. After a lost create receipt without a page ID, mark uncertain and stop. Rebuild a complete inventory after consistency settles, reconcile by both keys and verify any unique match by page ID. If still absent or ambiguous, retain uncertainty and require operator resolution before any new attempt. Never automatically repeat an uncertain operation.

Report only snapshot age, pages, completeness, gap category, next retry time, inventory collisions and aggregate operation counts. Attempted equals confirmed plus uncertain. Batch size equals attempted plus unchanged, deferred and conflicting. The steady-state query budget is one schema check, one read per page, two direct reads per changed existing record and one per acknowledged create. Unchanged candidates add no reads.
