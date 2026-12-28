# Reconcile observed intake

**Hold the native Gmail importer (#95).** The [prototype](intake.md) has no validated representative format. The synthetic prototype in #10 cannot validate a provider format. The [decision for #11](import-decision.md) is hold. The existing external importer remains the only writer. Require representative parsing evidence, correction time and route and Score coverage before reconsidering cutover. No OAuth, subscriptions or event replay.

After successful creation, the existing importer may fill empty [Location evidence](location.md#optional-location-evidence-and-migration) from a structured neighborhood or street field on that same listing. Read the exact page and provider-qualified listing back before and after the write. Never overwrite operator corrections, infer a pin, or change Housing facts. Missing optional schema must not block intake.

Use `pnpm intake:report /absolute/private/file.json` on an operator-redacted snapshot. Compare received rental alerts across labeled and unlabeled mail with [complete inventory](reconciliation.md) for the observation window. Include late arrivals with overlap. Use read-only evidence without marking mail read. Check upstream search filters separately because a two-bedroom minimum hides one-bedroom exceptions before intake. This CLI has no network operations or persistence.

```json
{
  "version": 1,
  "mailComplete": true,
  "inventoryComplete": true,
  "inventory": ["sample:42"],
  "events": [
    {
      "key": "e1",
      "provider": "sample",
      "received": "2026-01-03T10:00:00.000Z",
      "processed": "2026-01-03T10:02:00.000Z",
      "labeled": false,
      "expectedCards": 1,
      "cards": [
        {
          "position": 0,
          "id": "42",
          "outcome": "imported",
          "reason": "read_back"
        }
      ]
    }
  ]
}
```

Limit the file to 1 MiB, 2,000 inventory IDs, 1,000 processing events and 100 cards per event. Use opaque message keys and stable zero-based positions for retries. Each event supplies its receipt and attempt time in UTC with milliseconds. Provider aliases start with a lowercase letter, followed by up to 24 lowercase letters, digits, underscores or hyphens. Keys, IDs and optional unit aliases use up to 64 ASCII letters, digits, underscores or hyphens. Supply the canonical ID when available. Assign a shared unit alias only after corroborating a cross-post. Use unknown for missing history even if inventory contains the ID.

## Count cards before extracting links

The external importer counts property cards in reading order before extracting URLs, matching inventory or applying filters. Record that total as `expectedCards` (0–100) on the message. Count photo and title links inside one card once. Exclude navigation and generic search links. Keep two distinct cards even if their links repeat. Give every candidate a zero-based position and a decision. A card with no usable link gets `unmatched/parse`. Use `unmatched/identity` for ambiguous unit identity. Never infer the count from extracted links, saved rows or a mailbox label.

Keep the same key, provider, receipt time and original positions on retries. Include only changed decisions if desired. Known totals must agree across attempts. A count on any attempt allows an empty `cards` array to expose an entirely skipped digest or update only the label on retry. A confirmed unit alias follows the exact provider and ID across retries and portal comparisons. A repeated position in one attempt or a position beyond the message total invalidates the ledger. For a three-card digest with decisions 0 and 2, record position 1 on retry to reach three decisions.

`cardCoverage` counts messages by status and groups totals by provider and latest label state. An observed gap proves incomplete coverage. Older v1 records may omit the total. Consecutive positions then leave coverage unknown because trailing cards may be missing. Overall status is incomplete if any gap exists, unknown for no messages or any remaining unknown total, and complete otherwise. Portal comparison requires complete card coverage as well as complete history.

`missingDecisions` counts uncovered positions. `unresolved` counts existing decisions needing follow-up, with a breakdown in `unresolvedOutcomes` for deferred, unmatched and other unresolved cards. A deliberate rejection accounts for a position. Complete coverage can still require follow-up. Top-level `missing` counts identified mentions absent from complete inventory. Review both label states even when the inventory matches every extracted ID.

| Outcome   | Permitted reason              |
| --------- | ----------------------------- |
| unmatched | parse, identity               |
| rejected  | seasonal, suspect, policy     |
| duplicate | repeat, cross_post            |
| deferred  | incomplete, allowance, review |
| imported  | read_back                     |
| ambiguous | lost_response, conflict       |
| unknown   | missing_history               |

Latest decisions count once per message position. Late counts receipts older than a previously processed message in processing order. Repeated mentions across messages remain separate. Unique units require known IDs. Lag pairs the earliest receipt per reconciled unit with its earliest proven successful import, using median and nearest-rank p95 milliseconds. A missing inventory ID is an observation alone. Incomplete inventory leaves absent IDs unknown. Recheck duplicate keys, uncertain writes and missing readbacks manually before any separate recovery decision. Never replay from the report.

Keep only these redacted fields outside Git with owner-only permissions. Never include mail content, real message headers, account links, contact information or credentials. Delete working files on reconciliation or within seven days. Retain anonymous totals only.

For installations with the [private journal](rental-journal.md), retain the approved six-column decision records. The seven-day cleanup applies to transient exports. Verify journal read-back before filing.

When enabled, follow [post-import rental checks](rental-checks.md) before filing and run the independent read-only audit once daily. Preserve the one-writer rule.

## Archive completed rental alerts

The optional `archiveProcessedMail` setting adds a final step to the existing external mail task. The scheduler uses the connected Gmail account. The Worker receives no mailbox credentials. The offline report exposes only the number of eligible messages in `archiveEligible`. No new polling, subscription or Notion schema change is needed.

1. Restrict the input to genuine rental alerts. Exclude newsletters, account mail and unrelated messages in the same thread. Keep an in-memory mapping from the opaque message key to the exact Gmail message ID. Never derive it from a listing ID or conversation.
2. Require complete mail and inventory reads, a known positive card count and a final outcome at every position. Verify imports and changed terms by reading back the exact Notion identity, URL and intended values. Include corroborated alternative IDs once per matching page in the inventory index. An intentionally rejected card counts. A duplicate needs one confirmed match. A properly saved Pending listing can qualify even while a later property review is pending. A missing, ambiguous or deferred card holds the entire message in Inbox. A previous intake label alone proves nothing.
3. Resolve the exact user label `🏠 RentSwoop/Обработано` in this account. Create the parent and child if missing and recheck the label ID. Add that ID and remove only `INBOX` in one Gmail message modification. Preserve `UNREAD` and every unrelated label. Never modify a whole thread, delete messages or run a sender-wide archive.
4. Read the message back even if the response was lost. Skip already completed messages. After a successful read, retry missing changes once. Report uncertain results without replaying Notion writes. On a Gmail outage, finish independent intake work and retry only filing after reconciliation.

For code-based importers, [archiveProcessedAlerts](../../apps/tg-bot/scripts/mail-archive.ts) accepts the validated ledger, private bindings and an authorized connector. Bind `resolveLabel` to an exact user-label lookup with create and recheck, `read` to fresh message metadata and `modify` to Gmail batch_modify_email. The caller owns alert classification and read-back evidence. Keep real IDs out of ledger files and logs. Run `pnpm test --project setup mail-archive.node intake-report.node` to exercise the contract with a fake connector.

Verify the next natural alert against the saved record and Gmail labels. Backfill only on explicit request with evidence of completed processing for each message. To disable filing, unset the option and restore the previous task prompt without changing its triggers. To undo a batch, restore Inbox only for IDs that originally had it and remove only the newly applied label from the affected IDs. Messages remain searchable in All Mail.

## Compare portal contributions privately

Use the [discovery pilot](discovery-pilot.md) period and aliases in the existing intake ledger. Run `pnpm intake:report /path/to/private-ledger.json` locally. Add this optional top-level member for a half-open UTC window ending at midnight. Days defaults to 14 and accepts 1–90.

```json
{
  "comparison": {
    "end": "2026-02-01T00:00:00.000Z",
    "days": 14,
    "coverage": {
      "idealista": "complete",
      "fotocasa": "partial",
      "habitaclia": "unknown"
    },
    "undated": { "yaencontre": ["opaqueEvent"] }
  }
}
```

Use complete only for confirmed subscription and full history. An omitted portal has unknown coverage. An empty count cannot establish zero supply. Supply anonymous keys separately for messages with unknown arrival times. Reuse message keys and card positions across replays, including migration. A late processing time never changes receipt order. Include pre-window history to identify existing homes.

Assign unit aliases only after confirming the exact unit. Cards without a confirmed identity or with ambiguous outcomes contribute mentions but cannot win discovery. Optionally add eligible (boolean from the shared matcher), lease (residential or seasonal) and pets (yes or no) on individual cards when evidenced. Omit unknowns. Counts distinguish repeated mentions, distinct provider IDs and distinct homes. Shared homes can appear under multiple portals. Simultaneous first observations are ties. Enrichment counts homes with a newly observed lease or pet value after first receipt, including contradictions. Treat firsts as observed leads only, especially on incomplete history. Keep output private and fold aggregate counts into the existing review. No new mail reader or notification is required.
