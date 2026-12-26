import assert from "node:assert/strict";
import test from "node:test";
import { reviewModelEdit, scanSourceText } from "../src/index.ts";
import { call, controls, edits, fallback, options } from "./model-edit-cases.ts";

for (const [name, before, after, role, change] of edits) {
  test(name, () => {
    const rows = reviewModelEdit(before, after, "client.tsx", options);
    assert.equal(rows.length, 1);
    const [row] = rows;
    assert.equal(row.role, role);
    assert.equal(row.change, change);
    assert.equal(row.filePath, "client.tsx");
    assert.equal(row.line, 1);
    assert.equal(row.column, name === "same line duplicate" ? after.lastIndexOf('"gpt-4-0314"') + 1 : after.search(/["`](?:gpt|gemini)/) + 1);
    assert.match(row.referenceUrl ?? "", /^https:/);
    assert.match(row.suggestion, /rerun/i);
    assert.doesNotMatch(JSON.stringify(rows), /gpt-4-0314|gemini-2.0-flash|env\.MODEL/);
  });
}

for (const [name, before, after] of controls) {
  test("no alert for " + name, () => {
    assert.deepEqual(reviewModelEdit(before, after, "client.ts", options), []);
  });
}

test("rejects incomplete input on either side and respects a custom registry", () => {
  for (const pair of [["(", fallback], [fallback, "("]]) {
    assert.throws(() => reviewModelEdit(pair[0], pair[1], "file.ts"), /Cannot parse file.ts/);
  }
  assert.deepEqual(reviewModelEdit("", call, "file.ts", { rulesOverride: [] }), []);
  assert.equal("role" in scanSourceText(call, "file.ts", options)[0], false);
});
