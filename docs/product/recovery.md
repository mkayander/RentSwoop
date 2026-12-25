# Daily review of unresolved rental leads

Rehearse on paper or with synthetic rows in an isolated table. This guide proposes a view and a manual handoff using the [existing properties](../notion.md). It does not change any shared database or schedule. Updating a live record can cause delivery on the next scan.

## Reconstruct the queue

1. Duplicate the Inbox view as a **table** named Recovery. Clear inherited filters, including any Pending-only filter. Build an advanced filter with **all** of these groups.
   - **Any** of Stage is New, Stage is Review, Stage is Shortlist.
   - **Any** of Check is Blocked, Check is Pending.
2. Sort First seen ascending, then Listing ID ascending. Show Stage, Check, First seen, Listing ID, URL, Rent, Beds, both pairs of travel times and Score. No route, date, photo or score is required for entry. Include every Pending row because the schema has no separate resolution flag. Some may already qualify for early alerts.
3. Duplicate Recovery as Missing dates and add First seen is empty to the outer **all** group. Inspect this subset first, separately from the oldest dated rows. Keep undated and expired rows in Recovery. Never add counts from overlapping views.
4. Compare the active Pending subset against Inbox by Listing ID and page. Investigate differences in stage, date or other view filters. A Pending → Blocked change removes the page from a Pending-only Inbox but keeps it in Recovery. Check the unfiltered table for active rows with empty or unexpected Check values, since neither view reliably includes them.

## Every day, before the next deadline

The intake operator reconciles the views each morning and passes unresolved evidence to the designated reviewer. On each intake, check whether a lead will expire before the next review. Escalate those immediately and set a follow-up before the deadline. Allow time for another scheduled scan and backlog. The Worker can send at most four cards per scan.

- Preserve the original First seen. A date without a time means midnight UTC. The inclusive cutoff is the later of setup start and current time minus 168 hours. A row first seen before setup is outside the feed even if recently added. A row exactly seven days old is still in the window at that instant. Older rows are expired. Separate expired and pre-setup records during triage. Neither should be re-dated to trigger delivery.
- Missing, invalid or future dates require source evidence. Restore the original observation time only from reliable records. Leave unknown dates blank. The Worker query can omit missing dates and older rows, so a scan alone cannot reconcile this queue.
- Prioritize remaining leads with at most 24 hours left, then continue oldest first. Hand off unresolved cases with the evidence still needed, responsible reviewer and next check time in the existing private review channel. Do not copy personal details or credentials.

## Responsibilities and evidence

| Owner            | Action and limits                                                                                                                                                                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inbox importer   | Match the provider Listing ID and page before adding a row. Reconcile repeats on the original page. Preserve First seen, ratings and reviewed facts. Escalate conflicting IDs or apparent cross-provider duplicates for manual comparison.                                                                                      |
| Photo maintainer | Copy an observed public [supported cover](../notion.md) for the exact identity. Never synthesize a dated URL or substitute a different listing ID. A missing photo permits text delivery. A visible image alone proves neither current availability nor identity.                                                               |
| Source reviewer  | Confirm identity, current availability and terms from authorized source material. For denied access, use Blocked when available, request an authorized copy or confirmation from the owner, and schedule a retry before expiry. Never bypass access controls. Missing access alone supports neither rejection nor verification. |
| Route reviewer   | Use confirmed location evidence and supported travel modes. Keep missing times blank. Recheck after a location change. No invented zeroes, guessed addresses or unsupported precision.                                                                                                                                          |
| Search owner     | Decide suitability and Stage. Only record an evidenced Score from the agreed external process. Keep Score separate from the Telegram Rating.                                                                                                                                                                                    |
| Worker           | Apply existing eligibility and delivery safeguards. No ordinary alert for Blocked. A matching row may already have a claim. Inspect uncertain deliveries privately under [operations](../operations.md). Never clear claims or clone pages to force a retry.                                                                    |

### Transition decisions

