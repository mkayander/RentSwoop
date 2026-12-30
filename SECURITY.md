# Security

## Reporting

Report suspected vulnerabilities privately to the maintainers. Use **Security → Report a vulnerability** on the affected GitHub repository when available. Otherwise, request a private contact channel from a maintainer without disclosing details publicly.

Include the affected commit, expected behavior, impact and a minimal reproduction with dummy credentials. Do not attach real Telegram updates, private listing data, screenshots containing pairing codes, or live configuration.

## Operator checklist

- Give the Notion connection read and update access only to the listing data source. Use a dedicated Telegram bot and private group. Group membership count cannot detect one member replacing another.
- Keep `wrangler.live.json`, local state, tokens and credential cache files private. Anyone running software as the same operating system account can potentially use its cached tokens.
- Treat a published token as compromised. Rotate it at its provider, update the corresponding Worker secret, clear the affected local cache entry and check recent activity. Deleting a local copy does not revoke a token.
- Coordinate webhook secret rotation on both Telegram and Cloudflare. Do not publish a webhook URL containing credentials.
- Review workflow and dependency changes before deploying. Release artifacts are built in CI. Limit the Actions deploy token to the intended Cloudflare account. Restrict release publishing to trusted maintainers. Review changes to main, tags and workflows as production changes.

## Contributing safely

Use synthetic examples in issues, pull requests, fixtures and CI output. Keep mail, HAR captures, database copies, credentials, personal profiles and exports outside the repository. Review staged files and use a GitHub no-reply address before pushing. If a credential was committed, revoke it first and report the incident privately. Removing a branch cannot remove copies retained by forks, pull requests or caches.

Run untrusted contributions only with read access and without deployment secrets. Keep release bundles and diagnostic uploads on trusted main builds. Review workflow changes before merging, including changes to scripts run during deployment.
