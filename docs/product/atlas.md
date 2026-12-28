# Atlas for one household

Try the [Barcelona demo](https://rentswoop.online/atlas/) with nine fictional homes. Raise the bike limit from 15 to 20 minutes and compare the three additions. The public build has no private importer or catalog endpoint. See the [viewer guide](../../apps/website/README.md) for graphics, licenses and performance checks.

## Local file

Start in a Linux checkout with the [pinned tools](../../CONTRIBUTING.md). Use a new private directory on a filesystem that enforces Unix permissions.

```bash
pnpm install --frozen-lockfile
pnpm --filter @rentswoop/website atlas
folder=$(mktemp -d)
pnpm atlas export --out "$folder/demo.json"
python3 -m http.server 4181 --bind 127.0.0.1 --directory apps/website/dist-private
```

Open http://127.0.0.1:4181/atlas/ and choose **Open local snapshot**. The six synthetic cases cover a confirmed pin, neighborhood, unknown location, conflicting evidence, missing fees and expired location. Only confirmed points can appear as buildings. An unsupported district, out-of-bounds point or unavailable origin stays in the list. An area marker represents an approximate location. A plus on a price means a lower bound.

For an installed source, configure a persistent random ATLAS_KEY in your secret manager (at least 32 characters, independent per installation). Use the same ignored Worker profile and local Notion credentials as [the assistant](assistant.md). Run `pnpm atlas export --live --out "$folder/private.json"`. Give the reader access only to the Apartments and review sources and configure VERIFICATION_SOURCE explicitly when possible. The exporter requires an absolute new file outside the checkout, writes with mode 0600 and refuses overwrite. Keep exports out of synced folders, public assets, logs and support tickets. Clear the catalog, close the tab and delete the file and any copies when finished. Revoking a reader cannot recall a download.

### Snapshot v1

The [validator and projection](../../packages/housing/src/atlas.ts) accept up to 2,000 shortlist homes and 4 MiB per file. Unknown versions, extra fields, duplicate keys and inconsistent prices fail validation. Export again with matching versions. The installation key authenticates an opaque identity derived from both the page and provider listing. Names are pseudonyms. Neither notes, destinations, external media nor source URLs belong in the file. Locations and costs remain sensitive.

The as-of time covers the read. Incomplete inventory fails the whole request. An inaccessible or invalid review feed marks coverage partial. Partial or day-old snapshots suppress visit and pursuit prompts. Review estimates expire after seven days. Stored trips have no observation date or individual mode guarantee and come from the same car/transit selection as ranking. Gym is unknown unless supplied by a compatible snapshot. A different mode needs its own evidence. There is no geocoding, live traffic, external tile provider or private image fetch. Imported files are untrusted and cannot change the search policy or send messages. Telegram decisions stay in D1 and do not filter the ranking export.

## Authenticated refresh

Build the private viewer as above. For a synthetic start, set ATLAS_USER to a single household username and ATLAS_PASSWORD to an independent random password of at least 32 characters, then run `pnpm atlas serve`. Open http://127.0.0.1:4180/atlas/?private=1 and authenticate. The plain /atlas/ path still supports files. Add `--live` to serve the installed source. Never expose the development file server. For a dedicated host, set ATLAS_ORIGIN to the exact HTTPS origin without a trailing slash and proxy with Caddy on the same host.

```caddyfile
atlas.example.org {
    reverse_proxy 127.0.0.1:4180
}
```

Keep the original Host, terminate TLS, disable request body and authorization logging, and bypass shared caches. Run one loopback process per household under a dedicated account. The same-origin GET /api/atlas accepts only the configured Basic identity and no query parameters. Each successful request reads fresh data. Rejected credentials return 401, a source failure returns 503 and more than 30 API calls per minute per process return 429. Retry after a minute. Close private browser sessions to clear cached Basic credentials. Rotate the password and restart to revoke browser access. Stop the service and remove the proxy to return to the offline file workflow.

## Optional Telegram entry

Leave disabled unless the household has a dedicated HTTPS viewer and bot. Register a named Mini App in BotFather pointing to the private /atlas/ path. On the server only, configure ATLAS_TOKEN for that bot and ATLAS_OWNER for the permitted numeric Telegram user. On the Worker configure ATLAS_BOT as BotUsername/shortname and supply ATLAS_KEY as a secret shared with this server. Follow the [release procedure](../operations.md) for any authorized deployment. Never commit secrets, change pairing or replay old alerts.

The regular [direct link](https://core.telegram.org/bots/webapps#direct-link-mini-apps) expires in 24 hours. POST /api/atlas/launch accepts raw [Telegram initData](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app) in the body. The server verifies the signature, five-minute age, explicit user, reference signature and current home identity. A signed launch is single-use within one process lifetime. Reopen from Telegram after an error. Removing ATLAS_TOKEN and restarting rejects further launches. Remove ATLAS_BOT to stop adding buttons. Rotating ATLAS_KEY invalidates old links and changes home keys. Existing votes are independent.

### Acceptance

Run `pnpm test --project setup atlas.node`, `pnpm check` and the [browser smoke test](../../apps/website/README.md). Browser fixtures simulate a signed owner at 390 px and a replay. On an authorized Android and iOS test bot, separately check light and dark appearance, safe insets, Back, disabled WebGL, a reordered home, an unplaced home, a removed listing, a forwarded link from another account and an expired card. Confirm old ratings still work. Record device results separately from Chromium.

For [household evaluation](decision-outcome.md) use the same timed shortlist in Telegram and Atlas. Alternate order, count correctly identified viable homes up to three, record shortfalls, mistaken precision, missed homes, time and corrections. Keep the public tour synthetic and defer wider distribution until those observations justify it.
