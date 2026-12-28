# Track a private shortlist

Use **Home details → Decision history** in the [private viewer](atlas.md). Tap **Pursue** or **Dismiss**. **Clear** records a correction. The choices belong to this viewer session. They leave the order, matching rules, Telegram votes and decisions, and Notion records untouched. Dismissing a home keeps it visible with its warnings. No message goes to an agent or landlord.

Open **Catalog** for changed and previously decided homes. Tap a row to revisit its timeline. When a home leaves the current shortlist its decision stays in your history and appears again if the same home returns. Missing homes do not establish withdrawal.

## Compare snapshots

Load a second snapshot or refresh the private server. Use the same installation key. The viewer compares successive complete snapshots in capture order. It ignores partial, repeated and out-of-order samples and captures more than a day old. Open the history panel to see earlier events.

- A change in known rent is separate from a change in total monthly cost. Missing fees or parking can leave the total unknown. Price floors cannot establish a total-price change.
- **Newly eligible to pursue** means the same home moved from check or hold to pursue or visit. It describes the recommendation at capture time. Availability and alert eligibility require separate evidence.
- **New to shortlist** means the home was absent in the previous capture with an overlapping catalog. No price or tier change is inferred across that gap. A shared location or name never joins separate identities.

## Keep a history file

1. Choose **Catalog → Save history** before leaving. Keep this unencrypted JSON in a private location outside the web root and synced folders. It contains opaque keys, times, rent, known totals, recommendation tiers and choices. It excludes coordinates, photos, names, credentials and links.
2. Next time, open a fresh snapshot first. Before refreshing or making a choice use **Catalog → Restore history**. The file must have at least one key in common and cannot be newer than the open catalog. Only restore trusted files. Historical claims in a user file have no independent authentication.
3. Save a new copy after reviewing. The viewer keeps up to 16 complete samples and 5,000 choice events. Close the tab or clear the private catalog to discard in-memory state. Delete downloaded copies separately when no longer needed. No history is uploaded or placed in persistent browser storage.

Run `node --test apps/website/scripts/history.test.mjs` for synthetic comparisons. The website smoke test exercises a local save and restore round trip at 390 px.
