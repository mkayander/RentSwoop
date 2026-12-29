# Monthly cost evidence

The [cost helper](../../packages/housing/src/cost-evidence.ts) suggests only missing Fees or Parking on a single active home. It leaves stored values, matching and alerts unchanged. A rent plus known charges is a lower bound while a component is missing. Blank never means zero.

- **Fees** means the total of mandatory recurring charges beyond rent and parking. An explicit zero requires evidence that no other mandatory monthly charge applies. A single included service, deposit, brokerage charge or utility estimate cannot establish this.
- **Parking** is an explicit monthly landlord charge or zero for included parking. A listing without parking provides no evidence of what a separate garage will cost. Garage Included already counts as zero in the ranking.
- A [Done RS2 review](verification.md) must match the exact page and provider listing through the review collector, have current rent and be no older than 24 hours. Conflicting, malformed, withdrawn, blocked or disputed evidence stops suggestions. A second source cannot override a disagreement.
- An optional operator or primary observation requires page, listing, observed UTC timestamp, rent and explicit fees or parking in euros. Reject mismatched keys, outdated observations, negative costs and fractions of a cent. Check unique identities across the complete source before applying a suggestion. The caller must establish provenance independently.

For a trusted operator entry in Notes the **entire** field must match the following one-line format. Keep the actual observation time. Do not overwrite existing notes or paste untrusted listing text into this format. Both optional clauses can be given together in this order or one can be omitted. For a priced garage use `parking €85` in place of `parking included`.

```text
Monthly costs · aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa · demo:1 · 2026-03-03T10:00:00.000Z · rent €1250 · mandatory fees €14.25 · parking included
```

The planning range is separate from individual evidence. Supply a single-market inventory. It requires three or more independent active listings with Garage Extra, a positive monthly parking price and First seen within 30 days. It shows the observed minimum and maximum, sample count and window. First seen only bounds listing age. It cannot confirm current parking availability or a quote for the selected apartment. Never add this range to confirmed costs or use it for automatic alert eligibility. For a specific separate offer use the [parking comparison](../../packages/housing/src/parking.ts).

Run `pnpm test --project housing cost-evidence` to check the source, age, amount, identity and duplicate guards with synthetic homes.
