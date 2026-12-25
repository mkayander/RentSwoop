# Housing decisions

Use `evaluateListing(row, since, policy)` from `@rentswoop/housing` to classify a single row. The cutoff is inclusive in Unix milliseconds. The optional policy defaults to `defaultPolicy`. The caller supplies both `Check` and `Score`. The library does not verify or score apartments.

A match has `status: "matched"`, a `kind` of `verified` or `early`, a `cost` of `partial` or `complete`, and the formatted `card`. A partial cost is a lower bound because fees, parking or both are unknown. Included parking counts as known zero. Eligibility precedes delivery checks. Keep card contents private. Existing `alertFor` callers receive only the card or `undefined`.

## Skip reasons in priority order

A skipped result contains only `status: "skipped"` and the first applicable `reason`. Count these codes directly in diagnostics.

| Code                                              | Condition                                                                 |
| ------------------------------------------------- | ------------------------------------------------------------------------- |
| `invalid_identity`                                | Missing title, listing ID or valid HTTPS listing URL without credentials  |
| `inactive`                                        | Stage outside New, Review or Shortlist, archived or trashed               |
| `invalid_first_seen`                              | Missing or invalid date                                                   |
| `too_old`                                         | First seen before the cutoff                                              |
| `invalid_rent`                                    | Missing or nonpositive rent                                               |
| `invalid_number`                                  | Negative or nonfinite fees, parking, travel, bedroom count or useful area |
| `garage_conflict`                                 | Conflicting garage terms                                                  |
| `pets_forbidden`                                  | Explicit ban when pets are required                                       |
| `over_budget`                                     | Known monthly amount exceeds the regular limit                            |
| `office_missing`, `office_too_far`                | No office route or even the fastest exceeds the limit                     |
| `beach_missing`, `beach_too_far`                  | Same check for the beach                                                  |
| `ineligible_check`                                | Neither Verified nor Pending                                              |
| `score_missing`, `score_too_low`, `score_invalid` | Verified only. Missing score, below 80 or outside the upper bound of 100  |
| `early_over_budget`                               | Pending only. Known amount exceeds the additional limit                   |
| `beds_missing`, `too_few_beds`                    | Pending only. Unknown or fewer than two bedrooms                          |
| `early_beach_missing`, `early_beach_too_far`      | Pending only. Additional beach limit                                      |

Monthly costs are rounded to cents before either budget check. Each route check uses the fastest available mode independently. A null limit disables just that check, so a pending beach limit can still apply when the regular beach limit is disabled.

## All applicable blockers

Call `eligibilityBlockers(row, since, policy)` for a fresh `SkipReason[]` in the same priority order as the table. The first entry equals the skip reason. Matches return an empty list. A row contributes at most once to each code, so counts across codes can exceed the number of skipped rows. Aggregate codes without logging listing details.

For example, a fresh otherwise valid Blocked listing with neither route under the default policy yields `office_missing`, `beach_missing`, then `ineligible_check`. Inaccessible evidence leaves suitability unresolved. Only Verified rows trigger score checks. Only Pending rows trigger early rules. Both regular and early beach codes count when both enabled limits fail. Group by destination before counting affected rows if you need one count per beach route. An invalid rent prevents both budget comparisons. Missing parking and fees still leave the known lower bound available.