- **Blocked → Pending** when authorized evidence restores identity and current availability but full verification is incomplete. Confirm that the early-alert path is appropriate before changing Check. Pending can send immediately when regular criteria, early budget, two bedrooms and early beach constraints are satisfied. No Score is required.
- **Pending or Blocked → Verified** only after confirming the original listing, availability and relevant terms against reliable evidence. Record outstanding unknown costs as unknown. Verified eligibility separately requires a supplied Score from 80 through 100 plus regular criteria. A missing or lower score is no reason to relabel Verified as Pending.
- **Still inaccessible or conflicting** means keep Blocked if unresolved. For a Pending lead with a material contradiction, escalate and withhold promotion. Pending can still alert, so use the established non-alerting hold when authorized. Preserve evidence of disagreements. Never choose a favorable interpretation just to match.
- **Confirmed removed** requires explicit withdrawal or reliable confirmation from the source or advertiser. The owner can move the page to an existing inactive stage outside New, Review and Shortlist. A timeout alone is insufficient. Leave the record unchanged when evidence is inconclusive.

## Synthetic acceptance walkthrough

Assume setup on 1 January 2026 UTC, default policy, and a fictional New flat with ID `example:42`, a valid HTTPS listing URL, First seen 2 January 2026, €1,500 rent and two bedrooms. Fees and parking are unknown. Use separate copies of the scenario for alternative outcomes.

- [ ] **Inaccessible**. Change Pending to Blocked after access fails. Confirm the page remains in Recovery without routes. Supplying office 50 minutes and beach 15 minutes still leaves the check unresolved.
- [ ] **Recovered**. Authorized evidence confirms availability. With Pending and no routes there is no match. Supply those confirmed times to obtain one early candidate at a lower-bound cost. Repeated scans, a price change or another page with that same ID cannot cause a second delivery. If fully verified instead, a missing Score blocks the card and an evidenced 88 qualifies.
- [ ] **Removed**. After explicit withdrawal, move to an inactive stage. The record leaves both active subsets and stays in the source table.
- [ ] **Conflicting**. Two prices disagree and access remains blocked. Preserve the hold and original date, escalate and verify no alert.
- [ ] **Expired**. At 00:00 UTC on 8 January one day remains. At 00:00 UTC on 9 January the row is exactly on the boundary. One millisecond later even a fully qualifying recovery is stale.
- [ ] **Undated**. Remove the date in a separate fixture. Verify both Recovery and Missing dates include it. Do not substitute today's date.

## Approval and rollback

Obtain explicit owner approval separately for shared view creation or changes, adding absent select options, live record edits, external contacts or access requests, and any automation, permission or delivery changes. No new columns are required.

To undo a rehearsal, discard only the synthetic fixtures and new view copies. Leave the original Inbox intact. For approved live changes, record prior values privately first. If rollback is needed, remove only the added views and have the owner review any record restoration against current evidence and intervening edits. Restoring eligibility can trigger an alert. Undoing a view or row edit cannot recall a message.

## Daily report rehearsal

The following is a read-only addition to an existing review. It can run independently of incoming mail. Reconcile all pages with the two filters above, even if a named view is unavailable. If a page fails, label totals incomplete. Report the undated subset separately. Check invalid and future dates with intake. Sort remaining actionable cases by expiry, earliest first, breaking ties by Listing ID. Flag anything due by the next review, including the boundary. Reserve time for a scan. Include an owner, evidence gap and deadline per unresolved case in the existing report only.

Run this tabletop exercise using the same synthetic identity for each independent reset. The intake process alone owns imports. Photo enrichment owns authorized images and cannot establish availability. Verification owns source evidence. Route review starts only with a confirmed origin and permission. The search owner approves changes. The report never edits data, contacts anyone or requests delivery.

| Input                                                 | Expected handoff                                                                                                                                                              |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two imports with the same stable identity             | Count once, flag any disagreement for intake. Do not fetch a second copy, replay the email or add a photo job.                                                                |
| Blocked, two transient failures                       | Verification retries once in this review, then requests manual review before expiry. A restriction stops immediately without retry. An unspecified failure stays unspecified. |
| Two conflicting costs                                 | Escalate both observations to verification. Preserve the existing values, status, score and rating.                                                                           |
| Identity and availability confirmed, terms incomplete | Propose Pending for owner review. List any remaining missing evidence. Qualifying edits may send a card on the next scan.                                                     |
| Pending with only a title for location                | Route reviewer requests building evidence privately through the report. Leave every duration unknown.                                                                         |
| Expiry coincides with next review                     | Prioritize now. One millisecond past expiry, list separately as expired. Never reset First seen.                                                                              |
| Undated Blocked                                       | Count once in Recovery and flag in Missing dates. Intake checks the original timestamp.                                                                                       |
| Complete empty queue                                  | Include a zero summary in the existing report. No additional notification.                                                                                                    |

