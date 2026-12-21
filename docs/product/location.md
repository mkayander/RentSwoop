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

## Future handoff

Only ready origins could proceed to an authorized measurement. Review estimates may inform manual investigation only. Never populate a filtering field from an approximation, exclude an apartment on an estimate or convert missing data to zero. Existing rules for missing routes remain unchanged.

A future adapter could map approved minutes to **Office car**, **Office transit**, **Beach car** and **Beach transit** by role and mode. Retain the time window, evidence revision and provenance separately where permitted. Do not mix windows or silently pick the fastest entrance. A current manual value takes precedence over any computed result. Never overwrite manual input. If the origin, destination, entrance, precision or confirmation changes, invalidate computed results and pending requests, flag manual values for reconfirmation and withhold stale minutes from matching until reviewed. A changed location requires fresh confirmation even if the previous route was manually approved. No adapter or schema change ships here.
