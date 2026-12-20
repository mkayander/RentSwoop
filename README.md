# RentSwoop

RentSwoop turns apartment records in Notion into Telegram alerts. A Cloudflare Worker checks recent listings every five minutes. It posts eligible listings to a paired private group and writes the owner's star ratings back to Notion. D1 records deliveries and votes.

## Workspace

| Path                                 | Responsibility                                                                           |
| ------------------------------------ | ---------------------------------------------------------------------------------------- |
| [apps/tg-bot](apps/tg-bot)           | Worker, Telegram cards and callbacks, D1 schema, Windows setup CLI and integration tests |
| [packages/housing](packages/housing) | Typed apartment records, budget and route checks, scoring thresholds and alert text      |

The Gmail importer and photo enrichment automation run outside this repository. The bot reads the resulting Apartments rows. It accepts a cover image from supported Idealista and Fotocasa hosts. Missing images and explicit photo rejections fall back to text.

## Development

Use Node.js 26.15.1 and pnpm 12.30.1. The workspace pins both versions. Node runs the TypeScript sources directly. Wrangler bundles the Worker and its local workspace dependency.

```bash
pnpm install --frozen-lockfile
pnpm check
```

The check runs formatting, strict type checks, tests and a Worker dry run. No live credentials are needed. CI runs on Windows and Linux.

- `pnpm format` formats tracked source formats.
- `pnpm --filter @rentswoop/tg-bot test` exercises the bot and setup.
- `pnpm --filter @rentswoop/tg-bot dev` starts the local Worker.
- `pnpm build` writes the dry-run bundle to `apps/tg-bot/dist`.

Use Git Bash for installs on a Windows checkout. For native WSL development use a separate clone on the Linux filesystem so native dependencies match the platform. For this Windows checkout the Bash setup script also works from Ubuntu WSL via Windows Node.

## Bot setup

For a new deployment, create a private Telegram group with a new bot and the owner. Enable privacy mode. Use a Notion connection with read and update access to Apartments. Provide the data source ID through `NOTION_SOURCE` for the first setup. The properties requested by the [Worker](apps/tg-bot/src/worker.ts) must exist, including the numeric Max property for votes.

```bash
bash setup.sh login
bash setup.sh whoami
bash setup.sh check-notion
bash setup.sh
```

Send the generated pairing command from the owner's personal account in the group. Verify the group, owner and member count before confirming deployment. All members can read alerts. Only the paired account can vote. A group size change pauses delivery. A count check cannot detect replacement of one member by another.

Windows setup saves tokens using DPAPI for the current Windows user. Programs running as that user can access them. Clear local copies with `bash setup.sh forget` or append `telegram` or `notion` to clear one token. Clearing the cache does not revoke live secrets.

## Existing deployment

Keep `apps/tg-bot/wrangler.live.json` private and backed up. It contains the Worker name, D1 binding and Notion source ID. The checked-in Wrangler config is a template. Never commit tokens, live configuration or local state.

Run `pnpm check` before an intentional release. From Git Bash use `pnpm --filter @rentswoop/tg-bot deploy:live` to update the existing Worker with its local config. There is no automatic production deployment. Do not repeat initial pairing for a running bot.
