# Enrich the rental catalog

A household computer can fill gaps for existing listings and new arrivals. This optional job runs on Linux or WSL with the owner's local Notion integration. It requires a working installation and verification queue. Only the household Notion source receives listing changes. No addresses or commute requests go to a routing service. Treat the Notion table, backups and private Atlas as sensitive.

## Set up

1. From a clean release checkout, install the pinned Node and pnpm versions and run `pnpm install --frozen-lockfile`. Use the Text columns Notes, Location evidence and Housing facts for enrichment. Configure the existing ignored live profile and encrypted Notion credential. Run as the same user who owns that credential.
2. Follow the [geocoder](geocoder.md) and [road cache](roads.md) instructions. Supply a unique local office address using the private environment variable `RENTSWOOP_OFFICE` or the household brief phrase `office at STREET NUMBER and the nearest`. Without a destination the job omits office estimates. An unresolvable configured address stops the batch.
3. Prepare the [bathing beach list](beaches.md). The closest listed site is selected per home by great-circle distance to its representative point. Street and neighborhood estimates start at the area's center. The true closest beach can differ, especially at the edges. Road time is estimated to that same beach. Missing access within the snap limit leaves driving time unknown. The dataset does not establish current swimming conditions or opening status.
4. Run the following separately from the repository root. Preview prints aggregate counts only.

```bash
pnpm enrich --live
pnpm enrich --live --upgrade
pnpm enrich --live --apply
pnpm enrich --live
```

Upgrade backs up the source definition and selected active fields, then adds a single optional text column. Apply backs up affected rows, re-reads each page, checks its parent, identity and input fields, writes and verifies the result. A concurrent change skips the write. Notion has no atomic compare-and-set, so schedule outside bulk imports. If interrupted, preview again to reconcile changes. An immediate repeat on unchanged inputs should plan zero writes.

## Inspect location coverage

Run `pnpm enrich --live` to preview without writes. The four precision counts show how many eligible homes the current data can locate. Compare them with `current`, the count of valid saved model records. The preview reports potential additions in `addedLocations` and refinements in `upgradedToBuilding`. A saved record protected against edits may reduce the actual write count. Check `verified` after applying and run another preview.

| Result            | Meaning                                                                 |
| ----------------- | ----------------------------------------------------------------------- |
| protectedLocation | Separate location evidence already exists or needs review               |
| noSafeInput       | No usable structured location survived validation                       |
| unmatched         | A candidate was available but the map could not resolve it consistently |
| held              | Identity, review, age or eligibility checks prevented enrichment        |

See [address matching](geocoder.md) and the [optional CartoCiudad index](cartociudad.md). The supplement improves numbered address coverage in the wider Barcelona area and requires no schema migration.

## Run automatically

Schedule `bash apps/tg-bot/scripts/enrich-cycle.sh` every 30 minutes from a pinned, private installation with the pinned Node on PATH. Use a user timer on Linux or Windows Task Scheduler with WSL and the signed-in user. Pin the path to trusted release code and update it when deploying changes. After a new road extract arrives, the cycle rebuilds the bathing list against the pinned ACA edition. Review new annual classifications each season. The host must be awake. Runs do not overlap. On resumption the next cycle reads the entire active inventory, so a missed interval needs no replay.

Read `~/.config/rentswoop/enrich.status` for the latest UTC timestamp and aggregate result. A failed refresh will retry at the next interval. An expired extract, absent queue or incomplete inventory stops processing. Keep the local `enrich.key` private and backed up. Only previous values signed with this key are replaced. Manual changes prevent automated replacement. Access to the Notion workspace itself must be restricted to trusted editors.

## Evidence and rollback

- Addresses must be linked to a matching provider identity in the declared municipality. A matched door is a geocoded candidate. The advertised address can still be approximate. Existing location evidence takes priority. A missed house number can yield only a street area. Separate origin precision, radius and source are retained.
- The active window is 30 days from First seen. Duplicate identities, inaccessible pages and held records are skipped. The model renews after six days and expires after seven. Changes to price, first sighting, listing, title, source URL, notes or manual location invalidate the estimate. Stored commute times take priority, followed by current review estimates and then the model. The conservative end of the range is used for ranking. Regular alert commute fields are unchanged.
- See [monthly costs](cost-evidence.md) for proof requirements. Only supported blank Fees or Parking cells are filled. A market sample is planning context only. A garage already marked Included can supply a zero. Other missing amounts stay unknown.
- The private Atlas exposes clipped route segments and approximate centers separately from the portable snapshot. A clipped path may still suggest the area of a private destination. Avoid sharing these maps or exports publicly.
- To disable, stop the scheduled job. To roll back, compare the affected rows in `~/.config/rentswoop/backups/enrich-*.json` against current values. Restore only unchanged machine edits. Retain the optional column or clear its generated records after exporting a backup. Manual cost edits must be reconciled separately. No D1 migration or pairing change is required.
