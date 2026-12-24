import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  formatSarifReport,
  EXAMPLE_RULES,
  PACKAGE_VERSION,
  scanDirectory,
  scanSourceText,
} from "../src/index.ts";

test("scanSourceText detects deprecated Stripe, OpenAI, Anthropic, Meta, Shopify, and Twilio calls with exact lines", () => {
  const code = [
    'import Stripe from "stripe";',
    'export const stripe = new Stripe("sk_test_x", { apiVersion: "2022-11-15" });',
    'const ch = await stripe.charges.create({ amount: 1000, currency: "usd", source: "tok_visa" });',
    'const model = "gpt-4-0314";',
    'const claude = "claude-3-sonnet-20240229";',
    'const waUrl = `https://graph.facebook.com/v18.0/${phoneId}/messages`;',
    'const shopUrl = "https://store.myshopify.com/admin/api/2023-10/products.json";',
    'const twUrl = "https://api.au1.twilio.com/2010-04-01/Accounts/AC/Messages.json";',
  ].join("\n");

  const findings = scanSourceText(code, "src/billing.ts", {
    extraRules: [...EXAMPLE_RULES],
    asOfDate: "2026-04-01",
  });

  const byRule = new Map(findings.map((f) => [f.ruleId, f]));
  assert.equal(byRule.get("stripe-legacy-api-version")?.line, 2);
  assert.equal(byRule.get("stripe-legacy-api-version")?.urgency, "expired");
  assert.equal(byRule.get("stripe-charges-source-arg")?.line, 3);
  assert.equal(byRule.get("openai-retired-models")?.line, 4);
  assert.equal(byRule.get("anthropic-retired-models")?.line, 5);
  assert.equal(byRule.get("meta-graph-legacy-versions")?.line, 6);
  assert.equal(byRule.get("shopify-legacy-rest-admin")?.line, 7);
  assert.equal(byRule.get("twilio-legacy-regional-domains")?.line, 8);
});

test("scanSourceText ignores identical deprecated identifiers inside comments", () => {
  const commentedCode = [
    '// Deprecated example: new Stripe("k", { apiVersion: "2022-11-15" });',
    "/* Do not use gpt-4-0314 or claude-2 or graph.facebook.com/v18.0 or api.au1.twilio.com */",
    'const okModel = "local-demo";',
  ].join("\n");

  const findings = scanSourceText(commentedCode, "src/clean.ts", {
    asOfDate: "2026-04-01",
  });
  assert.equal(findings.length, 0);
});

test("CLI supports custom --registry, JSON/SARIF output, and --fail-on exit codes", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sunsetscan-test-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const sampleDir = path.join(tmpDir, "repo");
  fs.mkdirSync(path.join(sampleDir, "src"), { recursive: true });
  fs.writeFileSync(
    path.join(sampleDir, "src", "client.ts"),
    'export const legacyEndpoint = "https://legacy-internal.example.com/v1/old";\nexport const oldAi = "text-davinci-003";\n',
  );

  const registryFile = path.join(tmpDir, "custom-rules.json");
  fs.writeFileSync(
    registryFile,
    JSON.stringify([
      {
        id: "internal-v1-old",
        provider: "internal",
        kind: "string_pattern",
        values: ["legacy-internal.example.com/v1/old"],
        sunsetDate: "2027-01-01",
        replacement: "Use /v2/new",
        message: "Internal v1 endpoint retiring",
      },
    ]),
  );

  const report = scanDirectory(sampleDir, {
    asOfDate: "2026-04-01",
    extraRules: JSON.parse(fs.readFileSync(registryFile, "utf8")),
  });
  assert.equal(report.findings.length, 2);

  const sarif = JSON.parse(formatSarifReport(report)) as {
    version: string;
    runs: Array<{
      tool: { driver: { version: string; rules: Array<{ id: string; helpUri?: string }> } };
      results: Array<{ ruleId: string }>;
    }>;
  };
  assert.equal(sarif.version, "2.1.0");
  assert.equal(sarif.runs[0]?.tool.driver.version, PACKAGE_VERSION);
  assert.deepEqual(
    sarif.runs[0]?.tool.driver.rules.map((r) => r.id),
    ["internal-v1-old", "openai-models-2024-01-04"],
  );
  assert.equal(sarif.runs[0]?.results.length, 2);

  const cliPath = path.resolve(import.meta.dirname, "../src/cli.ts");

  const sarifOut = execFileSync(
    cliPath,
    [
      sampleDir,
      "--format",
      "sarif",
      "--registry",
      registryFile,
      "--as-of",
      "2026-04-01",
      "--fail-on",
      "none",
    ],
    { encoding: "utf8" },
  );
  const parsedSarif = JSON.parse(sarifOut) as { version: string };
  assert.equal(parsedSarif.version, "2.1.0");

  let exitedNonZero = false;
  try {
    execFileSync(
      cliPath,
      [sampleDir, "--format", "json", "--as-of", "2026-04-01", "--fail-on", "expired"],
      { encoding: "utf8" },
    );
  } catch (err) {
    exitedNonZero = true;
    const status = (err as { status?: number }).status;
    assert.equal(status, 1);
  }
  assert.equal(exitedNonZero, true);

  const versionOut = execFileSync(cliPath, ["--version"], { encoding: "utf8" });
  assert.equal(versionOut.trim(), "sunsetscan " + PACKAGE_VERSION);
});

