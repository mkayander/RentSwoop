# Rental assistant

Install [the skill](../../skills/rentswoop/SKILL.md) into your user skills folder. For example, from the checkout in Linux with the same home as Codex, run the following once.

```bash
mkdir -p ~/.codex/skills
cp -R skills/rentswoop ~/.codex/skills/
pnpm assistant compare
```

Open a new Codex chat and try “$rentswoop compare the best three this week” or “Which apartments would a higher budget unlock?” Use the host skills folder if Codex runs outside WSL. Set RENTSWOOP_HOME in Bash for nonstandard checkout locations. This is a Codex skill. Telegram supports the buttons and commands below. A remote Dot task uses its own instructions and the shared Notion records.

## Private profile

The CLI reads the existing ignored Worker target in apps/tg-bot/wrangler.live.json and uses its SEARCH_POLICY, rating key and data source. Keep deployed variables aligned with this target. It uses the encrypted Notion cache or RENTSWOOP_NOTION. Keep the optional local brief in ~/.config/rentswoop/brief.md for search geography, contract requirements and personal context. Mirror those instructions in the remote reviewer when preferences change. The Worker cannot read local files. The CLI uses VERIFICATION_SOURCE from the environment or local vars, otherwise it looks for exactly one accessible data source matching the queue fields. Set it explicitly if more than one matches.

## Connected Notion view fallback

If live status reports a missing or invalid profile, use the existing private target when available. Do not initialize a new installation or substitute demo output. Missing Notion credentials require the existing cache or environment. An interrupted inventory cannot establish a total. A failed queue read leaves inventory available but queue counts unknown and ranking limited to listing fields.

