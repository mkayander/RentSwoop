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
