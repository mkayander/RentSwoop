# Set up a bot

## Start without an account

Choose **Copy setup prompt** on the homepage. Review the text and paste it into your own agent. Describe the search in your language. If your agent lacks browser control, choose **Preview here** and enter the preferences yourself. This uses fictional homes. The prompt does not install a skill, grant access or start background jobs. Your conversation is subject to your agent's privacy and usage limits.

**Save private draft** downloads a plain preferences file. Use **Resume a private draft** in the same form to check or correct it on another device. Keep it private. To forget the draft, close the page and remove saved copies. Recopy the prompt from the trusted site for updates. Live setup still requires an authorized operator.

## Guided quickstart

Use a clone of `mkayander/RentSwoop` on Linux or Ubuntu WSL. Check out the chosen release tag, select the Node version from `.nvmrc` and install the pnpm version pinned in `package.json`.

```bash
pnpm install --frozen-lockfile
pnpm rentswoop setup plan --demo
pnpm rentswoop setup
pnpm rentswoop setup plan
pnpm rentswoop setup doctor
```

The first preview uses fictional data and no accounts. The [setup skill](../skills/rentswoop-setup/SKILL.md) includes a copyable prompt. Keep one dedicated checkout per installation. Choose **base** for a Telegram bot and Notion inventory or **automated** for a separate queue, owner menus and a scheduler handoff. BotFather, group membership and service consent remain manual. Never paste secrets into chat. Follow the service checklist below, skipping manual table creation if using a new empty parent.

The wizard writes only after a local save confirmation. To configure noninteractively, use the example object from the demo as the shape of `apps/tg-bot/.rentswoop/profile.json`. Protect that directory with mode 0700 and each file with 0600. Keep it outside backups shared with other operators.

- Set a distinct lowercase installation slug, Cloudflare account ID, bot numeric ID as a string, IANA zone, local HH:mm schedule, mail filter, reviewer role, areas, operators and policy overrides from the table below. The profile uses fixed environment credential references. No token fields are accepted.
- Supply compact lowercase Notion data source UUIDs in `inventory`, `queue` and optionally `contacts`, or supply a dedicated shared page UUID in `parent` for creation. Omit unused keys. Select `monitor` for a separate contacts table and `photos` for optional repair. Confirm scoped read, update and required insert rights before setting `rights` true. The CLI checks read access. Write rights rely on operator confirmation until the first approved write.
- Inject `CLOUDFLARE_API_TOKEN` and matching `CLOUDFLARE_ACCOUNT_ID` through a secure session. Limit the token to the selected account's Workers, scripts, schedules and D1 operations. Use the Telegram and Notion environment variables or encrypted cache described below. An existing bot needs its original private live config and paired `CHAT` and `OWNER_ID` environment values. Preserve the existing start date and rating column. Stop on any unknown resource, menu or webhook.
- Check Free plan capacity for a database, Worker, trigger, requests and daily rows read and written before approval. Allow headroom for 288 scheduled ticks a day plus command traffic and retries. Inspect the provider usage dashboard. Stop at a limit and reduce scope. No billing change is part of setup.

### Import a browser draft

For a fresh installation with explicit household consent, the operator can place the reviewed download at `apps/tg-bot/.rentswoop/draft.json` with the private permissions above. Run `pnpm rentswoop setup --draft` instead of the interactive setup line. This uses the same wizard, validates the preferences and asks only for the remaining installation fields. A draft cannot select accounts, grant rights, archive mail or activate delivery. Existing profiles, checkpoints and deployments are refused. Subsequent runs use the saved profile and ordinary plan. A changed profile invalidates approvals. Never put credentials or provider IDs into the browser.

### Prepare a profile from a private agent host

A trusted Linux host with the pinned installer can prepare a fresh installation without opening a terminal for the household. The household reviews its draft and destination privately. A host without private storage or an authorized installer can offer only the browser preview. No host is provisioned by this command.

Use one isolated working directory per installation. The host writes the validated browser preferences to `apps/tg-bot/.rentswoop/draft.json` and independently supplies `binding.json` in the same directory. Use mode 0700 on the directory and 0600 on both files. Limit each to 16 KiB. Never accept the binding from the draft, a chat message or a listing. The host must authenticate the operator, check household ownership and present the resolved account, bot, parent, preferences and automation settings before accepting approval.

