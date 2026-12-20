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

Run `pnpm check` locally for the complete suite. GitHub Actions runs it on Linux and runs the setup tests separately on Windows for DPAPI coverage. It checks Prettier formatting, type-aware Oxlint rules, strict TypeScript, Vitest coverage and a Worker dry run. Tests use synthetic data and mocked HTTP calls. No live credentials are needed.

- `pnpm format` formats tracked source formats.
- `pnpm lint` treats warnings as errors. Use `pnpm lint:fix` for automatic fixes.
- `pnpm test` runs all three Vitest projects once. `pnpm test:watch` starts watch mode.
- `pnpm test --project worker` selects one project. The other project names are `housing` and `setup`.
- `pnpm test:coverage` writes an HTML report and LCOV data to `coverage/`.
- `pnpm --filter @rentswoop/tg-bot test` exercises the bot and setup.
- `pnpm --filter @rentswoop/tg-bot dev` starts the local Worker.
- `pnpm build` writes the dry-run bundle to `apps/tg-bot/dist`.

Use Git Bash for installs on a Windows checkout. For native WSL development use a separate clone on the Linux filesystem so native dependencies match the platform. For this Windows checkout the Bash setup script also works from Ubuntu WSL via Windows Node.

### Test layout

Put housing rules in `packages/housing/test/*.test.ts` and setup tests in `apps/tg-bot/test/*.node.test.ts`. Both projects run on Node. Only Windows runs the DPAPI test. The credential test launches setup in a separate process, so its subprocess work does not appear in the coverage totals.

Use `apps/tg-bot/test/*.worker.test.ts` for Cloudflare tests. The Workers plugin loads the template Wrangler config and provides a local D1 database. The suite applies the bot's own schema. Istanbul enforces separate thresholds for the Worker and housing rules in `vitest.config.ts`.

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

### CI and releases

Pull requests, pushes to main and manual CI runs trigger [.github/workflows/ci.yml](.github/workflows/ci.yml). Newer runs cancel stale runs on the same ref. The Linux job publishes coverage for seven days. Main builds also retain the bundled Worker for 30 days. Both jobs must pass for release. Dependabot checks Actions and workspace dependencies weekly.

Production releases are deliberately manual. Use Git Bash in a clean checkout of the latest main commit, with GitHub CLI authenticated for RentSwoop and Wrangler authenticated for the existing Cloudflare account. The production config and credentials stay local.

1. Run `pnpm install --frozen-lockfile` and `pnpm release:preview`. Confirm the CI run, Worker name and bindings in the dry run.
2. Run `pnpm release:live` only when ready to publish. It repeats the checks, verifies the bundle digest and uploads the same JavaScript with bundling disabled. The release includes the Git commit in its version message. It does not migrate D1 or change the Telegram webhook.
3. Check the Cloudflare deployment and scheduled executions. If necessary, roll back to the previous known-good Worker version in Cloudflare. D1 changes require a separate recovery plan.

If the artifact expires, dispatch CI on main again. Update the ignored live config separately when changing bindings, triggers or compatibility settings. Initial setup is for new bots only.
