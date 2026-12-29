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

The drill restores twice into disposable local D1 with remote bindings disabled. Verify counts, zero replay and an independent trusted SHA-256 receipt. The checksum detects corruption, it cannot authenticate an untrusted export. Keep the private Notion handoff as an independent recovery source. The Worker also retains one versioned backup in rental_backups per material change, with a canonical payload and digest. Copy those two fields to a private JSON file for the same drill. These snapshots share a failure domain with the live database. Monitor storage, the 1.75 MB payload cap, 20 pages per source, request limits and receipt freshness. Stop before limits and partition or migrate explicitly. No automatic pruning.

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