For a synthetic run with one copy of each nonempty scenario and distinct IDs between scenarios, expect seven unique cases, one undated, one urgent, at most one retry and zero writes or sends. Compare the eligibility cases with `pnpm preview --audit` and the Worker recovery tests. These fixtures cannot verify a scheduled run.

Begin in **draft**. After explicit approval, append only the reviewed section to the existing task. Mark **activated** after reading it back and comparing the original instructions, schedule and notification settings. Mark **verified** only after comparing the next authorized report to a same-time query and checking for unintended effects. To roll back, remove only the appended section, preserve intervening edits and check the settings again.

## Verify a report-only activation

When the operator confirms one scheduled reviewer, leave imports with intake and photo repair with its existing owner. Do not introduce a second reader as a substitute for missing handoff evidence. After approval, compare the full original task with the updated task after removing the approved addition. Check that the schedule, time zone and notification settings are preserved. Record activation separately from a successful run.

At the next ordinary daily report, compare the two saved views against an independent, fully paginated active-stage query at the same time. Match exact page and provider keys, count undated homes once and check any late arrivals against the observation boundary. Record discrepancies, responsible role and earliest deadline privately. Confirm no writes, duplicate imports, requests or additional messages from the reconciliation. With no run receipt, leave operational verification pending. Roll back only the added paragraph.

## Independent status check

Run `pnpm assistant status --live` without a search filter. To measure urgency against a specific review, pass a future UTC timestamp such as `--next-review 2030-01-02T06:00:00.000Z`. The default horizon is 24 hours. Supply the actual `--start YYYY-MM-DD` if setup is absent from the profile.

Compare `recovery.pages` with Recovery and `recovery.excluded.missingDate` with Missing dates. The latter is a subset. Page counts preserve duplicate provider IDs so that mismatches are visible. Investigate `identityGaps` (missing or repeated keys), `missingChecks` and `otherChecks` (values outside Pending, Blocked, Verified and Conflict) in the source. Never infer view membership from the delivery scan. The CLI reads active records independently and cannot attest to the saved filters or the task run.

Only current pages contribute to actions. Each has one primary action. The `due` counts and each action's `expiring` count include the exact deadline. A missing setup date leaves the seven-day estimate provisional. Compare exact keys privately before treating matching counts as verified.

### Blocked source evidence

After a 401, 403 or challenge, stop the restricted check. Use the private [recheck report](assistant.md#carry-a-private-review-between-commands) to review other independently accessible homes and the blocked home's original seven-day deadline. A safety hold comes first. Never contact anyone on a held home. A missing deadline requires checking First seen. Expiry never restarts from an email, copy or blocked visit.

Supply only already authorized, dated evidence in the optional top-level `alternatives` array (up to 200 entries). Reattach it on each run. The report carries access decisions forward separately. For example, an independently confirmed listing for the same unit can expose a restriction.

```json
{
  "observations": [],
  "alternatives": [
    {
      "page": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "providerId": "demo:1",
      "kind": "alias",
      "source": {
        "page": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        "providerId": "other:9"
      },
      "observed": "2026-03-07T10:00:00.000Z",
      "rent": 1450,
      "pets": "forbidden"
    }
  ]
}
```

Add the previous detailed report when the denial was observed during recheck. For a dated saved-search card (`email`) or owner-provided document (`owner_copy`), repeat the primary identity in `source`. Reserve `alias` for the confirmed same dwelling on another portal. Use `possible` for unconfirmed links. An address or similar numeric suffix alone never establishes identity. Possible matches contribute no facts. Omit unknown values. Use euros for rent, `allowed` or `forbidden` for pets and `residential` or `seasonal` for lease. Never include contact details, message bodies or credentials.

The private `recovery` section cites source, age, confidence, conflicts, open questions and the next manual action. Evidence older than 24 hours is historical. Check price conflicts, pet bans and seasonal restrictions with authorized evidence before the deadline. The original publication and availability remain unknown. A confirmed copy cannot establish consent, replace the original rent or earn a second recommendation. Summaries count blocked homes and homes with recovered information separately from qualified results. The CLI never opens mail, retries a site, changes a listing or sends a message.
