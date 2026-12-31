import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  compareBaseline, createBaseline, exceedsFailThreshold, formatSarifReport,
  formatTextReport, scanDirectory, scanSourceText,
} from "../src/index.ts";

const id = "gpt-4-0314";
const options = [{ name: id }, { name: "gpt-4o-mini" }, { name: "gpt-4.1-mini" }];
const flow = { model: { options, value: [{ name: id }] } };
const contexts = (config: unknown) =>
  scanSourceText(JSON.stringify(config), "app.json").map(f => f.modelContext);

test("distinguishes a selected value from the same name in a list of choices", () => {
  assert.deepEqual(contexts(flow), ["option", "option", "option", "setting"]);
  assert.deepEqual(contexts({
    properties: { model: { enum: [id], default: id } },
    model_id: { choices: [id], value: id },
    ChatModelId: id, default_model: id, modelName: id,
  }), ["option", "setting", "option", "setting", "setting", "setting", "setting"]);
});

test("keeps model lists, fallback chains and unrelated option objects actionable", () => {
  assert.deepEqual(contexts({
    models: [{ name: id }, { id }], llm: [{ llm_name: id }],
    fallbacks: [id], options: [{ model: id }], optionsById: { name: id },
    model: { options: [{ metadata: { description: id } }] },
    enum: [{ model: id }],
  }), ["list", "list", "list", "unknown", "setting", "unknown", "unknown", "setting"]);
  const code = scanSourceText('const x = { model: "gpt-4-0314" }', "client.ts");
  assert.equal("modelContext" in code[0], false);
  const header = scanSourceText('{"X-GitHub-Api-Version":"2022-11-28"}', "client.json");
  assert.equal("modelContext" in header[0], false);
});

test("changing an option into a setting is visible even when the count stays constant", t => {
  const dir = mkdtempSync(join(tmpdir(), "sunset-baseline-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const report = (s: string) => {
    writeFileSync(join(dir, "agent.json"), s);
    return scanDirectory(dir, { includeJson: true });
  };
  const input = JSON.stringify({ privateLabel: { model: { options: [id] } } });
  const before = createBaseline(report(input));
  assert.doesNotMatch(JSON.stringify(before), /privateLabel|gpt-4-0314/);
  assert.equal(compareBaseline(report("\n" + input), before).baseline?.unchanged, 1);
  const after = compareBaseline(report(JSON.stringify({ model: id })), before);
  assert.deepEqual(after.baseline, { added: 1, escalated: 0, unchanged: 0, resolved: 1 });
  assert.equal(after.findings[0].modelContext, "setting");
});

test("advisory options stay in JSON, text, and SARIF without weakening other thresholds", t => {
  const dir = mkdtempSync(join(tmpdir(), "sunset-models-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, "models.jsonc");
  writeFileSync(file, '{ // comment\n "private_label": {"model": {"enum":["gpt-4-0314"],},},}');
  const strict = scanDirectory(file, { includeJsonc: true });
  assert.equal(exceedsFailThreshold(strict.findings, "any"), true);
  const report = scanDirectory(file, { includeJsonc: true, advisoryModelOptions: true });
  assert.equal(report.findings.length, 1);
  assert.equal(report.countsByUrgency.expired, 1);
  assert.equal(report.findings[0].advisory, true);
  for (const threshold of ["any", "expired", "soon", "critical"] as const) {
    assert.equal(exceedsFailThreshold(report.findings, threshold), false);
  }
  assert.match(formatTextReport(report), /option \(advisory\)/);
  assert.doesNotMatch(JSON.stringify(report), /private_label/);
  const [row] = JSON.parse(formatSarifReport(report)).runs[0].results;
  assert.equal(row.properties.modelContext, "option");
  assert.equal(row.properties.advisory, true);
  assert.equal(row.level, "note");
  for (const input of [flow, { models: [{ name: id }] }, { fallback: id }]) {
    writeFileSync(file, JSON.stringify(input));
    const result = scanDirectory(file, { includeJsonc: true, advisoryModelOptions: true });
    assert.equal(exceedsFailThreshold(result.findings, "expired"), true);
  }
});

test("CLI keeps options blocking by default and requires explicit JSON discovery for advisory mode", t => {
  const dir = mkdtempSync(join(tmpdir(), "sunset-cli-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, "model.json");
  const run = (...args: string[]) => spawnSync(process.execPath,
    ["src/cli.ts", file, "--format=json", ...args], { encoding: "utf8" });
  writeFileSync(file, JSON.stringify({ model: { options } }));
  assert.equal(run("--include-json").status, 1);
  assert.match(run("--advisory-model-options").stderr, /requires --include-json/);
  const result = run("--include-json", "--advisory-model-options");
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).findings.length, 3);
  writeFileSync(file, JSON.stringify(flow));
  assert.equal(run("--include-jsonc", "--advisory-model-options").status, 1);
});

test("trace and response metadata are reviewable records, even with model-shaped fields", () => {
  const config = {
    observations: [{ model: id, output: { model: id } }],
    messages: [{ response_metadata: { model_name: id } }],
    frames: [{ response: { model: id } }],
    recordings: [{ metadata: { generation: { tts_model: id } } }],
    nodes: [{ parameters: { modelId: { value: id } } }],
  };
  assert.deepEqual(contexts(config), ["record", "record", "record", "record", "record", "setting"]);
  const findings = scanSourceText(JSON.stringify(config), "flows.json", { advisoryModelOptions: true });
  assert.ok(findings.every(f => !f.advisory));
});

test("an explicit selection or default inside an option object still fails the gate", () => {
  for (const marker of [{ selected: true }, { default: true }, { isDefault: true }]) {
    const config = { model: { options: [{ name: id, ...marker }, { name: id, selected: false }] } };
    const results = scanSourceText(JSON.stringify(config), "menu.json", { advisoryModelOptions: true });
    assert.deepEqual(results.map(f => f.modelContext), ["setting", "option"]);
    assert.equal(exceedsFailThreshold(results, "expired"), true);
  }
});

test("option metadata is advisory only when a capability list repeats the option's own name", () => {
  const metadata = { reasoning_models: [id, "gpt-4o-mini"], other: [id] };
  const config = { model: { options: [
    { name: id, metadata },
    { name: id, selected: true, metadata: { reasoning_models: [id] } },
  ] } };
  const rows = scanSourceText(JSON.stringify(config), "template.json", { advisoryModelOptions: true });
  assert.deepEqual(rows.map(f => f.modelContext),
    ["option", "option", "unknown", "unknown", "setting", "unknown"]);
  assert.deepEqual(rows.map(f => !!f.advisory), [true, true, false, false, false, false]);
});
