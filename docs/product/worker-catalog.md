# Worker selection and incremental scans

Keep deployment on hold. The template has no selector. Legacy installations keep all current behavior. Only an isolated installation with a dedicated database may rehearse the D1 path. Do not add a selector to an active installation or change a schedule. See [handoff](handoff.md) for fences and separate approval.

For a synthetic test, pass a structured `CATALOG_SELECTION` binding to the Worker with `workspace`, integer `epoch` and `mode` matching the one control row. Modes `notion` and `shadow` keep the existing Notion business path. Paused, mixed or stale selections block operations. Only `d1` uses catalog data. Keep verification and alert flags unchanged. A configured verification source still gates menu and summary features. A paired operational journal can still use its Notion anchor and transport. Its queue snapshot uses the selected catalog. Journal HTTP access remains independent.

Apply [0010](../../apps/tg-bot/migrations/0010_catalog_review_listing.sql) after 0001 and 0003 on the private test copy. The new index adds a write per review insert. Reapplication is safe. Require the complete existing delivery ledgers including promising_alerts and all selected channel migrations. Check health and access before running the synthetic journey. If rolling back code, leave the index in place. After a fenced rollback to a version that no longer uses the index, an isolated copy may drop only `catalog_review_listing`. Never rewind claims, buttons or votes.

## Selection and coverage

- Scheduled regular delivery, commands, Today, requests, summaries, button votes, private Atlas and Telegram launches use the selected invocation scope. Inventory and reviews share a transactional capture. Multi-home requests use one transaction and preserve request keys and prior reservations. Reviews, edits and changes of epoch invalidate stale catalog claims. Keep independent owner and reviewer grants.
- The private viewer uses the shared ranking and evidence readers. Photo cache scope includes source, workspace, epoch, owner and origin. The public example has no private source. Local Atlas export, live assistant and enrichment use a separate installation profile. Inventory the actual local jobs and freeze every old writer before any handoff. No external scheduled actor has been verified.
- A five-minute regular scan replays up to 64 changes plus outstanding holds and backlog, up to 64 distinct targets. Its checkpoint lives in catalog_cursor. Event gaps, alias changes, larger bursts, a policy or release change, changed epoch, malformed checkpoint or one hour since audit force a complete capture. Both inventory and queue stop above 2,000 records. No absence is evidence of withdrawal. Only successful scans checkpoint, with an epoch and watermark guard. A timeout preserves the existing review claim.
- Promising adds a separate set of up to 256 pages to the regular window. This keeps every active rated home (including older feedback) and all current active non-regular homes. A regular home can only become provisional within the window after an edit. The Worker rereads retained facts and review history and recomputes scores and deadlines each time. Equal scores sort by earliest valid deadline then listing ID. Unknown deadlines sort last within a tie. A full daily quota skips ranking. Changing quota availability, channel settings or the rating column forces a new audit, including when a new quota day opens up. Larger sets use a complete capture until the set is small enough.
- Availability continues to inspect current watch periods even without a listing edit. On the D1 path it resolves watched homes and provider IDs through indexed lookups, checks evidence for all their aliases and fences the claim against intervening catalog events. A withheld regular claim stays in the retry window because a watch reservation can lift without a listing edit. Unknown sends retain their ledger claims.
- The worker-regular-v1 cursor records the selected epoch and ranking page IDs. Existing cursor formats and restored cursors from other epochs force a complete capture. No schema migration beyond the indexes above is needed. A code rollback invalidates the policy fingerprint and retains all claims. Rehearse all enabled channels together. Combined hosted capacity, out-of-band writes, platform permissions and production parity remain open. No model or provider credential is required for matching.

## Reproduce the local measurements

Run `pnpm test catalog-capacity handoff.worker`. Use the printed D1 metadata and Node CPU samples. The following local sample measures the regular data window and its checkpoint. It excludes Worker selection, delivery, summary, operational journal and diagnostics overhead. Idle uses three D1 calls and zero writes, an eight-change burst or eight retained targets uses four calls and one write, and recovery uses three calls and one write. The initial cursor insert uses two writes. The tests report database size after each phase. File allocation includes other fixtures.

