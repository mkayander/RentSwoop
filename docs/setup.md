# Set up a bot

Running the bot requires access to the private source repository. You can read the [schema](notion.md) without signing in. The website demo uses fictional listings in your browser and sends no messages.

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
