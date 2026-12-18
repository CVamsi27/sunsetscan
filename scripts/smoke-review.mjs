import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Exercise the code developers copy, using the package installed by smoke-package.
export function verifyReview(dir) {
  const example = "examples/github-actions-review.yml";
  assert.ok(existsSync(example), "Missing report-only workflow");
  const workflow = readFileSync(example, "utf8");
  assert.match(workflow, /contents: read/);
  assert.doesNotMatch(workflow, /: write|pull_request_target/);
  const code = workflow.match(/node --input-type=module <<'NODE'\n([\s\S]*?)\n +NODE\n/)?.[1];
  assert.ok(code, "Missing review script");
  const workspace = join(dir, "workspace");
  const base = join(workspace, "base");
  const candidate = join(workspace, "candidate");
  mkdirSync(base, { recursive: true });
  mkdirSync(candidate, { recursive: true });
  const summary = join(dir, "summary.md");

  function review(event = "pull_request", status = 0) {
    writeFileSync(summary, "");
    const result = spawnSync(process.execPath, ["--input-type=module"], {
      cwd: dir, input: code, encoding: "utf8", timeout: 20000,
      env: {
        ...process.env, GITHUB_WORKSPACE: workspace,
        GITHUB_EVENT_NAME: event, GITHUB_STEP_SUMMARY: summary,
      },
    });
    assert.equal(result.status, status, result.stderr);
    const markdown = readFileSync(summary, "utf8");
    assert.doesNotMatch(markdown + result.stdout + result.stderr, /privateMarker|gpt-4-0314/);
    return markdown;
  }

  const old = 'const old = "gpt-4-0314";';
  const added = 'const privateMarker = "gemini-2.0-flash";';
  const file = join(candidate, "client.ts");
  writeFileSync(join(base, "client.ts"), old);
  writeFileSync(file, "\n" + old);
  assert.match(review(), /0 new.*1 unchanged/);
  assert.match(review("workflow_dispatch"), /1 finding in the full scan/);
  writeFileSync(file, old + "\n" + added);
  const diff = review();
  assert.match(diff, /1 new.*1 unchanged/);
  assert.match(diff, /client\.ts:2/);
  assert.doesNotMatch(diff, /client\.ts:1/);
  const full = review("workflow_dispatch");
  assert.match(full, /2 findings/);
  assert.match(full, /client\.ts:1/);
  writeFileSync(file, Array.from({ length: 21 }, (_, i) => "const m" + i + ' = "gpt-4-0314";').join("\n"));
  const capped = review("workflow_dispatch");
  assert.equal(capped.match(/client\.ts:/g)?.length, 20);
  assert.match(capped, /first 20/);
  writeFileSync(file, "// resolved");
  assert.match(review(), /1 resolved/);
  writeFileSync(join(candidate, "name\n![image](url).ts"), added);
  assert.doesNotMatch(review(), /!\[image\]/);
  writeFileSync(file, "const privateMarker =");
  assert.match(review("pull_request", 2), /incomplete/i);
}
