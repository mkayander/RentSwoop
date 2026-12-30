# Catalog migration rehearsal

**Hold live cutover.** Notion remains authoritative for all installations. The [private catalog trial](catalog-api.md) is a separate, disabled Worker with no registered route, scheduler or access token. A passing test does not establish that either scheduled assistant can call the contract. Keep current schedules, Contacts, Gmail intake, voting and summaries unchanged. Never mix live D1 decisions with Notion reads. No rollout is part of installation.

Run from the pinned Linux checkout.

```bash
pnpm test --project worker catalog journey verification commands
pnpm test --project worker catalog -t 'failure before and after'
pnpm test catalog-capacity
```

These commands run against local D1 and synthetic data. They exercise a populated upgrade, CAS conflicts, replay, alias reversal, a single delivery claim, review ownership, a bounded importer, comparison, projection failures and rollback. The separate journey exercises the existing delivery and summary path. No command here sends real messages.

## Upgrade and verification

For a fresh local database use [schema.sql](../../apps/tg-bot/schema.sql). For an existing v1.13.0 database, first rehearse export and restore into a separate private, disposable database and verify pre-upgrade counts, active request keys, votes, unknown deliveries and message IDs. Keep backups private. From apps/tg-bot, against the isolated local binding only, run

```bash
pnpm exec wrangler d1 execute DB --local --file=migrations/0001_catalog.sql
pnpm exec wrangler d1 execute DB --local --file=migrations/0003_catalog_watermark.sql
pnpm exec wrangler d1 execute DB --local --command="SELECT version FROM catalog_versions"
pnpm exec wrangler d1 execute DB --local --command="PRAGMA foreign_key_check"
pnpm exec wrangler d1 execute DB --local --command="EXPLAIN QUERY PLAN SELECT page FROM catalog_listings WHERE workspace='demo' AND stage='New' AND first_seen >= '2026-01-01' ORDER BY first_seen,page LIMIT 20"
```

[0003](../../apps/tg-bot/migrations/0003_catalog_watermark.sql) adds only a workspace and sequence index to the version 1 catalog. It works independently of the optional availability tables in 0002. Apply it after 0001 on a previously initialized rehearsal database. Reapplication is safe. Confirm `EXPLAIN QUERY PLAN SELECT MAX(seq) FROM catalog_events WHERE workspace='demo'` uses catalog_watermark. A rollback to old code can leave this index in place. If necessary remove just that index on the isolated database with `DROP INDEX IF EXISTS catalog_watermark`. No table, history or catalog version changes.

Require version 1, no foreign key errors, a catalog_stage index scan and an unchanged legacy ledger. Compare columns and indexes to [0001](../../apps/tg-bot/migrations/0001_catalog.sql) before enabling any reader. The version marker is last. Reapply the same file after interruption. Unknown versions, drift or a missing table block adoption. No scan migrates storage. Before any D1-only writes, recovery uses the previous Worker with added tables left in place. Never replace the live ledger with a backup. After writes use the fenced recovery below.

## Ownership and identity

| Data                       | Rule                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace, home and source | The [typed adapter](../../apps/tg-bot/src/catalog.ts) uses one catalog_control row per isolated workspace and one installation per legacy ledger. Uninitialized means no catalog access. The compact legacy page ID seeds the home ID. The unique provider prefix is lowercased and the suffix stays opaque. Source aliases retain independent pages, terms, URLs and histories. |
| Discovery                  | Preserve created_time, original First seen string including precision or null, last_edited_time and ingestion milliseconds independently. A missing source observation stays null. Store dated versions in catalog_events. Never infer availability from an edit, public copy or missing page.                                                                                   |
| Source fields              | Apartment, URL, Rent, Fees, Parking, Beds and Useful belong to intake. Prices are EUR and unknown components stay null. Photo URL is an empty-only fill validated by the shared media policy. Reject unsupported media for private correction.                                                                                                                                   |
| Human and assessed fields  | Stage, Rating and Notes belong to the operator. Garage, Pets, Check, Housing facts, external Score and measured routes are preserved on import and excluded from intake writes. Custom rating columns can be read on import but require a matching operator adapter before handoff. No estimate becomes a measurement. Other columns stay in Notion.                             |
| Queue                      | Request, Batch, Apartment, Listing ID, State and Result are stored separately by queue page. Match exactly to the catalog target. Reuse the shared reader and original creation or RS2 observation time. No queue edit refreshes evidence. Working rows with unknown owners require explicit recovery. A terminal result never returns to the claim queue.                       |
| Retention                  | Keep source revisions and identity events throughout the migration and rollback window. Reconcile retention privately before pruning, with no automatic expiry of replay keys, aliases, unresolved outcomes, votes, messages or summary claims. Keep only the latest aggregate cursor per stream and remove resolved pause references.                                           |

