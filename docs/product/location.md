# How precise is the origin?

This [offline classifier](../../packages/housing/src/location.ts) answers whether a reviewer has enough evidence to request a building-level route. It does not geocode, call a provider, modify an apartment or participate in matching.

## Evidence contract

Supply typed, normalized evidence for one listing at a time. Source records where a claim came from. Precision describes what it locates. Confirmation means a reviewer checked this particular claim and its pin against independent evidence. A valid coordinate pair, a geocoder confidence score and a listing marked Verified cannot confer confirmation. Never infer a building from a title. Use unknown precision when in doubt.

| Fictional case                    | Evidence                                          | Outcome    |
| --------------------------------- | ------------------------------------------------- | ---------- |
| “Sunny 42”                        | Title only, even if a parser claims a building    | Unresolved |
| Example City                      | Municipality only, even with a confirmed centroid | Review     |
| Lantern Quarter or Lantern Street | Neighborhood or street pin                        | Review     |
| Building A                        | Valid listing pin, unconfirmed                    | Review     |
| Building A                        | Operator confirms the building and pin together   | Ready      |
| A versus B                        | Two different pins or an explicit source conflict | Unresolved |

Keep all active evidence together. Distinct pins trigger review as a conflict even when rounding could explain the difference. Flag contradictory textual claims explicitly. An operator must resolve conflicts and retire superseded claims before reassessing. Missing provenance, unknown precision or invalid coordinates leave the origin unresolved. A building without a pin needs review. Diagnostics expose only the status and reason. Never log raw addresses, titles, coordinates, listing IDs or provider payloads.

## AI estimates in a daily review

For initial triage, a private ChatGPT report can use an explicitly named neighborhood or landmark without a building pin. Label the basis and uncertainty. Leave a mode unknown if the location is ambiguous, conflicting or too broad to support a useful range. Do not invent an address or send locations to routing services.

Report weekday office arrival and daytime beach access separately, with car and public transit for each. Allow for parking, walking, waiting and transfers. Keep confirmed manual values intact and distinguish them from recorded times of unknown provenance. Use ranges for AI estimates. They do not measure live conditions.

| Synthetic destination | Car                            | Transit                        | Review                                                           |
| --------------------- | ------------------------------ | ------------------------------ | ---------------------------------------------------------------- |
| Office                | 42 min, confirmed              | ≈45–60 min, AI by neighborhood | Confirmed car time meets a 50-minute limit                       |
| Beach                 | ≈12–22 min, AI by neighborhood | Unknown                        | Likely within 30 minutes, borderline for a 15-minute early limit |

Compare each destination against its own configured limit. One suitable mode suffices. If no mode clearly fits, flag a range that crosses or comes within five minutes of the limit. Keep missing and apparently over-limit estimates visible for human review. Check any early limit separately.

Keep estimates in the existing report only. Never copy them into numeric travel fields, change status or score, or send an extra alert. A listing may appear in the report while the Worker still reports missing routes. Revisit the [provider trial](routing-benchmark.md) only if manual review needs measured journeys.

## Future handoff

Only ready origins could proceed to an authorized measurement. Review estimates may inform manual investigation only. Never populate a filtering field from an approximation, exclude an apartment on an estimate or convert missing data to zero. Existing rules for missing routes remain unchanged.

A future adapter could map approved minutes to **Office car**, **Office transit**, **Beach car** and **Beach transit** by role and mode. Retain the time window, evidence revision and provenance separately where permitted. Do not mix windows or silently pick the fastest entrance. A current manual value takes precedence over any computed result. Never overwrite manual input. If the origin, destination, entrance, precision or confirmation changes, invalidate computed results and pending requests, flag manual values for reconfirmation and withhold stale minutes from matching until reviewed. A changed location requires fresh confirmation even if the previous route was manually approved. There is no automatic routing adapter.

## Optional location evidence and migration

