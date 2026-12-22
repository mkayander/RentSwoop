# Does one extra daily search find suitable homes earlier?

**Proposal only.** Keep the existing daily review, weekly search and email intake unchanged. The [synthetic rehearsal](../../apps/tg-bot/test/discovery-pilot.node.test.ts) uses no live sources. Run `pnpm test --project setup reconciliation discovery-pilot`. These counts measure only observed windows and sources. Complete processing of received mail says nothing about homes advertised elsewhere.

## Proposed daily instruction amendment

Append the following paragraph only after approval. Keep the existing trigger and responsibilities intact.

> Complete due verification work first. If any remains due, record a missed supplementary check and stop. On a weekly search day leave discovery to the existing weekly review. Otherwise take the next pair in the approved area and direct-operator rotation and perform one read-only public search. Advance the rotation even on a missed check. Stop at two results pages, eight total requests including redirects and detail reads, or eight elapsed minutes, whichever comes first. Stop immediately on access restrictions, login, challenge, denial or rate limit. Do not retry or bypass. Record any truncation or failure. Record observations privately for comparison only. No imports, changes to listings, new queue requests, outreach or notifications.

Before starting, obtain the operator's approval of the **exact** instruction diff, start and end dates, result limits, permitted sources and methods, and decision thresholds. Save the original instructions, time zone and schedule privately. Roll back at day 14 or sooner on any safety incident, revoked permission or disruption of verification. Restore the original text and schedule, verify the next run and remove the temporary rotation. The existing importer alone owns its provider messages. Never process them again or alter mailbox state.

## Measure for 14 consecutive days

Freeze suitability rules privately. Observe existing intake and weekly checks independently throughout, without feeding daily finds into them. Measure each extra check against that same baseline. Maintain one private row per scheduled check including missed ones. Record local day, source alias, area bucket, scheduled and actual UTC time, covered start and end, pages, requests, completion, failure reason, active minutes including reconciliation, due backlog before and after, and counts by outcome. Mark partial coverage separately. Charge time for failed attempts. A complete empty check counts as zero. A miss has unknown yield.

1. Use [bounded reconciliation](reconciliation.md). Record the snapshot time, completeness and gap. Hold unmatched results from any incomplete scan. Compare normalized provider ID and canonical URL first. Investigate disagreement. Compare against both inventory and prior pilot observations. Record each distinct unit once, retaining its earliest timestamp even after a repeat or price change.
2. For possible cross-posts compare street versus exact address and unit, rent, beds, usable versus built area, floor, agency and distinctive interior photos. Require corroborating unit-specific details before merging. Shared marketing photos or a development address alone are weak evidence. Separate proven distinct flats. Hold uncertain matches outside yield.
3. Apply the [primary source rules](../../packages/housing/src/observation.ts). A matching published detail page still leaves availability open. Exclude confirmed withdrawals and known disqualifiers. Hold unresolved terms, blocked or inconclusive evidence separately. A copy cannot prove availability. Treat uncertain monthly costs as floors and hold suitability if mandatory unknowns could change it.
4. Intersect the actual pilot window with the observed weekly and intake coverage intervals, excluding gaps. Match intake using receipt and first observation timestamps, including delayed digests. Allow the pre-agreed digest lag after day 14 before finalizing. If follow-up coverage is missing, mark pending. Never count unmatched observations outside comparable windows as incremental. For each distinct suitable unit, assign one outcome in order of earliest baseline observation. Existing or simultaneous hits are repeats. Later mail is delayed intake. Later weekly hits are earlier discoveries. No baseline hit within full follow-up means incremental **within that window**.
5. Calculate first observation lag from a reliable publication time, separately by method. For paired hits also compute baseline minus daily first observation. Report medians with known denominators and missing timestamps separately. Divide distinct incremental suitable homes by all extra active hours. Use NA for missing or zero denominators. Compare baseline active effort and verification backlog alongside yield. Keep private records outside Git and erase working notes after aggregation, within seven days of closeout. Retain only anonymous totals.

Agree on the following proposed thresholds before launch. Stop on a safety incident, displaced verification or zero incremental homes with adequate coverage. Adjust if fewer than 90% of extra slots are fully reconciled, either weekly check is missing, or intake coverage is incomplete. Otherwise continue only at two or more incremental suitable units and at least one per extra active hour, with no increase in overdue work. Adjust in other cases. Continuing still requires separate operator approval.

## Fictional closeout

All daily slots were scheduled at 09:00 UTC. Observations started on time. A and B denote direct operators, N and S denote area buckets. W covers both areas at the unchanged weekly check. Each completed extra used up to eight minutes of search and two of review. Both weekly checks took 30 active minutes. No verification remained due after any check.

| Day | Source / area | Completed / due | Extra minutes | Extra observations | Final classification                        |
| --- | ------------- | --------------- | ------------- | ------------------ | ------------------------------------------- |
| 1   | A / N         | 1/1             | 10            | 1                  | Delayed digest                              |
| 2   | B / S         | 1/1             | 10            | 3                  | One portal repeat and two incremental flats |
| 3   | A / N         | 1/1             | 10            | 2                  | One changed price repeat and one withdrawal |
| 4   | B / S         | 0/1             | 2             | NA                 | Provider outage                             |
| 5   | A / N         | 1/1             | 10            | 1                  | Incomplete inventory, deferred              |
| 6   | B / S         | 1/1             | 10            | 1                  | Unresolved terms                            |
| 7   | W             | 1/1             | 0             | NA                 | Weekly only                                 |
| 8   | A / N         | 1/1             | 10            | 1                  | Confirmed cross-post of day 2               |
| 9   | B / S         | 1/1             | 10            | 1                  | Possible cross-post, uncertain              |
| 10  | A / N         | 1/1             | 10            | 0                  | Empty                                       |
| 11  | B / S         | 1/1             | 10            | 0                  | Empty                                       |
| 12  | A / N         | 1/1             | 10            | 0                  | Empty                                       |
| 13  | B / S         | 1/1             | 10            | 0                  | Empty                                       |
| 14  | W             | 1/1             | 0             | NA                 | Weekly only                                 |

