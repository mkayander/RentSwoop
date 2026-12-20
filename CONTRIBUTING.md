# Contributing to RentSwoop

For a bug, include expected and observed behavior, platform, tool versions and a minimal synthetic example. For a change to the Notion schema or delivery behavior, describe the effect on existing installations. Follow [SECURITY.md](SECURITY.md) for private reports.

## Local workflow

Create a branch from `main`. Use the version in `.nvmrc` and the package manager in `package.json`. If pnpm is missing, install the pinned release with `npm install --global pnpm@12.30.1` or use a package manager version manager. Use pnpm for workspace dependencies.

```bash
pnpm install --frozen-lockfile
pnpm test:watch
```

Use a separate checkout for each OS when working across Windows and native WSL. Native build dependencies are platform-specific. On Windows, Git Bash is sufficient for development.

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
- **setup** runs `apps/tg-bot/test/*.node.test.ts` on Node. The credential cache test uses a temporary Windows profile directory and skips other platforms. Istanbul does not count setup code executed in a separate process.

Coverage thresholds for matching and delivery live in [vitest.config.ts](vitest.config.ts). CI runs the full check on Linux and the setup tests on Windows.

## Pull requests

Keep each change focused. Include the problem, what changed, test evidence and any configuration or migration steps. Review `git diff --check` and the staged files for unintended changes. Use fictitious IDs and example URLs. Contributions are licensed under the [MIT license](LICENSE).
