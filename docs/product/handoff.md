# Rehearse a catalog handoff

**Release decision — hold.** Keep Notion authoritative. The [Worker store](../../apps/tg-bot/src/catalog-runtime.ts) runs in the isolated workerd harness. There is no public switch, startup migration or change to the deployed scheduler. A real switch requires independent proof of authenticated scheduled access, control over every old writer, capacity, an exclusive projection adapter and explicit authorization. A successful interactive request cannot prove event-triggered or scheduled access.

## Repeat the acceptance and rollback checks

From the repository root, with the [pinned Linux toolchain](../../CONTRIBUTING.md), run

```bash
pnpm test --project worker handoff.worker catalog.worker journey.worker
pnpm test --project worker handoff.worker -t "isolated Worker handoff"
pnpm test --project worker handoff.worker -t "rollback restarts"
pnpm test --project worker catalog.worker -t "failure before and after"
```

These tests use local D1 and synthetic sources. Telegram requests receive mock responses. The journey uses the shared matcher, evidence parser, ranking, Telegram transport and D1 claims. It recreates the Worker adapter over persistent local tables, races reviewers and overlapping jobs, and verifies one summary and one intended property card. It checks that an estimate cannot qualify the home, independent fields can, and replayed votes, repeated intake and rollback preserve the original claim. An HTTP receipt does not measure user engagement.

## Select exactly one writer

Use the [catalog runbook](catalog.md) for adoption, mappings, grants, shadow measurement and rollout gates. The [handoff controls](../../apps/tg-bot/scripts/catalog-handoff.ts) assume one dedicated ledger per installation. Keep receipts and backups private.

1. Existing installations have no selector and continue using Notion. Under rehearsal, bind the expected workspace, mode and epoch once per invocation. Both notion and shadow route business operations to Notion. Only the isolated importer may update the shadow copy. Paused rejects normal operations. D1 routes ranked picks, individual rechecks, review settlement, summaries, regular alerts, votes and status to the catalog and existing ledgers. The [Worker routing checks](worker-catalog.md) cover the menu, email review, Promising and Availability with synthetic records. Keep hosted channels gated pending private validation.
2. Run `preflight` read-only. Require positive evidence for backup, tested restore, schema, mapping, parity, actors, operator view, headroom, drained work, fencing and final reconciliation. Stop on unknowns. Review outstanding requests, incomplete summaries and unfinished votes. Preserve historical and uncertain delivery claims. Freeze old intake, stop the old Worker and external writers, and drain in-flight calls before final reconciliation. An epoch cannot cancel an external call already made.
3. Run a full shadow overlap pass after freezing the old writer. Require a ready receipt with no changes or gaps. Move shadow to paused and use `hold` to retain stable references to arrivals still recoverable upstream. Call `activate` only with the checked gate record. It verifies the previous epoch, revision, counts and 15-minute limit, drains up to 20 held references into a durable replay queue and saves a rollback checkpoint before switching. Acknowledge each handoff only after idempotent downstream read-back. On more, repeat while paused. A newly arrived reference blocks the final transition. Replay retained intake only through the selected writer.
4. Instantiate a new selector after the epoch advances. Delayed jobs must retain their original epoch. Each D1 scan reads a consistent snapshot. An intervening review or edit invalidates its delivery claim. Failure, corrupt evidence or a conflicting mode stops the operation. Never retry through the other store.

## Recover after interruption

Pause the selected writer, fence outside actors, confirm outstanding work and retain events during the pause. Use `rollbackPosition` to recover the authoritative cursor and `restore` to apply at most 20 ordered catalog changes per pass. The adapter must independently verify each version, including vote and review updates. Repeat the same idempotent reconciliation after lost responses. A forged or stale cursor fails. Unconfirmed deltas and held intake keep the installation paused. Before the final transition require a matching source read-back and every gate, then rebuild the Notion selector at the returned epoch. Keep D1 delivery history, review receipts and all replay keys. Never restore an old delivery ledger over a newer one.

Monitor authority and epoch, outstanding work, hold count, projection lag, unexplained decision changes, duplicate attempts, uncertain sends and account headroom. Stop on drift or a missing client. Do not retry an uncertain Telegram send. The [private acceptance checklist](acceptance.md) tracks naturally occurring cases separately.

## External writer checklist

