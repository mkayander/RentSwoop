# Rental search pilot worksheet

Copy the blank table outside the repository, once per paired batch. Follow the [protocol](pilot.md). Record counts and minutes only. For each duration distribution write median (observed count). Use NA for unobserved values.

| Measure                                                                      | Normal | RentSwoop |
| ---------------------------------------------------------------------------- | ------ | --------- |
| Cohort / pass order / forecast batches                                       |        |           |
| Raw alerts / distinct homes / reference-worthy homes                         |        |           |
| Setup outcome / assisted? / active setup minutes                             |        |           |
| Attempted homes / active entry minutes / enrichment minutes / review minutes |        |           |
| Source to row, median (n)                                                    |        |           |
| Eligible homes / without observed card                                       |        |           |
| Eligible row to card, median (n)                                             |        |           |
| All cards / duplicates / unique homes delivered                              |        |           |
| Ignored / unknown review / unresolved unique homes                           |        |           |
| Card to decision, median (n)                                                 |        |           |
| Worthwhile homes surfaced / missed                                           |        |           |
| All decisions / worthwhile decisions / explicit contact intents              |        |           |
| Active minutes per worthwhile decision, forecast / one batch                 |        |           |
| Paired savings %, forecast / one batch                                       | NA     |           |

For the normal pass, count homes surfaced through the ordinary workflow. Mark absent card or database stages NA. Unresolved includes ignored and unknown cases. Do not add these overlapping counts.

## Fictional worked pair

| Measure                                                                      | Normal             | RentSwoop           |
| ---------------------------------------------------------------------------- | ------------------ | ------------------- |
| Cohort / pass order / forecast batches                                       | Manual / first / 4 | Manual / second / 4 |
| Raw alerts / distinct homes / reference-worthy homes                         | 10 / 9 / 4         | 10 / 9 / 4          |
| Setup outcome / assisted? / active setup minutes                             | Existing / no / 0  | Success / no / 12   |
| Attempted homes / active entry minutes / enrichment minutes / review minutes | 9 / 18 / 6 / 6     | 9 / 9 / 4 / 5       |
| Source to row, median (n)                                                    | 9 (9)              | 4 (9)               |
| Eligible homes / without observed card                                       | NA                 | 6 / 0               |
| Eligible row to card, median (n)                                             | NA                 | 3 (6)               |
| All cards / duplicates / unique homes delivered                              | NA                 | 7 / 1 / 6           |
| Ignored / unknown review / unresolved unique homes                           | NA                 | 1 / 0 / 1           |
| Card to decision, median (n)                                                 | NA                 | 8 (5)               |
| Worthwhile homes surfaced / missed                                           | 4 / 0              | 4 / 0               |
| All decisions / worthwhile decisions / explicit contact intents              | 9 / 4 / 2          | 5 / 4 / 2           |
| Active minutes per worthwhile decision, forecast / one batch                 | 7.5 / 7.5          | 5.25 / 7.5          |
| Paired savings %, forecast / one batch                                       | NA                 | 30 / 0              |

Normal takes 30 ÷ 4 = 7.5 minutes per worthwhile decision. Assisted takes (18 + 12 ÷ 4) ÷ 4 = 5.25. Savings are 2.25 ÷ 7.5 = 30%. Charging all 12 setup minutes to one batch erases the gain. Entry falls from 2 to 1 minute per home. Review yield is 4/6, duplicate share 1/7, ignored share 1/6 and contact intent 2/5.

## Failure examples

- **Zero matches.** With four reference-worthy homes and zero delivered, record four misses, zero worthwhile decisions and NA for review yield, cost per decision and savings. If the reference set is also empty, the miss rate is NA.
- **Abandoned setup.** Stop after eight active minutes by choice. Count one attempt, zero successes and eight minutes spent. Mark the unrun pass NA. Keep the normal result if available.
- **Unobserved decision.** A sixth card has unknown review status at cutoff. Replace the example's ignored count with zero and unknown review with one. Keep one unresolved home and five observed intervals. Never infer a rejection or intent.

## Calculate paired results offline

Run `pnpm decision-pilot /path/to/anonymous.json` on a private copy. Use the same frozen reference set for both passes. Supply one row per attempt, including failures, with no names or identifiers. This fictional example corresponds to the worked pair.

```json
{
  "incident": false,
  "attempts": [
    {
      "cohort": "manual",
      "first": "normal",
      "forecast": 4,
      "reference": 4,
      "setup": 12,
      "assistedSetup": false,
      "success": true,
      "normal": {
        "attempted": 9,
        "entry": 18,
        "enrichment": 6,
        "review": 6,
        "decisions": 4,
        "missed": 0
      },
      "assisted": {
        "attempted": 9,
        "entry": 9,
        "enrichment": 4,
        "review": 5,
        "decisions": 4,
        "missed": 0
      }
    }
  ]
}
```

Choose feed or manual, then normal or assisted for the first pass. Setup, entry, enrichment and review use active minutes. Count only explicit decisions on reference-worthy homes in decisions. Record an unavailable pass as null. Mark a failed setup unsuccessful and leave its assisted pass null. Exclude no failed attempts. Follow the [stop and deletion rules](pilot.md). Record withdrawn consent by deleting the corresponding private worksheet.

The output includes counts and median paired savings percentages by cohort, by order, with setup amortized over the forecast and charged entirely to one batch. Entry savings use minutes per attempted home. Unknown or zero denominators return null. Check the original worksheet for the dominant cost, consent, missed homes and review yield before making any investment decision. No result authorizes a mailbox writer.

### Interpret the comparison

- Alternate the first pass within each cohort. Five attempts should split three to two, with valid savings observed in both orders. `check_order` flags a one-sided or unbalanced comparison. Keep the original observations and report the gap. Never replace participants to improve the result.
- `incomplete` flags a missing pass or a batch with reference-worthy homes but no usable savings comparison. Inspect zero decision counts alongside the medians. The [pilot stop and sample rules](pilot.md#decision-rules) still apply.
- `assistedMinutes` reports median active minutes per observed RentSwoop batch for entry, enrichment and review. Setup is separate. `dominant` names the largest median or returns null for a tie or no observations.
- `manualEntryHalved` tests the 50% median reduction in entry and correction minutes per attempted home. It remains null outside the manual cohort, under a safety, setup, miss or comparison hold, or when any entry pair lacks a usable denominator. A positive timing result alone cannot establish source accuracy or authorize a writer.
