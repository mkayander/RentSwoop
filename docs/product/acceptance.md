# Trace one rental privately

Keep the observation file outside Git with owner-only permissions. Record UTC times, anonymous aliases and counts. Keep page, listing, request and message keys in memory during the comparison. Discard working data after reconciliation. Never publish task prompts, links, identifiers, private diagnostics or message bodies.

## Ownership and the first natural batch

1. Inspect authorized task metadata including enabled state, schedule, time zone and actual recent runs. Label each actor configured, observed, disabled, absent or inaccessible. Compare the inventory source, verification source, full provider ID and exact page privately. A secret binding proves presence only. Correlate requests against the queue and D1 independently.
2. Keep the existing provider importer responsible for its mail, the search job for its separate sources and the photo updater for blank covers. Only the Worker should enqueue and send summaries. Designate the cloud reviewer as the only actor claiming Queued and writing Working and terminal reviews. Personal Dot should read existing changes and results without importing, enqueueing, claiming, rating or notifying. If a second writer may exist, stop the handoff and resolve ownership under #35. A second read cannot provide a lock.
3. Before and after a naturally completed batch, record the deployed tag, timestamp, deployed policy and cutoff confidence, producer cap and format, and the aggregate queue and shadow reports from `pnpm assistant status --live`. Use the actual setup date with `--start` if known. Count distinct batch and apartment pairs separately from unique homes. Account for all batches in the interval by key. Unreadable inventory, an empty queue and legacy-only results do not prove compatibility.
4. For each new request check the exact apartment and full Listing ID, one Request matching Batch and compact page, and one nonempty terminal result. Check the [RS2 producer contract](verification.md#structured-evidence-for-ranking), including the effective length limit, warning first, one machine record before optional sources and no original terms for secondary evidence. Compare the newest applicable parsed result with the intended pick, inherited restrictions and unchanged manual fields. Verify no machine line on the rendered card. Record mismatches separately. Require a valid new result and an observed later personal read to measure handoff latency. Leave stale Working records for reconciliation by the designated writer. Never create a test request.
5. Check receipt and original discovery times against canonical inventory and First seen. Compare direct and digest mentions separately from unique homes. Keep other units in the same building distinct. Confirm normal eligibility using the actual policy, independently supported fields and original deadline. Track possible Promising outcomes separately. Review guard holds against primary evidence.
6. Compare D1 request transitions, one summary acknowledgment per completed batch and the separate alert claim and acknowledgment for the exact identity. Verify the paired message only with existing authorized read access. Record elapsed time for each observed stage, the first missing observation and confirmed, deferred, suppressed, failed and unknown outcomes separately. Never infer engagement from an API acknowledgment. Do not retry an uncertain delivery.
7. Keep live acceptance pending without a natural qualifying case. Review a new matching withdrawal only after validating the producer and setup. For an approved future change compare the next scheduled scan with the shadow count. Investigate any unexpected deferral immediately. Restore the previous option if queue failures persist. Preserve claims, original deadlines and historical reviews.

## Default synthetic regression checks

Run `pnpm test:flow` from the repository root for the focused regression suite. It needs no credentials. These same tests run in `pnpm test` and in the full `pnpm check` through Vitest coverage. [CI](../../.github/workflows/ci.yml) runs the full check on Ubuntu.

- The CLI journey launches the shipped entry point in a read-only child with an isolated fake profile, fixed clock and paginated Notion fixtures. It checks status, plans ten identities, submits eight and reverses the inventory. It carries the serialized detailed report into a v1 run as [previous](assistant.md#carry-a-private-review-between-commands). Top, compare and recommend must agree on five distinct homes, a shortfall of five, one borderline trip and two holds. A broken second queue page must suppress the ranking and preserve the warning. Malformed files, reassigned keys, unexpected requests and private data in summaries fail the test. Companion suites exercise retry deadlines, recovery evidence, terms, parking and observation classification.
- The daily journey runs in English and Russian. A disputed source supplies only provisional trips. Preview the priority plan, confirm twice, reconcile overlapping ticks, then inspect Today and the corrected evidence. Expect one request, one summary, an unchanged apartment and a price floor until costs are known. Check that CLI and Telegram produce the same daily text.
- The Worker journey starts with a fictional discovery, a later digest duplicate and a separate unit. A fixed clock, mocked Notion and Telegram responses and local D1 exercise real Worker handlers. Check for one open request, one summary after overlapping reconciliation and a recommendation with approximate routes. Estimates improve the shortlist without changing listing fields or claiming a regular delivery. Independent field confirmation then produces one property card. Only the valid vote updates its configured field.
- The CLI and card tests check shared rankings. Companion suites cover withdrawal, stale callbacks, queue outages, delivery ambiguity, watch transitions and aggregate receipts. Catalog tests rehearse separate client permissions and rollback. Intake and decision tests use fictional mail and paired observations.

A passing run demonstrates behavior in isolation. Keep actual scheduled access, independent household timings and natural Telegram acceptance separate from these results.

## Reconcile a naturally completed batch

Before observing, run `pnpm assistant status --live` and retain the aggregate queue, shadow and UTC observation time privately. Add the actual setup date with `--start` when needed. After the usual reviewer runs, repeat status and use the earlier observation as the exclusive lower bound. For example, with a producer limit of 1,200 characters run

```bash
pnpm acceptance --live --since 2026-01-03T08:00:00.000Z --cap 1200
```

This command reads active inventory, the complete queue and two existing D1 ledgers. It sends nothing. The default cap is 2,000 characters. The D1 credential and access requirements match doctor. The report stops on unreadable or oversized ledgers (over 2,000 rows per ledger). Repeat after a quiet interval if sources changed between reads. Treat any missing identity, terminal mismatch, untracked request, malformed record, overlong body or absent summary receipt as a reconciliation gap. Inactive homes may require historical inspection. Never create a request to fill a gap.

Count the interval by D1 completion, including batches requested earlier. Longest duration measures creation to the summary claim, including waiting. The reader check covers RS2 syntax, state, marker order, original terms and exact association. Compare original claims to primary evidence privately. Inspect any later apartment edit in version history, including any edit in the same timestamp bucket. The CLI cannot attribute edits. Confirm that the group summary receipt is unique. A sent regular card is counted separately and cannot prove review or engagement.

For a single-reviewer installation, verify the sole active consumer against the operator's actor inventory. Mark a separate personal read inapplicable only when the operator confirms there is no such actor. If installed, observe the actual second read independently. Never infer it from the reader result. The ordinary Worker remains the sole summary sender.

### Follow one home through the ledgers

Keep the same lower bound from before the relevant batch completed. The `trace` section counts only the latest applicable RS2 review per unique active identity within the producer limit. A queue record must fall between the submission minute and terminal observation. The audit checks batch creation, submission, terminal observation and summary claim in order. It then requires a unique summary receipt and a strictly later regular claim with a distinct acknowledgment for the same page and full listing ID.

- `firstMissing` identifies the next observation needed for the furthest case. Even a complete ledger sequence needs an independent group check. Intake, original eligibility, actual delivery times and engagement require separate evidence.
- `noClaim` counts summarized homes without a matching claim. `unknown` includes ambiguous identities, older or simultaneous claims, reused messages and uncertain deliveries. Record deferral, suppression and failure only from separate supporting evidence. Never replay a send to resolve uncertainty.
- Durations are maxima in minutes between Worker observations. A zero is a measured interval. A null means there was no qualifying pair of timestamps. Chronology alone cannot establish that the review triggered delivery.

### Monitor regular scans between observations

Run `pnpm acceptance --live --scans-only --since 2030-01-03T08:00:00.000Z` with the last observation time in UTC. This reads only existing D1 scan history. Keep a fixed lower bound while a scan is unfinished. Run the full audit with a lower bound before the relevant review batch when a regular acceptance appears. Verify the corresponding claim and group message independently. No polling service is installed.

The interval uses scan starts, excluding the lower bound. Counts describe attempts across scans, so one home can be suppressed repeatedly. The regular channel excludes summaries, Promising and availability cards. Interrupted runs can still have measured outcomes. Missing counters never contribute zero observations. The longest gap includes both window edges. Compare it with the configured schedule, since short gaps can still hide a skipped run.

- `observed` means the retained samples were readable. It cannot prove uninterrupted coverage.
- `partial` flags interrupted runs, incomplete inventory, missing counters, a gap over 15 minutes or a window beyond retention. `stale` takes precedence when the latest start is over 15 minutes old.
- `empty` means no starts in this interval. `unavailable` means history could not be read. Check the [private scan history prerequisites](../operations.md#private-scan-history). Neither result establishes zero deliveries. Missing history leaves the full receipt audit usable.
