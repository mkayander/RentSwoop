# Operate RentSwoop

## Release an existing Worker

Use a clean checkout of the latest `main`. Authenticate GitHub CLI for the repository configured as `origin` and Wrangler for the target account. GitHub HTTPS and SSH origins are supported. Forks need GitHub Actions enabled and a successful main run of [CI](../.github/workflows/ci.yml). Keep the original `apps/tg-bot/wrangler.live.json` in place.

```bash
pnpm install --frozen-lockfile
pnpm release:preview
```

Check the target name, D1 binding and Notion source in the preview. The release script downloads the Worker from the successful main run, verifies its SHA-256 digest and runs Wrangler without rebundling. For an intentional release run `pnpm release:live`. That command repeats the checks and publishes the Worker. It does not migrate D1, rotate credentials or re-pair Telegram.

CI runs on pull requests, pushes to main and manual dispatch. Linux coverage is retained for seven days and main bundles for 30 days. Dispatch CI on main again if the bundle expires. Review template changes before carrying new settings into your ignored live config. For older deployments, keep the existing rating column name in `vars.RATING_PROPERTY` and add a full `vars.SEARCH_POLICY` before updating. Legacy owner secrets remain supported.

## What to verify

1. Confirm the new version and five-minute schedule in Cloudflare. Check the next scheduled execution.
2. Check delivery and ratings with a dedicated test group. Do not send dummy records to a production group.
3. For a bad release, roll back to the previous Worker version in Cloudflare and verify bindings and triggers. Worker rollback does not undo D1 or Notion writes.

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

Worker secrets are `TOKEN`, `NOTION`, `CHAT`, `OWNER_ID`, `GROUP_SIZE`, `HOOK` and `START`. Setup creates them. Store no tokens in the template. On Windows, `bash setup.sh forget` clears both cached tokens. Append `telegram` or `notion` to clear one. Revocation and rotation are separate steps. See [SECURITY.md](../SECURITY.md).
