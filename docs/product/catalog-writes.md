# Rehearse D1 writes and verification ownership

Keep the [catalog migration](catalog.md) on hold. The following path is internal to the isolated harness. There is no new scheduled task, public API or change to the deployed store. Run the tests on local D1.

```bash
pnpm test --project worker catalog-writes catalog.worker handoff.worker
```

## Actor permissions and retry

Use [catalogCall](../../apps/tg-bot/src/catalog-client.ts) after the host authenticates the actor. Grant only the operations in the [actor table](catalog.md#actor-gate). Reserve the shadow, telegram and enqueue actor names for internal use. Use one installation and one workspace per existing delivery ledger. A role with only queue access cannot see recovery owners. A supervisor with both queue and recover access can read the current claim owner.

Read the page, full provider key and current version before sending a command. Bind each command to the configured workspace, active epoch, actor and a unique replay key. After a lost receipt repeat the identical serialized command with the original replay key. Matching replay returns the original committed version. A different payload, a stale version, revoked credentials or a changed epoch fails. Reconcile against current state before constructing a new command. Do not retry with a newly guessed version.

- Intake preserves the first observation and manual fields on updates. New intake starts at New and ignores a supplied manual rating, route, assessment or decision. Omitted amounts remain unknown. Unknown values do not erase known amounts. Photo filling requires an empty field and supported cover.
- Operator stage, notes and rate commands are separate grants. Direct rate targets the default Rating column. A site with a custom column must keep direct rate disabled until its mapping is agreed. A Telegram vote uses the configured column.
- The [private queue adapter](../../apps/tg-bot/src/catalog-ledger.ts) supports one new apartment per batch. It atomically creates the request, review page and event and seals the batch. A duplicate request for an already active home cannot become a fresh request by replaying the skipped batch after completion. Larger existing batches retain their original request and summary keys. Do not split live batches to work around this limitation.

## Migrating an existing request

Apply the documented additive migrations to the isolated copy. No new columns are required on the original request or batch tables. Keep their primary keys, message receipts and delivery state. Backfill the full queue first. Join catalog_reviews.request to the exact Batch, colon and compact apartment page. Match Listing ID independently. Require one matching review, one matching apartment and the original source creation time. Missing or conflicting associations block adoption. Do not recreate an absent review or infer failure from missing evidence.

1. For Queued with a blank result, a claim moves one version to Working with an authenticated owner. No other owner may complete it.
2. For Working, inspect the current owner. Prove the old consumer stopped before a supervisor recovers the exact version and owner. Supply null only for an unowned migrated claim. The former owner loses write access to this version. Never clear an existing result to reclaim work.
3. For Done, Manual or Blocked preserve the human result and parse evidence against the original request creation time. Only Done can carry supported original terms. Failed and Expired require an explicit explanation and carry no structured estimates. Missing or invalid results need manual reconciliation. Never convert a missing result to a failure.
4. Settlement updates only an open ledger entry matching the version and exact durable snapshot. A restart can settle a result committed before interruption. An already terminal row cannot settle twice. The original batch summary claim remains the only sender. Leave an uncertain send protected. Verify historical completed batches without creating new claims.

## Vote compatibility and rollback

[Catalog votes](../../apps/tg-bot/src/catalog-votes.ts) check the webhook secret, owner, paired group and delivered message. Regular and Promising buttons resolve against the stored delivery and full listing identity. Recommendation buttons require the retained generation, unexpired message, unique active page and ID hash, and current private group membership. The transaction checks the delivery again and commits the catalog revision, replay receipt and vote together. A delayed or repeated Telegram update cannot overwrite a newer recorded vote. Preserve all earlier votes and both delivery ledgers.

Before rollback pause writes, drain open work and use the [fenced rollback](catalog.md#projection-and-recovery) with the saved checkpoint. Reconcile terminal results and ratings before restoring Notion. Keep claims and receipts across both transitions. A local pass cannot establish actual external actor access.

## Inventory read boundaries

Grant `read` with a host-selected inventory scope. A missing scope denies inventory reads, even on an empty page. The client cannot select a broader scope. Photo repair gets the listing key and listing and photo URLs. Intake gets the listing key, source URL, original date and supported intake fields. Review also gets stage, check, garage and pet information. These projections retain record identity, revision and lifecycle metadata while excluding the private page link, rating columns and notes. Only the operator scope returns the full inventory payload. Keep queue access separate.

The synthetic contract exercises these scopes on local D1. No live scheduled client has a supported route to this adapter. Keep the existing Notion workflow until an isolated integration trial can demonstrate access with actual grants.
