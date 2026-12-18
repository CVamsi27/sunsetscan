import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const fixture = 'const model: string = "gpt-4-0314";';
function scan(input: string | Buffer, ...args: string[]) {
  const run = spawnSync(process.execPath, ["src/cli.ts", "-", "--as-of", "2026-12-17", ...args], {
    input, encoding: "utf8", timeout: 15000,
  });
  assert.ifError(run.error);
  return run;
}

test("stdin uses normal thresholds, locations and reports", () => {
  const result = scan(fixture, "--format", "json");
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.filesScanned, 1);
  assert.equal(report.countsByUrgency.expired, 1);
  assert.equal(report.findings[0].filePath, "stdin.ts");
  const sarif = scan(fixture, "--format", "sarif", "--fail-on", "none");
  assert.equal(sarif.status, 0, sarif.stderr);
  const loc = JSON.parse(sarif.stdout).runs[0].results[0].locations[0];
  assert.equal(loc.physicalLocation.artifactLocation.uri, "stdin.ts");
  assert.equal(scan("// " + fixture).status, 0);
});

test("bad stdin fails without echoing the source or scanning cwd", () => {
  for (const input of [" \n", "const privateMarker =", Buffer.from([0xff]), "// privateMarker\0"]) {
    const result = scan(input);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /stdin\.ts/);
    assert.doesNotMatch(result.stderr, /privateMarker/);
    assert.equal(result.stdout, "");
  }
  assert.match(scan(fixture, ".").stderr, /one scan target/);
  assert.match(scan(fixture, "--ignore", "src").stderr, /--ignore/);
});

test("stdin has a stable filename for baseline comparison", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "sunset-stdin-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = resolve(directory, "baseline.json");
  assert.equal(scan(fixture, "--write-baseline", file).status, 0);
  assert.equal(scan(fixture, "--baseline", file).status, 0);
});
