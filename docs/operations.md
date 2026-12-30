# Operate RentSwoop

## Publish a GitHub release

RentSwoop uses one version for the whole workspace. After a successful check on `main`, [Release Please](https://github.com/googleapis/release-please-action) groups [Conventional Commits](../CONTRIBUTING.md#commit-messages) into a release PR. The first release is `v1.0.0`. Later releases use the highest applicable version bump.

1. For a fork, enable GitHub Actions and allow Actions to create and approve pull requests in the repository's Actions settings. Keep default token permissions read-only. The release job requests its own write permissions.
2. Review the proposed version, `CHANGELOG.md` and migration notes. If the bot PR has no automatic checks, run the CI workflow manually on its branch. Only `main` can publish.
3. Squash and merge the release PR when ready. Keep its generated title. Once the merged commit passes CI, the job creates a `vX.Y.Z` tag and GitHub Release. If publication fails, correct the error and rerun the failed job.

## Automatic deployment

Publishing a versioned GitHub release (including a prerelease) deploys its Worker. Release Please calls the deploy workflow directly because its built-in GitHub token suppresses release events. Releases published by a maintainer use the `release.published` trigger. Drafts and ordinary pushes do not deploy.

After initial setup, add these repository secrets under Settings → Secrets and variables → Actions.

- `CLOUDFLARE_API_TOKEN` from the [Edit Cloudflare Workers template](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/), scoped to the target account.
- `CLOUDFLARE_ACCOUNT_ID` for that account.
- `WORKER_TARGET` containing only the Worker name and D1 binding. From the checkout root run `jq -c '{name,d1_databases}' apps/tg-bot/wrangler.live.json | gh secret set WORKER_TARGET`.

Use Actions → Deploy Worker → Run workflow on main with a published tag like `v1.0.0`. Leave publish unchecked to preview. To retry a failed automatic deployment, rerun the failed job. Check publish only for an intentional deployment of a verified tag.

The workflow checks the published tag against a main CI build and verifies the bundle checksum. It uses deployment tooling from main and preserves remote variables with `--keep-vars`. It does not migrate D1, rotate secrets or publish npm packages. The tagged commit needs an unexpired CI artifact. Check the Actions result and Cloudflare version after publication. A failed deployment leaves the GitHub release published.

## Deploy an existing Worker

Use a clean checkout of the latest `main`. Authenticate GitHub CLI for the repository configured as `origin` and Wrangler for the target account. GitHub HTTPS and SSH origins are supported. Forks need GitHub Actions enabled and a successful main run of [CI](../.github/workflows/ci.yml). Keep the original `apps/tg-bot/wrangler.live.json` in place.

```bash
pnpm install --frozen-lockfile
pnpm release:preview
```

Check the target name, D1 binding and Notion source in the preview. The release script downloads the Worker from the successful main run, verifies its SHA-256 digest and runs Wrangler without rebundling. For an intentional release run `pnpm release:live`. That command repeats the checks and publishes the Worker. It does not migrate D1, rotate credentials or re-pair Telegram.

CI runs on pull requests, pushes to main and manual dispatch. On successful main checks, Linux coverage is retained for seven days and main bundles for 30 days. Dispatch CI on main again if the bundle expires. Review template changes before carrying new settings into your ignored live config. For older deployments, keep the existing rating column name in `vars.RATING_PROPERTY` and add a full `vars.SEARCH_POLICY` before updating. Legacy owner secrets remain supported.

## Upgrade the Telegram command menu

This optional upgrade is for an existing paired deployment. Deploy the command-capable Worker using the release procedure first. It must accept both `HOOK` and `COMMAND_HOOK`. Keep the original ignored live config and confirm its Worker name, account, DB binding and apartment source match production. Back up D1 and pause concurrent deployments. **Do not rerun initial setup.**

1. Supply the original numeric `CHAT` and `OWNER_ID` through a private environment, including for legacy owner bindings. The tool checks group membership but cannot read deployed secret values. Verify both IDs independently from the original pairing. It never writes either ID. Keep the bot in privacy mode.
2. Share a separate Notion data source with the existing integration for reading, insertion and updates. Set `VERIFICATION_SOURCE` to its data source UUID. Required columns are Request (title), Apartment, Listing ID, Result and Batch (text), State (select) and Attempts (number). Checking schema access cannot establish write permission. Use the same credentials as the deployed bot.
3. Optionally supply `REVIEW_UTC` as `HH:mm` UTC. Omitting it clears any previous estimate on apply. Setup reads the encrypted credential cache or the `RENTSWOOP_TELEGRAM` and `RENTSWOOP_NOTION` environment values. Interactive fallback is session-only. Keep IDs and credentials out of commands, source control and logs.
4. Run the first command for read-only checks. Run the second only after verifying the target and authorizing the migration, secret changes and Telegram updates.

```bash
bash setup.sh commands enable
bash setup.sh commands enable --apply
```

The migration reapplies `schema.sql` remotely using additive `IF NOT EXISTS` statements for verification batches, requests and indexes. Existing alerts, votes, owner, start date and primary webhook secret remain intact. Applying enables the queue, rotates the optional command secret and keeps the existing workers.dev webhook URL with one connection. Telegram sends both messages and callbacks without dropping pending updates. The upgrade never polls updates or posts a test message.

Only the specified group member gets the default English and Russian menus. The first four commands are `/today`, `/compare`, `/scenario` and `/more`. Existing commands remain available, including `/status` for direct diagnostics. See [Today and owner decisions](product/owner-decisions.md) for the D1 upgrade, recovery and reversible menu rollout. Use `/help@your_bot` in a dedicated test group to verify delivery. Other group members can see bot replies. Menu visibility does not grant authorization. The Worker checks the actual paired owner. Existing unrelated menus in either target scope stop setup.

### Verification submissions after a Notion rate limit

If Notion rejects a verification page creation with HTTP 429, the paired owner's `/status` shows the earliest retry time in UTC while work is pending. The Worker saves the deadline in D1 for all pending creates on the installation's Notion connection. It accepts `Retry-After` in whole seconds or as a future HTTP date in GMT. A missing or invalid value gives a 15-minute pause. Another rejection can extend the pause. The first scheduled run at or after the deadline may submit up to three requests. No Worker waits in memory.

Each run claims the right to submit for up to one minute so overlapping runs cannot shift the burst to other requests. A crash leaves the individual request claimed. Only an explicit 429 releases that request for retry. After a timeout or other uncertain result, reconcile by the exact request key and original batch, page and listing. Never clear a claim to force a resend. Synchronization of prior submissions and summaries can continue during the pause.

**Upgrade.** Back up the bound D1 database and apply the additive [verification submission migration](../apps/tg-bot/migrations/0004_verification_submission.sql) to the existing installation. The script is safe to repeat and preserves outstanding claims. New installations include the table in `schema.sql`. If the Worker upgrades first, it creates this table on the first waiting submission. A database error stops creates until storage is available. The single row holds UTC epoch milliseconds for the retry deadline and the submission lease.

**Rollback.** Pause scheduled submissions, let in-flight work finish and wait until both deadlines have passed before resuming with the previous Worker. Earlier versions ignore these deadlines. Retain the additive table and all verification, delivery and summary records. Confirm outstanding requests against the queue before resuming.

### Disable commands or recover an interrupted upgrade

Use the same original group and owner IDs with the Telegram credential. Run `bash setup.sh commands disable` to check, then `bash setup.sh commands disable --apply` to revert. This rotates the primary `HOOK` because its old value is unreadable, verifies callback-only delivery settings and then removes the optional secrets and scoped menus. Keep the additive D1 tables and existing Notion records for reconciliation. If downgrading after disabling, deploy the prior **code** with current secrets preserved. A saved Worker version with an older webhook secret can break delivery.

Wrangler and Telegram updates are separate operations. If interrupted, check which stage failed. Confirm the target and repeat the same operation to synchronize the active secret and webhook. Do not delete the webhook, discard updates or reset D1. Confirm connection health and test ratings in an isolated group. The preflight requires Telegram to confirm chat membership and refuses mismatched Worker names, custom certificate setups or custom webhook paths.

## What to verify

1. Confirm the new version and five-minute schedule in Cloudflare. Check the next scheduled execution.
2. Check delivery and ratings with a dedicated test group. Do not send dummy records to a production group.
3. For a bad release, roll back to the previous Worker version in Cloudflare and verify bindings and triggers. Worker rollback does not undo D1 or Notion writes.

## Preview eligibility without sending alerts

Run `pnpm preview` from the repository root for three fictional rows under the default policy. It works offline and needs no accounts. Two candidates qualify, one has partial costs and the third exceeds the budget.

To read Notion explicitly, run `pnpm preview --notion --start YYYY-MM-DD` with the UTC start date used at setup. The command cannot retrieve the deployed `START` secret. It reads `apps/tg-bot/wrangler.live.json` if present, otherwise the template with optional `policy.local.json` overrides. Check that the local policy reflects the deployment. Supply `NOTION_SOURCE` and `RATING_PROPERTY` through the environment to override local bindings. The command uses `RENTSWOOP_NOTION` or the existing encrypted Notion credential. It never saves or clears credentials.

The live preview reads the schema and queries up to ten pages of 50 rows, newest first. Further pages trigger a truncation notice. The cutoff is the later of the start date and seven days ago. Notion excludes rows before the cutoff day and rows without a date, so the preview cannot count those. The evaluator checks the precise cutoff and reports the first failing rule per returned row. Failed queries exit with an error instead of reporting an empty result.

Eligible candidates can include previous deliveries. The preview does not contact Telegram, access D1, write Notion data or deploy. A real scan also checks duplicates and group membership and stops after four deliveries.

### Audit missing evidence and deadlines

Run `pnpm preview --audit` offline or `pnpm preview --notion --start YYYY-MM-DD --audit` for the same read-only Notion sample as above. The offline audit adds four fictional rows. Three expire within 24 hours. Example output excerpt:

```text
Active (7 rows): expiring within 24h 3/7
  source_review: 1 (expiring within 24h: 1)
  policy_miss: 1 (expiring within 24h: 0)
  missing_input: 1 (expiring within 24h: 1)
  routes_needed: 2 (expiring within 24h: 1)
  eligible: 2 (expiring within 24h: 0)
```

Every active row has one next action. The first applicable action wins, in this order.

1. `evidence_conflict` — correct unsafe or inconsistent data.
2. `source_review` — check source access or verification status.
3. `policy_miss` — review a known mismatch with the search criteria.
4. `missing_input` — establish rent, Pending bedrooms or Verified score.
5. `route_limit` — review a known journey exceeding the limit.
6. `routes_needed` — collect travel times when missing routes are the only blockers.
7. `eligible` — check delivery safeguards separately.

In the example, one Blocked row and two Pending rows lack both routes. Their primary reason is `office_missing`. Review source access for the Blocked row. Only the two Pending rows need routes as their next action, even though regular and early beach checks both flag each row. A third Pending row needs bedroom evidence. Resolve only what you can substantiate.

The report separates inactive rows first. For remaining rows it distinguishes missing, invalid and future dates. Rows older than seven days count as stale, even if they also predate setup. More recent rows before setup count separately. These counts describe the returned sample only. Notion may already have excluded rows before the query returned.

Eligibility uses all returned rows and the existing rules, which can accept future dates. The review counts use only active stages with valid, nonfuture dates in the effective window. Pending and Blocked are subsets of Active. Each heading gives the denominator for missing evidence except that score gaps use only Verified rows. A missing route matters for eligibility when neither mode has a value and a relevant limit applies. Optional photo and area gaps are informational.

Review rows expiring within 24 hours first. Date-only values start at UTC midnight. The seven-day boundary is inclusive. A weekly review can miss a row that expires earlier that day. Costs are partial once per row with unknown fees or parking. Zero, included parking and explicit conflicts are shown separately.

## Troubleshooting

| Symptom                 | Check                                                                                                                                                                            |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Notion returns 401      | Recopy the connection token. Setup clears a rejected local token.                                                                                                                |
| Notion returns 404      | Verify the workspace, data source ID and connection access.                                                                                                                      |
| No alerts               | Check [eligibility](notion.md), the setup date, schedule, group size and D1 delivery states. A scan sends at most four alerts.                                                   |
| Webhook already exists  | Stop and identify the existing bot deployment. Use the release commands for updates.                                                                                             |
| A photo is missing      | Check the platform ID and photo host. Missing photos and explicit Telegram photo rejections use a text card.                                                                     |
| A delivery is uncertain | Inspect the paired chat before intervening. D1 records a claim before sending. A row in `sending` or `review` can represent a delivered message. Blind retries can duplicate it. |
| Votes do not persist    | Verify the owner, original message, webhook secret, Notion update access and numeric rating field.                                                                               |

Worker secrets are `TOKEN`, `NOTION`, `CHAT`, `OWNER_ID`, `GROUP_SIZE`, `HOOK` and `START`. Setup creates them. Store no tokens in the template. Running `bash setup.sh forget` clears both cached tokens. Append `telegram` or `notion` to clear one. Revocation and rotation are separate steps. See [SECURITY.md](../SECURITY.md).

## Worker health and incident response

After publication Actions probes `GET /health` on the deployed workers.dev origin and requires the published tag in the response. The endpoint checks core bindings and constructs outbound requests in workerd using dummy inputs. It never performs network calls, queries D1, sends messages or exposes configuration. Missing bindings or incompatible request options return an empty 503. Legacy bundles without the endpoint require manual checks.

A failed probe fails the deploy job after bounded propagation retries. The release may already be live. Confirm the active version and traffic in Cloudflare, then restore the last working version if service is affected. Check webhook and scheduled failures by category (configuration, telegram, notion, d1 or worker). Keep private logs out of tickets. Run the live assistant doctor separately for connectivity. A successful runtime probe alone cannot establish external availability.

## Withdrawal guard

The guard is off by default. It can only hold an otherwise eligible regular alert before its D1 sending claim. It cannot authorize new matches, change the seven-day deadline, consume a delivery slot or resend an old alert.

1. Check the [reviewer contract](https://github.com/mkayander/RentSwoop/blob/main/docs/product/verification.md#structured-evidence-for-ranking) and the configured private queue. Run `pnpm assistant status --live` privately with the deployed policy and start date. Read `queue.status`, `queue.formats` and `shadow`. Compare regular matches, held withdrawals and decisions deferred for an unreadable queue. These are counts before D1 deduplication and the four-card cap. If `setupKnown` is false the seven-day window alone was used. Reconcile invalid requests before enabling.
2. After reviewing the counts, opt in on the intended Worker by setting the remote variable `WITHDRAWAL_GUARD` to `on` with `VERIFICATION_SOURCE` bound to the private queue. No D1 migration is needed. Leave existing installations unchanged until explicitly enabled.
3. Monitor scheduled runs. On the first otherwise unsent match the Worker reads one queue snapshot, up to 20 pages of 100 rows, shared across inventory pages. Missing binding, failed query, broken cursor or incomplete pagination defers delivery and reports a sanitized verification queue failure. An empty successful queue allows normal delivery. Restore access or reconcile queue size before retrying on the normal schedule. Existing uncertain deliveries still require manual review.
4. To roll back, remove the variable. Regular matching resumes for still-eligible homes within the original time window. Leave all sending, sent and review claims intact.

A unique Done RS2 request with matching Batch, compact apartment page and exact Listing ID must explicitly record `original.available` as false. No hold follows from estimates, blocked pages, copies or search redirects. Later silence, invalid evidence and unrelated reviews cannot clear it. To lift the hold, the latest applicable review must explicitly confirm availability on the same primary rental at the current stored rent within the last 24 hours, with no identity, sale, conflict or availability uncertainty. The guard recomputes from retained queue history. Preserve historical requests during reconciliation.

The private status report also counts active homes whose latest applicable review uses RS2, the subset observed in the last 24 hours and active withdrawals including carried holds. These counts include homes that fail regular matching. `shadow.held` covers only regular matches. An unreadable queue yields null evidence counts. The assessment prioritizes unavailable or invalid data, missing or stale RS2 coverage, unknown cutoff and waiting for a matching hold. Even `inspect_hold` requires checking the exact request history against the primary evidence before any opt-in. The diagnostic never changes delivery settings.

## Private scan history

Before using scan history, back up D1 and apply the additive `CREATE TABLE IF NOT EXISTS scan_history` and `CREATE INDEX IF NOT EXISTS scan_history_start` statements in [schema.sql](https://github.com/mkayander/RentSwoop/blob/main/apps/tg-bot/schema.sql) to the installed database. Verify both objects independently. Existing installations without this migration continue scanning without stored diagnostics. Roll back by restoring the prior Worker and dropping only the scan_history_start index and scan_history table if aggregate history is no longer needed. Do not alter delivery or vote tables.

In the paired private group only the paired owner can request `/scans` with verification commands enabled. Other group members can see the aggregate response. Public health still returns only the version. Each tick records its own start and completion. A failed or interrupted tick cannot advance successful read timestamps. The report covers up to seven days or 2,016 attempts. Cleanup runs on scan completion. A start older than 15 minutes is stale. No retained starts means never observed in this window. Empty means a successful read returned no records. Limited means the regular four-card cap interrupted enumeration. Unused means the source was unnecessary. A queue lookup can cover just the pending keys.

Regular, Promising and batch counters count observations, including repeated suppression on later ticks. A claim precedes sending. A confirmed rejection counts as failed and an ambiguous response counts as unknown. Keep both protected from retries until reconciled. Telegram acceptance cannot prove a view. Missing diagnostics do not establish failed delivery. Check D1 if observations are stale or unavailable. Never infer mailbox or personal reviewer health from a Notion read.

### Guarded safety findings

With the withdrawal guard enabled, regular delivery also defers an exact provider safety warning, even without rent. Inspect private shadow holdReasons (safety only, withdrawal only, both). A fresh uncontested primary reopening can lift a withdrawal only within 24 hours of request creation. Editing Notion cannot refresh it. An explicit safety warning survives publication, price edits and availability confirmations. Quarantine that home. Resolve manually only after independent provider clearance and an operator audit of identity and the original warning. Keep the record and hold intact until an approved correction is made. Do not disable the guard to bypass a warning.

### Availability watch (disabled by default)

Keep the existing private monitor while Notion is authoritative. Record explicit primary observations privately in the authoritative workspace using the [Opening contract](../packages/housing/src/availability.ts). Use a stable watch key per type or canonical unit, building label, unit or type label, provider ID, public detail URL, observation epoch milliseconds and explicit available or unavailable status. Only accept confirmed primary evidence. Never submit copies, floor plans, waitlists, starting prices, ambiguous closures, blocks or omissions. Omit unknown amounts. Keep dates in YYYY-MM-DD. Do not edit Stage or First seen for delivery.

After separately approved D1 cutover and identity and delivery reconciliation, apply [0002](../apps/tg-bot/migrations/0002_availability.sql) after [0001](product/catalog.md) to an existing installation. Use the private monitor adapter [observeOpening](../apps/tg-bot/src/availability.ts) with the current fenced catalog. This is a library boundary, with no public endpoint. Seed every watched baseline with fresh primary evidence and action seed, without sending. For subsequent confirmations use observe. Resolve a type to its canonical home under the same watch. Reserve new for a genuinely distinct matching unit in a watched building. Keep aliases on one home and watch. Reconcile identity conflicts manually. No automatic registration, clock refresh on replay or parallel Notion writer.

Set WATCH_WORKSPACE to the reconciled catalog workspace, WATCH_RECONCILED=yes and AVAILABILITY=dry. Inspect availability counters in private scan history and the aggregate return of openings privately (eligible, sent, deferred, review). Only after separate approval switch to on. The scheduled scan reserves matching open periods across regular and Promising channels and attempts at most four availability cards per run. Inspect claims in sending or review manually against group history. Never delete or replay uncertain claims. Roll back by unsetting AVAILABILITY before switching authority, retaining both tables and the full claim history. The private monitor remains independent.

## Rehearse a change of authority

Use the [catalog capacity and parity checks](product/catalog.md), [write ownership contract](product/catalog-writes.md) and [isolated handoff and rollback](product/handoff.md). Rehearse with synthetic data using `pnpm test --project worker catalog handoff journey`. Require an explicit decision on every scheduled client and every capacity gap. The released installation continues to read Notion. Keep the existing delivery ledgers intact during any rehearsal or rollback.

## Atlas rollout

The Worker release now includes a separate static viewer built from the deployment checkout. The Worker bundle retains its existing digest check. Only the viewer shell and its static assets are packaged. The API requires explicit settings and uses the existing paired owner and Notion bindings. Follow the [private Atlas steps](product/atlas.md#private-atlas-on-cloudflare) for optional migration 0008, revocation and verification. Existing decision history uses [migration 0007](product/owner-decisions.md). Neither migration runs during deployment.
