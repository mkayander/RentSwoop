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
