# Notion data contract

Create a table with the properties below. Match property names and types exactly. The Worker reads each input by name and writes votes to a separate rating column. Keep the columns even if you leave some cells blank. Use a single currency for all amounts. Cards currently display euros.

| Property                   | Notion type | Purpose                                                                                         |
| -------------------------- | ----------- | ----------------------------------------------------------------------------------------------- |
| Apartment                  | Title       | Display name                                                                                    |
| Listing ID                 | Text        | Stable platform ID such as `example:42`. Keep it unique across providers.                       |
| URL                        | URL         | Direct HTTPS link to the listing                                                                |
| Photo URL                  | URL         | Optional public image link. Use a supported provider or leave blank.                            |
| First seen                 | Date        | Date the listing entered the feed                                                               |
| Stage                      | Select      | Eligible values are `New`, `Review`, `Shortlist`                                                |
| Check                      | Select      | Only `Verified` or `Pending` can trigger alerts                                                 |
| Rent                       | Number      | Positive base monthly rent                                                                      |
| Parking                    | Number      | Monthly parking cost                                                                            |
| Fees                       | Number      | Other mandatory monthly costs                                                                   |
| Garage                     | Select      | `Included` makes parking zero. `Conflict` blocks the alert. Use `Extra` or `Unknown` otherwise. |
| Pets                       | Select      | `Allowed`, `Ask`, `No`                                                                          |
| Beds                       | Number      | Bedroom count                                                                                   |
| Useful                     | Number      | Usable floor area in square metres                                                              |
| Office car, Office transit | Number each | Travel times in minutes, one column per mode                                                    |
| Beach car, Beach transit   | Number each | Travel times in minutes, one column per mode                                                    |
| Score                      | Number      | External suitability score out of 100                                                           |
| Rating                     | Number      | Owner vote from 1 to 5. Rename via `RATING_PROPERTY` if needed. Keep this separate from Score.  |

The optional [catalog enrichment job](product/enrichment.md) adds **Rental evidence** (Text). It stores versioned, time-limited location and journey estimates, including route segments and references to the [public gym and beach lists](https://github.com/mkayander/RentSwoop/blob/main/docs/product/sites.md). Keep it private and separate from the rating field. Personalized rankings and Atlas request this column with Notes, Location evidence and Housing facts. Existing installations without the optional column retain their ordinary queries. Regular scans do not use the generated routes.

## Check the schema

Run `bash setup.sh check-notion` from the repository root before pairing. Setup checks the same schema automatically before pairing or deploying. It checks column definitions only. Extra columns and empty cells are allowed.

If validation fails, add missing columns and correct names and types using the table above. Notion calls Text `rich_text` in the API. Preserve existing data before changing column types. For a legacy rating column, set `RATING_PROPERTY` to its exact name, using a separate Number column that does not overlap any input. Run the check again. It does not modify the table or require a D1 migration.

## Example

To exercise the default verified path, use a test database and a dedicated group. The next scheduled scan can send a real message. Use today's date for **First seen**.

| Apartment      | Listing ID | URL                        | Stage | Check    | Rent | Beds | Useful | Office transit | Beach car | Score |
| -------------- | ---------- | -------------------------- | ----- | -------- | ---- | ---- | ------ | -------------- | --------- | ----- |
| Riverside flat | example:42 | `https://example.com/flat` | New   | Verified | 1450 | 2    | 65     | 45             | 12        | 88    |

With blank parking and fees the price is a lower bound. After delivery, a star tap by the paired account updates **Rating**. Changing the score or price does not resend a delivered record.

## Matching rules

The Worker reads rows first seen since setup and within the last seven days. It evaluates the cheaper time in minutes for each destination independently. Each enabled destination needs at least one route. The known monthly cost is rent plus known parking and fees. Unknown costs are flagged on the card.

- **Verified** requires a score from 80 through 100.
- **Pending** requires at least two bedrooms, the early budget and the early beach limit. The regular limits also apply.
- Other checks, archived rows, unsafe listing URLs and conflicting parking terms are excluded. When pet compatibility is required, an explicit ban excludes the row. Missing permission still needs confirmation.

For a photo, use an `idealista:` ID with an HTTPS image on an Idealista numbered image host, or a `fotocasa:` ID with an HTTPS ad image on `static.fotocasa.es`. The [cover selector](../apps/tg-bot/src/listing-media.ts) restricts paths and formats. Fotocasa supports `/images/ads/<uuid>` and `/images/anuncio/YYYY/MM/DD/<listing>/<image>.jpg` with a real date, positive numeric IDs and an exact match to the full `fotocasa:<listing>` ID for dated paths. Use just `?rule=web_WxH_jpg_Q` (1–4096 pixels per side, quality 1–100) or `?rule=f_640x480_jpg_70`. No ports, credentials, fragments or extra parameters. Omit private or user-specific links. Telegram fetches the image URL directly.

## Optional verification requests

Use a separate private data source for the [verification queue and reviewer instructions](../docs/product/verification.md). The owner can request a review in Telegram. Recommendations stay in the queue. The original listing keeps its existing properties and values. See [operations](operations.md) for command setup.

## Email evidence

The optional email shortlist reads `Notes` (Text) when browsing or scheduling email reviews. Personalized queries also use Notes to detect changes that invalidate generated evidence. Mark imported email evidence with the literal `email-only` and populate the structured listing fields. Use a direct URL without tracking parameters and a matching ID such as `idealista:12345` or `fotocasa:12345`. Raw notes stay out of Telegram. Leave unknown amounts empty. Regular scans require no additional columns.

The optional rental assistant reads the configured owner rating alongside active records for recommendations only. Regular alert scans do not read ratings. The computed fit never overwrites Score.

## Optional operator evidence

Only installations opting into workspace exceptions or the Promising trial need a **Housing facts** Text column. Reserve it for the operator. Do not copy structured data from a listing or email into it. No change to existing regular matching or setup is required. This column must never be used for ratings.

```json
{
  "version": 1,
  "listing": "example:42",
  "observed": "2026-01-01T10:00:00.000Z",
  "basis": "Building plan and measured desk clearances",
  "precision": "area",
  "livingDesk": true,
  "sleepingDesk": true,
  "separate": true
}
```

Use the exact Listing ID, original UTC observation time including milliseconds, and a supporting basis. Precision area, street or building requires reliable geographic evidence. Omit unknowns. Record a contradiction with `conflict: true`. The desk flags require two usable positions in separate living and sleeping spaces. Never infer them from area or photos alone. Evidence expires after 30 days.

## Optional location input

**Location evidence** is a separate Text (`rich_text`) property on Apartments. Reserve it for the authorized importer and operator, never for a rating. See the [versioned record, audit and additive upgrade](product/location.md#optional-location-evidence-and-migration). It can support approximate travel checks independently of **Housing facts**. It does not confer workspace eligibility or change the Promising selector.
