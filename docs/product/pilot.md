# Does RentSwoop save time on worthwhile rental decisions?

This is a proposed pilot. All sample numbers are fictional and all thresholds are hypotheses. No analytics, integrations or recruitment are enabled. Use the [blank worksheet and examples](worksheet.md) locally.

## Compare the same search twice

1. Aim for five households that already have a structured feed and five that enter listings manually. Classify them by their ordinary workflow before setup. Keep the two cohorts separate.
2. With consent, have each household freeze its requirements and a batch of ten recent saved alerts, including any repeats. Count distinct homes privately. Before either pass, have a second reviewer apply the requirements to mark which homes deserve closer review. Resolve ambiguity before timing. Use the same reference set in both passes.
3. Alternate which workflow goes first within each cohort. Process the same batch normally and with RentSwoop, changing presentation order on the second pass. Keep ordinary notifications enabled. Simulate decisions without contacting anyone. Prior exposure may make the second pass faster, so report both orders.
4. Time setup separately from first configuration action to the first correctly predicted match or exclusion in a safe preview. For an authorized read-only [preview](../operations.md), use a controlled batch with a known expected count and compare the reported totals and reasons. Mark this endpoint unavailable if only the synthetic demo was used or the scan was truncated. Count active minutes including troubleshooting and record assistance. Stop at abandonment or 30 active minutes. Keep failed attempts in the setup denominator.
5. For each pass, end observation 24 hours after the batch becomes available. Do not wait for missing outcomes beyond that window. Count active work once, excluding idle waits. Include time correcting imports and filling in travel, cost and score fields. Record an explicit pursue or pass as a decision. A rating alone establishes neither a decision nor contact intent.

## Measurement rules

Record only relative durations in minutes and aggregate counts. Compute medians within each pass from observed intervals. Report the number observed alongside each median. Use NA for missing, inapplicable or zero-denominator results. Zero means an observed zero.

| Measure                 | Start and end or denominator                                                                                                                               |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source to row           | Receipt of a saved alert to first corresponding row, once per distinct home with both events. Includes waiting.                                            |
| Active entry            | Hands-on transcription and correction, divided by distinct homes attempted. Report enrichment separately.                                                  |
| Row to card             | First moment the row is eligible under the active policy to first confirmed card for that home. Count eligible homes without observed delivery separately. |
| Card to decision        | First card to explicit decision within the window, once per distinct home. Report unresolved cards separately.                                             |
| Duplicate share         | Extra cards for previously delivered homes divided by all cards. Count cross-provider repeats by home where established.                                   |
| Review yield            | Unique reference-worthy homes delivered divided by unique homes delivered.                                                                                 |
| Ignored share           | Confirmed unreviewed homes divided by unique homes delivered. Keep unknown review status separate.                                                         |
| Missed worthwhile homes | Reference-worthy homes never surfaced divided by all reference-worthy homes. An unresolved decision on a surfaced home is not a miss.                      |
| Contact intent          | Unique homes explicitly marked for contact divided by all homes with explicit decisions. This measures intent only.                                        |

Use **active minutes per worthwhile decision** as the primary measure. For each pass add entry, enrichment and review minutes plus one-time setup divided by expected batches in a search. Divide by the number of reference-worthy homes with explicit decisions. Fix the batch forecast before comparing, then recalculate with one batch to expose short-search costs. Savings equal 100 × (normal − assisted) / normal. Compare paired savings by cohort median with the number of valid pairs. Report failed setups, zero decisions and missing observations alongside that median. Never silently drop a failure or replace missing durations with zero.

## Decision rules

Stop immediately on unexpected disclosure, unintended messaging, invented costs or false verification. Stop a household's session on withdrawal. End the pilot after ten attempts or two weeks, whichever comes first. Do not expand a cohort to replace failures. With fewer than five attempts or three valid pairs in a cohort, report uncertainty and hold investment decisions.

| Observed pattern within a cohort                                                               | Proposed next move                                                                                                                    |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Fewer than four of five reach a correct unassisted preview within 15 active minutes            | Fix setup and diagnostics first.                                                                                                      |
| Entry dominates, including corrections                                                         | Test one intake format. Require at least 50% median reduction in paired entry minutes per attempted home before considering a writer. |
| Route or score enrichment dominates                                                            | Test an opt-in incomplete-data review queue before adding more sources.                                                               |
| More worthwhile homes missed than normal or low review yield despite fast intake               | Inspect rejection reasons and criteria before optimizing delivery speed.                                                              |
| At least 30% median active time saved with no additional worthwhile misses on any paired batch | Repeat on fresh batches before generalizing.                                                                                          |
| Otherwise                                                                                      | Investigate the largest observed time cost and rerun a small comparison.                                                              |

Use the [offline evidence report](worksheet.md#record-the-evidence-for-a-decision) to compare the two cohorts and select the next investigation. The current [import decision](import-decision.md) remains on hold pending representative observations. A synthetic rehearsal checks the calculations only. No report authorizes mailbox access or writing records.

Prioritize safety, setup and missed homes over speed. These small samples cannot establish market demand.

Keep all working notes local. Never collect names, identifiers, listing details, URLs, absolute timestamps or message content. Discard scratch timing notes after aggregation. Delete completed worksheets within 14 days of pilot end or immediately upon withdrawal. Share only cohort summaries and never commit completed sheets.