test("scanSourceText matches multiple string_pattern values and api_version with type assertions, header setters, and bracket writes", () => {
  const code = [
    'const ghObj = { "X-GitHub-Api-Version": "2022-11-28" as const };',
    'const ghParen = { "X-GitHub-Api-Version": ("2022-11-28") };',
    'const headers = new Headers();',
    'headers.set("X-GitHub-Api-Version", "2022-11-28" as const);',
    'req.setHeader("x-github-api-version", "2022-11-28");',
    'headers["X-GitHub-Api-Version"] = "2022-11-28";',
    'const multi = "alpha-v1 and beta-v1 in one string";',
  ].join("\n");

  const findings = scanSourceText(code, "src/headers.ts", {
    asOfDate: "2026-12-17",
    extraRules: [
      {
        id: "multi-val-rule",
        provider: "internal",
        kind: "string_pattern",
        values: ["alpha-v1", "beta-v1"],
        sunsetDate: "2027-03-01",
        replacement: "Migrate to v2",
        message: "Multiple deprecated paths",
      },
    ],
  });

  const ghLines = findings.filter((f) => f.ruleId === "github-rest-2022-11-28").map((f) => f.line);
  assert.deepEqual(ghLines, [1, 2, 4, 5, 6]);
  const multiMatches = findings
    .filter((f) => f.ruleId === "multi-val-rule")
    .map((f) => f.matchedText);
  assert.deepEqual(multiMatches, ["alpha-v1", "beta-v1"]);
});

test("scanDirectory and CLI skip expanded default dirs and repeatable --ignore paths", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sunsetscan-ignore-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
  fs.mkdirSync(path.join(tmpDir, ".turbo"), { recursive: true });
  fs.mkdirSync(path.join(tmpDir, ".svelte-kit"), { recursive: true });
  fs.mkdirSync(path.join(tmpDir, "test", "fixtures"), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, "src", "app.ts"), 'export const m = "gpt-4o";\n');
  fs.writeFileSync(path.join(tmpDir, "src", "skip-me.ts"), 'export const m = "gpt-4-0314";\n');
  fs.writeFileSync(path.join(tmpDir, ".turbo", "gen.ts"), 'export const m = "gpt-4-0314";\n');
  fs.writeFileSync(path.join(tmpDir, ".svelte-kit", "types.ts"), 'export const m = "gpt-4-0314";\n');
  fs.writeFileSync(path.join(tmpDir, "test", "fixtures", "bad.ts"), 'export const m = "gemini-1.5-pro-001";\n');

  const report = scanDirectory(tmpDir, {
    asOfDate: "2026-12-17",
    ignorePaths: ["./test/fixtures/", "src/skip-me.ts"],
  });
  assert.equal(report.filesScanned, 1);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0]?.filePath, path.join("src", "app.ts"));

  const cliPath = path.resolve(import.meta.dirname, "../src/cli.ts");
  const cliOut = execFileSync(
    cliPath,
    [tmpDir, "--ignore", "test/fixtures", "--ignore=src/skip-me.ts", "--format=json", "--fail-on=none", "--as-of=2026-12-17"],
    { encoding: "utf8" },
  );
  const parsed = JSON.parse(cliOut) as { filesScanned: number; findings: Array<{ filePath: string }> };
  assert.equal(parsed.filesScanned, 1);
  assert.equal(parsed.findings.length, 1);
});

