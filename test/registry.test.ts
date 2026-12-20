import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { scanSourceText, formatTextReport, formatSarifReport, PACKAGE_VERSION } from "../src/index.ts";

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

test("Google Gemini model deprecations match exact shutdown dates and SARIF exposes tool.driver.rules", () => {
  const code = 'const g=["gemini-1.5-pro-001", "gemini-1.5-flash-002", "gemini-2.0-flash", "gemini-2.5-flash-lite"];';
  const findings = scan(code);
  assert.deepEqual(
    findings.map((f) => [f.provider, f.matchedText, f.sunsetDate, f.urgency]),
    [
      ["google", "gemini-1.5-pro-001", "2025-05-24", "expired"],
      ["google", "gemini-1.5-flash-002", "2025-09-24", "expired"],
      ["google", "gemini-2.0-flash", "2026-06-01", "expired"],
    ],
  );
  assert.match(findings[0]?.referenceUrl ?? "", /ai\.google\.dev\/gemini-api\/docs\/deprecations/);

  const sarif = JSON.parse(
    formatSarifReport({
      findings: [...findings, findings[0]!],
      asOfDate: "2026-12-17",
      filesScanned: 1,
      rulesApplied: 3,
      rootDir: ".",
      countsByUrgency: { expired: 4, critical: 0, soon: 0, upcoming: 0 },
    }),
  ) as {
    runs: Array<{
      tool: {
        driver: {
          version: string;
          rules: Array<{
            id: string;
            shortDescription: { text: string };
            helpUri?: string;
            help: { text: string };
            properties: { tags: string[] };
          }>;
        };
      };
    }>;
  };
  const driver = sarif.runs[0]!.tool.driver;
  assert.equal(driver.version, PACKAGE_VERSION);
  assert.equal(driver.rules.length, 3);
  assert.ok(driver.rules[0]!.shortDescription.text.length > 0);
  assert.match(driver.rules[0]!.helpUri ?? "", /ai\.google\.dev\/gemini-api\/docs\/deprecations/);
  assert.ok(driver.rules[0]!.help.text.length > 0);
  assert.ok(driver.rules[0]!.properties.tags.includes("google"));
});

test("version checks resolve literal computed keys and bracketed header setters only", () => {
  const result = scan([
    'const h = { ["X-GitHub-Api-Version" as const]: "2022-11-28" };',
    'h["set"]("x-github-api-version", "2022-11-28");',
    'h[`append`]("X-GitHub-Api-Version", "2022-11-28");',
    'response["setHeader"]("X-GitHub-Api-Version", "2022-11-28");',
    'h[method]("X-GitHub-Api-Version", "2022-11-28");',
    'h["set"]("X-GitHub-Api-Version", "2026-03-10");',
    'const dynamic = { [header]: "2022-11-28" };',
  ].join("\n"));
  assert.deepEqual(result.map(f => f.line), [1, 2, 3, 4]);
});

test("Headers constructor and fetch header tuples preserve position without recording adjacent values", () => {
  const result = scan([
    'new Headers([["X-GitHub-Api-Version", "2022-11-28"], ["Other", "private-value"]]);',
    'fetch(url, {headers: [["x-github-api-version", "2022-11-28"]] as const});',
    'const other = [["X-GitHub-Api-Version", "2022-11-28"]];',
    'new Headers([[key, "2022-11-28"]]);',
    'new Headers([["X-GitHub-Api-Version", value]]);',
  ].join("\n"));
  assert.deepEqual(result.map(f => [f.line, f.column]), [[1, 14], [2, 23]]);
  assert.doesNotMatch(JSON.stringify(result), /private-value/);
});

test("the original Gemini routing expires while the IDs keep accepting API calls", () => {
  const result = scan('const ids = ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite", "gemini-3.8-flash"];');
  assert.deepEqual(result.map(f => [f.matchedText, f.sunsetDate]), [
    ["gemini-2.5-flash", "2026-12-01"], ["gemini-2.5-pro", "2026-12-01"],
  ]);
  assert.match(result[0]!.replacement, /gemini-3\.5-flash-lite/);
  assert.match(result[1]!.replacement, /gemini-3\.8-flash/);
  for (const item of result) {
    assert.match(item.message, /automatic.*rout/i);
    assert.doesNotMatch(item.message, /shutdown|retirement/i);
  }
});

test("exact historical IDs and audio snapshots use their own provider deadlines", () => {
  const expected = [
    ["claude-3-5-sonnet-20240620", "2025-10-28"],
    ["claude-3-5-sonnet-20241022", "2025-10-28"],
    ["gpt-4o-2024-05-13", "2026-10-23"],
    ["gpt-4-turbo", "2026-10-23"],
    ["gpt-4-0613-completions", "2026-10-23"],
    ["gpt-4-completions", "2026-10-23"],
    ["gpt-4.1-nano", "2026-10-23"],
    ["gpt-4o-realtime", "2027-01-20"],
    ["gpt-audio-mini-2025-12-15", "2027-01-20"],
    ["gpt-4o-mini-transcribe-2025-03-20", "2027-01-20"],
    ["gpt-4o-mini-transcribe-2025-12-15", "2027-02-26"],
    ["gpt-image-2", "2027-02-10"],
    ["gpt-5.4-nano-2026-03-17", "2027-04-01"],
    ["gpt-realtime-2", "2027-06-01"],
  ];
  const ids = [...expected.map(row => row[0]), "gpt-realtime-2.1", "gpt-4o-2024-05-130", "gpt-image-2.6-sunburst"];
  const hits = scan("const ids = " + JSON.stringify(ids));
  assert.deepEqual(hits.map(f => [f.matchedText, f.sunsetDate]), expected);
});

test("dall-e-2, dall-e-3 and text-embedding-004 use official retirement dates", () => {
  const hits = scan('const ids = ["dall-e-2", "dall-e-3", "text-embedding-004"];');
  assert.deepEqual(
    hits.map((f) => [f.provider, f.matchedText, f.sunsetDate, f.urgency]),
    [
      ["openai", "dall-e-2", "2026-05-12", "expired"],
      ["openai", "dall-e-3", "2026-05-12", "expired"],
      ["google", "text-embedding-004", "2026-01-14", "expired"],
    ],
  );
  assert.match(hits[0]!.referenceUrl ?? "", /developers\.openai\.com\/api\/docs\/deprecations/);
  assert.match(hits[2]!.referenceUrl ?? "", /ai\.google\.dev\/gemini-api\/docs\/deprecations/);
});

test("image model variants use their individual direct API retirement dates", () => {
  const hits = scan('const choices = ["gpt-image-1", "gpt-image-1-mini", "gpt-image-1.5", "gpt-image-1.5-2025-12-16", "gpt-image-1.5-preview"];');
  assert.deepEqual(hits.map(f => [f.matchedText, f.sunsetDate]), [
    ["gpt-image-1", "2026-10-23"],
    ["gpt-image-1-mini", "2026-12-01"],
    ["gpt-image-1.5", "2026-12-01"],
    ["gpt-image-1.5-2025-12-16", "2026-12-01"],
  ]);
});
