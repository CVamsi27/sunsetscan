# Would a scan have caught the old Ask AI model?

[Supabase issue 51872](https://github.com/supabase/supabase/issues/51872) identified a pinned model in three TypeScript files. [The merged Ask AI update](https://github.com/supabase/supabase/pull/52736) changed one file and removed the other two. Here is a way to test the detector on those exact inputs before giving it a place in CI.

## Reproduce the check

Run this in a POSIX shell with Node 20+, npm and curl. It downloads four public source files from pinned commits, installs the published scanner in a temporary directory and treats the downloaded TypeScript as text. It runs no Supabase code and needs no model API key. The dates reflect the scanner's bundled rule snapshot evaluated on 18 December 2026.

```sh
(
  set -eu
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  cd "$work"
  mkdir -p before/sql after
  old=189adda99d1b56da55fc5a6ee3f849354aaea92a
  new=1f75a630c2cec8d7bf321781834c26479c1c4e8a
  raw=https://raw.githubusercontent.com/supabase/supabase
  for file in docs.ts sql/cron.ts sql/functions.ts; do
    curl -fsSL "$raw/$old/packages/ai-commands/src/$file" -o "before/$file"
  done
  curl -fsSL "$raw/$new/packages/ai-commands/src/docs.ts" -o after/docs.ts
  npm install --ignore-scripts --no-fund --no-audit @veillelabs/sunsetscan@0.2.0 typescript@5.9.3
  scan=./node_modules/.bin/sunsetscan
  "$scan" before --as-of 2026-12-18 --fail-on none
  "$scan" before --as-of 2026-12-18 --write-baseline baseline.json
  "$scan" after --as-of 2026-12-18 --baseline baseline.json
)
```

## Check the result

| Original location | Matches before | What changed |
| --- | ---: | --- |
| [docs.ts line 185](https://github.com/supabase/supabase/blob/189adda99d1b56da55fc5a6ee3f849354aaea92a/packages/ai-commands/src/docs.ts#L185) | 1 | The [updated file](https://github.com/supabase/supabase/blob/1f75a630c2cec8d7bf321781834c26479c1c4e8a/packages/ai-commands/src/docs.ts#L197) uses a different model. |
| [sql/cron.ts line 76](https://github.com/supabase/supabase/blob/189adda99d1b56da55fc5a6ee3f849354aaea92a/packages/ai-commands/src/sql/cron.ts#L76) | 1 | File removed. |
| [sql/functions.ts lines 108 and 168](https://github.com/supabase/supabase/blob/189adda99d1b56da55fc5a6ee3f849354aaea92a/packages/ai-commands/src/sql/functions.ts#L108) | 2 | File removed. |

Expect four matches for `gpt-4o-mini-2024-07-18`, then a baseline comparison with **0 new, 0 escalated, 0 unchanged and 4 resolved**. A resolved match means the original fingerprint disappeared. This narrow replay cannot establish repository-wide coverage, runtime compatibility or endorsement by Supabase.

## Try your own diff

Run `npx --yes @veillelabs/sunsetscan@0.2.0 ./src --fail-on none` on a trusted project. Check one match against the provider documentation and your deployment. For a recurring check, copy [the advisory workflow](github-actions-review.yml) into `.github/workflows/sunset-review.yml`. It builds an in-memory baseline from the PR base on each run.
