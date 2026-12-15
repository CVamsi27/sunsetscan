#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { realpathSync } from "node:fs";
import {
  exceedsFailThreshold,
  formatJsonReport,
  formatSarifReport,
  formatTextReport,
} from "./formatter.ts";
import { DEFAULT_RULES } from "./registry/default-rules.ts";
import { scanDirectory } from "./scanner.ts";
import type { DeprecationRule, FailThreshold } from "./types.ts";

export interface ParsedCliArgs {
  targetDir: string;
  format: "text" | "json" | "sarif";
  failOn: FailThreshold;
  registryPath: string | null;
  asOfDate: string | undefined;
  listRules: boolean;
  help: boolean;
}

const VALID_FORMATS = new Set(["text", "json", "sarif"]);
const VALID_FAIL_THRESHOLDS = new Set<FailThreshold>([
  "expired",
  "critical",
  "soon",
  "any",
  "none",
]);

function printUsage(): void {
  console.log(`SunsetScan CLI — Repo-Scoped Third-Party API Deprecation Scanner

Usage:
  sunset-scan [dir] [options]
  node src/cli.ts [dir] [options]

Options:
  --format <text|json|sarif>           Output format (default: text)
  --fail-on <expired|critical|soon|any|none>
                                       Exit 1 if findings match threshold (default: any)
  --registry <file.json>               Append custom JSON DeprecationRule[] definitions
  --as-of <YYYY-MM-DD>                 Evaluate sunset proximity as of date (default: today)
  --list-rules                         Print built-in provider rules and exit
  -h, --help                           Show this help
`);
}

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  let targetDir = ".";
  let hasTarget = false;
  let format: ParsedCliArgs["format"] = "text";
  let failOn: FailThreshold = "any";
  let registryPath: string | null = null;
  let asOfDate: string | undefined;
  let listRules = false;
  let help = false;

  const takeValue = (flag: string, i: number): [string, number] => {
    const val = argv[i + 1];
    if (!val || val.startsWith("--")) {
      throw new Error(`Missing value for ${flag}`);
    }
    return [val, i + 1];
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "-h" || arg === "--help") {
      help = true;
      continue;
    }
    if (arg === "--list-rules") {
      listRules = true;
      continue;
    }
    if (arg === "--format") {
      const [val, nextI] = takeValue(arg, i);
      if (!VALID_FORMATS.has(val)) {
        throw new Error(`Invalid --format: ${val}`);
      }
      format = val as ParsedCliArgs["format"];
      i = nextI;
      continue;
    }
    if (arg.startsWith("--format=")) {
      const val = arg.slice(9);
      if (!VALID_FORMATS.has(val)) {
        throw new Error(`Invalid --format: ${val}`);
      }
      format = val as ParsedCliArgs["format"];
      continue;
    }
    if (arg === "--fail-on") {
      const [val, nextI] = takeValue(arg, i);
      if (!VALID_FAIL_THRESHOLDS.has(val as FailThreshold)) {
        throw new Error(`Invalid --fail-on: ${val}`);
      }
      failOn = val as FailThreshold;
      i = nextI;
      continue;
    }
    if (arg.startsWith("--fail-on=")) {
      const val = arg.slice(10);
      if (!VALID_FAIL_THRESHOLDS.has(val as FailThreshold)) {
        throw new Error(`Invalid --fail-on: ${val}`);
      }
      failOn = val as FailThreshold;
      continue;
    }
    if (arg === "--registry") {
      const [val, nextI] = takeValue(arg, i);
      registryPath = val;
      i = nextI;
      continue;
    }
    if (arg.startsWith("--registry=")) {
      registryPath = arg.slice(11);
      continue;
    }
    if (arg === "--as-of") {
      const [val, nextI] = takeValue(arg, i);
      asOfDate = val;
      i = nextI;
      continue;
    }
    if (arg.startsWith("--as-of=")) {
      asOfDate = arg.slice(8);
      continue;
    }
    if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    }
    if (!hasTarget) {
      targetDir = arg;
      hasTarget = true;
    }
  }

  return {
    targetDir,
    format,
    failOn,
    registryPath,
    asOfDate,
    listRules,
    help,
  };
}

export function runCli(argv: string[]): number {
  const parsed = parseCliArgs(argv);
  if (parsed.help) {
    printUsage();
    return 0;
  }
  if (parsed.listRules) {
    for (const rule of DEFAULT_RULES) {
      console.log(`${rule.id} [${rule.provider}] (${rule.kind}, sunset ${rule.sunsetDate})`);
    }
    return 0;
  }

  let extraRules: DeprecationRule[] = [];
  if (parsed.registryPath) {
    const raw = fs.readFileSync(path.resolve(parsed.registryPath), "utf8");
    const loaded = JSON.parse(raw) as unknown;
    if (!Array.isArray(loaded)) {
      throw new Error("--registry JSON file must contain an array of rules");
    }
    extraRules = loaded as DeprecationRule[];
  }

  const report = scanDirectory(parsed.targetDir, {
    asOfDate: parsed.asOfDate,
    extraRules,
  });

  if (parsed.format === "json") {
    console.log(formatJsonReport(report));
  } else if (parsed.format === "sarif") {
    console.log(formatSarifReport(report));
  } else {
    console.log(formatTextReport(report));
  }

  return exceedsFailThreshold(report.findings, parsed.failOn) ? 1 : 0;
}

const isEntrypoint = (() => {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return realpathSync(process.argv[1]) === realpathSync(import.meta.filename);
  } catch {
    return false;
  }
})();

if (isEntrypoint) {
  try {
    const code = runCli(process.argv.slice(2));
    process.exitCode = code;
  } catch (err) {
    console.error(`[sunset-scan] ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 2;
  }
}
