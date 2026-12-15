import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { scanSourceText, formatTextReport, formatSarifReport } from "../src/index.ts";

function scan(code: string) {
  return scanSourceText(code, "integration.ts", { asOfDate: "2026-12-15" });
}

test("default model checks use exact IDs and distinct published shutdown days", () => {
  const findings = scan(
    'const models=["gpt-4-0314", "text-davinci-003", "gpt-4o", "gpt-4o-not-a-model", "claude-3-sonnet-20240229", "claude-opus-4-5-20251101"];',
  );
  assert.deepEqual(
    findings.map((f) => [f.sunsetDate, f.urgency]),
    [
      ["2026-03-26", "expired"],
      ["2024-01-04", "expired"],
      ["2027-01-14", "critical"],
      ["2025-07-21", "expired"],
      ["2027-01-22", "soon"],
    ],
  );
});

test("sample deadlines are opt-in and header matching is case-insensitive", () => {
  const code =
    'const opts={apiVersion:"2022-11-15", "x-github-api-version":"2022-11-28", "X-GitHub-Api-Version":"2026-03-10"}';
  const results = scan(code);
  assert.deepEqual(
    results.map((f) => [f.provider, f.sunsetDate]),
    [["github", "2028-03-10"]],
  );
  assert.equal(scan('const twilio="api.au1.twilio.com"').length, 0);
  const list = spawnSync(process.execPath, ["src/cli.ts", "--list-rules", "--examples"], {
    encoding: "utf8",
  });
  assert.equal(list.status, 0);
  assert.match(list.stdout, /stripe-legacy/);
  assert.match(list.stderr, /example/i);
});

test("dated Shopify paths include a source in every report and omit unrelated URL data", () => {
  const code =
    'const urls = ["https://demo.myshopify.com/admin/api/2026-01/products.json?key=private-value","/admin/api/2026-10/graphql.json","/admin/api/2026-010/products.json"];';
  const findings = scan(code);
  assert.deepEqual(
    findings.map((f) => f.sunsetDate),
    ["2027-01-16", "2027-10-16"],
  );
  const report = {
    findings,
    asOfDate: "2026-12-15",
    filesScanned: 1,
    rulesApplied: 2,
    rootDir: ".",
    countsByUrgency: { expired: 0, critical: 0, soon: 1, upcoming: 1 },
  };
  for (const result of [
    formatTextReport(report),
    formatSarifReport(report),
    JSON.stringify(report),
  ]) {
    assert.match(result, /shopify.dev\/docs\/api\/usage\/versioning/);
    assert.doesNotMatch(result, /private-value/);
    assert.match(result, /2026-12-15/);
  }
});
