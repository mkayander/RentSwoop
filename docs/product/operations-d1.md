# Operational D1 and recovery

This upgrade does not switch the catalog. Apartments, ratings, notes, dashboard and manual decisions stay in Notion. Keep the existing Telegram ledgers. Each paired installation has one D1 binding. Never use a public endpoint for operator data.

## Back up before activation

Freeze changes during a recovery drill. Retain the Cloudflare D1 Time Travel bookmark and a private full D1 export (including pre-existing batches, submission claims, votes and uncertain sends) outside Git. Only restore full exports into an isolated database. Do not copy an old delivery ledger into a running installation.

Export a private JSON object with the compact inventory source ID in workspace, journalComplete and queueComplete true only after terminal pagination, the six [journal](rental-journal.md) fields in rows, and queue entries with request (batch plus colon plus compact apartment ID), listing, state, result (original plain text), attempts and requested (creation UTC ISO milliseconds). Keep exact keys and decoded text. This portable snapshot contains private verification evidence. Do not put it in logs, tickets or CI.

```bash
umask 077
node apps/tg-bot/scripts/operations.ts export-notion < private.json > backup.json
node apps/tg-bot/scripts/operations.ts restore "$WORKSPACE" < backup.json
```

Use `export-notion` for connector rows. It projects the six fields in Worker order and aligns queue creation times to the minute precision of the Notion REST API. Decode Notion Markdown to original plain text before export, including line breaks, escapes and display text of links. Verify the same digest against D1 receipt. Keep the original timestamps in Notion. Use `export` only for already normalized snapshots. Restore an existing D1 payload and digest as issued without re-exporting.

The drill restores twice into disposable local D1 with remote bindings disabled. Verify counts, zero replay and an independent trusted SHA-256 receipt. The checksum detects corruption, it cannot authenticate an untrusted export. Keep the private Notion handoff as an independent recovery source. The Worker also retains one versioned backup in rental_backups per material change, with a canonical payload and digest. For version 1 copy those two fields to a private JSON file for the same drill. These snapshots share a failure domain with the live database. Monitor storage, the 1.75 MB payload cap, 20 pages per source, request limits and receipt freshness. Stop before limits and partition or migrate explicitly. No automatic pruning.

## Opt in

Deploy the signed-off release through the [release procedure](../operations.md). The existing paired Notion integration needs read access to a private journal and update access to its existing Verification Queue. No credentials in Notion. Only trusted operators should have edit access. Keep an existing completed queue row as a durable configuration anchor, without changing its state or evidence.

1. Add two rich text properties to Verification Queue, RentSwoop D1 and D1 receipt. On exactly one anchor set RentSwoop D1 to `v1:` followed by the compact 32-character journal data source ID. Leave all other rows empty. Do not add a synthetic request. For unattended upgrades the Worker applies the additive [journal](../../apps/tg-bot/migrations/0005_rental_journal.sql) and [backup](../../apps/tg-bot/migrations/0006_rental_backups.sql) schema only after a validated opt-in. The catalog tables are independent.
2. The importer and reviewer append only to the private Notion handoff. D1 owns committed events and verification work. The original D1 verification_requests ledger owns claims, submission retries, terminal settlement and summary eligibility. Notion carries the operator view and submitted evidence. Historical external reviews are retained without creating claims. The Worker checks submitted D1 identities against the complete queue and commits new events and a complete work snapshot in one transaction. Committed terminal details serve the existing results command. No Gmail credentials, new schedules or alert replays.
3. Read D1 receipt after the next five-minute cron. Require ok, a recent UTC hour, matching counts and a digest matching a canonical export. Confirm a second pass with the same revision and added=0. A missing, stale or hold receipt means incomplete replication. Check queue identity, journal read access, validation or storage according to the stage. Preserve both sources. Never replay a business action for a failed receipt. Scheduled clients must distinguish local handoff from durable acknowledgement.

For paired private clients see the [direct journal runbook](direct-journal.md). In direct mode the latest D1 revision is authoritative and can contain newer events than the archived Notion handoff.

## Separate private handoff

When the paired integration cannot read the original journal, keep it in place. Use a dedicated six-column transport database inside the private paired queue with the same operator access. Bind its source ID as the marker. Never use a public or team-wide parent. The existing reviewer alone forwards redacted events after every pass, including quiet hours. Read both unfiltered sources to completion, compare exact keys and decoded contents, append only missing validated events and verify read-back. Stop on duplicate keys, uncertain ownership, conflicting contents or missing pages. Report any lag on the next pass. The original journal can be ahead of the Worker between scheduled reviews. Check receipts against the transport snapshot. No second apartment importer or direct database credentials are required.

## Recovery

Disable ingestion by clearing the single marker and wait for in-flight work to drain. Keep Notion available. A rollback to prior code leaves both tables inert. Compare the latest trusted backup with the complete private handoff by key and exact payload. Restore missing handoff entries only after resolving conflicting keys privately. Never replace newer decisions with a stale snapshot. If operational storage is lost, test the backup first, then re-enable on the installation with intact delivery and submission ledgers. The same validated handoff rebuilds empty operational tables. If the ledgers are damaged stop delivery, restore the complete D1 export to an isolated binding, reconcile later claims and uncertain sends before re-pairing. Check receipt and replay again. Do not re-enqueue old work.

## Checkpoint inventory and isolated retention drill

