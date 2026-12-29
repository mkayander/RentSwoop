# Direct journal connection

Keep Apartments, human decisions and the dashboard in Notion. The optional owner-only MCP client sends six redacted journal fields to the same paired Worker that commits D1 revisions. Never place tokens, mail bodies, addresses, contact data or Gmail identifiers in requests, Git, report text or automation prompts.

## Pair an installation

1. Keep the existing [operational handoff](operations-d1.md). Verify backup restore, D1 receipt and a clean replay before upgrading. Deploy the Worker first. It accepts POST /api/rental/v1 only at the configured HTTPS ATLAS_ORIGIN. The original Notion integration and the private Verification Queue must be restricted to trusted administrators. Queue edit permission includes client provisioning authority. Do not use shared or public tables.
2. Deploy [the server module](../../apps/tg-bot/connector/index.js) as an owner-private Site with MCP capability. Generate an independent P-256 signing pair using Web Crypto or an equivalent standard library. Store the base64 PKCS8 private key as RS_KEY in the Site secret store. Also configure RS_OWNER as the owner's verified email, RS_WORKSPACE as the compact Apartments source ID and RS_ORIGIN as the exact Worker origin without a trailing slash. Never reuse bot, Cloudflare or Atlas credentials. Retain the raw uncompressed public key as base64url without padding.
3. On the existing single queue anchor change the marker from v1 to `v2:<compact transport source>:probe:<public key>`. The cron reads the original source and applies [0009](../../apps/tg-bot/migrations/0009_direct.sql) additively. The private probe receipt includes the configured API origin for pairing. Require a recent ok and journal_status with matching revision and digest. Probe cannot read rows or append. A signed request binds protocol, method, destination, workspace, millisecond time, random nonce and exact body. Requests expire after 60 seconds. A nonce can be used once. Renewal runs on five-minute ticks. Authorization expires after 15 minutes without successful renewal.
4. Switch probe to merge for validation. D1 preserves direct events while unioning unique events from the original transport. Never run two writers for the same decision. Test the actual Gmail event and scheduled reviewer separately. Require live authenticated receipts, complete read-back, recovery on failure and stable replay. Interactive access cannot prove a background client works.
5. After successful independent runs, drain both clients, reconcile the original journal against D1 and retain the prior databases privately. Switch merge to direct. The cron will still settle verification work and refresh authorization but will no longer read the intermediate database. Verify mode, count, revision and digest. Re-enable the clients only with the direct instructions below. No reimport, double filing, summary or catalog switch is part of activation.

## Preserve the original Gmail trigger

