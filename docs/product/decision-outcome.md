# From saved alert to household decision

**Keep the current importer.** The product question remains open. There are no paired household observations available for this decision. Successful scheduled scans measure service health. They cannot establish setup effort, missed homes or time saved.

## What the rehearsal tests

Run `pnpm decision-pilot:demo` offline. The test in `pnpm test:flow` and CI exercises the same parser, regular matcher, review parser, shortlist and paired report. Each scenario repeats one fictional ten-alert batch across five simulated feed households and five manual households. The order alternates within each cohort. Nine homes are distinct and an independent reference marks four as worthwhile.

The first three counts below come from the software. All timings, reference judgments and pursue or pass decisions are invented inputs. The savings columns show the median change in active minutes per worthwhile decision with 12 minutes of setup spread over four batches.

| Scenario                                    | Regular matches | Picks | Additional misses per batch | Feed savings | Manual savings |
| ------------------------------------------- | --------------: | ----: | --------------------------: | -----------: | -------------: |
| Measured routes and independent scores      |               4 |     4 |                           0 |        41.7% |            30% |
| AI route estimates only, no external scores |               0 |     4 |                           0 |         8.3% |           3.3% |
| Conflicting rent on a repeated alert        |               3 |     3 |                           1 |        22.2% |           6.7% |

In the first case, all five simulated feed setups meet the 15-minute target. Manual entry including corrections falls from 18 to 9 minutes. Charging the full setup to one batch leaves 4.2% feed savings and zero manual savings. In the second case, estimates support provisional decisions while enrichment takes the most time. In the last case, a quarantined home needs review even though manual entry time still falls by half. Every pick has incomplete costs and none qualifies for contact. No card is sent.

## Next investment

Use the existing provisional shortlist to test whether reviewing incomplete homes reduces enrichment effort. Keep estimates labeled and measure any missed homes independently. Leave [native intake](import-decision.md) on hold. The rehearsal provides no evidence of real provider coverage or household savings.

Follow the [paired pilot](pilot.md) and [anonymous worksheet](worksheet.md) with consent. Report setup failures, order effects, single-batch sensitivity, correction time and missed homes alongside the two cohort medians. Revisit the decision after five attempts per cohort. A positive result warrants a repeat with fresh batches. A writer needs a separate affirmative decision.
