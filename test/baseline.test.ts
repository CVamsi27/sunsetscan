import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { computeUrgency, scanDirectory } from "../src/index.ts";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "sunset-ci-"));
  t.after(() => rmSync(root, { recursive: true }));
  const baseline = join(root, "baseline.json");
  const source = join(root, "client.ts");
  const registry = join(root, "rules.json");
  const scan = (...args: string[]) =>
    spawnSync(process.execPath, ["src/cli.ts", root, ...args], { encoding: "utf8" });
  const sample = 'const old = "gpt-4-0314";';
  writeFileSync(source, sample);
  return { root, baseline, source, registry, scan, sample };
}

test("CI ignores moved lines, counts new duplicates and reports resolved findings", (t) => {
  const { baseline, source, scan, sample } = fixture(t);
  assert.equal(scan("--write-baseline", baseline).status, 0);
  writeFileSync(source, "\n\n" + sample);
  const afterMove = scan("--baseline", baseline, "--format=json");
  assert.equal(afterMove.status, 0);
  assert.equal(JSON.parse(afterMove.stdout).baseline.unchanged, 1);
  writeFileSync(source, sample + '\nconst second = "gpt-4-0314";');
  const duplicate = scan("--baseline=" + baseline, "--format=json");
  assert.equal(duplicate.status, 1);
  const report = JSON.parse(duplicate.stdout);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].line, 2);
  assert.equal(report.countsByUrgency.expired, 1);
  assert.equal(report.baseline.added, 1);
  const sarif = scan("--baseline", baseline, "--format", "sarif", "--fail-on=none");
  assert.equal(JSON.parse(sarif.stdout).runs[0].results.length, 1);
  writeFileSync(source, "const n = 1");
  assert.equal(
    JSON.parse(scan("--baseline", baseline, "--format=json").stdout).baseline.resolved,
    1,
  );
});

test("baseline contains no raw source and reopens a known issue at a higher urgency", (t) => {
  const { root, source, baseline, registry, scan } = fixture(t);
  writeFileSync(source, 'fetch("https://example.invalid/v1?token=private-sample")');
  writeFileSync(
    registry,
    JSON.stringify([
      {
        id: "custom",
        provider: "example",
        kind: "string_pattern",
        values: ["example.invalid/v1"],
        sunsetDate: "2027-05-01",
        replacement: "v2",
        message: "switch",
      },
    ]),
  );
  const args = ["--registry", registry];
  assert.equal(scan(...args, "--as-of", "2027-01-01", "--write-baseline", baseline).status, 0);
  const saved = readFileSync(baseline, "utf8");
  assert.ok(!saved.includes(root) && !saved.includes("private-sample"));
  const check = scan(
    ...args,
    "--as-of",
    "2027-04-01",
    "--baseline",
    baseline,
    "--format=json",
    "--fail-on=critical",
  );
  assert.equal(check.status, 1);
  assert.equal(JSON.parse(check.stdout).baseline.escalated, 1);
  assert.equal(JSON.parse(check.stdout).findings[0].urgency, "critical");
  assert.equal(
    scan(...args, "--as-of", "2027-04-01", "--baseline", baseline, "--fail-on=expired").status,
    0,
  );
});

test("malformed baselines, conflicting options and existing output files fail safely", (t) => {
  const { source, baseline, scan, sample } = fixture(t);
  writeFileSync(baseline, '{"version":1,"entries":[{"key":"x","count":-1}]}');
  assert.equal(scan("--baseline", baseline).status, 2);
  assert.equal(scan("--write-baseline", source).status, 2);
  assert.equal(readFileSync(source, "utf8"), sample);
  assert.equal(scan("--write-baseline", source, "--baseline", baseline).status, 2);
  assert.equal(scan("--write-baseline", baseline + ".new").status, 0);
});

test("invalid dates, malformed rules and duplicate IDs are rejected before scanning", (t) => {
  const { registry, scan, root } = fixture(t);
  assert.throws(() => computeUrgency("2027-02-29", "2025-01-01"), /date/i);
  assert.throws(() => scanDirectory(root, { asOfDate: "no" }), /date/i);
  assert.equal(scan("--as-of=2025-13-10").status, 2);
  for (const rule of [
    {},
    { kind: "string_pattern", pattern: "[" },
    { kind: "model_id", values: [] },
    { kind: "model_id", values: ["X"], id: "openai-retired-models" },
  ]) {
    writeFileSync(
      registry,
      JSON.stringify([
        {
          id: "sample",
          provider: "example",
          sunsetDate: "2027-05-01",
          replacement: "v2",
          message: "switch",
          ...rule,
        },
      ]),
    );
    assert.equal(scan("--registry", registry).status, 2);
  }
});

test("a team registry can replace the bundled examples without silently disabling checks", (t) => {
  const { source, registry, scan, sample } = fixture(t);
  writeFileSync(source, sample + '\nconst model = "internal-v1";');
  writeFileSync(
    registry,
    JSON.stringify([
      {
        id: "our-model",
        kind: "model_id",
        provider: "team",
        values: ["internal-v1"],
        sunsetDate: "2028-02-29",
        replacement: "v2",
        message: "migrate",
      },
    ]),
  );
  const result = scan("--registry-only", registry, "--format", "json", "--fail-on", "none");
  assert.equal(result.status, 0);
  assert.deepEqual(
    JSON.parse(result.stdout).findings.map((f: { ruleId: string }) => f.ruleId),
    ["our-model"],
  );
  assert.equal(scan("--registry-only", registry, "--registry", registry).status, 2);
  writeFileSync(registry, "[]");
  assert.equal(scan("--registry-only", registry).status, 2);
});

test("--update-baseline creates and atomically overwrites baselines while staying exclusive with other baseline flags", (t) => {
  const { baseline, source, scan } = fixture(t);
  const target = baseline + ".managed";
  assert.equal(scan("--update-baseline", target).status, 0);
  writeFileSync(source, 'const first = "gpt-4-0314";\nconst second = "gpt-4o";');
  const updated = scan("--update-baseline", target);
  assert.equal(updated.status, 0);
  assert.match(updated.stdout, /Updated 2 finding\(s\)/);
  assert.equal(scan("--baseline", target, "--format=json").status, 0);
  assert.equal(scan("--update-baseline", target, "--baseline", target).status, 2);
  assert.equal(scan("--update-baseline", target, "--write-baseline", baseline).status, 2);
  assert.equal(scan("--write-baseline", target).status, 2);
});
