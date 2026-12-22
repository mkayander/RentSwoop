# Prepare Verified evidence without editing homes

Use `pnpm assistant status --live` to see which regular alerts lack evidence. Read private details locally to identify the original page and full Listing ID. A high assistant fit or owner vote cannot supply an external Score. Estimated routes never fill manual fields.

## Offline walkthrough

Run from the root with pinned Node. This creates a fictional v1 file in a private temporary directory. The fixture already has two transit readings. The assessment alone should produce one possible new match. The combined count is also one. Never sum the three scenarios.

```bash
work=$(mktemp -d)
node --input-type=module > "$work/fields.json" <<'JS'
const record = {
  page: "0", listing: "demo:0", observed: new Date().toISOString(),
  origins: [{source:"operator", precision:"building", confirmed:true,
    point:{latitude:10, longitude:10}}],
  routes: {
    "Office car": {source:"measured", mode:"car", direction:"outbound",
      window:"08:00-09:00", minutes:50, access:true, parking:true},
    "Beach transit": {source:"estimate", mode:"walk", direction:"outbound",
      window:"12:00-13:00", minutes:[25,35]}
  },
  score: {source:"external", rubric:"external-v1", value:80,
    condition:{points:23,basis:"Inspected, minor wear"},
    space:{points:22,basis:"Measured usable rooms"},
    access:{points:18,basis:"Lift with entrance steps"},
    terms:{points:17,basis:"Reviewed lease with renewal conditions"}}
}
console.log(JSON.stringify({version:1,records:[record]}))
JS
pnpm assistant preview --file "$work/fields.json"
pnpm assistant preview --file "$work/fields.json" --details
```

## Evidence v1 and operator checklist

1. Select one regular JSON file outside the repository, up to 256 KiB and 1–20 unique pairs. Use UTC ISO timestamps with milliseconds, at most 24 hours old. Never refresh a timestamp without observing the evidence again. A future, expired, inactive, duplicated or changed identity invalidates the run.
2. Check each origin against the actual building. Sources are operator, listing, geocoder or title. Precision is building, street, neighborhood, municipality or unknown. Only a confirmed building pin with no conflicting evidence supports measurements. Mark a known contradiction with `conflict: true`. Private details retain provenance and omit coordinates and assessment notes.
3. For each enabled Office or Beach destination, record car or transit (including walk) under the exact column name. Use outbound local time windows and whole door-to-door minutes including access, parking for cars and waiting for transit. A confirmed alternative suffices. Leave unknown modes absent. Ranges, even wholly below the limit, remain provisional.
4. Only use an independent assessor's documented external-v1 assessment. Each dimension scores 0–25 whole points from unsuitable to fully suitable for physical condition, usable layout, building accessibility and lease terms respectively. Supply a nonempty supporting basis per dimension. The stated total must equal their sum. Leave incompatible assessments out. The preview validates completeness and arithmetic and cannot verify the assessor's observations.
5. For private inventory add `--live` and supply the actual deployment `--start YYYY-MM-DD` if absent locally. This reads active Notion inventory only. An unknown setup date uses the rolling seven-day window. Check the detailed blockers, cost floors and manual disagreements. A possible new match can trigger a real scheduled delivery. D1 history and any optional withdrawal hold are unchecked.
6. Delete private working files after review. Preview has no write mode or routing service. Any future change requires separate authorization and a fresh identity and field comparison immediately beforehand.

## Prepare a private assessment file

`pnpm assistant prepare --live` counts up to five current Verified picks whose regular blockers are limited to missing Score or routes. Use `--limit 1` through `--limit 20`, exact listing IDs or the deployment `--start YYYY-MM-DD` if known. The selection skips conflicting picks and stops on unavailable or invalid queue data. Without the setup date it uses the rolling seven-day window.

For private use only, create a new file without overwriting prior work.

```bash
umask 077
mkdir -p "$HOME/.config/rentswoop/evidence"
file=$(mktemp "$HOME/.config/rentswoop/evidence/verified-XXXXXX.json")
pnpm assistant prepare --live --details > "$file"
pnpm assistant preview --live --file "$file"
```