Use [crossPosts](../../apps/tg-bot/src/catalog-ledger.ts) to propose a review from a matching private building and unit reference. Confirm unit-level evidence manually. Never merge by price, reused photos or numeric ID. Record conflicting lease and pet evidence on the separate sources. A confirmed alias points to an existing root. Undo by assigning its original page as home. Review claims before and after any split or relisting. Never reassign a provider key. A withdrawn source does not change other sources.

[History](../../apps/tg-bot/scripts/catalog-view.ts) joins both legacy alert ledgers on page and listing. Missing mappings, partial matches and more than 2,000 joined rows block handoff. Preserve even uncertain outcomes. The isolated claim uses the same alerts table, suppresses every already claimed alias and does not send. A fresh availability transition uses its separate period contract. No automatic replay after a split.

## Actor gate

The [private contract](../../apps/tg-bot/src/catalog-client.ts) takes a host-supplied authenticator. The host resolves a credential to an actor, workspace and allowed operations. No arbitrary SQL, database token or client-supplied role. Queries page by 20. Submit the same replay key and identical serialized command after a lost response. Reject other versions, epochs, workspaces and revoked grants.

| Actor                                         | Minimum rehearsal permissions                                                            | Fallback while unproven            |
| --------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------- |
| Scheduled discovery and external event intake | read and deduplicated intake                                                             | Existing Notion importer only      |
| Scheduled photo repair                        | read and empty-only photo fill                                                           | Existing photo task                |
| Designated scheduled reviewer                 | read, queue, claim, complete                                                             | One current queue owner            |
| Interactive operator                          | read, queue, notes, stage, alias, recover and rate as needed                             | Existing private operator workflow |
| Worker                                        | Read decisions, existing authenticated votes, claim and settle through internal bindings | Existing Notion Worker             |
| Monitor                                       | Contacts in Notion and separate watch adapter                                            | Existing monitor only              |

All catalog actor permissions above are **simulated**. Before any separately approved isolated trial record the client, actual trigger type, target, grant scope, operator, date, run receipt and disposition privately. For each interactive, scheduled and event client separately, prove pagination, read-after-write, a lost response, replay after restart, competing owner, stale epoch, revoked access, cross-workspace rejection and inability to call other operations. Verify the actual scheduled run, never substitute a chat. Reject duplicate owners and missing client support. A client unable to authenticate keeps the installation on Notion. No new mailbox consumer.

## Shadow and parity

Use [sourceSnapshot and backfill](../../apps/tg-bot/scripts/catalog-shadow.ts) with a dedicated isolated binding in shadow mode. The unfiltered inventory includes History and the full queue. Both schemas and all pages must succeed within 15 minutes and 20 pages per source. A permission failure is an error. On throttling respect the supplied wait. Restart traversal from the first page after interruption or cursor failure. No partial traversal supplies absence evidence.

The default backfill plan only reads. Explicit isolated-shadow writes at most eight changed rows per pass. The durable per-page source revision and receipt are the checkpoint. Repeating a full traversal supplies overlap and skips identical revisions. Replace the aggregate cursor after each pass. Resolve malformed or missing keys, changed First seen, collisions, archived pages and missing records privately. Do not remove any row on absence. Freeze the old writer and require a fresh final traversal showing unchanged counts, no invalid evidence and no pending, unresolved or mismatched records.

The D1 reader takes one transactional snapshot of the workspace epoch, event watermark, inventory and queue. A missing workspace, inconsistent identity or oversized result fails the read. The final backfill pass records the snapshot watermark for handoff. Compare only fresh and complete captures.

