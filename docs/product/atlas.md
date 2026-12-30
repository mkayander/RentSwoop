# Atlas for one household

Try the [Barcelona demo](https://rentswoop.online/atlas/) with nine fictional homes. Raise the bike limit from 15 to 20 minutes and compare the four additions. The public build has no private importer or catalog endpoint. See the [viewer guide](../../apps/website/README.md) for graphics, licenses and performance checks.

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

The [validator and projection](../../packages/housing/src/atlas.ts) accept up to 2,000 shortlist homes and 4 MiB per file. Unknown versions, extra fields, duplicate keys and inconsistent prices fail validation. Export again with matching versions. The installation key authenticates an opaque identity derived from both the page and provider listing. Names are pseudonyms. Notes, private destination coordinates, external media and source URLs stay outside the file. A modeled trip can include a place. Work carries a display alias and source only. Gym and beach carry the [public site](sites.md) ID, name, coordinates, distance in km and source. Older trips without places still load. Locations and costs remain sensitive.

The as-of time covers the read. Incomplete inventory fails the whole request. An inaccessible or invalid review feed marks coverage partial. Partial or day-old snapshots suppress visit and pursuit prompts. Review estimates expire after seven days. Stored trips have no observation date or individual mode guarantee and come from the same car/transit selection as ranking. Gym starts as a preference. A supplied gym estimate can improve the order of matching homes without excluding them. Set it to Required to filter. The private viewer uses only supplied evidence. It leaves unsupported times unknown. A different mode needs its own evidence. There is no geocoding, live traffic, external tile provider or private image fetch. Imported files are untrusted and cannot change the search policy or send messages. Telegram decisions stay in D1 and do not filter the ranking export.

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

## Private Atlas on Cloudflare

The release pipeline serves the viewer shell at /atlas/ on the bot Worker. The shell contains no account data. Its API stays disabled without ATLAS_KEY. The public website uses its own synthetic build. Never point a Telegram launch at the demo.

1. Back up the existing D1 ledger. Apply [0008](../../apps/tg-bot/migrations/0008_atlas.sql) once per existing database with the D1 console or Wrangler. Reapplication is safe. Confirm atlas_launches and atlas_expiry exist. A launch stores only the signed payload digest and expiry. Later valid launches remove expired rows. Keep this table during rollback to prevent replay.
2. Follow the [release runbook](../operations.md). Configure secrets through the Cloudflare dashboard or Wrangler on the verified target. Set ATLAS_ORIGIN to the exact HTTPS Worker origin with no trailing slash, ATLAS_KEY to a persistent random installation secret and ATLAS_PASSWORD to an independent high-entropy ASCII password. Use 32 random bytes or more for each secret. The existing Worker reads its own configured Notion source, queue, search policy and paired owner.
3. For the browser, open /atlas-login on that origin. Sign in as **atlas** using ATLAS_PASSWORD. This redirects to /atlas/?private=1. Use a private browser profile and close it to clear credentials. Set ATLAS_PHOTOS to on for authenticated browser covers. ATLAS_SURVEYS optionally holds the [survey JSON](atlas-extras.md) itself as a private Worker secret. Keep within the platform secret size limit. No survey means unknown.
4. For Telegram without a registered named Mini App, use the bot username alone for ATLAS_BOT. Send **/atlas** in a private chat with the bot from the paired account. A group card opens a [private chat deep link](https://core.telegram.org/bots/features#deep-linking). Press Start to get the [inline app button](https://core.telegram.org/bots/webapps#inline-button-mini-apps). Only the paired account can request it. A named app may instead use the username/shortname setting. The Worker validates fresh Telegram signatures and uses D1 to reject replay across processes. A launch without a selected home opens the top pick. The local Node server only supports the named app link with a signed selection.
5. Verify /health, a denied anonymous request, authenticated coverage and one supported cover. The Worker bounds requests per isolate, with at most 90 calls per minute across the API. Apply perimeter limits for a busy installation. Browser photos may reuse an authorized cover reference for up to five minutes. The browser never receives an upstream URL. Telegram launches do not include covers.
6. Remove ATLAS_BOT and ATLAS_KEY to stop new card buttons and private reads. Revoke ATLAS_PASSWORD and clear local files on shared devices. The viewer can still open a local snapshot without accounts. No webhook or pairing change is required.

See [personal places and network areas](../../apps/website/README.md), [neighborhood evidence](atlas-extras.md) and [local decision history](atlas-history.md). Atlas decisions are scoped to a local history file. They never write the paired account's Telegram decisions.

## Isolated D1 reads and enrichment plans

Keep existing installations unchanged. For an isolated trial, use the [private catalog](catalog-api.md) with a dedicated short-lived `analysis` grant. This role can read the assessment fields, notes, photos, configured rating and verification results. It cannot change data, request receipts or see queue owners. Handle snapshots like private operator data.

The local installation profile must specify an explicit `CATALOG_SELECTION` with `mode` equal to `d1`, the target workspace and a positive integer epoch. Match the private rating column. Supply the trusted HTTPS origin through `RENTSWOOP_CATALOG_ORIGIN`, the target through `RENTSWOOP_INSTALLATION` and `RENTSWOOP_HOUSEHOLD`, and the scoped credential through the private process environment as `RENTSWOOP_ANALYSIS_TOKEN`. Never save a token in the installation profile. Profiles without a selector retain the prior Notion path. Other explicit selectors block local tools until the operator reconciles the installation.

- Local Atlas preview and export, assistant reports and enrichment preview read every inventory and queue page with one matching event watermark. They stop on mismatches, invalid evidence, missing permissions or a request budget breach. The ceiling is 201 private calls including capability discovery. The public fixtures remain independent.
- D1 enrichment can plan cost and route changes. The existing geocoder and road data must be installed locally. The legacy scheduled apply command, schema upgrade and location writer stop before Notion access. A separate per-home operation is available only through the private trial below. Keep all actual scheduled writes fenced.
- Confirm the actual scheduler uses the new profile. Retire old processes with stale credentials before any switch. Clear private exports and local viewer state under the household's retention policy. The selector alone cannot invalidate another machine's old installation.

The local live Atlas CLI pins the installation profile, queue override and catalog grant context for each process. After a profile change or unreadable profile, stop the listener and verify the intended household before restarting. Even reverting the file cannot resume a blocked session. Failed refreshes invalidate cached covers. Each eligible D1 cover request uses one additional capability check before contacting the image host. A rejected grant or source change blocks delivery. Rotate credentials separately and close the previous browser profile when changing households. A running process cannot observe changes to its parent shell environment.

Run `pnpm test catalog-analysis.node catalog-api.worker catalog-enrichment.node` for mocked CLI and local D1 grant checks. No external installation or scheduled access has been validated.

### Approved enrichment on a disposable D1 installation

Use one private operating-system profile, route cache and signing key per household. Before a trial, freeze the old writer and drain in-flight edits. Verify a complete private export and restore first. Keep the existing installation unchanged. This optional command uses no new tables. Require the current catalog schema including the review listing index, a dedicated credential with role `enrichment` in `RENTSWOOP_ENRICHMENT_TOKEN` and the separate analysis grant above. The new role can read listing identity, Parking, Fees and Rental evidence, submit a constrained edit and inspect its own receipt. It cannot edit notes, ratings, measured trips, stage or review records. Do not share either credential with a chat.

1. Run `pnpm enrich --live` for aggregate coverage. Keep the existing private geocoder and route caches. Choose a compact approved page ID from the same private inventory. Create a private directory outside the checkout with owner-only permissions. Supply a new absolute file path in PLAN.
2. Run `pnpm enrich --live --prepare-d1 "$PLAN" --page "$PAGE"` and capture the result privately. This backs up the projected row and exact proposed operation, including the original version, watermark and replay key. Check both the existing values and the proposed change locally. Missing mappings stop preparation. A first preparation may initialize the private signing key. Keep that key backed up.
3. Only after approving that specific edit, pipe the confirmation digest alone to `pnpm enrich --live --apply --prepare-d1 "$PLAN"`. The digest binds the reviewed bytes, grant, origin, installation, household, workspace and epoch. It expires after 15 minutes. A different page needs a fresh proposal. The digest confirms an operator decision in the CLI. The credential remains privileged, so restrict its use to the trusted writer.
4. Require the committed receipt and matching current fields. The server rechecks active inventory, concurrent reviews, known costs and expiry. It accepts only blank numeric cells supported by current evidence. A route estimate must satisfy the household model and the mapped Rental evidence field must be empty or contain the same writer's latest assessed revision. An intervening manual edit stops renewal. An estimate never becomes a measured trip.
5. On uncertain transport, retry the same file and approval while valid. After expiry, pipe the original confirmation to the same command with `--check-d1` instead of `--apply` to verify the receipt and fields without another write. On conflict, failed readback or revocation stop. Reconcile the original replay key against the private event history and inspect the current home before planning again. To disconnect, pause the trial client, drain requests and revoke the enrichment grant. For rollback compare the backup to the latest history, preserve later decisions, and follow [fenced handoff](handoff.md). Never replace the live database with a rehearsal image or copy an old price over a manual correction.