Check for an empty selection before previewing. The file contains private page and listing keys, a snapshot time and empty fields to complete against independent evidence. The context records missing fields, risks and the original review time for any route ranges. Preview ignores this context. Never copy a range into a measured field or convert ranking into Score. Recheck the underlying observations and regenerate stale snapshots. Remove the private file after use.

## Independent evidence adapters

Both [adapters](../../packages/housing/src/evidence-import.ts) are synthetic, offline interfaces. No qualifying assessor export was available for the first cohort. The [provider decision](routing-benchmark.md) remains **hold** with no approved providers. Neither adapter runs during scans or contacts a service.

- `joinAssessments` takes an unchanged preparation snapshot and a private export with version 1 and at most twenty records. Each record contains page, listing and an external-v1 score object in the format above, including the assessor's original UTC observed time and a nonempty private reference. Match both keys uniquely. Preserve existing scores, routes, manual conflicts and the template timestamp. Review accepted, deferred, reason and unmatched counts separately. Preview the returned snapshot against current inventory. A reference identifies a supporting report and cannot establish independence by itself.
- `journeyEvidence` requires a confirmed building, independently verified door-to-door travel, an approved destination profile, an outbound mode and a private reference. Use actual UTC instants for departure, arrival and observation. Round elapsed time up to whole minutes. Compare the selected departure or arrival to a same-day local window in the specified IANA zone. Include access on both ends plus parking or waiting as appropriate. Place only a returned field and value into the corresponding routes entry. Keep estimates separate. Missing evidence, timeouts and quota exhaustion remain unresolved.
- No external opt-in exists. Before integration require separate approval of location precision, benchmark accuracy, transmission, licensing, retention and deletion. Current limits are zero requests, zero spend and zero retries. A future trial must first define per-provider limits, billing caps and retry/backoff rules under the benchmark. Keep private records outside Git and remove after review or within 24 hours, whichever comes first.

## Deliberate application of blank fields

The assistant commands above remain read-only. The separate `apply-evidence` command is disabled for writes by default. It requires the actual START, explicit SEARCH_POLICY, NOTION_SOURCE and VERIFICATION_SOURCE in the private Worker profile and cached Notion access. Verify those settings against the deployment. Only direct provider-ID-matched Idealista and Fotocasa URLs without query strings or fragments are supported. Other providers need manual review.

1. Copy only explicitly selected records to a new private v1 file. Add a nonempty `fields` array per record such as `["Score", "Office car"]`. Include the original `observed` time and private `reference` **inside every selected score and measured route object**. Never renew a timestamp by regenerating a template. Confirm each source independently. Run the normal preview first.
2. Run `pnpm apply-evidence --file "$input" --plan "$plan"` with absolute paths in a private directory outside the checkout. The plan path must be new. This reads live inventory and writes only a local plan. Inspect the private plan for identity, exact blank-to-number patches, blockers before and after, incomplete costs and potential delivery. A qualifying edit can start delivery at the next scan. Neither D1 history nor delivery is guaranteed. Obtain separate operator approval of this exact diff.
3. Only during an exclusive editing window with all other editors and sync writers excluded, set `RENTSWOOP_APPLY_EVIDENCE=on` for one invocation of the same command with `--exclusive --confirm "$confirmation"`. Use the confirmation digest from the reviewed plan within five minutes. The digest binds the plan and evidence and does not grant authorization. Notion has no conditional edit here. Another writer can change the page between the final read and PATCH. If exclusivity is uncertain keep the plan for manual application.
4. The command revalidates source, schema, policy, identity, eligibility, current values, votes and queue before each page. Invalid or pending queue observations block application. Readback follows even a lost response. An uncertain page stops the batch. Inspect applied, unchanged, skipped, conflicted and uncertain counts. Never retry a timeout blindly.
5. The local exclusive claim under `~/.config/rentswoop/claims` records plan digest, record index, time and outcome. Treat an unfinished claim as uncertain. Reconcile against page ID, source, history and current values before retiring any claim. Delete sensitive plans and inputs within 24 hours, retaining only an opaque unresolved claim until investigation. A later update requires a new plan. For authorized manual rollback clear only the exact fields still carrying the applied values with no intervening edits. Never reset alert claims, First seen or votes.

The [operator tests](../../apps/tg-bot/test/apply-evidence.node.test.ts) exercise mocked Notion only. No unattended writer or production rehearsal is required.