Use a **trusted, frozen, single-workspace SQLite image** made in an isolated environment from the full private export. Never execute untrusted SQL. Include every table and index, finish the WAL checkpoint, close all connections, restrict directory access and store an independent SHA-256 receipt of this exact image. Keep the immutable original and an independently secured second copy outside the database. A sidecar, late change, revision gap, changed event, missing queue history or mismatched receipt blocks the drill. A checksum cannot prove upstream completeness. Compare the latest trusted Worker revision and digest separately before proceeding.

```bash
umask 077
tool=apps/tg-bot/scripts/checkpoints.ts
node "$tool" inventory "$IMAGE"
node "$tool" portable "$IMAGE" "$NEW_PRIVATE_JSON" < "$RECEIPT"
node "$tool" restore "$IMAGE" "$EMPTY_PATH" < "$RECEIPT"
node "$tool" rehearse "$IMAGE" "$OTHER_EMPTY_PATH" 7 < "$RECEIPT"
node "$tool" inventory "$OTHER_EMPTY_PATH"
```

Compare the first restore byte for byte and repeat to another fresh path. Run the operational D1 replay above and verify all ledgers, unknown sends, pending work, catalog epoch, cursor and latest acknowledgements against independent receipts. Only then rehearse keeping the latest seven revisions (minimum two) in a **new disposable copy**. This retains the complete event journal, queue head and other tables. Keep every earlier revision and pinned rollback point in the full private archive. This approach trades private storage for a self-contained restore without a delta chain. Rehearsal requires uninterrupted revisions from one. Never feed compacted copies back as full archives. An interruption may leave a private temporary file, never use it as a checkpoint. Start again from the sealed original. Roll back by discarding the rehearsal and restoring the full archive to a fresh path. No migration, live pruning or automatic policy is installed.

Inventory measures SQLite pages including indexes, payload bytes, snapshot frequency and growth over the complete interval. Delivery tables are counted separately. Freed pages remain reusable inside the copy. Avoid VACUUM to preserve implicit row identifiers and ledger ordering. Storage days project stored manifests and payload growth including all allocated part pages to a conservative 500,000,000 bytes. Payload days use net logical size change toward 1,750,000 bytes for v1 or 4,000,000 bytes for v2. Estimates omit future index, journal and catalog growth. Missing or nonpositive rates return null. Earliest known days excludes unknowns. Measure actual account and database storage separately before any decision. Investigate at 80% of either limit or 30 projected days. If near or over the payload cap, suspend new commits, retain complete private inputs and the last valid receipt, and require a partitioned format migration before resuming. Never truncate a snapshot or acknowledge a failed batch. Retention alone cannot resolve an oversized head.

Free limits checked 2026-12-29 against [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) and [Worker limits](https://developers.cloudflare.com/workers/platform/limits/). Measure account totals against 5 GB storage, 5 million rows read and 100,000 rows written daily, 100,000 Worker requests daily and 10 ms CPU per Free invocation. An isolated image cannot establish hosted headroom.

### Read-only hosted headroom

From `apps/tg-bot`, run `node scripts/checkpoints.ts inventory --live` with the existing private Wrangler configuration. It issues one read-only aggregate over up to 128 recent revisions in a single workspace, then lists database sizes in the same account. Keep the output private. It downloads no journal or queue payloads. Hosted index allocation remains unknown. Measure index pages on a verified frozen image separately. Reconstructed images can have a different page layout.

Compare the latest logical bytes and net growth against the current format cap. Account and database storage projections use growth from new v1 backup payloads only. They exclude other databases, index overhead, catalog changes and other writes. With segmented data, missing revisions or unreliable times, the affected projections stay unknown. Account headroom also stays unknown on denied access, duplicate entries or a mismatch with the bound database size. Check the sample duration and unknowns even when there is no warning. A short window cannot establish sustained capacity. Repeat measurements over representative intake before any handoff. Never run a [blocking D1 export](https://developers.cloudflare.com/d1/best-practices/import-export-data/) as a routine diagnostic.

## Optional segmented checkpoints on an isolated copy

Leave JOURNAL_CHECKPOINTS unset by default. First back up and restore the whole database. Apply [0011](../../apps/tg-bot/migrations/0011_checkpoint_parts.sql) on the disposable copy and upgrade every reader before setting JOURNAL_CHECKPOINTS to parts-v2 on the trial Worker. The migration is additive and repeatable. A missing table blocks a new segmented commit. The first material change stores a version 2 manifest plus workspace-scoped 128 KiB binary parts in one transaction. Repeated parts share storage. Inserts near the beginning can still change all subsequent parts. Keep the same canonical SHA-256, event keys and revision rules. Missing or corrupt data stops reconstruction. Do not copy a manifest alone as a backup. The full-image drill checks all parts, then the original digest. Use portable on the sealed image above to reconstruct the head for the operations.ts restore command. This separate replay starts its own local revision sequence. Check original revisions on the full restored image. The disposable retention rehearsal removes only unreferenced parts of the selected workspace after trimming history.

Measure CPU and memory before any activation. A trial rejects logical payloads at 4,000,000 bytes. Keep upstream inputs on hold rather than trimming history. Verify mixed v1 and v2 restores, idempotent acknowledgements and delayed writes before proceeding. To stop new v2 writes, unset the option only if the next complete payload fits v1. Keep the dual reader and parts table. Before downgrading readers require a verified v1 head with identical contents on a frozen copy. If the head exceeds the old limit, keep the dual reader and freeze ingestion until a compatible migration is available. Never roll back by replacing live ledgers with the old image.