From the repository root, use `pnpm --dir apps/tg-bot exec node scripts/location.ts --audit` with the existing local profile and Notion credentials. The read-only audit reports optional property types and counts for active listings. It never sends a route request. Back up the data source before choosing `--upgrade` in place of `--audit`. That action adds only missing **Location evidence** and **Housing facts** Text properties to the configured apartment source, reads the schema back and repeats the audit. It refuses incompatible types. Resolve those manually without deleting existing values. A second upgrade on the same schema makes no writes. No D1 change or bot reinstall is needed.

After creating and reading back an apartment, the authorized importer may fill an empty **Location evidence** value using explicit structured fields on that exact listing. Use one JSON record, at most 2,000 characters. For example, a fictional structured neighborhood can be recorded as follows.

```json
{
  "version": 1,
  "page": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "listing": "demo:1",
  "source": "listing",
  "observed": "2026-03-08T12:00:00.000Z",
  "precision": "neighborhood",
  "name": "Lantern Quarter",
  "confirmed": false,
  "conflict": false
}
```

- Bind the actual page ID and provider-qualified listing ID. Use the UTC observation instant with milliseconds. A record expires after 30 days. Recheck the source before renewing it.
- A named `street` or `neighborhood` supports approximate ranges only. Omit coordinates. A city alone (`municipality`), inferred title, malformed record, conflict, stale observation or different identity cannot support a request. Never promote a city or title to a neighborhood.
- For `building`, supply a `point` containing numeric `latitude` and `longitude`. Only an independently confirmed building with `confirmed` set to true qualifies for a future authorized route. Never geocode implicitly.
- The reviewer checks identity, destinations, mode and window in the private brief. Flag contradictions with `conflict` set to true and refer corrections to the operator. The operator replaces the entire record with a fresh `operator` source after resolving conflicting evidence. Never overwrite the separate desk record. A conflicting Housing facts record still blocks use. Empty or absent location evidence permits legacy operator precision for estimates only.
- Run `pnpm assistant verify --live` for aggregate abstention reasons. Add `--missing-destination office` or `--missing-destination beach` for an unspecified endpoint, repeating as needed. The Worker has no private destinations and sends conditional guidance to the reviewer. Abstain when the private brief is incomplete. Keep stored routes and sufficient review ranges.

For rollback, pause the importer handoff, revert the reader and leave the additive properties intact. If necessary remove only a newly created, still-empty column after verifying its backup. Preserve manual evidence, ratings and travel fields. Rerun the audit. Existing deployments do not need to activate Promising.

## Fill empty location records from existing evidence

For an installation with Notes, Housing facts and Location evidence, run the read-only plan from the root.

```bash
pnpm --dir apps/tg-bot exec node scripts/location.ts --plan-fill
```

This reports aggregate counts only. No rental site is contacted. The planner requires a unique page and matching portal identity, active Stage, Pending or Verified check and a First seen date within 30 days. It preserves any existing Location evidence and operator Housing facts. The original observation date controls expiry.

- A matching Habitaclia rental URL can provide a recognized district in the structured slot immediately before `barcelona-capital`. It retains `district` precision and supports approximate area estimates only. It never grants a building pin or implies a specific neighborhood.
- For Idealista, Yaencontre and Barcelona-capital Fotocasa URLs, a single explicit neighborhood line such as `Barrio: Poblenou, Barcelona` in Notes can support a recognized name. Only use this workflow when such labeled fields come from listing evidence. Free-form commentary, title text, street names and amenity slugs are insufficient.
- Conflicting labels, stale evidence, uncertain identity and unsupported localities require manual review. A district outside the rendered map remains available in the list.

After backing up the source and receiving operator authorization, pause other editors and importers and run `pnpm --dir apps/tg-bot exec node scripts/location.ts --fill-empty`. The process recalculates the plan and rechecks the exact parent, page, listing, status, URL, notes and empty destination immediately before each patch. Only Location evidence is written. Each write is read back and validated. This is a sequence of individual writes. If a failure interrupts it, rerun the read-only plan and audit before deciding whether to resume. Never assume earlier changes were rolled back.

To undo a fill, compare against the backup and remove only unchanged records introduced by that run. Preserve later corrections and other properties. Recheck the audit before resuming the importer.