| Homes | Idle reads | Eight changes | Eight retained | Recovery reads | Node recovery CPU ms |
| ----- | ---------- | ------------- | -------------- | -------------- | -------------------- |
| 32    | 10         | 110           | 95             | 78             | 0.47                 |
| 1,000 | 10         | 112           | 96             | 2,258          | 5.61                 |
| 1,600 | 10         | 112           | 96             | 3,608          | 15.82                |

For 1,000 homes, 264 idle windows plus 24 hourly audits imply approximately 56,832 reads daily for this component. CPU is the median of seven Node runs of evidence collection and regular eligibility alone. At 1,600 homes the same run measured 0.002 ms idle, 0.076 ms for eight rows and 0.682 ms for 64. Use hosted measurements before deciding whether aggregate load can fit on Free. Keep the installation on hold while those measurements are unavailable.

## Optional channel measurements

Run the same capacity tests above. Each synthetic Promising window below includes a quota lookup and reads only the needed rows after the initial audit. The quota transition itself requires a full audit. CPU numbers are local Node medians across seven runs of evidence collection, ranking and Promising selection for the full input and retained set respectively. The watch column measures a separate dry pass for a single watched home with no changed catalog rows.

| Homes | Retained | Ranking reads | Quota exhausted reads | Watch reads | Full / retained CPU ms |
| ----- | -------- | ------------- | --------------------- | ----------- | ---------------------- |
| 32    | 2        | 22            | 11                    | 23          | 0.251 / 0.017          |
| 1,000 | 62       | 546           | 12                    | 24          | 9.062 / 0.423          |
| 1,600 | 100      | 880           | 12                    | 24          | 13.470 / 0.774         |

Both steady windows took four D1 calls and zero writes, the separate watch used three calls and zero writes. With four additional ratings the 1,000-home window read 590 rows. Adding those ratings required five calls and one cursor write. This excludes the underlying mutations and all external delivery. Totals vary with feedback density and current evidence. No hosted cost or readiness conclusion follows from this sample.

## Combined scheduled path

Run `pnpm test catalog-capacity.worker handoff.worker operations-sync.worker`. The scheduled fixture uses local D1 and mocked Telegram, denies other network calls, and compares the first provisional delivery key with the full ranking. The regular ledger already contains the earlier deliveries. Availability is on with one watch. The first run claims one provisional slot. The next run rebuilds when the daily quota runs out. The third is idle. Provider responses, hosted CPU, real queue traffic and the separately paired journal are outside this measurement.

| Homes | First run reads | Quota change reads | Idle reads |
| ----- | --------------: | -----------------: | ---------: |
| 32    |             291 |                257 |        185 |
| 1,000 |           3,197 |              3,163 |        185 |
| 1,600 |           4,995 |              4,961 |        185 |

Across these samples the three runs used 21, 15 and 15 D1 calls and wrote 11, 4 and 3 rows respectively, including scan diagnostics. The first claim consumes the last slot, so the Worker stops issuing further provisional inserts. The SQL cap remains in force for concurrent runs. Settlement starts with outstanding verification requests to avoid scanning all past reviews. Tests force an alias change, an event gap and a 65-event burst, compare the rebuilt decisions with a full capture and verify a 2,001-row inventory cannot advance the cursor.

Before D1 activation, check command, vote, verification and enabled watch tables. The selector rejects missing dependencies, invalid channel values, invalid Promising limits or zone, and email review times outside the five-minute cadence. Rehearse the automatic email batch at the configured minute including a repeated tick. A disabled optional channel stays disabled.

If the private journal is paired, Notion still supplies its configuration and receipt anchor. The selected path filters for that anchor and reads the D1 queue with indexed listing references instead of reloading the full catalog. Missing targets, partial results or a stale epoch block a checkpoint. The separate journal test verifies that stale Notion queue data cannot replace a D1 result.