For an explicit queue check when the CLI cannot read it, use this single read-only fallback in the connected workspace. If SQL or rows reports an exhausted allowance, stop those requests until reset. View mode can still work independently. Honor any workspace-wide restriction and [reconciliation limits](reconciliation.md#build-a-bounded-snapshot).

1. Fetch the Verification Queue database and source schema. Confirm `Request` is the title, `State` is a select and `Batch`, `Apartment`, `Listing ID` and `Result` are rich text. Verify the saved unfiltered view belongs to that exact source and has no hidden filters. An ambiguous source or filtered view leaves coverage unknown.
2. Use `notion_query_data_sources` with `data.mode` set to `view`, the verified `view_url`, `archive_status` set to `active`, `page_size` 100 and only those six names in `filter_properties`. Keep the same scope, fields and order. While `has_more` is true, pass each fresh `next_cursor` as `start_cursor`. Stop on missing, inconsistent or repeated cursors, scope changes, interrupted reads, an exhausted view allowance or incomplete coverage after 20 pages or 15 minutes. Only an explicit terminal page with no next cursor establishes totals. Discard partial counts and report unknown on failure. Keep identifiers, contents and cursors private.
3. Count Queued and Working separately. Break down Done, Blocked, Manual, Failed and Expired separately from open work. Flag missing Listing IDs, duplicate or invalid keys and empty terminal results for reconciliation. Each unique Request must equal Batch (1–48 alphanumeric characters), a colon and the compact lowercase 32-hex Apartment ID. Check the listing identity against the matching inventory page when available. In CLI status, `queue.states` counts observed states, `queue.pending` counts validated open requests, and `invalidKeys` and `emptyResults` flag potential gaps.
4. Report Pending and Blocked homes independently via `recovery` or a separately verified complete inventory view with Stage and Check for active New, Review and Shortlist homes. Two terminal queue pages can show zero open requests even with homes awaiting recovery. A broken second page leaves open counts unknown. Without access to the D1 submission ledger, unmirrored submissions and delivery remain unknown. Never claim requests, edit rows or send notifications during this check.

## Read-only commands

Use [prepare and preview](field-preview.md) for private evidence collection. Read the [withdrawal guard diagnostics](../operations.md#withdrawal-guard) before considering activation. For an approved time-limited comparison follow the [local pilot ledger](discovery-pilot.md#local-pilot-ledger).

```bash
pnpm assistant status --live
pnpm assistant status --live --next-review 2030-01-02T06:00:00.000Z
pnpm assistant search --query Riverside
pnpm assistant analyze demo:0
pnpm assistant verify
pnpm assistant score --limit 10
pnpm assistant compare demo:0 demo:2
pnpm assistant pick --budget 2000
pnpm assistant recommend
pnpm assistant today
pnpm assistant what-if --budget-delta 200
pnpm assistant what-if --office-minutes 60 --beach-minutes 25
pnpm assistant doctor --live
```

Without --live every example runs offline. Live output defaults to counts. Use --details only in private for structured evidence, never in CI or shared logs. --limit accepts 1–50. --query matches title substrings. IDs must be unique and present. An explicit comparison includes excluded homes. Verify puts eligible candidates without a usable review first, then reviewed candidates with open questions, then remaining unresolved records including expired ones. The skill investigates evidence through connected tools. No CLI operation sends messages, writes to Notion or queues a job.

### Decision workflows

Use **today** for “What should we look at today?” or “Что сегодня появилось интересного?” The Telegram **Today / Сегодня** button and private CLI output (`brief.text` and `brief.priorities` under `--details`) share the same ranking, trade-offs and next checks. Telegram hides [homes you passed](owner-decisions.md) from Today. The CLI keeps the full baseline. New arrivals are promising homes first seen within 24 hours. Recent warnings are attached to reviews requested in that window. Edits cannot extend freshness. Shortlist deadlines in the next day only indicate when a home leaves the seven-day ranking. Open a numbered option for details, evidence, questions, rating or verification. A changed identity requires refreshing the list. Opening the brief sends no alerts and queues nothing.

When the review history is unreadable, treat the daily brief as provisional. An isolated source or terms rejection keeps that apartment on hold in checked rankings and outside the automatic recheck plan. Other homes remain reviewable. An incomplete read or ambiguous history still prevents a complete report. See [priority checks](verification-planning.md) to review the next requests before confirming.

**Recommend** includes the decisive difference from the runner-up. **Compare** includes differences among eligible choices plus per-home gaps, conflicts and blockers. **Status** counts gaps among picks and risk signals and blockers across matching inventory. Verification needs are separate from submitted queue requests.

**What-if** compares the same inventory and evidence with the original owner feedback adjustment frozen. For “Which homes become worth pursuing with €200 extra?” use `pnpm assistant what-if --budget-delta 200`. For “Что изменится, если ехать в офис до часа?” use `pnpm assistant what-if --office-minutes 60`. Combine a whole-minute `--beach-minutes` or `--office-minutes` with an absolute `--budget` or a change in euros. Telegram **What if? / Что если?** previews one temporary ceiling at a time (+€200 or ten extra minutes for an enabled destination). No changes are saved.

Read `scenarioSummary` first. Gains and losses in pursuit include visit-ready homes. Visit counts track that stricter decision separately. A change in Fit or order alone adds no actionable home. With `--live --details`, inspect `scenario.changes` by identity. Compare the old and new tiers, original binding limits (`required`), limits still exceeded (`remaining`) and other blockers. A single-limit visit gain can have a higher `visitMinimum` because Fit must also qualify. Several binding limits require a combined change. A cost marked `lowerBound` only covers known charges. Use the high end of approximate trips. If review history is inaccessible, retry after restoring access.

### Verified top N

For a fresh, private comparison, record the run start in UTC before checking any pages. Refresh the inventory and queue using `pnpm assistant status --live`. Use `pnpm assistant recheck --live --limit 50 --details` for Verified references and due checks. Respect safety holds, provider stops and retry windows in the [verification protocol](verification.md). For other discovery leads, pair the exact inventory page with its full Listing ID. Never reuse a previous rank number. Read public details only within the authorized scope. These commands do not fetch adverts, enqueue work, change Checked or contact anyone.

Save sanitized JSON outside the checkout. Use an absolute path, at most 256 KiB and 50 primary observations. The example uses fixture identities. For an offline rehearsal replace both timestamps with the actual current UTC time including milliseconds and omit `--live`.

```json
{
  "version": 1,
  "startedAt": "2026-03-07T10:00:00.000Z",
  "observations": [
    {
      "page": "00000000000000000000000000000000",
      "providerId": "demo:0",
      "observed": "2026-03-07T10:05:00.000Z",
      "observedId": "demo:0",
      "status": 200,
      "destination": "detail",
      "rental": true,
      "areaMatches": true,
      "layoutMatches": true,
      "rent": 1200,
      "estimates": { "beach": { "car": [20, 35], "transit": [15, 25] } }
    }
  ]
}
```

- Use one compact lowercase 32-hex page and provider-qualified ID per home. Identify the observed listing independently. The run must start within 24 hours and each check must fall between start and report time. A changed identity requires a refresh. Record numeric HTTP status (0 on network failure), destination (`detail`, `search`, `challenge`, `copy`, `other`) and any explicit `notice` (`suspicious`, `warning`, `withdrawn`). Keep a safety notice even without a price. Failed access leaves availability unknown. Supply EUR monthly rent, with optional observed `fees` and `parking`. The report checks prices itself. Supply an optional `moveInDate` (YYYY-MM-DD) only if the listing gives a date. A review reporting availability cannot supply this date.
- Add [cross-post terms](cross-post-terms.md) under `terms` before recommending. Carry forward unresolved evidence. List confirmed aliases under a single primary. The report checks their identities against available inventory and lists stored restrictions and unresolved reviews in `aliasHolds`. A later blocked or withdrawn check on the primary updates `publication` and `publicationAt`. An unavailable alias alone cannot withdraw the primary. Include any separate garage as `garage` below. Never put message bodies, notes, tokens or account links in this file.
- Run `pnpm assistant top --live --file /private/run.json --limit 10 --details` (1–50, default 5). Use the same file with `compare` or `recommend` for three or one by default. Omit `--details` for counts only. Without a file, ordinary compare and recommend retain their discovery behavior.
- Read `ranked` in descending inventory fit order. Current evidence filters that order. A Pending lead can pass a current matching detail check. Blocked sources, open reviews, existing exclusions and material disagreements stay out. Separate publication, review-time availability, actual move-in date, pet permission and readiness to contact. A published advert alone confirms none of the last four. Show the observation time, monthly floor and unresolved questions. Respect `do_not_contact`.
- Measured car or transit times win per destination, followed by current estimates, then valid stored review ranges. Supply positive integer minutes up to 360. For each enabled destination at least one mode must fit at the upper end. At a 30-minute cap, 20–35 alone is borderline and 15–25 by another mode passes. A missing journey stays unknown.
- State the observed sample size and shortfall. List `borderline` and `unverified` separately with reasons. Never fill gaps from discovery. If `complete` is false, inventory or queue evidence is incomplete and the shortfall is unknown. Use the connected view fallback above to identify gaps, preserve any safety warnings including `unmatchedWarnings` for missing rows and repeat the report with refreshed evidence when coverage is restored. A complete read applies only to the supplied sample and does not verify unchecked inventory.

### Nearby gyms and beaches

Use the [offline site catalog](sites.md) to compare the nearest listed gyms and monitored beaches. Match trips to their recorded destinations and retain origin precision. Keep distances, modeled times and measured journeys separate.

### Garage estimates

The apartment's `costs.known`, `monthly` breakdown and `lowerBound` retain the ranking calculation in EUR. Show included parking, landlord parking (`Extra` or a known surcharge) and unknown parking separately. A nearby advert belongs only in the optional `garage` field of a check. Use a direct public HTTPS listing without query, credentials or tracking. A synthetic example follows.

```json
{
  "source": "https://example.test/garage/14",
  "observed": "2026-03-07T10:05:00.000Z",
  "monthly": 100,
  "tax": "extra",
  "taxPercent": 21,
  "available": true,
  "vehicleFits": true,
  "maxHeightCm": 190,
  "vehicleHeightCm": 165,
  "access": "full",
  "overnightRequired": true,
  "deposit": 200,
  "brokerage": 75
}
```

Use `null` for unresolved availability or vehicle fit, and `full`, `daytime` or `unknown` for access. Heights in cm are optional. A stale quote (over 24 hours), uncertain fit or unresolved access needs confirmation. Use `included`, `extra` or `unknown` for tax. Supply a percentage only when explicitly quoted as extra. Missing tax information leaves a conditional floor even if the tax field is omitted. Resolve disputed apartment costs before proposing a garage total. With €1,500 rent and unknown housing fees this example gives €1,621 before fees. The refundable deposit and one-time brokerage charge stay outside monthly arithmetic.

Show `costs.separate` with its source, check time and restrictions. Quote `scenario.total` and `scenario.remaining` together with any conditions. Negative remaining budget means the scenario exceeds the cap. Incompatible, unavailable and daytime-only spaces requiring overnight access leave parking unresolved. No second charge is added to bundled or landlord parking. A scenario never updates a listing, score, eligibility or delivery history.

### Verified alert eligibility

Unfiltered status also includes the [daily recovery check](recovery.md#independent-status-check). Replace the example timestamp with the next scheduled review in UTC.

Run `pnpm assistant status --live` for aggregate counts or open **Verified alerts / Проверенные** in the [owner dashboard](verification.md#button-navigation). The `verified` report timestamps the observation and applies the regular matcher to active Verified homes in the last seven days, including the exact deadline. Telegram also uses the deployed start date. The CLI cannot retrieve that secret. If the private profile lacks START, supply `--start YYYY-MM-DD` to match setup. Otherwise `setupKnown: false` marks the rolling-window estimate. Missing, invalid, future, expired and recent pre-setup dates are reported separately.

Each current home is a match, missing evidence or a known failure. Known failures take precedence. Counts under `reasons` overlap so a single home can lack Score and both routes. Confirmed travel by one mode per enabled destination suffices. Unknown fees or parking leave a price floor. External Score is independent of fit and owner ratings. `picksWithoutMatch` counts current Verified picks missing regular eligibility, even if a review supplied estimated routes. Matches include previous deliveries. No claim or delivery is inferred.

Use `--details` privately to see the per-home blockers and next action, optionally selecting exact IDs or raising `--limit`. A partial inventory fails the report. An unavailable queue leaves regular eligibility intact and forces ranking to use listing fields alone. A follow-up review can provide advice without changing stored evidence.

### Diagnostics

**Doctor** runs offline with fictional inventory by default. With --live it validates the local profile, queries Notion, reads Telegram getWebhookInfo and uses Wrangler for a single aggregate D1 SELECT. It needs operator access to those services. It reports no tokens, webhook addresses or listing identities. A Telegram error in the past hour can reflect a recovered incident. D1 stalled counts jobs outstanding for at least 24 hours. Access failures from the operator account do not prove a Worker outage. When queue access is unavailable, counts from that source are unknown and decisions fall back to listing fields.

## Ranking v5

The same library powers /pick (five), /compare (three) and /recommend (one) from the owner's Telegram dashboard. Each action refreshes results. Verify on a pick queues that specific lead using the existing identity checks. No database migration or new secrets are required.

Rank active listings first seen within seven days independently of alert delivery and setup time. Reject invalid or ambiguous IDs, future or stale dates, unsafe URLs, unsupported states, invalid costs, known budget or commute violations, garage conflicts, fewer than two known bedrooms and explicit pet bans when pets are required. Missing evidence reduces confidence. A missing fee or parking charge leaves a price floor.

| Factor         | Maximum | Basis                                                                                               |
| -------------- | ------: | --------------------------------------------------------------------------------------------------- |
| Monthly cost   |      25 | Full credit up to half the budget, half at the ceiling. Partial costs receive 70% of those points.  |
| Office         |      20 | Faster known mode, half credit at the limit                                                         |
| Space          |      20 | Up to ten each for three bedrooms and 80 usable square metres                                       |
| Transit access |      15 | Share of enabled destinations reachable by public transport within the limit. A proxy for location. |
| Beach          |      10 | Same curve as office                                                                                |
| Parking        |      10 | Included or free, half for a known extra cost                                                       |

Stored route values take priority over review estimates. Provisional scoring uses the upper end of a plausible range and keeps route uncertainty visible. Review risks can prevent outreach even when the score looks strong. A public copy never confirms availability.

Normalize over enabled factors. A rating adjusts fit by two points per star relative to three. One or two stars remove a home from picks. With at least two liked and two disliked eligible active examples, including older ones, similarity to the two groups adjusts fit by at most four more points. No external model or persistent training state is involved. Scores stay within 0–100. Ties favor fewer gaps, newer homes and then ID.

A Verified home with no remaining gaps or risks and at least 75 points can lead as contact-ready. Every visit recommendation also requires availability and a residential lease confirmed directly in a valid Done review at the stored rent within 24 hours, even with both trip limits disabled. Queue creation time sets that deadline. Edits cannot extend it. Without those confirmations an otherwise suitable home remains worth pursuing at most, with at most medium confidence. Confidence stays at most medium with estimates. Blocked sources or three gaps imply low confidence. Other incomplete cases are medium. Confidence reflects record completeness. Always check actual availability and recent reviews. Stored Score, Rating, alerts and listing fields are unchanged.

The CLI uses VERIFICATION_SOURCE from the environment or local target. Without it, discovery requires exactly one accessible source with the queue fields. The Worker uses only its configured queue. Both skip incomplete pagination and apply the [review format](verification.md#structured-evidence-for-ranking). Travel estimates from valid reviews up to seven days old satisfy enabled trips for recommendations using the upper bound. They never earn public transit credit. Availability and lease evidence still expire after 24 hours. An over-limit range leaves a risk. Unknown trips stay visible.

Contact-ready homes come first. The next group is worth pursuing even with an incomplete monthly total or missing external Score. It requires known bedroom suitability, usable trips within limits and no blocked source, malformed review or material conflict. Within each group, Fit and the usual tie breakers apply. The remaining candidates need evidence, a source check or conflict resolution. A higher Fit alone cannot move a blocked source into the first two groups.

The CLI reports `pursue` including contact-ready homes and `pursueWithEstimates` as a subset. The private daily brief lists up to three such IDs. Confirm the remaining terms, including total cost and pet permission. Regular alerts continue using their stored route and Score contract. No recommendation triggers an automatic send.

If Wrangler uses a separate XDG config root, set RENTSWOOP_WRANGLER_CONFIG_HOME for the Wrangler subprocess. Keep credential stores private.

### Cost checks, rental terms and owner feedback

Use **Follow-ups** on the Telegram dashboard or run `pnpm assistant follow-up`. Add `--live --details` privately to see prioritized checks and unsent Spanish questions. Each card separates rent, monthly fees and parking. A plus sign marks a floor. The remaining budget is the maximum for all outstanding charges together. No question is sent automatically.

The ranking reads [RS2](verification.md#cost-and-lease-evidence-in-rs2) and uses explicit original terms for up to 24 hours after review, only for matching rent. Explicit listing numbers win and disagreements require review. A Done review with a clearly labelled legacy parking inclusion can also supply this component. New totals can exclude over-budget picks without changing alerts or listing fields. An unavailable rental is excluded. Historical restrictions remain visible when a later note is silent. Unknown terms in RS2 prevent the contact tier. Older records retain their original ranking rules and the follow-up list prompts for confirmation.

Use **Rate homes** to browse unrated picks. Choose stars only for a genuine opinion, or skip. One or two stars remove the home from picks, three are neutral and four or five are positive. Refresh to see progress. The CLI command `pnpm assistant ratings` shows remaining candidates and feedback readiness. Neither CLI command records a vote.

See [Promising alerts](promising.md) for a read-only comparison with regular alerts, private evaluation criteria, and the optional one-bedroom workspace exception.

## Operational checks

Use the [private acceptance checklist](acceptance.md) to trace a naturally occurring case. The paired owner can request `/scans` for aggregate scheduled health after the [scan history migration](../operations.md#private-scan-history). Compare [intake decisions](intake-decisions.md) and [photo compatibility](photo-contract.md) separately. For approved evidence see [deliberate application](field-preview.md#deliberate-application-of-blank-fields). The separate `pnpm apply-evidence` command defaults to dry run and never grants its own authorization.

### Verified rechecks

After due queue work, run `pnpm assistant recheck --live --limit 5`. Use `--details` privately to see the capped plan, references, evidence ages and findings. Keep the report outside the repository. Follow the [verification protocol](verification.md) for primary sources and provider stops. Stop on access restrictions. Do not retry redirects on queue ticks.

Repeat with `--file /absolute/private/path.json`. Supply an object with optional `previous` (the last detailed output) and `observations` (at most the limit, one per planned identity). Use the [observation fields](../../packages/housing/src/observation.ts) with the exact plan page and providerId, actual observedId, final destination, HTTP status, rental, areaMatches, layoutMatches and observed UTC ISO timestamp with milliseconds from the last day. Supply known euro values separately as rent, fees, parking and once, plus restriction pets, lease or none. Omit unknowns. Report money in cents. Compare only matching primary details and confirm changes manually. A publication cannot establish availability. Findings do not change Checked, suppress alerts, enqueue work or send anything. Carry the last private report forward even on partial coverage.

### Carry a private review between commands

Keep the complete JSON from the **latest** `recheck --details` as the value of `previous`. Use the same `--limit` (1–50) for planning and submission. A recheck file can contain only `previous`, `observations` and the optional [blocked-source alternatives](recovery.md#blocked-source-evidence). Use an empty observations array with the last report to see what is due. Keep private files under 256 KiB. Discard them securely after review.

For `top`, `compare` and `recommend`, pass the latest full v1 recheck report directly with `--history` and keep fresh observations in a separate file. Capture the actual UTC start **before** checking any pages. The following example uses synthetic data. Replace the sample timestamps with the real run times.

```bash
pnpm assistant top --history /private/latest.json --observations /private/current.json --started-at 2026-03-07T10:00:00.000Z --limit 3
```

`current.json` contains only `observations` and optional `alternatives`. Each observation follows the [current-run format](#verified-top-n). A validated one-off `once` in euros is excluded from monthly costs. The report's historical amounts stay in cents.

```json
{
  "observations": [
    {
      "page": "00000000000000000000000000000000",
      "providerId": "demo:0",
      "observedId": "demo:0",
      "observed": "2026-03-07T10:05:00.000Z",
      "status": 200,
      "destination": "detail",
      "rental": true,
      "areaMatches": true,
      "layoutMatches": true,
      "rent": 1200,
      "once": 50
    }
  ]
}
```

Use absolute file paths, each up to 256 KiB. Only use `--first-run` in place of `--history` when no history exists. Never bypass an unreadable or incomplete report. With `partialHistory`, refresh the recheck with prior findings before ranking. Resolve withdrawals and changed terms in recheck first. Empty observations produce zero checked picks. Add `--live` for current inventory and `--details` for private output. A finding, plan, summary or public copy cannot substitute for a fresh primary observation. The original `--file` workflow still accepts embedded `previous` and omits `once`. No history is loaded implicitly.

The reader accepts `historyVersion: 1` and earlier unversioned detailed recheck output. It validates up to 2,000 findings using the compact lowercase page and full provider ID. Identical repetitions count once. Unsupported versions, conflicting duplicates, invalid keys and future findings stop the command with a sanitized diagnostic. Keep any warning for that exact identity visible as `do_not_contact`, even when prices, inventory or queue evidence are missing. An ordinary publication cannot release it. Resolve warnings through separate manual safety review.

For a transient error, `access.retryAfter` is the earliest permitted UTC epoch millisecond. An early observation counts as premature and cannot resolve the finding. Replaying a timestamp consumes no attempt. The first permitted retry ends the retry allowance even when its counter is omitted or reset. A second failure, denied access, redirect, copy or inconclusive result stops that check for manual review. Continue only on independently authorized sources. Never discard an open report to restart retries.

## Where shortlist decisions stall

Unfiltered `pnpm assistant status --live` reports `decisionGaps`. Its exclusive check, pursue and visit counts sum to Today’s full shortlist. The existing top-level pursue count includes visits. Regular eligibility and Telegram delivery are separate outcomes. Read sole requirements first, then combinations. Overlapping counts can exceed the number of homes. An unanswered question is never assumed favorable.

Use Priority checks (`pnpm assistant verify --live`) for missing trips and other initial checks. Use Follow-ups (`pnpm assistant follow-up --live`) for terms. Resolve manual restrictions and do-not-contact warnings before any outreach. Private details show a monthly floor and one combined ceiling for all outstanding charges. They are not separate allowances per charge.

To compare snapshots, save the JSON from `pnpm assistant status --live --details` to a protected file outside the checkout. Run `pnpm assistant status --live --details --file /private/before.json` with the same policy. The comparison matches exact page and listing pairs regardless of order. It separates additions, expiry and removals from changed decisions and budget exclusions. A removed row is not evidence of expiry. Incomplete history or coverage cannot establish an improvement. Delete private reports when finished. No background tracking or messages are created.
