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
6. Delete private working files after review. There is no write mode or routing service. Any future change requires separate authorization and a fresh identity and field comparison immediately beforehand.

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
