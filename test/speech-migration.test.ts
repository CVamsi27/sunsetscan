import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as api from "../src/index.ts";

const model = "gpt-realtime-2.1-mini";
const speech = { method: "POST", url: "https://api.openai.com/v1/audio/speech", model };
const url = "wss://api.openai.com/v1/realtime?model=" + model;
const format = { type: "audio/pcm", rate: 24000 };
const audio = { output: { format } };
const delta = { type: "response.output_audio.delta", response_id: "a", delta: "AAECAw==" };
const response = { id: "a", status: "completed", audio };
const done = { type: "response.done", response };
const trace = { url, events: [delta, done] };
const verify = (input: unknown) => api.verifySpeechMigration(input);
const check = (...events: unknown[]) => verify([{ url, events }]).results[0];

test("a replacement ID on the legacy endpoint remains blocked", () => {
  for (const name of [
    "tts-1",
    "tts-1-hd",
    "gpt-4o-mini-tts",
    "gpt-4o-mini-tts-2025-03-20",
    "gpt-4o-mini-tts-2025-12-15",
  ]) {
    const report = verify([{ ...speech, model: name }]);
    assert.equal(report.status, "blocked");
    assert.equal(report.results[0].reason, "retiring-route");
  }
  const report = verify([{ ...speech, url: speech.url + "/?tracking=private" }]);
  assert.equal(report.status, "blocked");
  assert.equal(report.results[0].reason, "wrong-endpoint");
  assert.match(report.results[0].guidance, /Realtime/);
});

test("accepts a completed Realtime response with nonempty aligned PCM across chunks", () => {
  const start = { type: "response.created", response: { id: "a" } };
  const end = { type: "response.output_audio.done", response_id: "a" };
  const result = check(start, { ...delta, delta: "AA==" }, { ...delta, delta: "AQID" }, end, done);
  assert.equal(result.status, "verified");
  assert.equal(result.audioBytes, 4);
  assert.equal(verify([trace, trace]).status, "verified");
});

test("completion, format and payload are independent checks", () => {
  for (const status of ["failed", "cancelled", "incomplete", "in_progress"]) {
    assert.equal(check(delta, { ...done, response: { ...response, status } }).status, "blocked");
  }
  for (const type of ["error", "response.cancel"])
    assert.equal(check(delta, { type }, done).status, "blocked");
  assert.equal(check(done).reason, "empty-audio");
  assert.equal(check(delta).status, "unverified");
  assert.equal(
    check(delta, { ...done, response: { id: "a", status: "completed" } }).status,
    "unverified",
  );
  for (const bad of ["AQ==", "invalid char:", "AAEC", "AA==AA==", "AB==", "", null]) {
    assert.equal(check({ ...delta, delta: bad }, done).status, "blocked");
  }
  for (const format of [{ type: "audio/pcm", rate: 8000 }, { type: "audio/pcmu" }]) {
    const result = check(delta, { ...done, response: { ...response, audio: { output: { format } } } });
    assert.equal(result.reason, "unexpected-format");
  }
});

test("a partial or mixed stream cannot borrow success from a different response", () => {
  const end = { type: "response.output_audio.done", response_id: "a" };
  for (const events of [
    [delta, { ...delta, response_id: "b" }, done],
    [delta, { ...done, response: { ...response, id: "other" } }],
    [{ ...delta, response_id: "" }, done],
    [{ type: "response.created", response: { id: "other" } }, delta, done],
    [delta, { ...end, response_id: "b" }, done],
    [delta, end, delta, done],
    [delta, done, done],
    [delta, done, delta],
    [{ type: "session.created", session: { model: "another" } }, delta, done],
    [null, delta, done],
    [{}, delta, done],
  ])
    assert.notEqual(check(...events).status, "verified");
});

test("unknowns stay unverified, even alongside good evidence, and a blocker takes precedence", () => {
  for (const unsupported of [
    {},
    null,
    { ...speech, method: "GET" },
    { ...speech, model: "unlisted" },
    { ...trace, url: "https://api.openai.com/v1/realtime?model=" + model },
    { ...trace, url: url + "&model=another" },
    { ...trace, model: "another" },
    { ...trace, url: url.replace("api.openai.com", "proxy.example") },
    { ...trace, url: url.replace("wss:", "ws:") },
    { ...trace, url: "secret" },
    { ...trace, url: url.replace("api.", "secret@api.") },
    { ...trace, url: url.replace("realtime", "realtime-other") },
    { ...trace, events: [] },
    { ...trace, events: "not an array" },
  ]) {
    assert.equal(verify([trace, unsupported]).status, "unverified");
    assert.equal(verify([unsupported, speech, trace]).status, "blocked");
  }
  for (const bad of [[], false, null, {}]) assert.equal(verify(bad).status, "unverified");
});

