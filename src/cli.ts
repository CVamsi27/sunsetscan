#!/usr/bin/env node
import { verifySpeechMigration } from "./speech.ts";
import { compareBaseline, createBaseline } from "./baseline.ts";
import fs from "node:fs";
import path from "node:path";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  PACKAGE_VERSION,
  exceedsFailThreshold,
  formatJsonReport,
  formatSarifReport,
  formatTextReport,
} from "./formatter.ts";
import { EXAMPLE_RULES } from "./registry/examples.ts";
import { validateRules } from "./registry/validate.ts";
import { DEFAULT_RULES } from "./registry/default-rules.ts";
import { scanDirectory, scanStdin } from "./scanner.ts";
import type { DeprecationRule, FailThreshold } from "./types.ts";

export interface ParsedCliArgs {
  targetDir: string;
  format: "text" | "json" | "sarif";
  failOn: FailThreshold;
  registryPath: string | null;
  registryOnly: boolean;
  baselinePath?: string;
  outputPath?: string;
  updateBaseline: boolean;
  ignorePaths: string[];
  stdinFilename?: string;
  includeJson: boolean;
  includeJsonc: boolean;
  advisoryModelOptions: boolean;
  asOfDate: string | undefined;
  listRules: boolean;
  examples: boolean;
  version: boolean;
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
  sunsetscan [dir|file|-] [options]
  sunsetscan --verify-speech <traces.json|->    Offline speech migration check, JSON output
                                              Exit 0 verified, 1 blocked, 2 unverified or invalid
  Use - to read one UTF-8 TypeScript or JavaScript file from stdin as stdin.ts.
  sunset-scan [dir] [options]
  node src/cli.ts [dir] [options]

Options:
  --format <text|json|sarif>           Output format (default: text)
  --fail-on <expired|critical|soon|any|none>
                                       Exit 1 if findings match threshold (default: any)
  --write-baseline <file.json>         Save current findings to a new file and exit 0
  --update-baseline <file.json>        Atomically write or update baseline file and exit 0
  --baseline <file.json>               Report only new and escalated findings
  --include-json                       Include strict JSON configuration files
  --include-jsonc                      Include .json and .jsonc with optional comments
  --advisory-model-options             Keep JSON model choices in reports without failing CI
  --ignore <path>                      Skip directory or relative path prefix (repeatable)
  --registry <file.json>               Append custom JSON DeprecationRule[] definitions
  --registry-only <file.json>          Use only your reviewed rules (no examples)
  --stdin-filename <path>              Give piped source a relative JS/TS path for parsing and reports
  --as-of <YYYY-MM-DD>                 Evaluate sunset proximity as of date (default: today)
  --examples                           Include unverified illustrative rules
  --list-rules                         Print enabled rules and sources
  -V, --version                        Print CLI version and exit
  -h, --help                           Show this help
`);
}

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  let targetDir = ".";
  let hasTarget = false;
  let format: ParsedCliArgs["format"] = "text";
  let failOn: FailThreshold = "any";
  let registryPath: string | null = null;
  let registryOnly = false;
  let baselinePath: string | undefined;
  let outputPath: string | undefined;
  let updateBaseline = false;
  const ignorePaths: string[] = [];
  let stdinFilename: string | undefined;
  let includeJson = false;
  let includeJsonc = false;
  let advisoryModelOptions = false;
  let asOfDate: string | undefined;
  let listRules = false;
  let examples = false;
  let version = false;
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
    if (arg === "-V" || arg === "--version") {
      version = true;
      continue;
    }
    if (arg === "--examples") {
      examples = true;
      continue;
    }
    if (arg === "--list-rules") {
      listRules = true;
      continue;
    }
    if (/^--(?:(?:write|update)-)?baseline(?:=|$)/.test(arg)) {
      if (baselinePath || outputPath) throw new Error("Choose one baseline option");
      const [value, next] = arg.includes("=")
        ? ([arg.slice(arg.indexOf("=") + 1), i] as const)
        : takeValue(arg, i);
      if (!value) throw new Error("Missing baseline path");
      if (arg.startsWith("--write-")) {
        outputPath = value;
        updateBaseline = false;
      } else if (arg.startsWith("--update-")) {
        outputPath = value;
        updateBaseline = true;
      } else {
        baselinePath = value;
      }
      i = next;
      continue;
    }
    if (arg === "--advisory-model-options") {
      advisoryModelOptions = true;
      continue;
    }
    if (arg === "--include-jsonc") {
      includeJsonc = true;
      continue;
    }
    if (arg === "--include-json") {
      includeJson = true;
      continue;
    }
    if (arg === "--ignore" || arg.startsWith("--ignore=")) {
      const [value, next] = arg.includes("=")
        ? ([arg.slice(9), i] as const)
        : takeValue(arg, i);
      if (!value.trim()) throw new Error("Missing ignore path");
      ignorePaths.push(value);
      i = next;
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
    if (/^--registry(?:-only)?(?:=|$)/.test(arg)) {
      if (registryPath) throw new Error("Choose one registry option");
      const [value, next] = arg.includes("=")
        ? ([arg.slice(arg.indexOf("=") + 1), i] as const)
        : takeValue(arg, i);
      if (!value) throw new Error("Missing registry path");
      registryPath = value;
      registryOnly = arg.startsWith("--registry-only");
      i = next;
      continue;
    }
    if (arg === "--stdin-filename" || arg.startsWith("--stdin-filename=")) {
      if (stdinFilename !== undefined) throw new Error("Choose one --stdin-filename");
      if (arg.includes("=")) stdinFilename = arg.slice("--stdin-filename=".length);
      else [stdinFilename, i] = takeValue(arg, i);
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
    if (arg !== "-" && arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    }
    if (hasTarget) throw new Error("Supply one scan target");
    targetDir = arg;
    hasTarget = true;
  }

  return {
    targetDir,
    format,
    failOn,
    registryPath,
    registryOnly,
    baselinePath,
    outputPath,
    updateBaseline,
    ignorePaths,
    ...(stdinFilename !== undefined && { stdinFilename }),
    includeJson,
    includeJsonc,
    advisoryModelOptions,
    asOfDate,
    listRules,
    examples,
    version,
    help,
  };
}

export function runCli(argv: string[]): number {
  if (argv.includes("--verify-speech")) {
    if (argv.length !== 2 || argv[0] !== "--verify-speech" || !argv[1] || argv[1].startsWith("--"))
      throw new Error("Use --verify-speech <traces.json|-> without scan flags");
    let traces: unknown;
    try {
      const bytes = fs.readFileSync(argv[1] === "-" ? 0 : argv[1]);
      traces = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
      throw new Error("Cannot read speech traces as UTF-8 JSON");
    }
    const report = verifySpeechMigration(traces);
    console.log(JSON.stringify(report, null, 2));
    return report.status === "verified" ? 0 : report.status === "blocked" ? 1 : 2;
  }
  const parsed = parseCliArgs(argv);
  if (parsed.help) {
    printUsage();
    return 0;
  }
  if (parsed.version) {
    console.log(`sunsetscan ${PACKAGE_VERSION}`);
    return 0;
  }
  let extraRules: DeprecationRule[] = [];
  if (parsed.registryPath) {
    const raw = fs.readFileSync(path.resolve(parsed.registryPath), "utf8");
    const loaded = JSON.parse(raw) as unknown;
    if (!Array.isArray(loaded) || !loaded.length) {
      throw new Error("Registry JSON must contain a nonempty array of rules");
    }
    extraRules = loaded as DeprecationRule[];
  }

  if (parsed.examples && parsed.registryOnly)
    throw new Error("Use either --examples or --registry-only");
  if (parsed.examples)
    console.error("Example rules contain unverified deadlines. Use for demos only.");
  const rules = parsed.registryOnly
    ? extraRules
    : [...DEFAULT_RULES, ...(parsed.examples ? EXAMPLE_RULES : []), ...extraRules];
  if (parsed.listRules) {
    validateRules(rules);
    if (parsed.format === "json") console.log(JSON.stringify(rules, null, 2));
    else
      for (const rule of rules) {
        console.log(
          `${rule.id} [${rule.provider}] ${rule.sunsetDate} ${rule.values?.join(", ") ?? rule.propertyName ?? rule.pattern ?? rule.kind} ${rule.referenceUrl ?? ""}`,
        );
      }
    return 0;
  }
  if (parsed.advisoryModelOptions && !parsed.includeJson && !parsed.includeJsonc)
    throw new Error("--advisory-model-options requires --include-json or --include-jsonc");
  const options = { asOfDate: parsed.asOfDate, rulesOverride: rules };
  if (parsed.targetDir === "-" && (parsed.includeJson || parsed.includeJsonc))
    throw new Error("JSON discovery requires a filesystem target");
  if (parsed.targetDir === "-" && parsed.ignorePaths.length) {
    throw new Error("--ignore only applies to directory scans");
  }
  if (parsed.stdinFilename !== undefined && parsed.targetDir !== "-") {
    throw new Error("--stdin-filename requires piped input (-)");
  }
  const full = parsed.targetDir === "-"
    ? scanStdin(fs.readFileSync(0), options, parsed.stdinFilename)
    : scanDirectory(parsed.targetDir, {
        ...options,
        ignorePaths: parsed.ignorePaths,
        includeJson: parsed.includeJson,
        includeJsonc: parsed.includeJsonc,
        advisoryModelOptions: parsed.advisoryModelOptions,
      });

  if (!full.filesScanned) throw new Error("No supported source files found");
  if (parsed.outputPath) {
    const payload = JSON.stringify(createBaseline(full), null, 2) + "\n";
    if (parsed.updateBaseline) {
      const resolvedOut = path.resolve(parsed.outputPath);
      const tmpPath = path.join(
        path.dirname(resolvedOut),
        `.sunsetscan-baseline.${process.pid}.${Date.now()}.tmp`,
      );
      try {
        fs.writeFileSync(tmpPath, payload, { flag: "wx" });
        fs.renameSync(tmpPath, resolvedOut);
      } catch (err) {
        if (fs.existsSync(tmpPath)) fs.rmSync(tmpPath, { force: true });
        throw err;
      }
      console.log(`Updated ${full.findings.length} finding(s) in ${parsed.outputPath}`);
    } else {
      fs.writeFileSync(parsed.outputPath, payload, { flag: "wx" });
      console.log(`Saved ${full.findings.length} finding(s) to ${parsed.outputPath}`);
    }
    return 0;
  }
  const report = parsed.baselinePath
    ? compareBaseline(full, JSON.parse(fs.readFileSync(parsed.baselinePath, "utf8")))
    : full;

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
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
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
