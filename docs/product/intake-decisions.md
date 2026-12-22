# Reconcile observed intake

**Hold Gmail integration (#95).** The [prototype](intake.md) has no validated representative format. The synthetic prototype in #10 cannot validate a provider format. The [decision for #11](import-decision.md) is hold. The existing external importer remains the only writer. Require representative parsing evidence, correction time and route and Score coverage before reconsidering cutover. No OAuth, subscriptions or event replay.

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

Limit the file to 1 MiB, 2,000 inventory IDs, 1,000 processing events and 100 cards per event. Use opaque message keys and stable zero-based positions for retries. Each event supplies its receipt and attempt time in UTC with milliseconds. Provider aliases start with a lowercase letter, followed by up to 24 lowercase letters, digits, underscores or hyphens. Keys, IDs and optional unit aliases use up to 64 ASCII letters, digits, underscores or hyphens. Supply the canonical ID when available. Assign a shared unit alias only after corroborating a cross-post. Include every unparsed card with its own position. Use unknown for missing history even if inventory contains the ID.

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
