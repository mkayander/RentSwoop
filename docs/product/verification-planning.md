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