The [binding contract](../apps/tg-bot/scripts/install-prepare.ts) requires version 1, issuedAt in UTC milliseconds, installation, account, bot, parent, operators, schedule, mailFilter, reviewer and rights as defined above. Use a dedicated fresh Notion parent. Set CLOUDFLARE_ACCOUNT_ID from the independently selected account. Keep rights false until Notion consent is confirmed. No token, journal, existing source, archive permission or activation flag belongs in either input.

```bash
pnpm rentswoop setup prepare
pnpm rentswoop setup prepare --approve DIGEST
pnpm rentswoop setup plan
```

Preparation is local. Exit 2 indicates pending consent, an approval request or a saved profile ready for planning. Approve only the reviewed digest within 15 minutes of the binding timestamp. The digest detects changes and does not authenticate the user. Repeating the same inputs after a lost response recognizes the saved profile. A different profile or existing deployment state stops preparation. After expiry use the ordinary plan for a saved profile, or refresh the binding and repeat review for an unsaved profile.

The subsequent plan needs separate provider access. Apply each action through the existing approval flow. Pairing and enabling delivery still require explicit participation. The browser never receives provider identifiers or the profile.

### Run one action on a private host

After preparation, an authenticated Linux host can import `hostStep` from [install.ts](../apps/tg-bot/scripts/install.ts). Run one pinned installer process per installation in `apps/tg-bot` with the original private directory, trusted toolchain and scoped credentials. Keep all callbacks inside the trusted process. Never give a model or browser a command runner, profile contents, digest signing authority or provider tokens.

1. Pin `profile` independently using the installation module's `hash` of the reviewed profile object. Bind that fingerprint to the authenticated household and destination in the host's private storage. Reject changed accounts and expired consent. Supply the selected Cloudflare account ID even before the first workspace read.
2. Pass an explicit `allowed` subset of inventory, queue, contacts, database, bindings, schema, worker and templates. Use only a fresh isolated installation. Check backups and quota separately before permitting schema or deployment. The host's `authorized(profile, step)` checks the current session and provider grants for inspection and each change. Deny unknown steps.
3. In `confirm`, display the bound destination privately with the proposed step, decision and effect. Return the exact challenge digest only after explicit approval, or null on denial. A challenge expires in five minutes. The host replans under the installer lock and checks authorization again before writing. There is no HTTP listener or bundled authentication provider.
4. A verified result covers one read-back, never the entire setup. Start the next step from a fresh inspection. On blocked, declined or manual, stop and resolve consent or follow the regular operator workflow. On reconcile, inspect remote effects and the saved checkpoint privately before continuing. Never loop automatically on an uncertain change. Pairing, webhook configuration, commands, task activation and delivery remain outside this adapter. Ready describes the installer plan only.

Run `pnpm test install-host` for the network-free host example with a simulated Notion account and consent changes.

### Plan and resume

The CLI emits a single version 1 JSON object on stdout. Prompts go to stderr. Exit 0 means the selected checks passed, 2 means more work or missing evidence, and 1 means invalid input or an unsuccessful operation. A plan includes ordered action IDs, dependencies, effects, decisions, statuses, the next action and an approval digest when applicable. Later resources appear after prerequisites resolve. Plan and doctor use read-only observations. The D1 query API uses POST even for SELECT. Demo stays offline.

Review the next effect. Replace DIGEST with its current approval value. Each call performs **one** approved action. Read the resulting plan and use its new digest for the next action.

```bash
pnpm rentswoop setup apply --approve DIGEST
pnpm rentswoop setup resume --approve DIGEST
```

The operator runs the pairing step in a private interactive terminal. Only the operator sends the pairing command and confirms the destination. A fresh deployment starts without cron. For the activation step alone, explicitly add `--activate` to enable real alerts. Confirm the local schedule sync afterward. The Worker owns Telegram delivery. The optional command upgrade uses the existing webhook path. For a pre-existing review deployment, confirm the queue ID against the deployment record before setting `queueConfirmed` true. Secret values cannot be read back.

