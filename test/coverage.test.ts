import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanDirectory, formatSarifReport, formatTextReport } from "../src/index.ts";
const fixture = () => mkdtempSync(join(tmpdir(), "scan-release-"));
test("CI rejects unsupported, syntax-invalid and malformed UTF-8 inputs without creating a clean baseline", (t) => {
  const dir = fixture();
  t.after(() => rmSync(dir, { recursive: true }));
  for (const [file, source] of [
    ["doc.md", "untested"],
    ["bad.ts", "const secret = ;"],
    ["binary.js", Buffer.from([0xff])],
  ] as const) {
    const path = join(dir, file);
    writeFileSync(path, source);
    const res = spawnSync(
      process.execPath,
      ["src/cli.ts", path, "--write-baseline", path + ".json"],
      { encoding: "utf8" },
    );
    assert.equal(res.status, 2, res.stdout);
    assert.equal(res.stdout, "");
    assert.doesNotMatch(res.stderr, /secret/);
    assert.match(res.stderr, /unsupported|parse|encoding|utf-8/i);
  }
});
test("module and commonjs TypeScript files are covered, special characters produce valid SARIF paths", (t) => {
  const dir = fixture();
  t.after(() => rmSync(dir, { recursive: true }));
  for (const name of ["a #1.mts", "b%.cts"])
    writeFileSync(join(dir, name), 'export const model="gpt-4o";');
  const report = scanDirectory(dir);
  assert.equal(report.filesScanned, 2);
  const results = JSON.parse(formatSarifReport(report)).runs[0].results;
  assert.equal(results[0].locations[0].physicalLocation.artifactLocation.uri, "a%20%231.mts");
  assert.equal(results[1].locations[0].physicalLocation.artifactLocation.uri, "b%25.cts");
});
test("reporting custom string matches omits surrounding source and query parameters", (t) => {
  const dir = fixture();
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(
    join(dir, "client.ts"),
    'const url="https://some.org/v1/path?token=private-value";',
  );
  const report = scanDirectory(dir, {
    extraRules: ["values", "regex"].map((id) => ({
      id,
      provider: "custom",
      kind: "string_pattern",
      sunsetDate: "2027-01-01",
      replacement: "v2",
      message: "move",
      ...(id === "values" ? { values: ["/v1/path"] } : { pattern: "/v1/path" }),
    })),
  });
  assert.equal(report.findings.length, 2);
  for (const text of [formatTextReport(report), formatSarifReport(report), JSON.stringify(report)])
    assert.doesNotMatch(text, /private-value/);
});

test("custom method patterns omit the unrelated caller from every report", (t) => {
  const dir = fixture();
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, "client.ts"), "privateTenant.api.legacy.send();");
  const report = scanDirectory(dir, {
    rulesOverride: [{
      id: "legacy-call",
      kind: "string_pattern",
      provider: "custom",
      pattern: "legacy\\.send",
      sunsetDate: "2027-02-01",
      message: "Old method",
      replacement: "use sendMessage",
    }],
  });
  assert.deepEqual(report.findings.map(f => f.matchedText), ["legacy.send"]);
  for (const text of [formatTextReport(report), formatSarifReport(report), JSON.stringify(report)]) {
    assert.doesNotMatch(text, /privateTenant/);
  }
});
