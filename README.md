# RentSwoop

See [security guidance](SECURITY.md) before sharing reports and [third-party notices](THIRD_PARTY_NOTICES.md) before redistributing assets.

Turn a Notion rental shortlist into photo alerts in a private Telegram group. Rate a listing from Telegram and see the rating on the original Notion page.
Use [private Atlas](docs/product/atlas.md#private-atlas-on-cloudflare) in a browser or with /atlas in a paired private chat. Explore personal travel areas, compare approved photos and [save local decision history](docs/product/atlas-history.md).
Explore metro lines, compare road routes and find the nearest [listed gym and bathing beach](docs/product/sites.md). [Automatic catalog enrichment](docs/product/enrichment.md) can locate homes, estimate driving times and fill documented monthly charges.
Open [Today](docs/product/owner-decisions.md) to compare three picks, record Pursue or Pass, and undo a choice. Explore the [Barcelona demo](https://rentswoop.online/atlas/) or [run Atlas privately](docs/product/atlas.md) to see which homes fit your journeys.
See the [rental assistant](docs/product/assistant.md) for private chat searches, read-only scoring and Telegram recommendations.
Check [daily recovery](docs/product/recovery.md#independent-status-check) with `pnpm assistant status --live` and [trace a regular alert](docs/product/acceptance.md) separately from a verification summary.

Use **Fit homes** to compare locations across Greater Barcelona, from Badalona to Castelldefels. See the [map guide](docs/product/atlas-enrichment.md) for zooming from the region to 3D streets and exploring the Metro layer. Use the [Verified field preview](docs/product/field-preview.md) to check which independently supported facts could unlock regular alerts before changing any records.
See the [Promising trial](docs/product/promising.md) for optional early recommendations and the [acceptance checklist](docs/product/acceptance.md) for delivery verification.
Open Top picks, Compare or Recommend in Telegram to see estimated journeys, risks and the next check. Use Why this score for details or rate a home directly. Choose **Today** for three priorities and the next check, **Priority checks** to preview a verification request or **What if?** to try a different budget or commute limit. The CLI and Codex skill use the same decisions.

A Cloudflare Worker checks the database every five minutes. It filters listings by monthly cost, travel time and verification status. Cloudflare D1 tracks deliveries and votes. One paired account can vote, and everyone in the group can read the cards.

> **Example alert** · Verified · 88/100<br>
> Riverside flat<br>
> From €1450/month · 2 bedrooms · 65 m² usable<br>
> Office 30 / 45 min · Beach 12 / 20 min<br>
> Confirm the full monthly cost.

RentSwoop expects **existing Notion records**. You supply listings, scores, travel times and optional photos by hand or through an importer. There is no automatic scraping or live email ingestion. The optional [Telegram review queue](docs/product/verification.md) sends verification requests to a separately configured reviewer.

## Try it locally

Running the bot or tests requires a local checkout of the source repository. Use a Linux checkout or Ubuntu on WSL 2. In WSL, keep the checkout under `~/projects` and run every command there. Use Node 26.15.1 and pnpm 12.30.1, pinned in [.nvmrc](.nvmrc) and [package.json](package.json).

```bash
pnpm install --frozen-lockfile
pnpm rentswoop setup plan --demo
pnpm preview
pnpm preview --audit
pnpm assistant today
pnpm assistant follow-up
pnpm assistant ratings
pnpm assistant doctor
pnpm test --project housing
pnpm check
```

`pnpm preview` explains decisions on fictional rows without credentials or messages. Add `--audit` for overlapping blockers, missing evidence and listings expiring within 24 hours. For a read-only check of your own rows, see [operations](docs/operations.md) and the [daily recovery guide](docs/product/recovery.md). The [synthetic intake experiment](docs/product/intake.md) runs separately and cannot import real alerts.

The housing test suite exercises the matching rules with synthetic listings. The full check runs formatting, type-aware linting, strict TypeScript, coverage and a Worker build. It uses local D1 and mocked HTTP calls. No service accounts, API tokens or production data are required.

## Releases

The app and housing library share one semantic version. See [how releases work](docs/operations.md#publish-a-github-release) and [how to write commit messages](CONTRIBUTING.md#commit-messages). Published releases automatically deploy the verified Worker bundle once [Cloudflare credentials are configured](docs/operations.md#automatic-deployment).

## Run your own bot

1. Create a Notion data source using the [schema and sample listing](docs/notion.md).
2. Follow the [setup guide](docs/setup.md) to pair a dedicated test group, deploy and run the first-match walkthrough. This sends a real alert. You supply the verification status and score. The owner’s Telegram vote updates only **Rating**.
3. Use the [operations guide](docs/operations.md) for updates, troubleshooting and rollback.

The default policy uses euros and two destinations, office and beach. You can disable either travel limit. English and Russian cards are included. Photo support covers selected Idealista and Fotocasa URLs. Other listings still get text cards.

## Website

Run `pnpm --filter @rentswoop/website dev` to preview the [Astro website](apps/website/README.md), interactive rental filter and searchable documentation. Website changes deploy independently from the Telegram bot.

## Repository map

| Path                                       | Responsibility                                                     |
| ------------------------------------------ | ------------------------------------------------------------------ |
| [apps/website](apps/website)               | Static landing page, browser demo, documentation and SEO           |
| [apps/tg-bot/src](apps/tg-bot/src)         | Scheduled scans, Telegram delivery, webhook and rating persistence |
| [apps/tg-bot/scripts](apps/tg-bot/scripts) | Pairing, credential handling and releases                          |
| [packages/housing](packages/housing)       | Matching policy, typed Notion rows and card text                   |
| [.github/workflows](.github/workflows)     | CI checks and release artifacts                                    |

## Contribute

Start with [CONTRIBUTING.md](CONTRIBUTING.md). Coding agents should read [AGENTS.md](AGENTS.md). Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © RentSwoop contributors.

## Test the rental decision flow

Run `pnpm decision-pilot:demo` to compare [three fictional household workflows](docs/product/decision-outcome.md) without accounts.

Run `pnpm test:flow` with the pinned tools. It exercises synthetic inventory, review estimates, CLI and Telegram recommendations, delivery, votes and isolated catalog access without accounts. The default `pnpm check` and CI include these tests. See [flow coverage](docs/product/acceptance.md) and [how picks use estimates](docs/product/assistant.md#ranking-v5).