test("CLI verifies a file or stdin and never prints request contents or partial parse errors", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "speech-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, "private.json");
  const run = (input: string, ...args: string[]) =>
    spawnSync(process.execPath, ["src/cli.ts", "--verify-speech", ...args], { input, encoding: "utf8" });
  writeFileSync(file, JSON.stringify([trace]));
  const valid = run("", file);
  assert.equal(valid.status, 0);
  assert.equal(JSON.parse(valid.stdout).results[0].audioBytes, 4);
  const bad = run(
    JSON.stringify([{ ...speech, input: "private", url: speech.url + "?q=private" }]),
    "-",
  );
  assert.equal(bad.status, 1);
  assert.equal(JSON.parse(bad.stdout).status, "blocked");
  const unknown = run('[{"url":"private"}]', "-");
  assert.equal(unknown.status, 2);
  assert.equal(JSON.parse(unknown.stdout).status, "unverified");
  const error = run('[{"url":"private"', "-");
  assert.equal(error.status, 2);
  const missing = run("", file + ".absent");
  assert.equal(missing.status, 2);
  for (const proc of [valid, bad, unknown, missing, error]) {
    assert.doesNotMatch(proc.stdout + proc.stderr, /private|AAECAw==/);
  }
  assert.equal(run("[]", "-", "--fail-on=none").status, 2);
  assert.equal(run("").status, 2);
});

test("handles standard event envelopes without accepting duplicate or mixed audio", () => {
  const session = { type: "session.updated", session: { model } };
  const first = { ...delta, event_id: "evt_1", item_id: "message", content_index: 0 };
  const added = { type: "response.output_item.added", response_id: "a" };
  const part = { type: "response.content_part.done", response_id: "a" };
  assert.equal(check(session, added, first, part, done).status, "verified");
  assert.equal(check(first, first, done).status, "unverified");
  assert.equal(
    check(first, { ...first, event_id: "evt_2", item_id: "other" }, done).status,
    "unverified",
  );
  assert.equal(
    check(first, { ...first, event_id: "evt_2", content_index: 1 }, done).status,
    "unverified",
  );
  assert.equal(check(first, { ...part, response_id: "b" }, done).status, "unverified");
  assert.equal(check(first, { type: "unrecognized" }, done).status, "unverified");
  assert.equal(verify([{ ...trace, method: "POST" }]).status, "unverified");
  assert.equal(verify([{ ...trace, url: url + "&intent=transcription" }]).status, "unverified");
});

test("compares published PCM bytes with the completed stream and flags partial files on failure", () => {
  const completed = (publishedPcmBytes: unknown) => verify([{ ...trace, publishedPcmBytes }]).results[0];
  assert.equal(completed(4).status, "verified");
  assert.equal(completed(0).reason, "output-mismatch");
  assert.equal(completed(2).reason, "output-mismatch");
  for (const n of [null, "4", -1, 0.5]) assert.equal(completed(n).status, "unverified");
  const failed = { ...trace, events: [delta, { ...done, response: { ...response, status: "failed" } }] };
  assert.equal(verify([{ ...failed, publishedPcmBytes: 4 }]).results[0].reason, "partial-output");
  assert.equal(verify([{ ...failed, publishedPcmBytes: 0 }]).results[0].reason, "incomplete-response");
  assert.equal(verify([{ ...failed, publishedPcmBytes: -1 }]).status, "blocked");
});

test("invalid UTF-8 cannot manufacture a passing trace and mixed CLI flags cannot bypass verification", () => {
  const payload = Buffer.from(JSON.stringify([{ ...trace, note: "*" }]));
  payload[payload.indexOf("*")] = 0xff;
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ["src/cli.ts", ...args], { input: payload, encoding: "utf8" });
  assert.equal(run("--verify-speech", "-").status, 2);
  assert.equal(run("--version", "--verify-speech", "-").status, 2);
});

test("invalid identifiers and contradictory PCM metadata cannot pass", () => {
  for (const fields of [
    { item_id: {} },
    { item_id: "" },
    { content_index: -1 },
    { output_index: "1" },
  ]) {
    assert.equal(check({ ...delta, ...fields }, done).status, "unverified");
  }
  const first = { ...delta, item_id: "x", content_index: 0 };
  const end = { type: "response.output_audio.done", response_id: "a", item_id: "y", content_index: 0 };
  assert.equal(check(first, end, done).status, "unverified");
  const wrong = { ...response, audio: { output: { format: { ...format, channels: 2 } } } };
  assert.equal(check(delta, { ...done, response: wrong }).reason, "unexpected-format");
});

test("missing or malformed trace elements cannot disappear from the batch", () => {
  const sparse = [trace, , trace];
  assert.equal(verify(sparse).status, "unverified");
  assert.equal(verify(sparse).results.length, 3);
  assert.equal(verify([{ ...trace, url: url.replace("wss://", "wss:") }]).status, "unverified");
});
