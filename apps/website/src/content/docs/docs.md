---
title: Get started
description: Connect a rental shortlist in Notion to a private Telegram group with a self-hosted Cloudflare Worker.
---

RentSwoop turns listings you already collect into Telegram alerts. Add a row by hand or use your own importer. RentSwoop checks your data every five minutes. It does not crawl property websites or calculate scores.

## Try it locally

[Try the interactive demo](/#demo) without an account. To run the tests from a RentSwoop checkout, use the Node version from `.nvmrc` and pnpm from `package.json`.

```bash
pnpm install --frozen-lockfile
pnpm test --project housing
pnpm check
```

Local checks use synthetic listings and a local database. No API credentials are required.

## Set up your first alert

1. [Create your Notion table](/docs/notion/) and add the example listing with today's date.
2. [Configure the bot](/docs/setup/) with a dedicated test group and your budget. The setup command deploys a real Worker after confirmation.
3. Wait for the next scan. Tap a rating as the paired owner and look for the updated **Rating** in Notion. The original **Score** stays the same.

## Keep your data private

Only share the listing table with the Notion connection. Everyone in the Telegram group can see alerts. Use a separate bot and group for tests. Keep live configuration, tokens and chat identifiers out of source control.

For updates or missing alerts, see [operations and troubleshooting](/docs/operations/).