The private checkpoint records target identity, pending work, resource IDs, paired destination, start date and verified steps. It contains no credentials. Keep a secure backup alongside the ignored live config. Use one operator at a time. After interruption run plan again. Remove a stale lock directory only after checking no installer is running. A lost create response must be reconciled in the provider console. Use the source recovery flow below for new interrupted Notion creates. For older checkpoints without a source request, bind the independently confirmed source ID in the profile. For D1, use the recovery flow below. Older checkpoints without an attempt record require manual reconciliation of the exact UUID, account and creation audit before restoring the `db` field. Never adopt by name. If an attempted create definitely had no effect, back up the checkpoint and clear only the corresponding pending marker before replanning. Preserve pending Telegram updates. Never retry by running legacy pairing.

### Recover a lost Notion creation response

For a fresh installation with an interrupted inventory, queue or contacts create, verify the original creation in the selected Notion account. Stop on uncertainty. The authorized agent or operator saves only the independently confirmed **database** ID (32 lowercase hex characters) to `apps/tg-bot/.rentswoop/notion-database-id` with mode 0600. Keep identifiers out of chat. Back up the checkpoint.

```bash
pnpm rentswoop setup plan --recover-source
pnpm rentswoop setup resume --recover-source --approve DIGEST
pnpm rentswoop setup plan
```

Both recovery steps read the exact database and its single source with the existing Notion credential. Verify the proposed role and creation evidence before approval. A changed parent, ambiguous source, different property names or types, missing access or changed attempt blocks adoption. Check select options separately. The approved step saves only the source binding in the private checkpoint and returns exit 2. Continue with a new plan. Never issue another create to test a lost response.

### Recover a lost D1 creation response

Only after an interrupted database creation, confirm the selected account and obtain the exact UUID from the provider's independent creation record. If the record is ambiguous, stop. The operator or authorized agent places that UUID alone in `apps/tg-bot/.rentswoop/database-id` with mode 0600. Keep it out of the conversation. Back up the private checkpoint.

```bash
pnpm rentswoop setup plan --recover-db
pnpm rentswoop setup resume --recover-db --approve DIGEST
pnpm rentswoop setup plan
```

Both recovery calls perform read-only provider checks on the exact ID, database name and absence of an installed Worker. The operator confirms the creation audit independently before approving the digest. The second call updates only the private checkpoint and returns exit 2 to request a fresh plan. Neither call creates resources, installs schema or starts delivery. A different profile, source, attempt, local deployment or scheduler checkpoint blocks recovery. Keep the original checkpoint on any uncertain outcome.

Review any schema conflicts before applying additive changes. Notion remains authoritative. No imports, invitations or backfills occur. Automated mode uses the existing unfiltered table and [Recovery and Missing dates views](product/recovery.md). Inspect or create the views manually in Notion, check the filters against the unfiltered table and record `{"inventory":"COMPACT_SOURCE_ID","unfiltered":true,"Recovery":true,"Missing dates":true}` in private `views.json`. The CLI checks the confirmation against the current source on resume. This is operator evidence, not an API inspection of view filters.

### Scheduler handoff

The templates action writes private `templates.json`. It never schedules a second importer or reviewer. In the operator's own scheduler, enumerate all tasks, event rules and recent runs with an authorized connector or the scheduler UI. Match the installation and role, check stable IDs and review overlapping filters even when names differ. Preview differences and retain unrelated customizations. For each authorized change, bind the template to its explicitly approved connections.

