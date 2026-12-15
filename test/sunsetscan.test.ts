import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  formatSarifReport,
  EXAMPLE_RULES,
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
    runs: Array<{ results: Array<{ ruleId: string }> }>;
  };
  assert.equal(sarif.version, "2.1.0");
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
  assert.equal(versionOut.trim(), "sunsetscan 0.1.0");
});
