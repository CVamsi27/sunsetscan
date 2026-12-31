# SunsetScan

[![npm version](https://img.shields.io/npm/v/@veillelabs/sunsetscan)](https://www.npmjs.com/package/@veillelabs/sunsetscan)
[![npm downloads](https://img.shields.io/npm/dm/@veillelabs/sunsetscan)](https://www.npmjs.com/package/@veillelabs/sunsetscan)
[![Verify release](https://github.com/CVamsi27/sunsetscan/actions/workflows/verify.yml/badge.svg)](https://github.com/CVamsi27/sunsetscan/actions/workflows/verify.yml)
![Node >=20](https://img.shields.io/badge/node-%3E%3D20-brightgreen)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

MIT-licensed TypeScript/JavaScript AST CLI that scans application source code (not just `package.json`) for pinned third-party API versions, retired LLM model IDs, deprecated endpoints, and unsafe SDK parameters before sunset day.

## Try it without a checkout

With Node 20 or newer, list the built-in rules, retirement dates and provider links from any directory.

```sh
npx @veillelabs/sunsetscan --list-rules
```

## Check your own code

Run this from a trusted JS or TS project. Replace `./src` with any supported source file or directory. Findings are advisory with `--fail-on none`. Invalid input still exits 2.

```sh
npx --yes @veillelabs/sunsetscan@0.4.3 ./src --fail-on none
```

**See a real migration.** [Replay the Supabase Ask AI change](examples/model-migration.md) against the pinned public revisions. Four matches across three files disappeared when one file changed and two were deleted. The replay uses the published CLI and makes no model API calls.

**Keep it on pull requests.** Copy [this read-only workflow](examples/github-actions-review.yml) into `.github/workflows/sunset-review.yml`. It compares the PR merge result with its base using the same rules and day, then lists up to 20 new matches in the [job summary](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#adding-a-job-summary). No stored baseline, account with us or Code Scanning upload is needed. Findings leave the job green. An incomplete scan fails the job. A [manual run](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) on the default branch shows the full inventory, including aging matches.

The workflow uses two checkouts on PRs. Paths, line numbers and rule IDs appear in summaries. Source literals stay out. A rename can look like a removal and addition. Check the provider and deployment yourself before making changes.

### Example of a blocking local check

The output below illustrates three findings in a sample project. Exit 1 means a finding reached the selected threshold.

```sh
npx @veillelabs/sunsetscan ./src --as-of 2026-12-17 --fail-on critical
```

```text
SunsetScan report for /repo/src (as of 2026-12-17)
Scanned 2 file(s) with 37 rule(s) -> 3 finding(s)

[EXPIRED] src/ai.ts:4:18 (google-models-2026-06-01 · EXPIRED 199d ago)
  Matched: gemini-2.0-flash
  Why: This model ID has a published retirement date on the provider's direct API.
  Fix: Check the provider migration table for a supported replacement and rerun your evaluation suite.
  Source: https://ai.google.dev/gemini-api/docs/deprecations (reviewed 2026-12-19)

[CRITICAL] src/ai.ts:3:17 (openai-models-2027-01-14 · 28d left (sunset 2027-01-14))
  Matched: gpt-4o
  Why: This model ID has a published retirement date on the provider's direct API.
  Fix: Check the provider migration table for a supported replacement and rerun your evaluation suite.
  Source: https://developers.openai.com/api/docs/deprecations (reviewed 2026-12-19)

[UPCOMING] src/github.ts:2:19 (github-rest-2022-11-28 · 449d left (sunset 2028-03-10))
  Matched: X-GitHub-Api-Version: "2022-11-28"
  Why: GitHub has announced closure of this REST API version.
  Fix: Test the 2026-03-10 REST contract and update the version header.
  Source: https://docs.github.com/en/rest/about-the-rest-api/api-versions (reviewed 2026-12-19)
# exits 1 when any finding matches --fail-on (expired or critical)
```

## Scan standard input

Use `-` to scan a single file from a pipe. This example works from any directory with Node 20 or newer.

```sh
printf '%s\n' 'const model = "gpt-4-0314";' | npx --yes @veillelabs/sunsetscan@0.4.3 - --as-of 2026-12-17 --fail-on critical
```

Expect `[EXPIRED] stdin.ts:1:` and exit 1. The CLI reads the entire stream as UTF-8 TypeScript (including plain JavaScript) and uses `stdin.ts` in reports and baselines. Use a file path for JSX or TSX. Empty, malformed or NUL-containing input exits 2. Directory ignores do not apply to a pipe.

## Quick start

```sh
# Scan a repository with human-readable output
npx @veillelabs/sunsetscan . --format text

# Output SARIF 2.1.0 and fail CI if any finding expires within 30 days
npx @veillelabs/sunsetscan . --format sarif --fail-on critical > sunsetscan.sarif

# Or install locally (exposes both `sunsetscan` and `sunset-scan`)
npm install -D @veillelabs/sunsetscan
```

For teams already using GitHub Code Scanning, the SARIF workflow takes an optional `.sunsetscan-baseline.json` and requests `security-events: write`. Use the reusable composite action or copy [examples/github-actions-sarif.yml](examples/github-actions-sarif.yml) into `.github/workflows/`.

```yaml
- uses: CVamsi27/sunsetscan@v0.4.3
  with:
    path: .
    fail-on: critical
    upload-sarif: "true"
```

## Production

Follow [the release checklist](RELEASE.md) for deployment, verification and rollback. Run `npm ci --ignore-scripts` and `npm run verify` in a clean checkout.

## Verify an OpenAI speech migration offline

This source revision adds a separate trace check. A source scan can stop finding a retiring ID after a rename while the application still calls the old endpoint. [OpenAI's speech guide](https://developers.openai.com/api/docs/guides/text-to-speech) lists January 6, 2027 for the old models. Its recommended replacement, `gpt-realtime-2.1-mini`, uses Realtime.

From this checkout with Node 24+, try a model-only edit. The command prints a JSON report with `wrong-endpoint` and exits 1.

```sh
echo '[{"method":"POST","url":"https://api.openai.com/v1/audio/speech","model":"gpt-realtime-2.1-mini"}]' \
  | node src/cli.ts --verify-speech -
```

The next fixture uses one response with two synthetic PCM16 samples. It exits 0. Change `completed` to `cancelled` and the check flags a partial output.

```sh
node src/cli.ts --verify-speech - <<'JSON'
[{
  "url": "wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini",
  "publishedPcmBytes": 4,
  "events": [
    {"type":"response.output_audio.delta","response_id":"r","delta":"AAECAw=="},
    {"type":"response.done","response":{"id":"r","status":"completed",
      "audio":{"output":{"format":{"type":"audio/pcm","rate":24000}}}}}
  ]
}]
JSON
```

For CI, pass `--verify-speech traces.json` by itself or call `verifySpeechMigration(traces)` from the package. Results follow the input array order. A blocker takes precedence over incomplete evidence.

| Exit | Status | Meaning |
| --- | --- | --- |
| 0 | `verified` | Every supplied response completed on the expected WebSocket route with nonempty, aligned 24 kHz PCM16 data. |
| 1 | `blocked` | A retiring route, incompatible replacement, failed response, invalid audio or byte-count mismatch was detected. |
| 2 | `unverified` | Evidence was missing, mixed or outside this direct OpenAI profile. Invalid input also exits 2 with a generic error. |

Capture only small synthetic fixtures in a local test double. For HTTP, copy the method, URL and body model. For Realtime, use one array entry per response with the WebSocket URL and ordered server events. Include the audio deltas and final `response.done`, with the output format on `response.created` or `response.done`. Retain matching response IDs and any item, part and event IDs. Include errors and cancellation signals. Omit unrelated connection traffic, headers, prompts, transcripts and credentials. Unknown event types leave the result unverified.

If the app writes a file, supply `publishedPcmBytes` to check the number of **newly committed** PCM bytes. Exclude container headers. Use zero when a failure preserves an older file. Omit the field for a streaming consumer whose final output you cannot observe. A byte count alone cannot establish audio quality or content. The check reads the supplied JSON in memory, sends no network requests and never echoes raw traces. Check the actual player's behavior, voice, cancellation handling and spoken words separately.

## Run locally

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
node src/cli.ts --list-rules
node src/cli.ts /path/to/repo --format text
node src/cli.ts /path/to/repo --format sarif --fail-on critical
```

## Coverage updated on 2026-12-20

The default registry includes selected exact model IDs from [OpenAI](https://developers.openai.com/api/docs/deprecations) (including `dall-e-2`, `dall-e-3`, `gpt-image-1-mini` and `gpt-image-1.5`), [Anthropic](https://platform.claude.com/docs/en/about-claude/model-deprecations), and [Google Gemini](https://ai.google.dev/gemini-api/docs/deprecations) (including `text-embedding-004`), [Shopify Admin versions](https://shopify.dev/docs/api/usage/versioning) from 2025-04 to 2026-10 and the [GitHub REST version header](https://docs.github.com/en/rest/about-the-rest-api/api-versions). Each default finding carries the source URL and review date. Run `npx @veillelabs/sunsetscan --list-rules --format json` to inspect the exact identifiers and dates.

- The original routing for `gemini-2.5-flash` and `gemini-2.5-pro` ended on December 1, 2026. [Google automatically routes these IDs](https://ai.google.dev/gemini-api/docs/deprecations) to different models. The `expired` threshold applies to the original routing. Requests can still succeed. Check the replacement model, pricing and evaluation results. The rules exclude `gemini-2.5-flash-lite`.
- The registry runs offline. It covers the listed direct APIs. Cloud resellers, aliases and private deployments can use different schedules.
- The scanner compares UTC calendar dates. Shopify support ends at 15:00 UTC on its listed day and unsupported requests may move to a different version. The urgency label changes at the start of that day.
- `--as-of` changes the evaluation day while keeping the current rule snapshot. It does not reconstruct what was known in the past.
- Earlier illustrative Stripe, Twilio, Meta and broad Shopify patterns remain available with `--examples` or `EXAMPLE_RULES` in the library. Their dates are unverified. Keep this option out of release checks. Review a new baseline after upgrading from the original example rules.

## Scan limits

SunsetScan joins literal strings connected by `+` before matching models, paths and header values. For example, `"gemini-2.0-flash" + "-lite"` yields one match for `gemini-2.0-flash-lite`. Untagged template strings with literal string substitutions also resolve to a single value. For dynamic expressions, it scans the static pieces individually without running the code.

Directory scans cover `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs` and `.cjs`. They skip symlink entries and directories named `node_modules`, `.git`, `dist`, `build`, `coverage`, `.next`, `.nuxt`, `.svelte-kit`, `.turbo`, `out` and `.vercel`. Pass repeatable `--ignore <path>` flags (or `ignorePaths` in `ScanOptions`) to skip additional directories, files, or relative path prefixes. `model_id` checks also match provider-prefixed literals (`openai/gpt-4o`, `anthropic:claude-...`, `models/text-embedding-004`) and REST paths such as `models/text-embedding-004:embedContent` or `/v1beta/models/gemini-2.0-flash:generateContent`. Model path matching ignores query strings and fragments. `api_version` rules inspect object properties (including computed literal names and `as const` / `satisfies` assertions), unambiguous single-file `const` string aliases, `headers.set` / `headers.append` / `setHeader` calls (including literal bracket access), header pairs in `new Headers([...])` and `headers: [...]`, and bracket assignments (`headers["X-GitHub-Api-Version"] = "..."`). Suppress intentional exceptions (such as historical pricing tables) with real AST comments `// sunsetscan-ignore-next-line [rule-id ...] -- reason` or `// sunsetscan-ignore-line [rule-id ...] -- reason`. A directly supplied unsupported file, invalid UTF-8 or a TypeScript parser error stops the CLI with exit 2. A directory without supported files also stops the CLI. Syntax checks do not perform type checking.

Custom string rules include only the matched part of a literal or method chain in reports. Review existing baselines after upgrading because this changes some fingerprints. A broad regex can still include sensitive text. Keep reports private.

## Adopt incrementally in CI

Requires **Node >=20** for the installed `@veillelabs/sunsetscan` CLI and library (`>=24` when executing `.ts` source files directly in local development). Run from the same root and keep the same registry for each comparison. The default rules use a dated snapshot of provider notices. Recheck the linked notice and scope before relying on a deadline. A match indicates a candidate for review. Source literals alone cannot establish that a call runs in production.

```sh
# Create a new baseline file once, on a reviewed revision
node src/cli.ts ./src --registry-only team-rules.json --write-baseline sunset.json

# Compare on each change and on a schedule
node src/cli.ts ./src --registry-only team-rules.json --baseline sunset.json --fail-on critical
node src/cli.ts ./src --registry-only team-rules.json --baseline sunset.json --format sarif --fail-on none > results.sarif
# Refresh an existing baseline atomically after reviewed cleanup
node src/cli.ts ./src --registry-only team-rules.json --update-baseline sunset.json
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

Use `--registry` to append trusted rules or `--registry-only` to replace the defaults. Patterns execute as JavaScript regular expressions, so review them before use. Rule IDs must be unique. `--as-of YYYY-MM-DD` sets the evaluation day in UTC.

A baseline stores SHA-256 hashes of relative paths, rule IDs, deadlines and matched text together with counts and urgency. Blank lines and shifts within a file do not reopen issues. New occurrences, changed deadlines and higher urgency do. A rename counts as a removal and an addition. Review resolved counts before replacing a baseline with `--update-baseline` (which writes atomically via a temporary file); `--write-baseline` refuses to overwrite an existing file. SARIF 2.1.0 output includes deduplicated `tool.driver.rules` metadata (`shortDescription`, `helpUri`, `help.text`, and `properties.tags`) without leaking source literals. Keep full reports private because findings can include matched source literals.

JSON includes baseline counts for added, escalated, unchanged and resolved findings. Text, JSON, SARIF and exit thresholds operate on new and escalated findings. Critical includes the next 30 days, soon includes the next 90, and expired includes today. Exit 0 means no threshold hit, 1 means findings met the threshold, and 2 means invalid input or a failed scan. Writing a baseline returns 0 on success.

## Package

`npm pack` compiles ESM and type declarations. After installing the tarball locally, use `sunsetscan` (`sunset-scan`) or import `scanDirectory`, `createBaseline` and `compareBaseline` from `@veillelabs/sunsetscan`.

See [examples/github-actions-sarif.yml](examples/github-actions-sarif.yml) for a drop-in GitHub Actions SARIF workflow with Code Scanning upload.