1. Subscribe to the selected portals' saved-search emails, confirm subscription and route one matching message through the configured filter. Use a new-mail event. If the client lacks that event, leave mail unsupported. Do not substitute polling or enable the conditional Gmail adapter.
   To enable [rental checks and daily mail reconciliation](product/rental-checks.md), set `"rentalChecks": true` in the automated profile. The default is off. Update the existing mail and review tasks together. Confirm access to the private ledger and read-only mailbox scan first. Public route comparisons require separate landmark approval.

   For durable history, bind the [private journal](product/rental-journal.md) to both existing roles using the optional `journal` data source ID. It requires the rental checks option. After [direct access and handoff verification](product/direct-journal.md), replace the journal source ID with `"directJournal": true`. The two settings are mutually exclusive. Regenerate both templates in one plan. This selection never changes the Apartments source.

   For automatic filing, select the archive option in automated setup or set `"archiveProcessedMail": true` in the private profile. The default is off. Regenerate the templates and update the existing mail task with its original event filters and permissions for label management and message modification. Check for conflicting instructions in any existing recovery task. Keep review and photo tasks read-only in Gmail. Follow the [Gmail handoff](product/intake-decisions.md#archive-completed-rental-alerts) to verify or roll back the change.

2. Assign one queue owner and schedule review and public search in the selected zone. Confirm private source access and the [RS2 contract](product/verification.md) first. Check pagination and terminal state against actual run history. Do not trigger a batch as a test.
3. Enable optional repair only with the [photo contract](product/photo-contract.md). Confirm the selected account can read the original and update only authorized fields.

Record authorized observations in private `tasks.json`, an array with one entry per discovered task. Each record contains `id`, `installation`, `role`, `digest` and boolean `observed`. Use an empty installation for an uncertain match. Use the plan's task digest only after verifying all template bindings, including event filter and schedule. Mark observed only for a matching successful execution after that configuration. Refresh the inventory on every audit. No inventory means unsupported. An empty array requires verified absence. Doctor distinguishes these manual attestations from recent successful Worker scan history. Run `pnpm assistant doctor --live` separately to check external connectivity.

For stricter manual evidence use a version 2 object instead of the original array. Bind `target` to the private checkpoint target. Set `version` to 2, `inspectedAt` to the current audit time in Unix milliseconds and `complete` only after all pages of event and scheduled rules are reconciled. Record `gmail` and `clock` capabilities independently as booleans. Under `tasks` list the same identity and digest fields as above. Replace `observed` with `trigger` (gmail for mail or clock for timed tasks), `paused` and `configuredAt` in Unix milliseconds. For a natural run attach a `receipt` with its unique run `id`, `trigger`, `task` ID, template `digest`, execution time `at` in Unix milliseconds and boolean `success`. Manual or simulated runs cannot count. Refresh after one hour or any change. An incomplete inventory or revoked capability stays limited. This is operator evidence only. The CLI has no scheduler write authority.

### Rehearsal, distribution and updates

Run `pnpm test --project setup install.node commands.node` and `pnpm test --project worker journey.worker`. The first checks provisioning, interruption, replay and upgrade. The second traces synthetic intake, deduplication, verification, delivery and voting. If a stage fails, inspect the failing assertion and repair the corresponding binding, claim or authorization before continuing. Never replay a real delivery to diagnose it.

An isolated Ubuntu WSL rehearsal with a warm package store took 0.61 seconds for frozen installation and 0.18 seconds to the offline preview. It required zero credentials or manual steps. Mocked setup required owner pairing and explicit activation. Replay made zero changes. This measures installer friction only. Track real operator time, corrections and successful decisions separately. Ubuntu CI runs the same tests. No production setup or independent live installation is implied.

Back up D1 and local state before upgrades. Disable scans by removing the trigger in Cloudflare and pause only owned tasks. Preserve the webhook and delivery ledger. Use [operations](operations.md) for verified updates and rollback. Self-hosters can use their own checked-out release and Wrangler deployment with their private config. GitHub Actions is optional. Restore the prior Worker and schedule if necessary, leaving additive tables in place. Never rerun initial setup to upgrade.

For future distribution without source access, propose a versioned bundle containing the CLI, Worker, pinned dependency manifest, migrations and templates. Publish only after authorization, with signed checksums and a separately distributed verification key. Verify signature and archive digest before extraction. No public binary is provided.

## Legacy Bash setup

Use this alternative for a first deployment only. Skip it after guided setup. Running the bot requires a local checkout of the source repository. You can read the [schema](notion.md) without signing in. The website demo uses fictional listings in your browser and sends no messages.

This guide creates a live deployment. For an existing installation, use [operations](operations.md).

## 1. Prepare the services

- **Telegram** — Create a dedicated bot with [BotFather](https://t.me/BotFather). Keep privacy mode enabled. Add the bot as a regular member of a private group with the owner and optionally one other person. Everyone can read alerts. Only the paired account can rate. Use a bot with no existing webhook.
- **Notion** — Create the [listing table](notion.md) and an [internal connection](https://app.notion.com/developers/connections). Enable read and update content and share only that data source. Copy its data source ID and the connection API token separately.
- **Cloudflare** — Use an account with access to Workers, D1 and a workers.dev subdomain. Select the intended account before deploying. Check your account limits and billing settings.

## 2. Configure matching

The [Wrangler template](../apps/tg-bot/wrangler.json) holds the defaults. Before first setup you can override individual settings in the ignored file `apps/tg-bot/policy.local.json`. For example, this policy lowers the budget and disables both beach limits.

```json
{
  "budget": 1500,
  "earlyBudget": 1350,
  "beachMinutes": null,
  "earlyBeachMinutes": null
}
```

Setup merges these values into the ignored live configuration. For an existing deployment, edit `vars.SEARCH_POLICY` in `apps/tg-bot/wrangler.live.json` and follow the [release instructions](operations.md).

| Policy field      | Default | Meaning                                 |
| ----------------- | ------- | --------------------------------------- |
| language          | `"en"`  | Use `"ru"` for Russian cards            |
| budget            | 1800    | Maximum known monthly cost in euros     |
| earlyBudget       | 1650    | Additional ceiling for pending listings |
| officeMinutes     | 50      | Maximum office travel time              |
| beachMinutes      | 30      | Maximum beach travel time               |
| earlyBeachMinutes | 15      | Additional pending-listing beach limit  |
| requirePets       | false   | Exclude explicit pet bans when true     |

Use JSON `null` to disable a travel limit. To ignore the beach entirely, set both beach limits to `null`. Keep the full set of policy keys. These settings do not convert currencies or calculate scores.

## 3. Pair and deploy

Use Bash from the checkout root. Install dependencies as described in the [quickstart](../README.md). Replace the placeholder with your data source ID. This is separate from the connection token. The optional rating column must be a dedicated Number property.

```bash
export NOTION_SOURCE='your-data-source-id'
export RATING_PROPERTY='Rating'
bash setup.sh login
bash setup.sh whoami
bash setup.sh check-notion
bash setup.sh
```

Use the connection check and compare your table with the [schema](notion.md) before pairing.

Use either of these methods for the Telegram and Notion tokens.

- **Interactive setup** hides input. When `systemd-creds --user` works, setup saves prompted tokens encrypted in `$XDG_CONFIG_HOME/rentswoop` (default `~/.config/rentswoop`). Otherwise they last for one invocation. Run `bash setup.sh forget` to remove both local entries or append `telegram` or `notion` to remove one.
- **Password manager** users can inject `RENTSWOOP_TELEGRAM` and `RENTSWOOP_NOTION` into the Bash process. These values take precedence over cached tokens and are never saved by setup. Keep secrets out of command history and project files.

Send the generated `/pair@bot code` command from the owner's personal account in the private group. Return to the terminal, press Enter, and verify the group, owner and count. Type `YES` to create or reuse D1, initialize tables, publish the Worker, store secrets and register the Telegram webhook. Automated scans then run every five minutes.

Back up the ignored live configuration securely. If setup stops partway through deployment, inspect the created resources before retrying.

## 4. Check your first match

This walkthrough sends a real message and records a real vote. Use the default policy, a dedicated test group and an empty test table.

1. After deployment, copy the [Riverside flat example](notion.md) into the table. Use a fresh Listing ID and a new page. Set **First seen** to today's UTC date. The scanner ignores rows before the setup date (midnight UTC) or older than seven days, whichever cutoff comes later.
2. Keep **Stage** at New and **Check** at Verified. You or your importer assign that status and the **Score** of 88. RentSwoop does not inspect the property. Leave **Fees**, **Parking** and **Garage** empty.
3. At the next successful five-minute scan, the €1,450 rent, 45-minute office trip and 12-minute beach trip meet the default limits. Expect **From €1450/month** and a reminder to confirm costs. Empty cost cells mean unknown expenses.
4. Tap four stars from the paired account. Confirm that **Rating** becomes 4 while **Score** remains 88. Editing a delivered row will not resend it. If the card is missing, see [troubleshooting](operations.md) before retrying.

## Optional travel evidence

Existing installations can [audit and add optional location columns](product/location.md#optional-location-evidence-and-migration) without rerunning setup. Review the updated importer and reviewer handoff with the current schedule owners. Do not start a second importer or replay old mail.
