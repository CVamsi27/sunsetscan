// Local measurement only. Keep wall-clock thresholds out of CI.
import assert from "node:assert/strict";
import { reviewModelEdit } from "../src/index.ts";
import { edits, options } from "../test/model-edit-cases.ts";

const prefix = Array.from({ length: 499 }, (_, i) => `const v${i} = ${i};\n`).join("");
const pairs = edits.map(([, before, after]) => [prefix + before, prefix + after]);
const samples: number[] = [];
for (let i = 0; i < 110; i++) {
  const [before, after] = pairs[i % pairs.length];
  const start = performance.now();
  const result = reviewModelEdit(before, after, "client.tsx", options);
  const elapsed = performance.now() - start;
  assert.equal(result.length, 1);
  if (i >= 10) samples.push(elapsed);
}
samples.sort((a, b) => a - b);
console.log({ node: process.version, lines: 500, samples: samples.length, p95ms: samples[94] });
