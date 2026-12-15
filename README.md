# SunsetScan

MIT-licensed TypeScript/JavaScript AST CLI that scans application source code (not just `package.json`) for pinned third-party API versions, retired LLM model IDs, deprecated endpoints, and unsafe SDK parameters before sunset day.

## Run locally

```sh
npm install
npm run typecheck
npm test
node src/cli.ts --list-rules
node src/cli.ts /path/to/repo --format text
node src/cli.ts /path/to/repo --format sarif --fail-on critical
```

## Adopt incrementally in CI

Requires Node 24+. Run from the same root and keep the same registry for each comparison. The bundled rules illustrate matching strategies and contain example deadlines. Verify dates and applicability with providers before using the results to block a release. A match indicates a candidate for review. Source literals alone cannot establish that a call runs in production.

```sh
# Create a new baseline file once, on a reviewed revision
node src/cli.ts ./src --registry-only team-rules.json --write-baseline sunset.json

# Compare on each change and on a schedule
node src/cli.ts ./src --registry-only team-rules.json --baseline sunset.json --fail-on critical
node src/cli.ts ./src --registry-only team-rules.json --baseline sunset.json --format sarif --fail-on none > results.sarif
```

Example `team-rules.json` for an internal migration

```json
[
  {
    "id": "catalog-v1",
    "provider": "catalog",
    "kind": "string_pattern",
    "values": ["/catalog/v1/"],
    "sunsetDate": "2027-03-31",
    "replacement": "Use /catalog/v2/",
    "message": "Review the catalog migration"
  }
]
```

Use `--registry` to append trusted rules or `--registry-only` to replace the examples. Patterns execute as JavaScript regular expressions, so review them before use. Rule IDs must be unique. `--as-of YYYY-MM-DD` sets the evaluation day in UTC.

A baseline stores SHA-256 hashes of relative paths, rule IDs, deadlines and matched text together with counts and urgency. Blank lines and shifts within a file do not reopen issues. New occurrences, changed deadlines and higher urgency do. A rename counts as a removal and an addition. Review resolved counts before replacing a baseline with a newly generated file. The command refuses to overwrite an existing file. Keep full reports private because they can include source text.

JSON includes baseline counts for added, escalated, unchanged and resolved findings. Text, JSON, SARIF and exit thresholds operate on new and escalated findings. Critical includes the next 30 days, soon includes the next 90, and expired includes today. Exit 0 means no threshold hit, 1 means findings met the threshold, and 2 means invalid input or a failed scan. Writing a baseline returns 0 on success.

## Package

`npm pack` compiles ESM and type declarations. After installing the tarball locally, use `sunset-scan` or import `scanDirectory`, `createBaseline` and `compareBaseline` from `sunsetscan`.
