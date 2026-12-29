# Worker selection and incremental scans

Keep deployment on hold. The template has no selector. Legacy installations keep all current behavior. Only an isolated installation with a dedicated database may rehearse the D1 path. Do not add a selector to an active installation or change a schedule. See [handoff](handoff.md) for fences and separate approval.

For a synthetic test, pass a structured `CATALOG_SELECTION` binding to the Worker with `workspace`, integer `epoch` and `mode` matching the one control row. Modes `notion` and `shadow` keep the existing Notion business path. Paused, mixed or stale selections block operations. Only `d1` uses catalog data. Keep verification and alert flags unchanged. A configured verification source still gates menu and summary features. A paired operational journal can still use its Notion anchor and transport. Its queue snapshot uses the selected catalog. Journal HTTP access remains independent.

Apply [0010](../../apps/tg-bot/migrations/0010_catalog_review_listing.sql) after 0001 and 0003 on the private test copy. The new index adds a write per review insert. Reapplication is safe. Require the complete existing delivery ledgers including promising_alerts and all selected channel migrations. Check health and access before running the synthetic journey. If rolling back code, leave the index in place. After a fenced rollback to a version that no longer uses the index, an isolated copy may drop only `catalog_review_listing`. Never rewind claims, buttons or votes.

## Selection and coverage

- Scheduled regular delivery, commands, Today, requests, summaries, button votes, private Atlas and Telegram launches use the selected invocation scope. Inventory and reviews share a transactional capture. Multi-home requests use one transaction and preserve request keys and prior reservations. Reviews, edits and changes of epoch invalidate stale catalog claims. Keep independent owner and reviewer grants.
- The private viewer uses the shared ranking and evidence readers. Photo cache scope includes source, workspace, epoch, owner and origin. The public example has no private source. Local Atlas export, live assistant and enrichment use a separate installation profile. Inventory the actual local jobs and freeze every old writer before any handoff. No external scheduled actor has been verified.
- A five-minute regular scan replays up to 64 changes plus outstanding holds and backlog, up to 64 distinct targets. Its checkpoint lives in catalog_cursor. Event gaps, alias changes, larger bursts, a policy or release change, changed epoch, malformed checkpoint or one hour since audit force a complete capture. Both inventory and queue stop above 2,000 records. No absence is evidence of withdrawal. Only successful scans checkpoint, with an epoch and watermark guard. A timeout preserves the existing review claim.
- Global Promising ranking and active Availability reservations still require complete captures. Rehearse all enabled channels together. Combined capacity, change detection for external writers, platform permissions and production parity remain open. No model or provider credential is required for matching.

## Reproduce the local measurements

Run `pnpm test catalog-capacity handoff.worker`. Use the printed D1 metadata and Node CPU samples. The following local sample measures the regular data window and its checkpoint. It excludes Worker selection, delivery, summary, operational journal and diagnostics overhead. Idle uses three D1 calls and zero writes, an eight-change burst or eight retained targets uses four calls and one write, and recovery uses three calls and one write. The initial cursor insert uses two writes. The tests report database size after each phase. File allocation includes other fixtures.

| Homes | Idle reads | Eight changes | Eight retained | Recovery reads | Node recovery CPU ms |
| ----- | ---------- | ------------- | -------------- | -------------- | -------------------- |
| 32    | 10         | 110           | 95             | 78             | 0.47                 |
| 1,000 | 10         | 112           | 96             | 2,258          | 5.61                 |
| 1,600 | 10         | 112           | 96             | 3,608          | 15.82                |

For 1,000 homes, 264 idle windows plus 24 hourly audits imply approximately 56,832 reads daily for this component. CPU is the median of seven Node runs of evidence collection and regular eligibility alone. At 1,600 homes the same run measured 0.002 ms idle, 0.076 ms for eight rows and 0.682 ms for 64. Use hosted measurements before deciding whether aggregate load can fit on Free. Keep the installation on hold while those measurements are unavailable.
