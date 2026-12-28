# Should RentSwoop add a native importer?

**Hold.** Keep the current external intake owner. The [offline adapter](intake.md) demonstrates a handoff for synthetic fields only. No operator-confirmed provider format, paired correction times or measured route and Score coverage support a writer. Closing the prototype and design tasks does not authorize #95.

See the [household comparison](decision-outcome.md) for the current evidence gap and an offline rehearsal covering both cohorts.

## Evidence and bottleneck

Run `node apps/tg-bot/scripts/email.ts --demo` from the root. Three fictional mentions collapse to two distinct candidates. Ten of twelve input fields survive. One home lacks an office route and one lacks rent. Neither matches. Both still need costs, routes, verification and an independent Score for the Verified path. A field in an input file only bounds potential typing saved. The time to prepare and correct that file is unknown.

| Option                     | Work removed                                                       | Remaining work and exposure                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Local CSV handoff          | Can avoid retyping fields already available in a structured export | Preparing and validating the file, resolving conflicts and enriching records. No mailbox permissions. The current prototype accepts TSV only.    |
| Operator-run Notion writer | Could remove accepted-row copying after a preview                  | Still needs the export, schema checks, approval, narrow write access and reconciliation after lost responses. A new row may trigger an alert.    |
| Mailbox automation         | Could remove export preparation when a stable format is proven     | Adds delegated mail access, subscription renewal, backfill, parsing failures, drift detection and a competing writer unless cutover is explicit. |

No path supplies a missing measured journey or assessment by itself. Compare the same homes under the [paired pilot](pilot.md) and [worksheet](worksheet.md). Count missed worthwhile homes, failed setups, correct unedited fields, corrections, confirmed route coverage per enabled destination and compatible independent assessments. Keep the denominator of distinct attempted homes and report missing inputs separately.

For each pass, total active minutes for setup amortized over forecast batches, export, correction, entry, enrichment, reconciliation and maintenance. Include time to detect a changed template, update sanitized fixtures, rerun tests and check missed messages. Multiply minutes by the operator's hourly value divided by 60, add measured service costs and divide by distinct reference-worthy homes with a confirmed card. Use unavailable when the denominator is zero or costs are unknown. Repeat with one batch to expose short-search costs. Also compare active minutes per worthwhile decision. An accepted card cannot establish engagement.

## What would change the decision?

1. Obtain explicit permission for one representative sanitized structure. Check provider terms, allowed use, retention and deletion before collecting anything. Keep real mail out of fixtures and logs. Test one format offline, including duplicates, contradictions and missing fields. Fail closed on template changes.
2. Measure preparation and correction time separately from enrichment. Require at least five attempts and three valid pairs per cohort, at least 50% median paired entry savings, no additional worthwhile misses and no invented facts. If enrichment dominates, stop and address that first. Repeat on fresh batches before generalizing.
3. If justified, evaluate a local file preview first. Any writer needs a new affirmative decision and separate explicit approval. Mailbox access, OAuth grants, subscriptions, provider fetches, background jobs and automatic writes are excluded. Retain only anonymous metrics after reconciliation. Remove private working copies within 24 hours. Never discard an unresolved write claim before reconciling it.

## Fictional handoff rehearsal

A future preview would show the exact proposed changes, omissions, current blockers and possible delivery. Bind approval to the reviewed source, provider ID, page, fields and values. Recheck a complete [inventory snapshot](reconciliation.md) and affected page immediately before any authorized edit. Keep a single writer and refuse changes if exclusive editing cannot be established.

| Case                                                                                   | Expected decision                                                                                                                                                                                                       |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A direct alert and later digest both name sample:42 with different tracking parameters | Normalize the direct URL and match the exact provider ID. Reuse the unique page and preserve First seen. A replay proposes zero creates.                                                                                |
| sample:42 now reports a different rent or its URL identifies sample:43                 | Quarantine the conflict. Never replace a price, manual notes, Stage, routes, Score or votes. Resolve cross-posts separately.                                                                                            |
| An approved create times out                                                           | Keep the private claim. Reread by returned page ID if available and reconcile provider ID and canonical URL across complete inventory. One exact readback confirms success. Ambiguity or missing coverage blocks retry. |
| sample:44 has only an ID and rent                                                      | List the missing facts, leave absent costs unknown and withhold the write. Never manufacture eligibility.                                                                                                               |

If an authorized trial fails, stop new operations, reconcile outstanding claims and restore the previous single owner before resuming intake. Review the exact prior values privately. Reverse only confirmed changes that still match the approved diff without intervening human edits. Preserve delivery and vote history. Never delete a shared page or replay alerts automatically.

## Repeatable offline scenarios

Run `pnpm test --project setup decision-pilot-flow` to exercise the parser and the paired worksheet together. The normal CI suite includes these tests. Each fictional batch contains nine distinct homes and a repeated alert. Five simulated manual households alternate pass order. Four homes are worth reviewing under the independent reference.

- Clean intake saves 30% per decision over four batches and 0% over one. This merits another trial.
- One contradictory price quarantines a reference home. The median stays at 30%, but the additional miss requires investigation.
- Nine missing bedroom counts cost nine simulated correction minutes per batch. Entry savings fall to zero.

All times and explicit review decisions are synthetic. These scenarios establish no real provider coverage, household savings, or permission to enable a mailbox writer.