test("scanSourceText detects URL-embedded and provider-prefixed model IDs without leaking URL secrets", () => {
  const code = [
    'const rest = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=private-value";',
    'const tpl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`;',
    'const embed = "models/text-embedding-004";',
    'const oai = "openai/gpt-4o";',
    'const ant = "anthropic:claude-sonnet-4-5-20250929";',
    'const goo = "google/gemini-2.0-flash";',
    'const safe1 = "gpt-4o-not-a-model";',
    'const safe2 = "See gpt-4o docs";',
    'const safe3 = "/models/gpt-4o-not-a-model:run";',
  ].join("\n");

  const findings = scanSourceText(code, "src/models.ts", { asOfDate: "2026-12-20" });
  assert.deepEqual(
    findings.map((f) => [f.line, f.matchedText]),
    [
      [1, "gemini-2.0-flash"],
      [2, "gemini-2.0-flash"],
      [3, "text-embedding-004"],
      [4, "gpt-4o"],
      [5, "claude-sonnet-4-5-20250929"],
      [6, "gemini-2.0-flash"],
    ],
  );
  assert.doesNotMatch(JSON.stringify(findings), /private-value/);
});

test("scanSourceText resolves unambiguous single-file const string aliases for api_version", () => {
  const code = [
    'const HDR = "X-GitHub-Api-Version";',
    'const VER = "2022-11-28";',
    'let mutableVer = "2022-11-28";',
    'const shadowed = "2022-11-28";',
    'function f(shadowed: string) { return { "X-GitHub-Api-Version": shadowed }; }',
    'const obj = { [HDR]: VER };',
    'headers.set(HDR, VER);',
    'new Headers([[HDR, VER]]);',
    'headers[HDR] = VER;',
    'headers.set(HDR, mutableVer);',
    'headers.set(HDR, shadowed);',
  ].join("\n");

  const findings = scanSourceText(code, "src/const-headers.ts", { asOfDate: "2026-12-20" });
  assert.deepEqual(findings.map((f) => f.line), [6, 7, 8, 9]);
});

test("inline comment suppressions obey real AST comments and optional rule IDs", () => {
  const code = [
    "// sunsetscan-ignore-next-line",
    'const ignoredAll = "gpt-4-0314";',
    "// sunsetscan-ignore-next-line google-models-2026-06-01 -- pricing table",
    'const mixed = ["gemini-2.0-flash", "gpt-4-0314"];',
    'const trailing = "gpt-4-0314"; // sunsetscan-ignore-line',
    'const decoy = "// sunsetscan-ignore-next-line";',
    'const stillFlagged = "gpt-4-0314";',
  ].join("\n");

  const findings = scanSourceText(code, "src/suppressions.ts", { asOfDate: "2026-12-20" });
  assert.deepEqual(
    findings.map((f) => [f.line, f.matchedText]),
    [
      [4, "gpt-4-0314"],
      [7, "gpt-4-0314"],
    ],
  );
});

test("ignore-line suppresses findings after list commas on the same line", () => {
  const code = [
    "const table = [",
    '  "gpt-4-0314", // sunsetscan-ignore-line',
    '  "gpt-4-0314",',
    "];",
    "const options = {",
    '  oldModel: "gpt-4-0314", // sunsetscan-ignore-line',
    '  currentModel: "local-demo",',
    "};",
    "configure(",
    '  "gpt-4-0314", "gemini-2.0-flash", // sunsetscan-ignore-line openai-retired-models -- local demo',
    ");",
  ].join("\n");

  const findings = scanSourceText(code, "src/comma-suppressions.ts", { asOfDate: "2026-12-20" });
  assert.deepEqual(findings.map((f) => [f.line, f.matchedText]), [
    [3, "gpt-4-0314"],
    [10, "gemini-2.0-flash"],
  ]);
});

