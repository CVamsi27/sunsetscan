# SunsetScan

[![npm version](https://img.shields.io/npm/v/@veillelabs/sunsetscan)](https://www.npmjs.com/package/@veillelabs/sunsetscan)
[![npm downloads](https://img.shields.io/npm/dm/@veillelabs/sunsetscan)](https://www.npmjs.com/package/@veillelabs/sunsetscan)
[![Verify release](https://github.com/CVamsi27/sunsetscan/actions/workflows/verify.yml/badge.svg)](https://github.com/CVamsi27/sunsetscan/actions/workflows/verify.yml)
![Node >=20](https://img.shields.io/badge/node-%3E%3D20-brightgreen)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

Find model IDs, API versions, endpoints and SDK options that may need migration. SunsetScan checks JavaScript and TypeScript locally against a dated set of rules. JSON scanning is opt-in.

## Check your own code

From a trusted project with Node 20 or newer, replace `./src` with one file or directory you care about. This downloads the CLI through npm. It needs no config, project install or model API key.

```sh
npx --yes --ignore-scripts @veillelabs/sunsetscan@0.5.0 ./src --fail-on none
```

Read the file, line and provider link for each match. With `--fail-on none`, even a match exits 0. Exit 2 means the scan was incomplete or invalid. If no files were scanned, check the path and file types. Use `--list-rules` in place of the path and flags to see what is covered. Verify the provider, deployment and replacement separately. A clean scan cannot establish runtime compatibility.

## Run again on the next model or API change

In an npm project, install once and add this entry to the existing `scripts` object in `package.json`. Use the same path you scanned above.

```sh
npm install --save-dev --save-exact --ignore-scripts @veillelabs/sunsetscan@0.5.0
```

```json
"check:sunsets": "sunsetscan ./src --fail-on none"
```

Run `npm run check:sunsets` on the next change. To review only new or more urgent matches, [save a baseline](#adopt-incrementally-in-ci) on the reviewed revision first.

If you came from an issue, a reply there with the version, change and what the scan caught or missed helps us improve the rules. Omit private paths, source and logs.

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
printf '%s\n' 'const model = "gpt-4-0314";' | npx --yes @veillelabs/sunsetscan@0.5.0 - --as-of 2026-12-17 --fail-on critical
```

Expect `[EXPIRED] stdin.ts:1:` and exit 1. The CLI reads the entire stream as UTF-8 TypeScript (including plain JavaScript) and uses `stdin.ts` in reports and baselines. For an unsaved editor buffer, pipe the contents to `npx --yes @veillelabs/sunsetscan@0.5.0 - --stdin-filename src/Panel.tsx --format sarif`. The relative name selects the parser and labels reports and baselines. The scanner never opens that path. Empty, malformed or NUL-containing input exits 2. Directory ignores do not apply to a pipe.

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
- uses: CVamsi27/sunsetscan@v0.5.0
  with:
    path: .
    fail-on: critical
    upload-sarif: "true"
```

## Production

Follow [the release checklist](RELEASE.md) for deployment, verification and rollback. Run `npm ci --ignore-scripts` and `npm run verify` in a clean checkout.

## Verify an OpenAI speech migration offline

Use the separate trace check before shipping a speech migration. A source scan can stop finding a retiring ID after a rename while the application still calls the old endpoint. [OpenAI's speech guide](https://developers.openai.com/api/docs/guides/text-to-speech) lists January 6, 2027 for the old models. Its recommended replacement, `gpt-realtime-2.1-mini`, uses Realtime.

With Node 20 or later, try a model-only edit. The command prints a JSON report with `wrong-endpoint` and exits 1.

```sh
echo '[{"method":"POST","url":"https://api.openai.com/v1/audio/speech","model":"gpt-realtime-2.1-mini"}]' \
  | npx --yes @veillelabs/sunsetscan@0.5.0 --verify-speech -
```

The next fixture uses one response with two synthetic PCM16 samples. It exits 0. Change `completed` to `cancelled` and the check flags a partial output.

```sh
npx --yes @veillelabs/sunsetscan@0.5.0 --verify-speech - <<'JSON'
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

### Check JSON model configuration

Scan a specific agent manifest or a folder of configurations before changing a model default.

```sh
npx --yes @veillelabs/sunsetscan@0.5.0 config/agent.json --include-json --fail-on critical
npx --yes @veillelabs/sunsetscan@0.5.0 config --include-json --ignore fixtures --format sarif
```

Filesystem scans keep the existing extensions unless you pass `--include-json` or `{ includeJson: true }` to `scanDirectory`. The flag adds strict JSON files alongside the usual source files. Scope the target to avoid scanning unrelated locks, generated reports or rule registries. Invalid JSON stops the CLI with exit 2. These flags require a filesystem target.

For settings such as .NET `appsettings.json`, use `--include-jsonc` or `{ includeJsonc: true }`. This includes both `.json` and `.jsonc` and allows line comments, block comments and trailing commas in either extension. It takes precedence over `--include-json`. Comments are excluded from literal matches. Unquoted keys, empty array slots and unterminated comments are rejected.

JSON string values in nested objects and arrays are checked. Object keys alone do not trigger model matches. Property names still guide API version rules. A literal may describe an example or an alias. Confirm the provider and request path before changing a live route.

#### Review selected models separately from choices

A menu can repeat the same ID in its choices and its saved value. Try this with Node 20 or later.

```sh
printf '%s\n' '{"model":{"options":[{"name":"gpt-4-0314"}],"value":[{"name":"gpt-4-0314"}]}}' > menu.json
npx --yes @veillelabs/sunsetscan@0.5.0 menu.json --include-json --advisory-model-options --format json
```

Both matches appear. The first is advisory. The second still exits 1 at the default threshold. Replace only the saved value with a supported ID and the remaining choice stays visible while the command exits 0.

The JSON field `modelContext` describes the structure around a matched model ID. Text output and SARIF results carry the same hint. It cannot tell whether a file is deployed or whether a request ran.

| Context | Example |
| --- | --- |
| `setting` | Direct model fields such as `model`, `model_id` and `ChatModelId`, a model field's `default` or `value`, or an option explicitly marked `selected: true` or `default: true` |
| `option` | A string in an `enum` array, or a direct choice under a model field's `options` or `choices` array. This includes exact repeats of its name in the same option's `metadata.reasoning_models` array. |
| `list` | A name or ID in `models` or `llm`. A list can also control routing. |
| `record` | A value under `observations`, `response_metadata`, `frames` or `recordings` |
| `unknown` | Other locations, including unrecognized fallback shapes |

All contexts count toward the exit threshold by default. With `--advisory-model-options` (library option `advisoryModelOptions: true`), only `option` findings get `advisory: true`. They retain their urgency and count, appear as SARIF notes and are skipped by `exceedsFailThreshold`. Use this only after checking how your application interprets choices. Some systems can execute the first available option. Lists, records, unknowns, other rule kinds and JS/TS scans retain their usual thresholds.

Baselines include the context of JSON model matches. Moving the same ID from a choice to a setting now surfaces a new finding even if the total stays constant. Moving it between two settings with the same context can still be invisible. Review and refresh pre-context JSON baselines once. Existing JS/TS keys are unchanged.

For example, the [OpenAI speech migration guide](https://developers.openai.com/api/docs/guides/text-to-speech) requires a switch from the Speech endpoint to the Realtime API. The January 6 rule flags this constraint. Check voice support and output encoding before passing the new audio to an existing player or storage bucket.

Directory scans cover `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs` and `.cjs`. They skip symlink entries and directories named `node_modules`, `.git`, `dist`, `build`, `coverage`, `.next`, `.nuxt`, `.svelte-kit`, `.turbo`, `out` and `.vercel`. Pass repeatable `--ignore <path>` flags (or `ignorePaths` in `ScanOptions`) to skip additional directories, files, or relative path prefixes. `model_id` checks also match provider-prefixed literals (`openai/gpt-4o`, `anthropic:claude-...`, `models/text-embedding-004`) and REST paths such as `models/text-embedding-004:embedContent` or `/v1beta/models/gemini-2.0-flash:generateContent`. Model path matching ignores query strings and fragments. `api_version` rules inspect object properties (including computed literal names and `as const` / `satisfies` assertions), unambiguous single-file `const` string aliases, `headers.set` / `headers.append` / `setHeader` calls (including literal bracket access), header pairs in `new Headers([...])` and `headers: [...]`, and bracket assignments (`headers["X-GitHub-Api-Version"] = "..."`). Suppress intentional exceptions (such as historical pricing tables) with real AST comments `// sunsetscan-ignore-next-line [rule-id ...] -- reason` or `// sunsetscan-ignore-line [rule-id ...] -- reason`. A directly supplied unsupported file, invalid UTF-8 or a TypeScript parser error stops the CLI with exit 2. A directory without supported files also stops the CLI. Syntax checks do not perform type checking.

Custom string rules include only the matched part of a literal or method chain in reports. Review existing baselines after upgrading because this changes some fingerprints. A broad regex can still include sensitive text. Keep reports private.

## Adopt incrementally in CI

Requires **Node >=20** for the installed `@veillelabs/sunsetscan` CLI and library (`>=24` when executing `.ts` source files directly in local development). Run from the same root and keep the same registry for each comparison. The default rules use a dated snapshot of provider notices. Recheck the linked notice and scope before relying on a deadline. A match indicates a candidate for review. Source literals alone cannot establish that a call runs in production.

```sh
# Create a new baseline file once, on a reviewed revision
npx --yes --ignore-scripts @veillelabs/sunsetscan@0.5.0 ./src --write-baseline sunset.json

# Compare on each change and on a schedule
npx --yes --ignore-scripts @veillelabs/sunsetscan@0.5.0 ./src --baseline sunset.json --fail-on critical
npx --yes --ignore-scripts @veillelabs/sunsetscan@0.5.0 ./src --baseline sunset.json --format sarif --fail-on none > results.sarif
# Refresh an existing baseline atomically after reviewed cleanup
npx --yes --ignore-scripts @veillelabs/sunsetscan@0.5.0 ./src --update-baseline sunset.json
```

For an internal migration, you can add `--registry-only team-rules.json` to **each** command above before creating a baseline. For example, save this as `team-rules.json`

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

A baseline stores SHA-256 hashes of relative paths, rule IDs, deadlines, matched text and any JSON model context together with counts and urgency. Blank lines and shifts within a file do not reopen issues. New occurrences, changed deadlines and higher urgency do. A rename counts as a removal and an addition. Review resolved counts before replacing a baseline with `--update-baseline` (which writes atomically via a temporary file); `--write-baseline` refuses to overwrite an existing file. SARIF 2.1.0 output includes deduplicated `tool.driver.rules` metadata (`shortDescription`, `helpUri`, `help.text`, and `properties.tags`) without leaking source literals. Keep full reports private because findings can include matched source literals.

JSON includes baseline counts for added, escalated, unchanged and resolved findings. Text, JSON, SARIF and exit thresholds operate on new and escalated findings. Critical includes the next 30 days, soon includes the next 90, and expired includes today. Exit 0 means no threshold hit, 1 means findings met the threshold, and 2 means invalid input or a failed scan. Writing a baseline returns 0 on success.

## Package

`npm pack` compiles ESM and type declarations. After installing the tarball locally, use `sunsetscan` (`sunset-scan`) or import `scanDirectory`, `createBaseline` and `compareBaseline` from `@veillelabs/sunsetscan`.

See [examples/github-actions-sarif.yml](examples/github-actions-sarif.yml) for a drop-in GitHub Actions SARIF workflow with Code Scanning upload.
