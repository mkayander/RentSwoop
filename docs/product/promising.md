# Promising alerts

## Evaluate privately

Use `pnpm assistant promising` for fixtures. Use `pnpm assistant promising --live --start YYYY-MM-DD --fit-floor 75 --cap 3` for counts on one current snapshot, substituting the actual installation date. Only `--details` with a single exact listing ID reveals individual evidence. Keep private output outside the checkout. The report reads the optional [Housing facts column](../notion.md#optional-operator-evidence) and the existing verification queue. Missing setup dates use the rolling seven days and keep the decision on hold. Missing inventory means unknown coverage. An unavailable or invalid queue defers provisional decisions. No claim, delivery, vote or review request follows from a report.

Compare the same cohort and observation times across the normal Early and Verified rules and the trial. Regular matches take priority, even if D1 would suppress them. Count each additional home once and record the time to its first regular match separately from unmatched expiries. Compare meaningful time gained, owner-confirmed worthwhile homes, redundant alerts, and false positives such as disqualifying leases or changed prices. Compare actual accepted cards privately against delivery history. Quota simulation assumes no earlier claims today. Rejection reasons overlap. Hold rollout until representative observations and owner feedback support the additional noise. A report never authorizes activation.

The trial uses Ranking v5. It considers only current Pending, Blocked and incomplete Verified picks with reliable geographic area, a safe direct link, known bedrooms and sufficient Fit. It excludes dislikes, duplicates, material conflicts and known policy failures. Estimates contribute provisional context only. A stale review over 24 hours old defers selection. Unreviewed homes remain explicitly uncertain. No trial changes external Score, measured routes or contact readiness. Order is descending Fit, earliest expiration, then Listing ID.

## Optional layout exception

Set `workspaceException: true` in the private SEARCH_POLICY or use `--workspace-exception` for a CLI scenario. Set upstream saved searches to allow one-bedroom homes and ensure intake retains one-bedroom candidates for review. A two-bedroom upstream filter hides them before ranking. Do not relax other intake constraints. Unknown layouts remain review-only. Contradictions or an unusable position exclude the exception. Confirmed layouts can enter Promising. Studios remain excluded. Regular Verified and Early rules are unchanged, including the two-bedroom Early minimum. Omit the option for legacy behavior.

## Installation and rollback

Leave PROMISING unset on legacy installations. After approval, back up D1 and apply the idempotent `CREATE TABLE IF NOT EXISTS promising_alerts` and `CREATE INDEX IF NOT EXISTS promising_day` statements from [schema.sql](../../apps/tg-bot/schema.sql) to the existing database before setting any value. Verify both objects and the paired group. Configure the verification queue and optional column first. Use PROMISING=on only with separate approval. String settings PROMISING_FLOOR (1–100, default 75), PROMISING_CAP (1–10, default 3) and PROMISING_ZONE (IANA, default Europe/Madrid) are private Worker variables. Simulate the same values explicitly in the CLI.

The regular scan runs first. An enabled trial uses the same Worker tick and inventory reader, refreshing the active cohort, votes and queue before claiming. External data can still change after the last read. A single conditional D1 insert enforces the group calendar-day cap including clock changes. The cap counts claims, including uncertain sends. Deferrals consume no slot. No automatic review is queued.

Regular claims suppress all future provisional cards. A provisional claim suppresses repeat provisional and redundant Early sends. Only an accepted provisional card for the exact page, listing and group permits a single later Verified card via the normal alert claim. Both delivered message bindings remain valid for owner votes. A sending or review state blocks automatic replay and promotion. Resolve uncertain outcomes privately. Batch summaries remain independent.

Set PROMISING=off to stop new trial cards while retaining prior bindings and suppression. Keep the table, index and off setting after any real claims. Never clear claims for rollback. Only before the first claim, verify the table is empty, remove the variable and drop the optional index and table to undo migration. Older code ignores this history, so avoid downgrading with outstanding claims.

## Recover an incomplete preview

Read `diagnosis` in the preview or `diagnostics.diagnosis` in `pnpm assistant doctor --live`. The stage, reason and next action contain no listing text. A queue marked `not_attempted` says nothing about queue access. Validation counts cover the full read. To investigate a known unit privately, append its exact provider-qualified ID and `--details` to the preview.

| Result                                        | Operator decision                                                                                                                |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Missing Housing facts or wrong type           | Hold. Follow the [optional upgrade](location.md#optional-location-evidence-and-migration) or restore Text while preserving data. |
| Access denied, rejected query or queue source | Check sharing, distinct source IDs and property types. A 400 alone does not establish a missing column.                          |
| Pagination or read failure                    | Retry the full read later. Ignore partial counts.                                                                                |
| Identity, source, terms or invalid review     | Keep on hold. Resolve the exact page and listing pair and [repair the review](verification.md) before repeating.                 |
| Unknown cutoff                                | Confirm the original installation date and rerun with the actual start date.                                                     |
| Complete                                      | Compare potential matches under the same cap and floor. Only delivery receipts establish that Telegram received anything.        |

A failed inventory or safety read leaves additional homes unknown. The diagnostic never enables the trial.
