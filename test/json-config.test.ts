import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scanDirectory, scanSourceText } from "../src/index.ts";

const config = `{
  "gpt-4-0314": false,
  "agents": [{"model": "gpt-4-0314"}],
  "fallbacks": ["openai/gpt-4-0314"]
}`;

test("JSON configuration scans locate nested model values and ignore object keys", () => {
  const results = scanSourceText(config, "agents.json");
  assert.deepEqual(results.map(r => [r.line, r.column, r.matchedText]), [
    [3, 24, "gpt-4-0314"], [4, 17, "gpt-4-0314"],
  ]);
});

test("invalid JSON fails without disclosing file contents", () => {
  for (const input of ['{"key":"private",}', '{"key":"private" // note\n}', '', 'unquoted']) {
    assert.throws(() => scanSourceText(input, "agent.json"), /^Error: Cannot parse agent\.json$/);
  }
});

test("recursive JSON discovery requires opt-in and respects exclusions", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sunset-json-"));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, "config.json"), config);
  writeFileSync(join(dir, "other.json"), 'invalid');
  writeFileSync(join(dir, "code.ts"), 'const example = "safe"');
  assert.equal(scanDirectory(dir).filesScanned, 1);
  const options = { includeJson: true, ignorePaths: ["other.json"] };
  const report = scanDirectory(dir, options);
  assert.equal(report.filesScanned, 2);
  assert.equal(report.findings.length, 2);
  assert.equal(scanDirectory(dir, { ignorePaths: options.ignorePaths }).filesScanned, 1);
});

test("CI can baseline an agent configuration and detect a new fallback", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sunset-config-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, "agent.json");
  const baseline = join(dir, "baseline.json");
  const run = (...args: string[]) => spawnSync(process.execPath,
    ["src/cli.ts", file, "--include-json", "--format=json", ...args], { encoding: "utf8" });
  writeFileSync(file, '{"model":"gpt-4-0314"}');
  assert.equal(run("--write-baseline", baseline).status, 0);
  writeFileSync(file, config);
  const res = run("--baseline", baseline);
  assert.equal(res.status, 1);
  assert.equal(JSON.parse(res.stdout).baseline.added, 1);
  writeFileSync(file, '{"secret":"private",}');
  const bad = run();
  assert.equal(bad.status, 2);
  assert.doesNotMatch(bad.stderr, /private/);
});

test("direct speech retirements warn against an incompatible model-only edit", () => {
  const hits = scanSourceText('{"model":"tts-1","alternatives":["tts-1-hd","gpt-4o-mini-tts"]}', "tts.json");
  assert.equal(hits.length, 3);
  for (const hit of hits) {
    assert.match(hit.replacement, /Realtime API/);
    assert.match(hit.replacement, /\/v1\/audio\/speech/);
    assert.match(hit.replacement, /voice/);
    assert.match(hit.referenceUrl!, /guides\/text-to-speech/);
  }
});

test("API version rules check JSON properties even when keys are ignored as models", () => {
  const hits = scanSourceText('{"headers":{"X-GitHub-Api-Version":"2022-11-28"}}', "agent.json");
  assert.deepEqual(hits.map(r => [r.provider, r.kind]), [["github", "api_version"]]);
});

test("commented settings keep positions and ignore commented model options", () => {
  const code = `{
    // "disabled": "gpt-4-0314",
    "url": "https://example.invalid/feeds/*literal*/",
    "nested": /* old "gpt-4-0314" */ {
      "model": "tts-1" // "tts-1-hd"
    }
  }`;
  const hits = scanSourceText(code, "appsettings.json", { includeJsonc: true });
  assert.deepEqual(hits.map(r => [r.line, r.column, r.matchedText]), [[5, 16, "tts-1"]]);
});

test("comment support never repairs broken JSON or exposes its contents", () => {
  for (const input of ['{} /* private', '{"x": 1/*private*/2}', '{"x":"private",,}', '{"private": }', '[,]', '{,}', '[1,,]']) {
    assert.throws(() => scanSourceText(input, "agent.jsonc", { includeJsonc: true }),
      /^Error: Cannot parse agent\.jsonc$/);
  }
});

test("CLI keeps JSON strict unless explicitly scanning commented JSON", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sunset-jsonc-"));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, "agent.jsonc"), '{/*old*/"id":"tts-1"}');
  writeFileSync(join(dir, "appsettings.json"), '{"id":"tts-1-hd" // note\n}');
  const run = (arg: string) => spawnSync(process.execPath,
    ["src/cli.ts", dir, arg, "--format=json", "--fail-on=none"], { encoding: "utf8" });
  assert.equal(run("--include-json").status, 2);
  const res = run("--include-jsonc");
  assert.equal(res.status, 0);
  const report = JSON.parse(res.stdout);
  assert.equal(report.filesScanned, 2);
  assert.deepEqual(report.findings.map((r: { matchedText: string }) => r.matchedText), ["tts-1", "tts-1-hd"]);
});

test("commented configs support trailing commas without changing quoted punctuation", () => {
  const input = `{
    "literal": "not JSON ,} or ,]",
    "fallback": ["gpt-4-0314", /* retain first */ ],
    "other": {"model": "tts-1",}, // last entry
  }`;
  assert.throws(() => scanSourceText(input, "config.json"), /Cannot parse/);
  const matches = scanSourceText(input, "config.json", { includeJsonc: true });
  assert.deepEqual(matches.map(r => [r.line, r.matchedText]), [[3, "gpt-4-0314"], [4, "tts-1"]]);
});