Use `compareReport` in [catalog-shadow.ts](../../apps/tg-bot/scripts/catalog-shadow.ts) with the same clock, effective cutoff, policy, rating column, Promising options and previously delivered keys. The function takes input values alone. It returns counts and names of differing decision categories. It never writes, votes, claims, fetches or enqueues. Missing and stale snapshots produce separate results. Invalid evidence, duplicate identities and any unexplained mismatches block adoption. Compare all stored listing identities, reason codes, active ranking, costs, risks, review selection, holds and proposed keys. The synthetic comparison applies holds to both channels and caps regular candidates at four, then separately applies the supplied Promising cap. It measures proposals before group checks and interactive changes. Verify actual quota remaining, channel flags, alias reservations and prior delivery mappings separately. A matching report alone never permits a switch.

### Capacity hold

Run `pnpm test catalog-capacity` for aggregate measurements. The Worker test uses synthetic snapshots, the real backfill in batches of eight plus a final unchanged pass and local D1 metadata for every SQL statement including indexes. Both profiles matched. The comparison phase had zero writes, zero external requests and one D1 batch of three reads. The table shows one WSL run. Reused storage pages and runtime timings vary.

| Metric                                                 | 32 homes, 8 reviews | 1,000 homes, 250 reviews |
| ------------------------------------------------------ | ------------------: | -----------------------: |
| Rows read per comparison                               |                  42 |                    1,254 |
| Peak rows read / written per backfill invocation       |             62 / 74 |               1,272 / 74 |
| Peak D1 calls / statements per backfill invocation     |             19 / 37 |                  19 / 37 |
| Backfill passes                                        |                   6 |                      158 |
| Backfill rows read / written                           |           241 / 356 |         103,102 / 11,066 |
| Backfill storage growth in bytes                       |             106,496 |                3,608,576 |
| Extra unchanged pass, rows read / written              |              46 / 2 |                1,258 / 2 |
| Daily rows read / written                              |        12,383 / 358 |         465,512 / 11,068 |
| Daily D1 calls / statements                            |         389 / 1,059 |            3,265 / 6,659 |
| Estimated external requests per Notion capture / daily |           4 / 1,156 |               15 / 4,335 |
| Local Node comparison CPU median per call / daily      |    2.55 ms / 0.74 s |       49.83 ms / 14.35 s |

Daily D1 estimates assume 288 full scans at the template five-minute cadence, one entire backfill and one extra overlap pass. The overlap writes only the cursor. Source capture estimates assume two schemas plus 100 rows per page, one capture per scan, one additional final reconciliation and reuse of a single unexpired snapshot during backfill. Do not fetch on this schedule for the rehearsal. Recapture separately after 15 minutes or source drift. Local comparison CPU measures both in-memory decision passes as the median of five warm Node process samples, excluding I/O. It cannot establish hosted Worker CPU or total migration cost.

[Free D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) includes five million rows read and 100,000 written daily, with 5 GB of account storage. [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) cap each database at 500 MB and each invocation at 50 queries, with a batch counting once. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) allow 50 subrequests and 10 ms CPU per Free cron or HTTP invocation.

**Hold.** The extra index cut stress scan reads from 2,504 to 1,254, adding one indexed write per event. Even with this improvement the large local comparison exceeds 10 ms. Keep full parity offline. Bound rehearsal inputs to 2,000 records per source, eight changes per pass and separate source capture from writes. Use the event sequence for incremental reconciliation between full passes. No smaller profile is cleared for activation. Production account usage, other scheduled work, hosted peak CPU, total subrequests, retention growth and other databases remain unknown. For a separately approved isolated trial include those costs, peak overlaps, failure retries, D1 ledger activity and index creation. Require every combined peak and daily total to fit the Free limits with observed headroom. Unknowns block rollout. Optimize or reduce load before reconsidering. Never upgrade automatically.

## Projection and recovery

The [optional view](../../apps/tg-bot/scripts/catalog-view.ts) is disabled without an adapter. Use an exclusively controlled existing page, never create a second page. Only Stage, Notes, Rating, Photo URL, Rent, Fees, Parking, Beds and Useful project. Other columns, links, Contacts and private review text remain untouched. Direct edits conflict. Reconcile them privately through the operator command at the current version before resuming. If conditional ownership cannot be guaranteed, disable projection. A pass handles eight revisions, checks read-back after a lost response, stops on uncertainty and records lag by events and pages. Inspect permissions, respect throttling and retry only after reconciliation.

