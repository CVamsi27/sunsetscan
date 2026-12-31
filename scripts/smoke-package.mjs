import { verifyReview } from "./smoke-review.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "sunsetscan-package-"));
const run = (cmd, args, expected = 0, cwd = dir, input = "") => {
  const result = spawnSync(cmd, args, {
    cwd,
    input,
    encoding: "utf8",
    timeout: 90000,
  });
  assert.equal(result.status, expected, result.error?.message ?? result.stderr + result.stdout);
  return result.stdout;
};
try {
  const [artifact] = JSON.parse(
    run("npm", ["pack", "--json", "--pack-destination", dir], 0, process.cwd()),
  );
  const files = artifact.files.map((f) => f.path);
  const modules = [
    "baseline",
    "cli",
    "formatter",
    "index",
    "registry/default-rules",
    "registry/examples",
    "registry/validate",
    "scanner",
    "speech",
    "types",
  ];
  const expected = [
    "README.md", "RELEASE.md",
    "LICENSE",
    "package.json",
    ...modules.flatMap((m) => ["dist/lib/" + m + ".js", "dist/lib/" + m + ".d.ts"]),
  ];
  assert.deepEqual(files.sort(), expected.sort(), "Review new, missing or stale package contents");
  writeFileSync(join(dir, "package.json"), '{"private":true,"type":"module"}');
  run("npm", [
    "install",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "--prefer-offline",
    join(dir, artifact.filename),
  ]);
  const bin = join(dir, "node_modules/.bin/sunset-scan");
  const aliasBin = join(dir, "node_modules/.bin/sunsetscan");
  assert.equal(run(aliasBin, ["--version"]).trim(), "sunsetscan " + artifact.version);
  const readme = readFileSync(join(dir, "node_modules/@veillelabs/sunsetscan/README.md"), "utf8");
  const quick = `npx --yes --ignore-scripts @veillelabs/sunsetscan@${artifact.version} ./src --fail-on none`;
  assert.equal(readme.match(/^npx .+$/m)?.[0], quick);
  const task = "sunsetscan ./src --fail-on none";
  assert.ok(readme.includes(`"check:sunsets": "${task}"`));
  const project = join(dir, "package.json");
  writeFileSync(project, JSON.stringify({
    ...JSON.parse(readFileSync(project, "utf8")),
    scripts: { "check:sunsets": task },
  }));
  const src = join(dir, "src");
  mkdirSync(src);
  const file = join(src, "model.ts");
  writeFileSync(file, 'const model = "gpt-4-0314";');
  assert.match(run(aliasBin, ["./src", "--fail-on", "none"]), /model.ts:1:/);
  assert.match(run("npm", ["run", "check:sunsets"]), /model.ts:1:/);
  writeFileSync(file, 'const model = process.env.MODEL;');
  assert.match(run("npm", ["run", "check:sunsets"]), /0 finding/);
  rmSync(src, { recursive: true });
  assert.match(run(aliasBin, ["--list-rules"]), /openai-models-/);
  const piped = run(aliasBin, ["-", "--as-of", "2026-12-17", "--fail-on", "critical"], 1, dir,
    'const model = "gpt-4-0314";\n');
  assert.match(piped, /\[EXPIRED\] stdin\.ts:1:/);
  run(aliasBin, ["-"], 2);
  const source =
    'import { scanSourceText } from "@veillelabs/sunsetscan"; const rows=scanSourceText(\'const model="gpt-4-0314";\',"file.ts"); if (rows.length!==1) throw Error("missing finding");';
  writeFileSync(join(dir, "client.ts"), 'const m="gpt-4-0314";');
  writeFileSync(join(dir, "ignored-fixture.ts"), 'const m="gemini-1.5-pro-001";');
  const report = run(bin, [".", "--ignore", "ignored-fixture.ts", "--format", "json", "--as-of", "2026-12-15"], 1);
  assert.equal(JSON.parse(report).findings.length, 1);
  assert.equal(JSON.parse(report).findings[0].urgency, "expired");
  run(bin, ["client.ts", "--write-baseline", "baseline.json"]);
  run(bin, ["client.ts", "--baseline", "baseline.json"]);
  run(bin, ["client.ts", "--update-baseline", "baseline.json"]);
  run(bin, ["absent.ts"], 2);
  const verify = ["--verify-speech", "-"];
  const trace = {
    url: "wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini",
    events: [
      { type: "response.output_audio.delta", response_id: "r", delta: "AAA=" },
      { type: "response.done", response: { id: "r", status: "completed",
        audio: { output: { format: { type: "audio/pcm", rate: 24000 } } } } },
    ],
  };
  assert.equal(JSON.parse(run(bin, verify, 0, dir, JSON.stringify([trace]))).status, "verified");
  run(aliasBin, verify, 1, dir, JSON.stringify([{
    url: "https://api.openai.com/v1/audio/speech", method: "POST", model: "gpt-realtime-2.1-mini",
  }]));
  run(bin, verify, 2, dir, "[]");
  writeFileSync(join(dir, "consumer.mts"), source + `
    import { verifySpeechMigration, type SpeechReport } from "@veillelabs/sunsetscan";
    const report: SpeechReport = verifySpeechMigration([]);
    if (report.status !== "unverified") throw Error("missing evidence accepted");
  `);
  run(process.execPath, [
    resolve("node_modules/typescript/bin/tsc"),
    "--strict",
    "--module",
    "nodenext",
    "--target",
    "es2023",
    "consumer.mts",
  ]);
  run(process.execPath, ["consumer.mjs"]);
  verifyReview(dir);
  console.log(
    "Verified packed contents, isolated install, CLI exit codes, declarations and library",
    artifact.integrity,
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
