// Run from a trusted build. Only the two input strings are parsed as source.
import { readFileSync } from "node:fs";
import { reviewModelEdit } from "@veillelabs/sunsetscan";

try {
  const { before, after, filePath } = JSON.parse(readFileSync(0, "utf8"));
  if (
    typeof before !== "string" || typeof after !== "string" ||
    typeof filePath !== "string" || !/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(filePath)
  ) {
    throw new Error("Invalid edit");
  }
  const warnings = reviewModelEdit(before, after, filePath);
  console.log(JSON.stringify(warnings));
  process.exitCode = warnings.length ? 1 : 0;
} catch {
  console.error("Incomplete edit. Check before, after and filePath, then retry with parsable JS or TS.");
  process.exitCode = 2;
}
