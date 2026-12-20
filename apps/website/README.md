# RentSwoop website

The website builds static HTML with Astro and Starlight. A React island runs the shared housing rules against fictional data. Fonts and Pagefind search are served locally. No listing or credential requests leave the demo.

## Development

From the repository root, install the pinned dependencies and run these commands.

```bash
pnpm --filter @rentswoop/website dev
pnpm --filter @rentswoop/website typecheck
pnpm --filter @rentswoop/website build
pnpm --filter @rentswoop/website preview
```

Edit the landing page in `src/pages/index.astro` and the introduction in `src/content/docs/docs.md`. The build transforms an explicit list of guides in the root `docs/` directory. Restart the dev server to refresh them. Test Pagefind with the built preview. The build checks local links, descriptions, canonical URLs, sitemap and the search index.

## Deployment

The [website workflow](../../.github/workflows/website.yml) runs for changes to site inputs and can be dispatched manually. Pull requests and installations without a domain only build and preview. Production uses a dedicated static assets Worker named `rentswoop-website`. The bot, its D1 binding and its secrets stay separate.

1. Choose an available host in a Cloudflare-managed zone. Do not reuse a host that already serves another app.
2. Set the Actions repository variable `SITE_URL` to the bare HTTPS origin. It supplies both the canonical URLs and the Worker custom domain. The local fallback `https://rentswoop.example` cannot be deployed.
3. Configure the Actions secrets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` for Worker deployment and custom domain access in that zone. Use a scoped token and keep it out of the build.
4. Run Website on main. Check the home page, docs and sitemap on the public host. Submit `/sitemap-index.xml` in Search Console after verifying ownership.

For a local domain-specific dry run, export `SITE_URL` and run `pnpm build && node scripts/deploy.mjs` from this directory. The production flag is reserved for intentional publication. Roll back with a revert of the site changes on main.