Use [preflight, hold and restore](../../apps/tg-bot/scripts/catalog-handoff.ts) in the isolated harness. The regular Worker remains on Notion. The prototype only fences clients using its contract. Never activate without proving every external writer and Worker path can be stopped.

1. Record each gate as pass, fail or unknown with private evidence. Require backup, restore, schema, mapping, parity, actor access, operator view, headroom, drained work, fencing and final reconciliation. Missing evidence means hold.
2. Pause writers, preserve an event checkpoint, drain requests and retain upstream events with stable hold references. Never lose unconfirmed sends. Recheck parity, authority and versions before changing the epoch. Delayed writers must fail. Use one store for scans, commands, reviews, votes and diagnostics.
3. For rollback pause D1, fence all writers, and run restore from the saved checkpoint. Apply at most 20 ordered deltas at a time including ratings and review results. Require idempotent read-back and drain retained references. Resume from the returned sequence only on success. Stop on any uncertainty. Reconcile the final snapshot before restoring Notion. Never roll back delivery claims or silently fall back.
4. Monitor queue ownership, summary claims, unknown sends, stale epochs, projection lag and quota. Record decision, date, blocked gates, fallback owner and next evidence. Current decision remains **hold** pending actual actor permissions, end-to-end Worker routing, exclusive Notion projection and hosted measurements.

Run `pnpm test rollback-race` to reproduce overlapping rollback attempts, lost responses and arrivals during a drain on synthetic local D1. A paused epoch alone cannot distinguish a restarted process from a delayed one. Each rollback chunk must still own its starting cursor when saving progress. On a fencing error stop the old process, verify the external writer lock and read the durable checkpoint again. The receiving adapter must deduplicate replay by original sequence and held reference even if the previous response was lost.

## Scheduled access decision record

Copy this table into a private operator record. Keep a separate row for each enabled trigger, including multiple triggers owned by one actor. Use one of observed, simulated, unavailable or not installed. Confirm absence with the operator. Keep only the role and anonymous receipt reference. Never put credentials or production IDs into a prompt.

| Role             | Trigger                               | Required operations                            | Trial result and receipt | Fallback                 |
| ---------------- | ------------------------------------- | ---------------------------------------------- | ------------------------ | ------------------------ |
| Search           | Scheduled                             | Read and deduplicated intake                   | Unavailable              | Existing search          |
| Import           | Mail event                            | Read and deduplicated intake                   | Unavailable              | External importer        |
| Photo            | Scheduled or event                    | Read and empty-only fill                       | Unavailable              | Existing photo task      |
| Review           | Scheduled                             | Read inventory and queue, claim, complete      | Unavailable              | Existing single reviewer |
| Operator         | Interactive                           | Inspect, recover, edit authorized fields       | Simulated                | Notion                   |
| Optional monitor | Installed trigger                     | Read status, retain Contacts access separately | Unavailable              | Existing private view    |
| Worker           | Scheduled and authenticated callbacks | Read, claim, settle, vote                      | Simulated                | Production Notion path   |

For each row verify the operation list, denied operations, pagination, read-after-write, response loss, replay after restart, stale versions, competing owners, another workspace and revoked grants. Capture the execution time, test revision and pass or gap for each check in the private record. Independent schedules must use their own actual grants. One chat session cannot validate a scheduled job. The isolated exercise uses an injected authenticator and local D1. Run `pnpm test --project worker catalog.worker -t "scheduled and event"` to rehearse separate importer, photo and reviewer grants, a second page of results, forbidden operations and revocation before retry. These synthetic receipts do not validate scheduled access. No public catalog endpoint exists.

**Decision** — Hold until every required trigger has an observed receipt for every check, with no overlapping writer. Record the decision date, operator, failing checks, fallback and next evidence. An absent optional actor is inapplicable only when no workflow depends on it. A pass here satisfies only the actor gate. Still require independent parity, capacity, backup and rollback checks.

## Housing on the private relocation dashboard