Day 2 had distinct unit numbers and floors despite shared marketing images. Day 8 matched the precise unit and interiors. Day 9 lacked that precision. Ten observations split into three repeats, two incremental, one late digest, one exclusion, one unresolved, one uncertain and one deferred. Rerunning the rehearsal yields identical counts with zero creates or messages.

Assume baseline coverage from day 1 through day 14 plus 48 hours of intake follow-up. Neither weekly check found the two extra units. The digest arrived 18 hours after the daily observation. For the only paired suitable unit with a reliable publication time, daily lag was two hours versus 20 for intake, an 18-hour lead. The other two suitable units lacked publication times. No weekly lead could be measured.

**Adjust.** Both weekly checks completed. A completed 6/6 and B completed 5/6. Only 10/12 extra slots had both search and inventory coverage (83%). Yield was 2 × 60 / 112 = 1.07 incremental suitable homes per extra active hour, alongside 60 baseline weekly minutes and zero overdue requests. Resolve the inventory gap and review the failing source before considering another approved comparison.

## Local pilot ledger

The local CLI creates a blank plan and reads reconciled outcomes offline. Approval and execution remain separate. Use the actual observed baseline even if it already includes daily searches. Schedule the extra search separately and skip the weekly expansion day. Record its completion after the usual check runs. For a fixed-offset fortnight, provide the first local slot including its UTC offset and the weekly weekday number (Sunday 0 through Saturday 6). Avoid crossing a clock change with this template.

```bash
umask 077
ledger=$(mktemp)
pnpm pilot plan 2026-01-07T18:00:00+01:00 3 > "$ledger"
pnpm pilot report "$ledger"
```

Store the private source rotation separately. Use the scheduled slot as the unique key. Mark each slot pending, missed, partial or complete. Record a reason for misses and partial coverage. Include pages, requests, searchMinutes (at most eight), total active minutes including reconciliation, and overdue verification counts before and after each slot. Document the detailed observations above in private notes. Only mark an extra complete when the search and inventory reconciliation both finished within the agreed limits. A skipped day still advances the rotation.

After reconciling delayed intake, enter only confirmed incremental unit aliases in each completed extra slot's incremental array. Reuse an alias across repeats. The report counts it once. Mark baselineComplete true only with full baseline coverage through the agreed follow-up. Set incident or displacedVerification immediately if applicable. These override the wait for final results. The report uses the thresholds above and a 48-hour closeout delay. Continue is a recommendation requiring new approval. Keep only the anonymous report after closeout.

## Observation-only v2 ledger

For existing schedules, write a private JSON schedule file using this fictional example. Record the weekly expansion separately from ordinary searches. Set the same local time for a weekly expansion that replaces a daily search. It counts only as a weekly check on that weekday, avoiding duplicate effort.

```json
{
  "zone": "Europe/Madrid",
  "start": "2026-03-29",
  "days": 14,
  "daily": [
    { "time": "02:30", "kind": "discovery" },
    { "time": "08:00", "kind": "queue" },
    { "time": "12:00", "kind": "combined" }
  ],
  "weekly": { "weekday": 0, "time": "20:00" }
}
```

With a private directory and umask 077, run `pnpm pilot plan-v2 schedule.json > ledger.json` once. The existing `plan` command and v1 reports remain unchanged. The generator expands 1–31 local calendar days, at most 16 daily slots and one weekly baseline rule. Sunday is 0. Node Temporal shifts nonexistent local times forward by the gap and selects the earlier offset on a repeated hour. Keep one logical local date, time and kind key across retries. Never add catch-up slots. Record the actual first start and last finish in started and finished, using UTC ISO strings with milliseconds. Sum active minutes across attempts separately from elapsed time. Only charge discovery effort in combined slots.

Record pending, complete, partial, unavailable or missed status with a reason for failed or incomplete slots. Use blocked for a restricted source and allowance for shared query exhaustion. Record overdue counts before and after each run. Include only reconciled suitable units in hits, e.g. `[{"alias":"U1","at":"2026-03-29T01:32:00.000Z"}]`. Use the same format in mail for observed baseline intake, including units already known at opening. Use uncertain true for unresolved cross-posts. Apply the unit checks above manually. Retain the earliest actual sighting per alias across retries. Keep distinct units separate. No messages, schedule changes or external calls are made by these commands.

Run `pnpm pilot report ledger.json`. Coverage and blocked share use only scheduled discovery and combined slots. Failed attempts still cost active minutes. Weekly and queue-only runs are reported separately from this denominator. A simultaneous or earlier baseline observation is a repeat. The earliest later baseline hit determines laterEmail or earlierDiscovery. Gained milliseconds sum those paired leads. Confirm baselineComplete only after checking intake and inventory coverage through the 48 hours after the last scheduled slot. Incremental units and hourly yield stay unknown until then and require at least one complete weekly baseline and no missed weekly checks. Set displacedVerification or incident immediately for a stop. The same 90% coverage, two-unit and one-per-hour thresholds apply. Keep the report private and remove working notes within seven days as above.
