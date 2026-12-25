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

## Browser smoke test

With local Chrome or Chromium installed, run these commands from the repository root. Set `CHROME_PATH` to the executable if it is outside the standard Linux paths.

```bash
pnpm --filter @rentswoop/website build
pnpm --filter @rentswoop/website smoke
```

The Website workflow runs this check on the production build before Lighthouse. The test serves `dist/` on an ephemeral loopback port, changes the fictional demo sliders by keyboard at desktop and mobile widths and follows a Pagefind result after resizing. It blocks external requests and fails on unexpected writes, missing assets and uncaught client errors. No login, running preview or service credentials are needed.

## Lighthouse CI

Build first, then run these commands from the repository root with Chrome installed. Set `CHROME_PATH` to a Chrome executable if discovery fails.

```bash
pnpm --filter @rentswoop/website lighthouse mobile
pnpm --filter @rentswoop/website lighthouse desktop
```

The Website workflow audits the locally served build of `/` and `/docs/` on mobile for pull requests and both profiles on main and manual runs. Each assertion uses the median of three runs per page and profile. Missing runs fail the check. GitHub keeps HTML reports for 14 days. Local reports stay under `apps/website/lighthouse-reports/` outside the deployed bundle.

The [policy](lighthouserc.cjs) requires full accessibility, SEO and best practices scores. Initial transfers are limited to 100 KB of scripts, 50 KB of stylesheets, 300 KB overall and 20 requests. Performance below 95, LCP over 2 s, TBT over 150 ms, CLS over 0.1 and Speed Index over 3 s produce warnings only. These local checks exclude CDN behavior and scripts injected at the edge.