**Hold the switch (#171).** The existing scheduled Site job remains on Notion. The private Site importer, schedule and snapshot store are outside this checkout. We have no proof of a hosted reader or of the scheduled actor’s access. The [Housing adapter](../../apps/tg-bot/scripts/catalog-housing.ts) exercises comparison and conditional replacement against an injected store. It has no installed Site connection, credential, independent schedule or notification channel.

Run `pnpm test --project worker catalog-housing` to exercise local D1 with 21 synthetic listings. The test uses an isolated D1-mode fixture. It never switches the live catalog. The host supplies a workspace-bound grant with inventory scope `housing` and exactly one operation, `read`. Each page reauthorizes through `catalogCall` and returns at most 20 listings plus the transactional count and event watermark. Queue data, notes, ratings and Notion URLs stay out of this scope.

1. Before an approved trial, verify the existing scheduled actor can fetch every page in an isolated workspace. Check denial after revocation and for unrelated workspaces, queue access and mutations. Keep receipts and identifiers private. An interactive read cannot clear this gate.
2. Supply the job’s already complete reference capture to `housingShadow`. Keep the same source, schedule generation and Site revision for the run. The adapter rejects incomplete or expired references, changed revisions or sources, catalog drift, repeated cursors, invalid aliases and snapshots over 2,000 sources. A stale result has no rows. Retain the last good Site snapshot, mark it stale in the existing job and restart from the first page after recovery.
3. Compare each original source ID and Listing ID, then group by the confirmed canonical home. Preserve per-source links, independent Stage and Check, dates, terms and measurements. Separate units can share one building URL. Keep null charges and travel times unknown. The rehearsal recognizes optional Checked (date) and Built (number) columns in addition to First seen and Useful. Never substitute the edit date or infer one area from another. Confirm private field names before handoff.
4. Review missing and extra records, duplicate source identities, alias counts, changed mappings and field differences privately. Require a second unchanged capture. Rehearse History returning to New and an absent listing. Never delete a manual card, household note or unrelated task. The rehearsal returns data for comparison only. No dashboard state is modified.
5. After separate approval and completion of the catalog gates, pause the existing job, drain older runs, take a final complete comparison and select one source in that job. Advance the source generation. Reuse its atomic revision check at publication, rejecting any change in generation, source or expected revision. Replace only imported Housing data. Resume the same schedule and verify an actual scheduled receipt and Site readback, including manual items.
6. For rollback, pause and drain again. Confirm the former source contains all intervening changes with a fresh full comparison. If it is behind, keep the last good snapshot and resolve differences privately. Once current, advance the generation again, restore the previous source and verify the next scheduled read and dashboard revision. Never start a second importer or reverse sync.

### Rehearse the Site handoff offline

Run `pnpm test --project setup catalog-site.node` with the synthetic Site and mocked housing grant. The existing job must supply the transport and store. Keep the comparison proof private. It records an observed snapshot and cannot authorize a source change.

- While Notion is selected, `rehearseHousing` independently reads both feeds twice. Require two complete, fresh captures with advancing reference times and identical export digest and watermark. A difference report includes counts only. No Site write occurs.
- Model a separately approved source selection by advancing the generation exactly once and preserving the dashboard revision. Keep the visible Notion snapshot until replacement succeeds. The store exposes `imported` only for D1 data in the selected generation. On first import `scheduledHousing` checks the proof against the origin, target, original revision and fresh export within 15 minutes of the first comparison. Subsequent reads reject watermark regression and changes under an unchanged watermark.
- Implement `replaceImported` as one atomic comparison of the entire selection followed by replacement of the imported partition and one revision increment. Retain manual cards, notes and tasks separately. Never expose a blind write. Verify the resulting revision and exact imported snapshot by independent readback even after response loss. A stale result after an uncertain write requires private reconciliation before retrying.
- Each imported partition carries a scope digest of the origin, installation, household, workspace and epoch. Never reuse an unscoped or mismatched import, even with an identical generation. Preserve the old snapshot separately, rehearse again from Notion and publish into a fresh generation after approval. During rollback comparison the actual imported cards and watermark must match both captures. A missing, incomplete or lagging partition blocks rollback.
- Before rollback, call `rehearseHousing` with the D1 selection and fresh captures of the previous feed. Resolve differences before changing the generation. The adapter never changes the source itself.
