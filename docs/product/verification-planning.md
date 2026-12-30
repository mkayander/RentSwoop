# Prioritize checks that could change a decision

Use **Priority checks / Что проверить** in the paired dashboard or **Today / Сегодня**. This read-only preview shows up to three current homes. It names each unresolved question, shows current Fit and explains whether the answers could change pursuit, clarify terms before a visit or repair disputed evidence. The earliest deadline refers to a refresh of primary terms or the seven-day shortlist. Neither predicts withdrawal.

## Compare the plan privately

```bash
pnpm assistant verify
pnpm assistant verify --live
pnpm assistant verify --live --details --limit 50 --file /absolute/private/recheck.json
```

The first command uses fixtures. The live summary counts exclusions and needed trips. Keep details private. Supply the entire latest [detailed recheck report](assistant.md#carry-a-private-review-between-commands) directly as the optional file. The CLI respects its safety, withdrawal, unresolved terms, provider stops and retry windows. Without a file it reports history as `not_loaded`. Use `--start YYYY-MM-DD` if the installation date is missing locally.

Both views use the same plan for identical inputs. The CLI sees the Notion queue. Telegram also sees pending D1 reservations and cannot read local history. If a separate private check found a restriction, respect it even when the preview cannot see it. Use the individual path only for an authorized review. Never reopen denied sources.

The planner first considers checks due within 24 hours, then supported origins, fewer unknowns, higher current Fit, earlier deadlines and stable page identity. It checks full inventory identity before filtering. Current Pending and incomplete Verified homes can qualify. Open requests, unsafe and withdrawn homes, manual conflicts, denied access, technical stops, known failures and expired homes stay separate. Ambiguous history or an incomplete queue stops the preview. An isolated rejection of primary terms can be corrected without discarding valid trips. Keep earlier warnings until fresh evidence resolves them.

## Confirm a priority batch

**Confirm checks / Подтвердить проверки** refreshes the selected identities, terms, holds and queue. A changed plan requires a new preview. Only the paired owner can confirm on the delivered keyboard. The existing **Verify all** and single-home controls remain available separately. The CLI never enqueues.

The existing scheduled submission checks current conditions again for priority requests. An unreadable queue defers submission before any create request. An incomplete private recheck report also stops the CLI preview. It adds a paragraph to the private queue page in the same create request. The paragraph contains field names and origin precision. Result remains empty for the reviewer. Changed or unsafe work is marked for manual attention in that paragraph. Use the existing [review protocol](verification.md#scheduled-reviewer-instructions). The Worker retains the standard one-summary rule. No new schedule, Notion property or D1 migration is required.

## Estimate only missing trips

Use existing stored times first, then usable ranges from that exact home. Never ask for a measurement to replace a supported estimate. For a missing enabled trip use the private brief for destination, mode and time window. Check current [Housing facts](../notion.md) or authorized evidence for the original unit. With a defensible neighborhood, street or building, supply one or both approximate ranges. Avoid invented addresses. If evidence gives only a city, disagrees about location or lacks a destination, omit that estimate and explain what is needed. A denied page stays closed. Existing authorized evidence can support an estimate independently of page access. Keep addresses, private constraints and raw evidence out of the report.

Example with one supported trip and uncertain terms

```text
Travel: Office approximately 20–35 min by car from the neighborhood
To confirm: Beach trip origin, availability and monthly charges
RS2:{"o":[20,35],"r":[]}
```

Use the upper bound against the enabled limit. A range that straddles the limit cannot support pursuit. Estimates affect provisional recommendations only. They never update measured fields, establish availability or change regular alert matching.

## Synthetic acceptance

The six-home cohort in `packages/housing/test/planner.test.ts` holds inventory, policy and time fixed. It supplies two usable reviews and one crossing a limit. Run `pnpm test:flow` to reproduce this comparison and the delivery checks.

| Measure                            | Before | After |
| ---------------------------------- | -----: | ----: |
| Trips within enabled limits        |      3 |     7 |
| Homes worth pursuing               |      1 |     3 |
| Homes with a conflict              |      0 |     1 |
| Homes needing origin clarification |      2 |     2 |
| Verified regular matches           |      1 |     1 |

These are fixture results. For a live comparison, use private aggregate counts from the same cohort and report missing evidence separately.

## Household agent budget

The Worker handles matching, claims and delivery. Local rules handle identity, holds, evidence age, ranking, deduplication and reservation. Only the household's authorized agent should investigate the selected gaps. The optional helper never calls a model or creates a schedule. It requires the installed Linux CLI and persistent local storage shared by **one household and one reviewer**. Never share a ledger across accounts, machines or fixtures. Hosts without durable state should use manual checks. Keep the file in a private directory outside the checkout. Back it up with the household state. After loss, pause and reconcile before initializing another.

```bash
umask 077
tool=apps/tg-bot/scripts/agent-budget.ts
node "$tool" preview "$LEDGER" --live --history "$HISTORY" --minutes 360 --batch 3 --daily 6
```

Use absolute paths. Preview binds the local ledger to a fingerprint of the installed source and reports counts. A changed source requires reconciliation and a separate preview. Omit live and history for a separate fixture preview. The defaults allow at most four batches per 24 hours and six home reviews per UTC day. Set daily to zero or use --offline to pause. These are review attempts, not API requests or a provider spending cap. Model calls per review, tokens, subscription allowances and cost remain unknown. Hosting is separate. No API credit, maintainer key, paid fallback or additional scheduler is assumed.

For installed ledgers, a complete preview records the cadence, batch size, daily cap and availability locally. Preview again after upgrading, changing a limit or returning from an offline preview. Reservations refuse a different allowance. An incomplete read cannot replace the last complete preview. After approval use reserve with the same options and capture stdout privately. Live history is required. Process only returned jobs after refreshing identity, holds and deadline. Keep each ticket next to the private result. Pipe the ticket alone to the helper's done command with the ledger path after confirmed result readback. Use retry only for a known failed attempt. Both consume a daily slot. An uncertain attempt stays blocked across restarts. Capture pending with the ledger path privately to reconcile outstanding tickets and timestamps with the original assignment. Never automatically retry a lost response. Incomplete reads, quota or denial leave inputs upstream. Report asOf, the reset time and pending work. Continue manual comparison of current evidence, preserve explicit stops and rerun after recovery.

Completed attempts suppress identical work until the earlier of the evidence deadline or 24 hours. Changes to page identity, terms, policy or review inputs invalidate reuse. The cache stores fingerprints and outcomes only. Never treat a cached decision or travel estimate as verified evidence. Run the synthetic comparison with pnpm test agent-budget.node. Duplicate input A,A,B,C with a two-home batch yields A and B, then C while A is cached and B unresolved. There are zero network or model calls in this fixture. A changed A competes for the next slot. Unresolved outcomes require manual reconciliation. Pending homes can expire before quota returns, so this is no guarantee against missed rentals.

### Compare a proposed review allowance

Run the following offline from the project root. The command accepts limits only, creates disposable in-memory ledgers and never loads credentials, contacts providers or schedules work.

```bash
node apps/tg-bot/scripts/agent-budget-comparison.ts --minutes 360 --batch 3 --daily 6
```

Each independent 48-hour fixture compares a review per available eligible input with the actual reservation and cache logic. Count distinct versions of a home as separate opportunities when terms or page identity change. A missed opportunity is one never reviewed by its deadline across the supplied passes. The cadence limits those passes, it does not invent new ones. A manual readback represents one operator reconciliation of an uncertain outcome. No human effort or paid usage was measured.

| Fixture                                 | Per-input reviews | Budgeted reviews | Manual readbacks with budget | Missed with budget |
| --------------------------------------- | ----------------: | ---------------: | ---------------------------: | -----------------: |
| Duplicate digest                        |                 4 |                2 |                            0 |                  0 |
| Unchanged second pass                   |                 4 |                2 |                            0 |                  0 |
| Rent changed                            |                 2 |                2 |                            0 |                  0 |
| New page for same listing               |                 2 |                2 |                            0 |                  0 |
| Outage until hour six                   |                 1 |                1 |                            0 |                  1 |
| Lost response, successful readback      |                 2 |                1 |                            1 |                  0 |
| Fourth candidate expires in three hours |                 4 |                3 |                            0 |                  1 |
| Deferred across midnight                |                 5 |                4 |                            0 |                  0 |

Both strategies miss the short opportunity during the outage. With four reviews per batch the expiry fixture clears, at a cost of one additional review. These are simulated reviews. Actual hosted requests and model calls are both zero in this comparison. User-account usage, provider prices and tokens per review remain unknown.

For a real preview check remainingToday and afterSelection before reservation. The latter is the earliest possible next batch after accepting the proposal, in UTC milliseconds. A null value means no reliable retry time. If expiringBeforeNext is positive, compare those candidates manually while the available evidence is valid. Respect every access hold. For quota exhaustion wait for both the UTC reset and the cadence limit, then refresh inventory and history. After an outage restore the original account access and reconcile unresolvedBefore against pending tickets, including expired jobs. Expired candidates never authorize a new action. Repeat preview before reserving. Keep original inputs pending upstream throughout.