The installation owner records the pause time, last confirmed sequence, private evidence and elapsed recovery time for every row. Run the existing preflight before and after each drain. Acknowledging a held reference transfers it to the private replay queue. It does not authorize filing mail. Keep source records available until verified reconciliation. Abort on the first discrepancy. No CLI command here controls an external scheduler.

| Owner or client                | Pause and drain                                                                 | Verify before individual restart                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Old Worker and Telegram        | Freeze cron, webhooks and in-flight callbacks. Retain all delivery claims.      | No unfinished votes, reviews or summaries. Check exact original message mappings.                           |
| Gmail, search and recovery     | Pause each original trigger and preserve upstream event IDs.                    | Original filters and access still work. Check committed receipts and replay.                                |
| Reviewer, photo and enrichment | Stop scheduled and manual writers. Wait for writes or mark uncertain.           | Read revisions back and match all held references. Require unchanged epoch and valid grants.                |
| Operator and projection        | Freeze manual changes and revoke projection write access during the comparison. | Check complete source, notes, stages, ratings and one-way ownership.                                        |
| Private Site reader            | Pause publication, retain the last good revision and lock generation.           | Check complete read-only parity and generation before allowing one revision-checked publication.            |
| Journal clients                | Keep direct ownership unchanged and drain pending submissions.                  | Compare the current receipt with the independently restored head. Never rewind journal or delivery records. |

A restored journal revision is independent of the catalog watermark. Require a manifest tying the exact journal digest, backup time, catalog workspace, epoch, watermark, Site generation and policy to the same freeze. On mismatch discard scan progress, rebuild a complete snapshot on the isolated target and repeat two unchanged comparisons. If a grant expires during a pause, keep references upstream, refresh the original authorization and repeat evidence collection. Never launch another scheduler. Resume one original writer at a time after the separately approved transition, stopping on any stale readback. The local preflight checks current payloads and version continuity. An external writer capable of rewriting history and current state together still requires independent audit and fencing.

### Rehearse a coordinated pause

Run `pnpm test --project worker handoff.worker -t "coordinated external pause"` with local D1. The synthetic installation injects delayed grant revocation, an in-flight call, a changed source position, duplicate ownership, a Site generation change during intake, an incompatible checkpoint and a lost acknowledgement after a rating edit. It restarts from the last durable position and checks that both paused arrivals survive and the restored source contains one verified edit.

For a coordinated rehearsal the installation owner supplies a [WriterFence](../../apps/tg-bot/scripts/writer-fence.ts) as the last argument to both `activate` and `restore`. Use `rollbackPosition(paused, true)` after activation to require an exact checkpoint for the previous epoch. The unfenced overloads remain for local component tests, including abandoning a shadow before activation. They cannot establish external readiness.

1. Hold an exclusive external pause across the entire operation. Pin workspace, paused epoch, Site generation and freeze time in UTC milliseconds. For each of the twelve client categories pin a SHA-256 digest of its complete owner inventory, paused or absent status, and last external write. Include every installed task in its category. Exclude only independently confirmed reconciliation writes from the frozen source position. Keep their replay receipts separately. Keep the pins privately across restarts.
2. Provide an authenticated `inspect` adapter. Each call must obtain a fresh complete inventory under that lock. Record the observation time on the coordinator clock. Report zero outstanding operations and confirmed denial of old grants on fresh connections. For an absent category require independently verified absence of grants and jobs. An API error or missing access is unknown. Throw and stay paused. Never disable a real job to run this synthetic drill.
3. The coordinator probes before and after each external effect and again before switching. A probe older than a minute, predating the call or a freeze over 15 minutes old fails. Stop on any discrepancy. Retain the original paused references and confirm downstream receipts by their stable IDs before replay. After an expired freeze repeat the comparison and obtain new independent evidence. For rollback establish a new freeze at the new paused epoch.
4. Record elapsed time from pause through verified recovery, owner, last durable position, outstanding references and denial checks in the private drill log. Resume clients individually only under separate authorization. Probes cannot substitute for the lock or prevent an external system from violating it. No provider adapter is registered by default.

## Hosted capacity evidence

Pipe private aggregate JSON to `node apps/tg-bot/scripts/hosted-capacity.ts`. Exit 2 holds the headroom gate. A pass establishes only the arithmetic on operator-supplied measurements. Do not copy fixture timings or treat this as authorization.

