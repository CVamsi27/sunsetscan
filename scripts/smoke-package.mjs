import { verifyReview } from "./smoke-review.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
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
    "model-edits",
    "registry/default-rules",
    "registry/examples",
    "registry/validate",
    "scanner",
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
  assert.equal(readme.match(/^npx .+$/m)?.[0], "npx @veillelabs/sunsetscan --list-rules");
  assert.match(run(aliasBin, ["--list-rules"]), /openai-models-/);
  const piped = run(aliasBin, ["-", "--as-of", "2026-12-17", "--fail-on", "critical"], 1, dir,
    'const model = "gpt-4-0314";\n');
  assert.match(piped, /\[EXPIRED\] stdin\.ts:1:/);
  run(aliasBin, ["-"], 2);
  const source =
    'import { reviewModelEdit, scanSourceText } from "@veillelabs/sunsetscan"; const rows=scanSourceText(\'const model="gpt-4-0314";\',"file.ts"); if (rows.length!==1) throw Error("missing finding");' +
    'const [edit] = reviewModelEdit("", \'openai("gpt-4-0314")\', "file.ts");' +
    'if (edit.role !== "provider-call") throw Error("missing model edit");';
  writeFileSync(join(dir, "client.ts"), 'const m="gpt-4-0314";');
  writeFileSync(join(dir, "ignored-fixture.ts"), 'const m="gemini-1.5-pro-001";');
  const report = run(bin, [".", "--ignore", "ignored-fixture.ts", "--format", "json", "--as-of", "2026-12-15"], 1);
  assert.equal(JSON.parse(report).findings.length, 1);
  assert.equal(JSON.parse(report).findings[0].urgency, "expired");
  run(bin, ["client.ts", "--write-baseline", "baseline.json"]);
  run(bin, ["client.ts", "--baseline", "baseline.json"]);
  run(bin, ["client.ts", "--update-baseline", "baseline.json"]);
  run(bin, ["absent.ts"], 2);
  writeFileSync(join(dir, "consumer.mts"), source);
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
  copyFileSync("examples/review-model-edit.mjs", join(dir, "review.mjs"));
  const review = (before, after, expected) =>
    run(process.execPath, ["review.mjs"], expected, dir, JSON.stringify({ before, after, filePath: "client.ts" }));
  const fixture = 'const example = "gpt-4-0314";';
  const moved = 'const model = env.MODEL ?? "gpt-4-0314";';
  assert.deepEqual(JSON.parse(review(fixture, "\n" + fixture, 0)), []);
  const warnings = review(fixture, moved, 1);
  assert.equal(JSON.parse(warnings)[0].change, "role-changed");
  assert.doesNotMatch(warnings, /gpt-4-0314/);
  review("(", moved, 2);
  review(undefined, moved, 2);
  verifyReview(dir);
  console.log(
    "Verified packed contents, isolated install, CLI exit codes, declarations and library",
    artifact.integrity,
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
