# SunsetScan release checklist

## Verification on 2026-12-17

Run from a clean checkout with Node 24 or 26 and npm. The verification command stops at the first failed gate. Rerun after changing code or the lockfile.

```sh
npm ci --ignore-scripts
npm run verify
```

- [x] Type checking, unit tests and production build on both Node versions.
- [x] Full npm audit at the moderate threshold.
- [x] Exact tarball contents, isolated install, CLI exit codes 0, 1 and 2, `--ignore`, `--update-baseline`, ESM import and TypeScript consumer.

The [verification workflow](.github/workflows/verify.yml) uses a read-only token, pinned actions and a [Node version matrix](https://docs.github.com/en/actions/tutorials/build-and-test-code/nodejs). It validates SARIF `tool.driver.rules`, [action.yml](action.yml), [release.yml](.github/workflows/release.yml), and [examples/github-actions-sarif.yml](examples/github-actions-sarif.yml).

## npm release & Trusted Publishing

[`.github/workflows/release.yml`](.github/workflows/release.yml) publishes via npm OIDC Trusted Publishing (`id-token: write` + `npm publish --provenance --access public`) when a GitHub Release matching `"v" + package.json.version` is published. Before first use, add GitHub Actions Trusted Publisher (`CVamsi27` / `sunsetscan` / `release.yml`) on npmjs.com package access settings. For manual dry-run verification, use `npm publish --access public --dry-run` or `workflow_dispatch` with `dry_run=true`.

From the verified checkout run `npm pack --dry-run` and `npm pack --pack-destination "$RELEASE_DIRECTORY"` using a private staging directory. Inspect the exact version and integrity hash. Confirm registry ownership and the intended public package name before authorizing publication. Pin the verified version in consumers. Roll back by restoring the last known-good dependency and lockfile together with the corresponding baseline and registry. For a first release, disable the new integration until a fixed version passes verification.

## Required before going live

- [ ] Configure the project remote and verify both hosted CI jobs for the exact release revision.
- [ ] Review the dated registry against provider notices and run against a representative consumer checkout. Compare the new baseline and validate SARIF ingestion in the target CI (see [examples/github-actions-sarif.yml](examples/github-actions-sarif.yml)).
- [ ] Approve the npm release, publish from the verified tarball and confirm a fresh install from the registry.
