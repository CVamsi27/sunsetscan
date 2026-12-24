# SunsetScan release checklist

## Verify v0.4.3

Run from a clean checkout with Node 24 or 26 and npm. The verification command stops at the first failed gate. Rerun after changing code or the lockfile.

```sh
npm ci --ignore-scripts
npm run verify
```

- [x] Type checking, unit tests and production build on Node 24 and 26.
- [x] Compatibility runtime verification (`npm run build:lib && npm run smoke:package`) on Node 20 and 22.
- [x] Full npm audit at the moderate threshold.
- [x] Exact tarball contents, isolated install, CLI exit codes 0, 1 and 2, `--ignore`, `--update-baseline`, ESM import and TypeScript consumer.

The [verification workflow](.github/workflows/verify.yml) uses a read-only token, pinned actions and a [Node version matrix](https://docs.github.com/en/actions/tutorials/build-and-test-code/nodejs) (`24`/`26` full verification + `20`/`22` compiled package runtime compatibility). It validates SARIF `tool.driver.rules`, [action.yml](action.yml), [release.yml](.github/workflows/release.yml), [the SARIF example](examples/github-actions-sarif.yml) and [the advisory review](examples/github-actions-review.yml).

## Upgrade from 0.2.0

Review new model and version header matches before enforcing a threshold. Custom method patterns now return just the matched substring, which can change baseline fingerprints. Compare against the existing baseline and inspect the diff before using `--update-baseline`. Keep a copy of the previous baseline for rollback.

## Publish and verify

1. Check the dated rules against provider notices and [replay the sample migration](examples/model-migration.md) with the candidate package. Review the SARIF output before enabling uploads in a consumer repository.
2. Run `npm pack --dry-run` and inspect the files. Pack the verified commit into a private staging directory with `npm pack --pack-destination "$RELEASE_DIRECTORY" --json`. Record the integrity value.
3. Confirm the version is unused on npm and both verification jobs pass for the release commit on main. Create a GitHub release tagged `v0.4.3` at that commit. The [release workflow](.github/workflows/release.yml) checks the version and publishes `@veillelabs/sunsetscan` with npm trusted publishing and provenance. A manual dispatch with `dry_run=true` tests packaging without publishing.
4. Check npm's latest tag, provenance and tarball integrity. Install the exact version into an empty directory, run both CLI aliases and test stdin and SARIF. Consumers can pin the Action at `CVamsi27/sunsetscan@v0.4.3`.

For rollback, restore the previous package version, lockfile, Action reference, baseline and registry together. Publish any correction under a fresh version and tag.