Use hosted true, measuredAt (UTC milliseconds within 24 hours), storageDays (earliest projected storage limit), payloadDays and three objects named steady, peak and recovery. Each contains daily account totals reads, writes and requests including retries, peak accountBytes and databaseBytes, per-invocation maxima queries (D1 calls including batches) and external (external subrequests), samples, cpuP95Ms, cpuP99Ms and cpuMaxMs. Record at least 100 hosted invocations per phase. Separate incremental scans, full audits, initial migration and recovery in the private measurement log. Retain raw aggregate values with the utilization report. Missing measures, 80% utilization or 30 days or less to either limit require investigation. These margins are rehearsal policy.

For automatic calculation, keep the same account totals and storage peaks for each phase. Replace all six fields queries, external, samples, cpuP95Ms, cpuP99Ms and cpuMaxMs with an `invocations` array in **every** phase. Supply 100–100,000 distinct records per phase. Each record contains only numeric counters, for example:

```json
{
  "sequence": 1,
  "at": 1798646400000,
  "cpuMs": 2.5,
  "queries": 4,
  "external": 1,
  "reads": 32,
  "writes": 0
}
```

Derive sequence from a stable private invocation index unique across phases. Use actual UTC milliseconds for at, no later than measuredAt and within 24 hours of the check. Include retries as distinct invocations. Collect account totals for the same daily window covering each sample set. The tool rejects repeated sequence numbers and totals smaller than the samples. It computes nearest-rank CPU percentiles, maxima and sampled row sums in observations. Utilization still uses account-wide totals. Keep the underlying capture private and verify its completeness independently. Local measurements must set hosted to false.

