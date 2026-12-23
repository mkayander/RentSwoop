# Catalog migration rehearsal

**Hold live cutover.** Notion remains authoritative for all installations. The catalog is an isolated D1 rehearsal with no registered route, scheduler, public diagnostics or access token. A passing test does not establish that either scheduled assistant can call the contract. Keep current schedules, Contacts, Gmail intake, voting and summaries unchanged. Never mix live D1 decisions with Notion reads. No rollout is part of installation.

Run from the pinned Linux checkout.

```bash
pnpm test --project worker catalog journey verification commands
pnpm test --project worker catalog -t 'failure before and after'
pnpm test --project worker catalog -t 'aggregate D1 profile'
```

These commands run against local D1 and synthetic data. They exercise a populated upgrade, CAS conflicts, replay, alias reversal, a single delivery claim, review ownership, a bounded importer, comparison, projection failures and rollback. The separate journey exercises the existing delivery and summary path. No command here sends real messages.

## Upgrade and verification

For a fresh local database use [schema.sql](../../apps/tg-bot/schema.sql). For an existing v1.13.0 database, first rehearse export and restore into a separate private, disposable database and verify pre-upgrade counts, active request keys, votes, unknown deliveries and message IDs. Keep backups private. From apps/tg-bot, against the isolated local binding only, run

```bash
pnpm exec wrangler d1 execute DB --local --file=migrations/0001_catalog.sql
pnpm exec wrangler d1 execute DB --local --command="SELECT version FROM catalog_versions"
pnpm exec wrangler d1 execute DB --local --command="PRAGMA foreign_key_check"
pnpm exec wrangler d1 execute DB --local --command="EXPLAIN QUERY PLAN SELECT page FROM catalog_listings WHERE workspace='demo' AND stage='New' AND first_seen >= '2026-01-01' ORDER BY first_seen,page LIMIT 20"
```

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
| Scheduled discovery and external event intake | read, intake and separately approved photo                                               | Existing Notion importer only      |
| Designated scheduled reviewer                 | read, queue, claim, complete                                                             | One current queue owner            |
| Interactive operator                          | read, queue, notes, stage, alias, recover and rate as needed                             | Existing private operator workflow |
| Worker                                        | Read decisions, existing authenticated votes, claim and settle through internal bindings | Existing Notion Worker             |
| Monitor                                       | Contacts in Notion and separate watch adapter                                            | Existing monitor only              |

All catalog actor permissions above are **simulated**. Before any separately approved isolated trial record the client, actual trigger type, target, grant scope, operator, date, run receipt and disposition privately. For each interactive, scheduled and event client separately, prove pagination, read-after-write, a lost response, replay after restart, competing owner, stale epoch, revoked access, cross-workspace rejection and inability to call other operations. Verify the actual scheduled run, never substitute a chat. Reject duplicate owners and missing client support. A client unable to authenticate keeps the installation on Notion. No new mailbox consumer.

## Shadow and parity

Use [sourceSnapshot and backfill](../../apps/tg-bot/scripts/catalog-shadow.ts) with a dedicated isolated binding in shadow mode. The unfiltered inventory includes History and the full queue. Both schemas and all pages must succeed within 15 minutes and 20 pages per source. A permission failure is an error. On throttling respect the supplied wait. Restart traversal from the first page after interruption or cursor failure. No partial traversal supplies absence evidence.

The default backfill plan only reads. Explicit isolated-shadow writes at most eight changed rows per pass. The durable per-page source revision and receipt are the checkpoint. Repeating a full traversal supplies overlap and skips identical revisions. Replace the aggregate cursor after each pass. Resolve malformed or missing keys, changed First seen, collisions, archived pages and missing records privately. Do not remove any row on absence. Freeze the old writer and require a fresh final traversal showing unchanged counts, no invalid evidence and no pending, unresolved or mismatched records.

Compare both snapshots using the same clock, cutoff, policy, rating column and delivery keys. Require equal inventory, review ownership, risk holds, reasons, ranking and proposals. Incomplete, stale, invalid or mismatched reports block adoption. This harness never votes, claims, enqueues or projects. The parity exercise uses default Promising trial options and requires a separate check for custom settings or enabled channels.

### Capacity hold

The local profile uses synthetic current listings and includes index writes. It measures one D1 read statement after one bulk insert. Storage growth varies with page reuse. At a five-minute cadence there are 288 scans daily.

|  Rows | Read per scan | Reads per day | Initial writes | Approximate growth |
| ----: | ------------: | ------------: | -------------: | -----------------: |
|    32 |            33 |         9,504 |            160 |             20 KiB |
| 1,000 |         1,001 |       288,288 |          5,000 |            816 KiB |

These are lower bounds. Budget separately for the review read, event storage, historic ledgers, projection and account usage. Two equal-sized full reads per scan imply about 576,576 daily reads at the larger size. Backfill uses up to 36 SQL statements per eight changes including the guard, current snapshots and cursor. For 1,000 new rows allow 125 such passes, up to 4,500 statements and another full reconciliation. Allow at least three event writes per new listing plus cursor updates. Fetching both source schemas and 20 pages each can cost 42 external requests. Keep source capture separate from SQL batches and live scans.

Check [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) and [Worker limits](https://developers.cloudflare.com/workers/platform/limits/) before any trial. Free limits checked December 2026 include five million rows read and 100,000 written daily, 5 GB total and 500 MB per database, 50 D1 queries per invocation and 10 ms Worker CPU. Hosted CPU, peak subrequests, other account traffic and total history growth are unknown. Measure each separately under normal, peak and overlap conditions on an authorized isolated target before rollout. Reduce batch size and use incremental indexed reads first. No automatic paid upgrade.

## Projection and recovery

The [optional view](../../apps/tg-bot/scripts/catalog-view.ts) is disabled without an adapter. Use an exclusively controlled existing page, never create a second page. Only Stage, Notes, Rating, Photo URL, Rent, Fees, Parking, Beds and Useful project. Other columns, links, Contacts and private review text remain untouched. Direct edits conflict. Reconcile them privately through the operator command at the current version before resuming. If conditional ownership cannot be guaranteed, disable projection. A pass handles eight revisions, checks read-back after a lost response, stops on uncertainty and records lag by events and pages. Inspect permissions, respect throttling and retry only after reconciliation.

Use [preflight, hold and restore](../../apps/tg-bot/scripts/catalog-handoff.ts) in the isolated harness. The regular Worker remains on Notion. The prototype only fences clients using its contract. Never activate without proving every external writer and Worker path can be stopped.

1. Record each gate as pass, fail or unknown with private evidence. Require backup, restore, schema, mapping, parity, actor access, operator view, headroom, drained work, fencing and final reconciliation. Missing evidence means hold.
2. Pause writers, preserve an event checkpoint, drain requests and retain upstream events with stable hold references. Never lose unconfirmed sends. Recheck parity, authority and versions before changing the epoch. Delayed writers must fail. Use one store for scans, commands, reviews, votes and diagnostics.
3. For rollback pause D1, fence all writers, and run restore from the saved checkpoint. Apply at most 20 ordered deltas at a time including ratings and review results. Require idempotent read-back and drain retained references. Resume from the returned sequence only on success. Stop on any uncertainty. Reconcile the final snapshot before restoring Notion. Never roll back delivery claims or silently fall back.
4. Monitor queue ownership, summary claims, unknown sends, stale epochs, projection lag and quota. Record decision, date, blocked gates, fallback owner and next evidence. Current decision remains **hold** pending actual actor permissions, end-to-end Worker routing, exclusive Notion projection and hosted measurements.