A scheduler summary can show an unscheduled task even while Gmail monitoring is active. Never submit that placeholder as a replacement schedule. In [ChatGPT Tasks](https://chatgpt.com/tasks), open the existing importer's action menu and choose **Edit**. Check the original task identity, monitoring state, event type and every filter, including the complete sender expression. If any rule is missing or truncated, leave the task untouched. Do not recreate the subscription or use a polling substitute.

With authorization, edit **Instructions** only. For merge verification, append the check below to the original instructions. Keep existing intake, deduplication, photo, filing and notification rules. Save, reopen from a fresh page and compare the entire trigger and original instruction text. Confirm the same task is still monitoring. On an uncertain save, inspect before retrying.

Wait for a genuine eligible message after the verified edit. Match that run's private result to the connector outcomes and D1 receipt. A silent run without a verifiable result remains pending. Keep operator reads outside the evidence window where possible and flag overlapping activity. Remove the diagnostic when replacing the journal instructions during the drained handoff.

## Verify each actor

In merge mode keep the current event owner. At a real mail trigger and a normal scheduled review, independently check journal_status and read a previously committed Live event of the corresponding kind. Compare the six decoded fields with the private journal. Replay that exact event only after an exact match. Require added=0, identical revision and digest, then verify the event again. A new input arriving during a test belongs to the current owner. On drift repeat the comparison at a fresh revision. Keep only the role, time, counts, revision and verification outcome in the private rollout record. Report an unavailable or paused tool separately. A job completion flag or an independent diagnostic task cannot prove that the configured actor succeeded.

After both roles pass, drain in-flight work and verify the full export and restore. Replace the old journal ID with `"directJournal": true` in the automated profile with rental checks enabled. Compare both [task templates](../setup.md#scheduler-handoff) with the saved instructions and preserve the original Gmail event filters. Remove the review copy step. Verify the direct receipt before resuming the original owners. Confirm fresh Mail and Home writes, complete read-back and unchanged counts on retries over multiple independent runs. Keep the old databases privately as read-only recovery evidence. Monitor for edits to either archive, missed decisions, reopened requests and repeat delivery claims. Any discrepancy suspends retirement.

## Direct client contract

Use journal_status first. In direct mode use journal_read at that revision, following next until null. Filter by subject for recovery or page through all rows for the quality report. On drift restart the read. Follow the [journal rules](rental-journal.md) and supply only complete six-field events. Append Live or Review batches of at most 25 and 64 KiB with the expected revision. Preserve keys across retries. The response follows an atomic backup and journal insert with read-back. Verify each stored decision by subject and exact payload before Gmail filing. A stale revision or unknown response requires another status and read. Reconcile equivalent prior decisions. Never replay a property write. Stop on conflict or unavailable tools. Keep mail recoverable and carry the last safe checkpoint. Retain unsupported and unresolved positions.

Use the current D1 backup for restore. Direct mode can advance beyond the old Notion archive. Do not attempt to rebuild it from an obsolete archive. Preserve every newer event and delivery claim. On rollback pause clients and select probe to prevent writes. Wait for the next receipt or the authorization lease to expire. Reconcile newer D1 rows into the handoff by exact event before returning to v1. Clearing the anchor disables replication and revokes the grant at the next successful configuration read. Rotate the key pair before resuming after suspected compromise. Never delete the existing database to reset a client.

## Inspect connector outcomes

Check the owner-private Site logs for fixed RentSwoop operation labels. A status reports the mode. Read pages report more or last. An append reports unchanged for zero additions or committed for new entries. An unconfirmed result requires reconciliation. Never log arguments, identifiers or receipt contents. HTTP 200 alone also covers MCP errors. Match the time window to the actual task history and inspect its own verification result before attributing an operation to a particular task. A terminal page alone cannot establish that all pages were read.

### When Sites logs stop advancing

Console output and platform invocation logs share a delivery path. Both streams went stale while independently verified signed calls still reached the Worker. Neither the Sites API nor a successful request establishes why an individual provider record is missing. Request successful events explicitly (errors_only false, limit 100) and check the returned time range. The API accepts up to seven days. [Cloudflare retention and sampling](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) can further restrict coverage.

For an owner-private Site deploy the connector module as `dist/server/index.js`, set `"d1": "DB"` alongside the existing MCP capability in the Site hosting manifest and copy [the connector migration](../../apps/tg-bot/connector/drizzle/0000_connector_outcomes.sql) into the Site's root `drizzle/` directory. Sites applies it before activation. This is a separate Site database. Never apply this migration to the paired rental database. Keep access owner-only. No new MCP tool or HTTP route exposes logs. Without the binding existing installations continue logging to the console. To roll back, restore the previous Site version and retain the additive table privately. No journal rollback or grant change is needed.

1. In the owner Sites database overview select DB and read `connector_outcomes` through the final page. The connector keeps the latest 256 records by insertion order, each with UTC epoch milliseconds and a fixed label only. Writes are best effort. A storage warning, a missing binding or rotation can leave gaps. Refresh if the window changes during pagination.
2. Compare with an independent run interval and expected ordered labels. For a single isolated operation, pipe a private JSON object like the synthetic example below to `node apps/tg-bot/scripts/connector-coverage.ts`. Use the same format separately for provider labels after removing the RentSwoop prefix. The offline check prints only coverage. A stale, missing, incomplete or ambiguous window exits 2. Equal timestamps and overlapping operations cannot establish order. Even a match does not identify a caller or prove delivery.
3. Confirm the original task result, authenticated journal read-back and Worker receipt independently. Wait for the next cron for a lagging receipt. Never repeat an append, filing or catalog edit to produce a log entry.

```json
{
  "start": 1000,
  "end": 2000,
  "expected": ["journal_status direct"],
  "rows": [{ "recorded_ms": 1500, "label": "journal_status direct" }]
}
```

## Audit paired actor evidence offline

Keep merge mode. With separate authorization for the two original trigger checks above, an operator can stream their results privately to `node apps/tg-bot/scripts/actor-audit.ts`. This offline command makes no connections or changes. Do not retain or log the input. Supply a JSON object with version 1, expected and captures. The [synthetic test](../../apps/tg-bot/test/actor-audit.node.test.ts) shows the shape.

- expected contains mail and review fingerprints of the independently pinned original task configurations including owner, task identity and full filters or cadence. target is the fingerprint of the original paired installation. Use lowercase SHA-256 hex of the same stable serialization in both sources. A missing original trigger or incomplete configuration blocks the audit.
- captures must contain one entry per original role. Use role mail with trigger gmail and a Mail event, and role review with trigger clock and a Home event. Include task and target fingerprints from the corresponding run, run (distinct execution fingerprint), time (UTC milliseconds), and original true only after checking authentic task history. A manual run, background diagnostic, trial household or generic HTTP success is insufficient.
- For each capture provide reference (the decoded six-field Live event from the independent private journal), status (journal_status result), before and after (complete ordered journal_read subject page arrays at that same revision), request (the exact one-row journal_append arguments) and replay (its response). Use decoded operation results, never a transport success code. Keep the two original owners until all handoff gates pass.

Exit 2 means hold. A successful result contains only aggregate outcomes. It checks consistency of the supplied evidence and cannot authenticate the scheduler or prove that the claimed run occurred. Do not promote synthetic inputs to operational receipts, change ownership, file mail or retire the transport on this output alone.