Free limits checked 2026-12-29 against [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) and [Worker limits](https://developers.cloudflare.com/workers/platform/limits/). Recheck limits before any hosted trial.

## Pair a journal restore with the catalog freeze

With all writers paused, keep the full archive, the [restored disposable image](operations-d1.md#checkpoint-inventory-and-isolated-retention-drill) and an independent operator receipt private. Within 15 minutes run the following local check on the two standalone SQLite files. Never use a live binding. Keep the receipt outside Git.

```bash
node apps/tg-bot/scripts/restore-pair.ts "$IMAGE" "$RESTORED" < "$RECEIPT"
```

The input is a private JSON object with freeze and current fields. Capture freeze at the pause and current independently just before validation. Never generate the expected digest from the copy being checked.

- freeze includes image (trusted SHA-256), frozenAt in UTC milliseconds, journal (workspace, revision, digest), catalog (workspace, paused epoch, watermark, listings and reviews counts), siteGeneration, policy (the previous active scan policy fingerprint) and cursor (the exact worker-regular-v1 position or null if absent).
- current includes the paused catalog workspace and epoch, Site generation as siteGeneration, and policy recomputed with the pre-pause epoch and same Worker version, household, channel settings and Promising quota availability. Keep the private Site lock throughout the drill.
- Exit 2 holds the handoff. A legacy cursor missing an explicit epoch, a pending page or a mismatched position requires a fresh full audit on a separate isolated target. An absent cursor always requires full capture. Reconcile retained work before rebuilding. Repeat both comparisons and take a new freeze. Never overwrite the original.
- After a matched independent restore, supply the verified journal object as checks.journal to preflight, activate and restore. An installation with operational backups now rejects a bare restore flag. Journal continuity, exact events, settled claims and the last revision are rechecked during handoff. A late commit prevents the final authority change. An installation without journal rows or backups can omit this field.

The paired drill checks the catalog, verification, regular and Promising delivery and vote tables and their required indexes against the checked-in schema in memory. Different core DDL, including extra indexes, triggers, altered partial indexes or noncanonical export formatting, requires manual reconciliation. Inspect the migration history on the isolated copy. Never edit a sealed image to pass this check. Repeat the export and freeze after resolving any drift.

Every saved review must match the independent journal queue by request, listing, state, result, attempt count and creation timestamp. Historical reviews can exist without a delivery claim. Submitted work must have a settled batch and matching terminal evidence. Orphan votes, aliases without a root, missing delivery mappings, pending work, stale ranking pages and event drift block the restore. An unknown delivery outcome remains protected by its original claim.

Run `pnpm test --project setup restore-pair` to rehearse 2,000 synthetic listings and 500 reviews with re-sealed inconsistent images. No hosted resources are used.

This read-only consistency check cannot attest provider access, active scheduling, upstream completeness, a verified Site lock or authorization. Keep every other gate active.

## Readiness review, 2026-12-30 UTC

**Hold the switch.** The installed source remains authoritative. No production writer pause, epoch change or delivery replay was attempted.

| Check                    | Result                                                                                                                                                                                                                                    | Follow-up owner                                                                                                         |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Source capture           | Two complete reads agreed, including History and the queue. Some historical identities are missing and one media mapping failed.                                                                                                          | Catalog operator must corroborate each unit independently and reconcile unsupported media without changing the source.  |
| Evidence and comparisons | Review source validation failed. A partial import cannot prove parity.                                                                                                                                                                    | Reviewer must resolve provenance, then repeat both full comparisons at one clock with the delivery ledgers.             |
| Private host             | Separate shadow database and private service binding verified interactively. Two repeated reads agreed on all shared Housing fields. The full reference had unresolved omissions. Queue and receipt requests under that role were denied. | Installation operator must verify each real scheduled actor, the independent Site reference and revision guard.         |
| Recovery                 | Two matching operational captures, isolated local restore and replay passed.                                                                                                                                                              | Storage operator must verify the combined frozen restore and rehearse pause, late arrivals and rollback across clients. |
| Capacity                 | Snapshot measurements available. Hosted steady, peak and recovery samples and account-wide usage are incomplete.                                                                                                                          | Operator must collect all three profiles and reevaluate the current Free plan limits.                                   |
| Approval                 | Pending.                                                                                                                                                                                                                                  | The operator controls the stop decision. Preserve the existing schedule and source until the final review.              |

Keep receipts private. Re-read all gates before activation. Stop on any unaccounted arrival, unresolved delivery, stale writer, drift or loss of access. Observe at least one full scheduled cycle and an independent receipt for each enabled trigger before retiring any prior path.

### Recheck the installed source

Before importing, run `pnpm catalog:preflight --live` from the checkout. The command pins the Notion sources, reads all stages and the queue twice and compares the two captures in memory. It issues no writes. Keep the aggregate output private. A missing key requires independent identification even when another row shares its URL. Resolve invalid media or evidence separately. Never silently omit a rejected record.

Exit 1 indicates an unavailable check. Exit 2 means hold for a changed or stale capture, invalid identity, unresolved evidence or pending work. Exit 0 confirms source consistency only. The destination, recovery, delivery claims, external actors, capacity and operator approval still require independent checks.

## Offline readiness report

Use the [read-only report](../../apps/tg-bot/scripts/catalog-readiness.ts) from the repository root with a private JSON bundle on stdin. The command never contacts a provider. Supply the original and restored SQLite paths separately from the evidence when available. Keep all inputs outside the checkout with owner-only permissions. Do not include credentials. Never submit the bundle or raw captures to GitHub.

```bash
node apps/tg-bot/scripts/catalog-readiness.ts actors < "$bundle"
node apps/tg-bot/scripts/catalog-readiness.ts report < "$bundle"
node apps/tg-bot/scripts/catalog-readiness.ts report "$original" "$copy" < "$bundle"
```

Set version to 1, origin to the canonical HTTPS origin, and target to the independent pre-pause installation, household, workspace and epoch. Obtain evidence from trusted owners. The report checks internal consistency and cannot authenticate the exporter. Missing sections remain blocked. See the Bundle type for field names and [synthetic examples](../../apps/tg-bot/test/catalog-readiness.node.test.ts) for the shapes.

- **actors** contains independent [trigger pins](catalog-api.md), scheduler inventory, five confirmTrigger proofs and source set to original or simulated. Use a since timestamp within the last hour. The actors command exits 0 only for matching original evidence. Simulations, missing actors, stale observations or malformed inputs exit 2. Supply only fingerprints of grants.
- **comparison** repeats target and includes two consecutive complete source snapshots (first, second), shadow snapshot, shadow watermark, Worker policyDigest, complete policy, rating column, since timestamp, delivered key array, Promising floor and cap. The report reruns source validation and decision comparison at one clock. Supply timestamps in UTC milliseconds. Invalid, stale or partial captures cannot satisfy parity.
- **capacity** repeats target and includes the hosted capacity input as report. Review capacityReasons against the account limits above.
- **restore** repeats target and includes the restore-pair freeze and current objects. The paused catalog must be one epoch ahead with matching workspace, policy digest, watermark and counts. Require a verified cursor and both independent images. A missing cursor requires a full capture.

The report always exits 2 with a hold. Its blocker list comes from the catalog transition rules. Independently verify mappings, operator access, terminal work, all external locks and final reconciliation. Missing evidence, failed checks and operator approval remain separate. This report cannot switch stores or approve a deployment.