test("relative model endpoints retain the ID before an operation or query", () => {
  const code = [
    'const generate = "models/gemini-2.0-flash:generateContent";',
    'const embed = `models/text-embedding-004:embedContent?key=${apiKey}`;',
    'const model = "models/gpt-4o?key=private-value";',
    'const other = "models/gpt-4o-experimental:run";',
  ].join("\n");
  const hits = scanSourceText(code, "models.ts");
  assert.deepEqual(hits.map(f => f.matchedText), ["gemini-2.0-flash", "text-embedding-004", "gpt-4o"]);
  assert.doesNotMatch(JSON.stringify(hits), /private-value/);
});

test("query parameters and fragments cannot add model path findings", () => {
  const hits = scanSourceText([
    'const redirect = "https://example.com/?return=/models/gpt-4o";',
    'const hash = "/docs#/models/gpt-4o";',
    'const real = "/models/text-embedding-004:embedContent?next=/models/gpt-4o";',
  ].join("\n"), "models.ts");
  assert.deepEqual(hits.map(f => [f.line, f.matchedText]), [[3, "text-embedding-004"]]);
});

test("static string concatenations match the final model or path, never a retired fragment", () => {
  const findings = scanSourceText([
    'const model = "gemini-2.0-flash" + ("-lite" as const);',
    'const path = "/models/" + "gemini-2.0-" + `flash:generateContent`;',
    'const unrelated = "gpt-4" + "-adapter";',
    'const variable = "gemini-2.0-" + suffix;',
    'const numeric = "gpt-" + 4;',
    'const dynamic = prefix + "/models/gemini-2.0-flash";',
  ].join("\n"), "models.ts");
  assert.deepEqual(findings.map(f => [f.line, f.matchedText]), [
    [1, "gemini-2.0-flash-lite"],
    [2, "gemini-2.0-flash"],
    [6, "gemini-2.0-flash"],
  ]);
});

test("static concatenations resolve in header names, values, and const bindings", () => {
  const findings = scanSourceText([
    'const version = "2022-" + "11-28";',
    'headers.set("X-GitHub-" + "Api-Version", version);',
    'const options = { "X-GitHub-Api-Version": "2022-11" + "-28" };',
  ].join("\n"), "headers.ts");
  assert.deepEqual(findings.map(f => f.line), [2, 3]);
});

test("literal template substitutions use the full model, path or header value", () => {
  const findings = scanSourceText([
    'const model = `gemini-${"2.0-" + "flash"}-lite`;',
    'const route = `/models/${"gemini-2.0-"}flash:generateContent`;',
    'const version = `2022-${"11"}-28`;',
    'headers.set("X-GitHub-Api-Version", version);',
    'const unrelated = `${"gpt-4"}-adapter`;',
    'const dynamic = `${host}/models/gemini-2.0-flash`;',
    'const tag = custom`gemini-${"2.0-"}flash`;',
    'const combined = "gemini-" + `2.0-${"flash"}`;',
  ].join("\n"), "models.ts");
  assert.deepEqual(findings.map(f => [f.line, f.matchedText]), [
    [1, "gemini-2.0-flash-lite"],
    [2, "gemini-2.0-flash"],
    [4, 'X-GitHub-Api-Version: "2022-11-28"'],
    [6, "gemini-2.0-flash"],
    [8, "gemini-2.0-flash"],
  ]);
});

test("scanDirectory names a misplaced hashbang as the parse failure cause", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sunsetscan-hashbang-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  fs.writeFileSync(
    path.join(tmpDir, "misplaced.mjs"),
    ["// leading comment", "#!/usr/bin/env node", "export const x = 1;", ""].join("\n"),
  );

  assert.throws(
    () => scanDirectory(tmpDir, { asOfDate: "2026-04-01" }),
    /hashbang must be on line 1, found it on line 2/,
  );
});

test("scanDirectory accepts a hashbang on line 1", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sunsetscan-hashbang-ok-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  fs.writeFileSync(
    path.join(tmpDir, "ok.mjs"),
    ["#!/usr/bin/env node", "export const x = 1;", ""].join("\n"),
  );

  const report = scanDirectory(tmpDir, { asOfDate: "2026-04-01" });
  assert.equal(report.filesScanned, 1);
  assert.equal(report.findings.length, 0);
});
