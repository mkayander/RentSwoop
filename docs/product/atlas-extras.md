# Private listing photos and neighborhood evidence

These optional features extend [authenticated Atlas](atlas.md#authenticated-refresh). Both are off by default. Local file imports, portable v1 exports, the public demo and your Notion schema stay unchanged. Neither photos nor neighborhood observations affect Fit, alerts, location precision or route estimates.

## Listing photos

To opt in on the household server, set `ATLAS_PHOTOS=on` when running `pnpm atlas serve --live`. Open the authenticated catalog and inspect a home with a supported Photo URL. Use only photos you have permission to display. The source provider sees the server’s request for each displayed image.

The viewer requests an opaque home key from its own origin. The server requires Basic authentication and a recent household refresh. It accepts a stored cover only for a matching Idealista or Fotocasa listing. The request to the image host carries no household credentials. Redirects, unknown hosts, wrong media types, invalid JPEG markers and files over 2 MiB fail closed. Requests time out after six seconds. Images are served with private no-store headers. The proxy does not strip embedded metadata.

- A missing or rejected photo shows a house icon. A Telegram launch alone cannot load photos.
- The household server allows 60 image requests per minute, separately from catalog reads. Refresh after five minutes or after a listing changes. After rate limiting, wait a minute and reopen the listing.
- Never put a provider URL or credentials in an Atlas link. Disable photo access by removing the variable and restarting the server.

## Import a local neighborhood survey

Use the household server’s `ATLAS_INSIGHTS` variable to specify an absolute path to a private JSON file outside the checkout and web root. Restrict its file permissions to the server user. Both authenticated browser and signed Telegram views can display this information. No geocoding or external neighborhood lookup runs.

Use the same persistent `ATLAS_KEY` for the export and server. Copy the exact opaque home key and location from a recent private export. These fictional values illustrate both accepted scopes. Replace the dates with actual observation times.

```json
{
  "version": 1,
  "records": [
    {
      "key": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "lat": 41.39,
      "lon": 2.16,
      "radius": 800,
      "source": "Walking survey",
      "observed": "2026-03-08T12:00:00.000Z",
      "shops": 6,
      "gyms": 0,
      "parks": 1,
      "transit": 4,
      "noise": "moderate"
    },
    {
      "key": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      "area": "Lantern Quarter",
      "source": "Neighborhood directory",
      "observed": "2026-03-08T12:00:00.000Z",
      "parks": 2
    }
  ]
}
```

For confirmed buildings, count distinct places within an 800 m radius of the exact pin. For a named neighborhood, supply counts for that entire neighborhood and omit coordinates and radius. These scopes describe different areas. Check the scope before comparing numbers. Street-only, unconfirmed building and unresolved locations cannot receive a survey.

Record the number of shops, gyms, parks and transit stops documented by the named source. Zero means the source confirmed none. Omit unknown counts. Noise is an observed qualitative assessment of low, moderate or high. It does not predict conditions inside a home. Use a short attribution of at most 64 characters without URLs or personal data.

Refresh to read the file again. A future date, observation older than 30 days, duplicate home key or changed location suppresses the record. Use UTC ISO timestamps including milliseconds. Replace a record when correcting it. The limit is 2,000 records and 1 MiB. If the file cannot be read or its format is invalid, correct it or unset the variable and restart. The server does not modify the source file.

Run `pnpm test --project setup atlas` for the local regression suite. It uses synthetic surveys, a local authenticated listener and mocked image responses.
