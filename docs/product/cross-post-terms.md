# Pet and lease terms across listings

Use the [private assistant](assistant.md) with a current observation file for `top`, `compare` or `recommend`. Put `terms` inside the observation for each primary listing. Keep the file outside Git and carry forward unresolved observations on each run. The [decision helper](../../packages/housing/src/terms.ts) reads only the supplied history. It makes no requests, changes no source records and has no effect on alerts.

## Prepare the evidence

Check each original detail page using the [verification protocol](verification.md). Use the compact lowercase 32-digit hexadecimal page ID and full provider-qualified Listing ID, including any leading zeroes in the suffix. Keep each listing's page, ID and history separate. Confirm the same flat using [unit-specific details](discovery-pilot.md) such as floor, layout and distinctive interiors. A shared price, address, marketing photo or numeric suffix is insufficient. Leave possible matches unconfirmed. Include each confirmed source under a single primary.

The following synthetic fragment shows the `terms` value for page `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`, Listing ID `demo:42`. The primary is silent on pets.

```json
{
  "aliases": [
    {
      "page": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      "providerId": "other:042",
      "confirmed": true
    }
  ],
  "observations": [
    {
      "page": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "providerId": "demo:42",
      "observed": "2026-03-07T10:00:00.000Z",
      "location": "title",
      "lease": "seasonal"
    },
    {
      "page": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "providerId": "demo:42",
      "observed": "2026-03-07T10:00:00.000Z",
      "location": "description",
      "lease": "residential"
    },
    {
      "page": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      "providerId": "other:042",
      "observed": "2026-03-07T10:15:00.000Z",
      "location": "feature",
      "pets": "forbidden"
    }
  ]
}
```

- Supply up to 100 aliases and 1,000 observations per home within the assistant file limit. Use UTC with milliseconds and the time actually observed. Omit unknown terms.
- Record explicit `pets` as `allowed` or `forbidden`. Use `lease: residential` for explicit permanent-residence terms. Use `lease: seasonal` for seasonal title wording or an explicit seasonal-only contract in a feature or description. Record different locations separately.
- The default term status is `published`. For `blocked` or `withdrawn`, give the location being checked and omit both terms. The status applies to that source alone. Keep the outer listing check and its numeric HTTP status separate.

## Read the decision

At noon UTC on the example date, a household requiring pets must exclude the home. Cite the feature on `other:042` and the conflicting title and description on `demo:42`. Ask whether the ban has been lifted in writing for this unit and whether a renewable permanent-residence lease is available despite the seasonal wording. Use the private details under `terms.evidence` and `terms.questions` to explain the decision. Never send these questions automatically.

- A current explicit pet ban excludes when pets are required. A current explicit seasonal-only contract excludes for permanent residence. A seasonal title alone requires clarification. Contradictions hold contact even if another source looks suitable. Missing terms remain unknown.
- The latest explicit value wins only for the same source, location and field. Retain simultaneous contradictions. To resolve a restriction, recheck the original location and append a later explicit correction with its actual observation time. An edited note, a silent page or a failed check cannot lift the restriction.
- Positive evidence expires after 24 hours or a blocked or withdrawn check. A blocked link leaves a recent restriction in force. Older restrictions and restrictions on withdrawn sources remain visible for clarification. A withdrawn alias alone says nothing about availability on another portal. Check current availability separately.
