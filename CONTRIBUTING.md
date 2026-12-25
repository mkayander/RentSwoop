# Contributing to RentSwoop

For a bug, include expected and observed behavior, platform, tool versions and a minimal synthetic example. For a change to the Notion schema or delivery behavior, describe the effect on existing installations. Follow [SECURITY.md](SECURITY.md) for private reports.

## Local workflow

Create a branch from `main`. Use the version in `.nvmrc` and the package manager in `package.json`. If pnpm is missing, install the pinned release with `npm install --global pnpm@12.30.1` or use a package manager version manager. Use pnpm for workspace dependencies.

```bash
pnpm install --frozen-lockfile
pnpm test:watch
```

Use Bash and Linux versions of Git, Node and pnpm. On WSL 2, keep the checkout under `~/projects` and install dependencies there. Never share `node_modules` across operating systems.

| Task                                       | Command                      |
| ------------------------------------------ | ---------------------------- |
| Run a single Vitest project                | `pnpm test --project worker` |
| Run all tests once                         | `pnpm test`                  |
| Write HTML and LCOV reports to `coverage/` | `pnpm test:coverage`         |
| Check types                                | `pnpm typecheck`             |
| Lint with type-aware Oxlint                | `pnpm lint`                  |
| Apply supported lint fixes                 | `pnpm lint:fix`              |
| Format with Prettier                       | `pnpm format`                |
| Build the Worker locally                   | `pnpm build`                 |
| Run the full pre-PR check                  | `pnpm check`                 |

### Test locations

- **housing** runs `packages/housing/test/*.test.ts` on Node. Include budget and time boundaries, missing fields and a sample that should be rejected.
- **worker** runs `apps/tg-bot/test/*.worker.test.ts` in the Cloudflare runtime with a local D1 binding and the checked-in SQL schema. Stub outbound HTTP calls.
- **setup** runs `apps/tg-bot/test/*.node.test.ts` on Node. Istanbul does not count setup code executed in a separate process.

The setup suite runs portable cache recovery checks in `pnpm check` on every Linux host. A temporary test process on an isolated PATH handles dummy credentials. This covers setup failures, retries, redaction and atomic replacement. Only the separate native encryption round trip requires working `systemd-creds --user`. CI logs whether that test runs or skips. On a supported Linux host, run `pnpm test --project setup credentials.node --reporter=verbose` in a user session and confirm the native test passes before claiming encryption coverage.

Coverage thresholds for matching and delivery live in [vitest.config.ts](vitest.config.ts). CI runs the full check on Ubuntu.

## Pull requests

Keep each change focused. Include the problem, what changed, test evidence and any configuration or migration steps. Review `git diff --check` and the staged files for unintended changes. Use fictitious IDs and example URLs. Contributions are licensed under the [MIT license](LICENSE).

### Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/) for PR titles and commits that land on `main`. Squash a PR using its title so the release notes describe one user-facing change.

| Example                                       | Version change       |
| --------------------------------------------- | -------------------- |
| `fix(tg-bot): retry a rejected photo as text` | Patch                |
| `feat(housing): filter by move-in date`       | Minor                |
| `feat!: require a new Notion property`        | Major                |
| `docs: explain the rating column`             | No release by itself |

Describe breaking changes and migration steps in the commit body. Release Please manages all workspace versions and the changelog together. When adding a workspace, include its package manifest in [the release configuration](release-please-config.json). See [operations](docs/operations.md) for the release process.

## Website

Run `pnpm --filter @rentswoop/website dev` for local preview. See [the site guide](apps/website/README.md) for deployment. Use `docs(website):` for website content updates. These ship independently of bot releases.

## Weekly live audits

[Live Lighthouse](.github/workflows/lighthouse-live.yml) runs Mondays at 06:17 UTC or manually from Actions when the repository variable `SITE_URL` is set. It audits the deployed homepage and docs on mobile and desktop. Each metric uses the median of three runs. All findings are advisory, including resource budgets and SEO. Collection and infrastructure errors can fail the audit job. The workflow has no deployment steps or release dependencies. Review the job summaries or download HTML reports within 30 days.
