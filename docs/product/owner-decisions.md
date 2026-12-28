# Today and owner decisions

Open **Menu** on an alert or use **/today** or **/start** in the paired group. Opening Today leaves the alert intact. Only the paired account can use the controls. Everyone in the group can read replies, including reasons and recent decisions.

| From Today              | What happens                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| #1, #2, #3              | Open the home, its original listing, checks, review evidence and rating controls when available. Back follows that same listing after reordering. |
| Compare · /compare      | Compare the three strongest candidates, including passed homes.                                                                                   |
| What if? · /scenario    | Try a temporary budget or commute change.                                                                                                         |
| More · /more or /status | Inspect pending and blocked reviews, results, alert rules, review history and scan health.                                                        |
| Priority checks         | Preview the [highest-value checks](verification-planning.md). Submission needs a separate tap.                                                    |
| My decisions            | Count eligible homes by current choice and reason. Browse all eligible homes, including passed ones.                                              |

**Check first** flags missing evidence or risks. **Worth pursuing** means further investigation may pay off. **Ready for a visit** requires stronger, current evidence. Always confirm availability directly. A plus after the rent marks a lower bound. Approximate journeys use the high end of the range for ranking. **Why this score?** explains Fit, external Score, your Rating and regular alert qualification.

## Record intent

1. Open a home and tap **Pursue** or **Pass**. This saves only your choice. No one gets contacted and no appointment is recorded.
2. Optionally select total cost, layout, commute, lease, pets or unavailable. Selecting another reason replaces it. Choosing a direction again clears the reason. **Undo** returns the home to undecided. **Why this score?** shows up to six recent changes with UTC dates.
3. Refresh Today. A tick marks a pursued pick. **Show passed** reopens hidden picks while they remain eligible. Risk warnings remain visible under the same freshness rules. Open a passed home and tap **Undo** to restore it.

Counts describe the eligible seven-day shortlist at refresh time. Each home contributes at most one reason. Leaving the shortlist removes a home from current counts without erasing its history. A decision never changes the listing, review, Rating, Score, Stage, rank weights, verification queue or alert delivery. The [assistant](assistant.md) retains the full ranking. Keep independent reference judgments and timing for the [outcome pilot](decision-outcome.md) separate.

## Example Telegram exchanges

These abbreviated synthetic replies use the default policy. Tap **Compare** for the full comparison and **More** for diagnostics.

| Situation                    | English                                                                                      | Русский                                                                                                                      |
| ---------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| No inventory                 | /today → No eligible homes in the last seven days. Wait for new listings or compare limits.  | /today → За семь дней подходящих вариантов нет. Дождитесь новых или сравните лимиты.                                         |
| Checks only                  | Menu → None worth pursuing yet. Check these leads first. → #1 · Check first · €1200+ / month | Меню → Пока нет вариантов для дальнейшего отбора. Сначала проверьте эти объявления. → #1 · Сначала проверить · €1200+ / мес. |
| One actionable home          | /today → 👉 #1 · Arrange a visit → #1 · Place A · Ready for a visit                          | /today → 👉 #1 · Договориться о просмотре → #1 · Place A · Можно на просмотр                                                 |
| Yesterday’s evidence expired | /today → Terms stale · refresh → #1 → Request verification                                   | /today → Условия устарели · перепроверьте → #1 → Запросить проверку                                                          |
| Review queue unavailable     | /today → Reviews unavailable. Listing fields only. Check sources first.                      | /today → Проверки недоступны. Учтены только поля объявлений. Сначала сверьте источники.                                      |

## Existing installations and rollback

- Back up the bound D1 database and verify the target. For a database-only upgrade apply [0007_owner_decisions.sql](../../apps/tg-bot/migrations/0007_owner_decisions.sql) to the existing database through the D1 console. The repeatable migration creates a new event table and index. No personal data needs backfilling. Older schemas keep browsing available with decision writes hidden.
- Follow the [release and command-menu procedure](../operations.md#upgrade-the-telegram-command-menu) with the original pairing, queue and review schedule. The full command upgrade also applies this migration. It recognizes the original six- and nine-command menus and refuses unrelated custom menus. Preview before applying. Verify both scoped menus and /status in an isolated test group.
- To restore the previous nine-command order, set `RENTSWOOP_LEGACY_MENU=1` for both the preview and apply steps of the same command upgrade. Applying rotates the command webhook secret and preserves pending updates. Unset the variable afterward. To restore the previous landing behavior too, deploy the previous code while preserving the active secrets. Leave the additive table in place. Never rerun pairing.
- D1 keeps dated events until the operator removes them. The installation digest covers bot ID, apartment source, chat and owner. Each home digest also binds page and Listing ID. Only a fresh delivered keyboard, matching active identity and unchanged revision can append a decision. A new owner or source starts a separate history. Treat the database and backups as private.
- After an uncertain response reopen **My decisions** and inspect the home before correcting it. Never replay a write or clear webhook claims. The latest revision is authoritative, including Undo. Restore from a verified backup only after reconciling newer votes, alerts and queue activity.

Run `pnpm exec vitest run commands daily.test ranking.test install.node` for synthetic Telegram, setup, shared ranking and local D1 coverage. No live chat or workspace is used.
