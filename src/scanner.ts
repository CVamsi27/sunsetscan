import { validateRules, validDate } from "./registry/validate.ts";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { DEFAULT_RULES } from "./registry/default-rules.ts";
import type {
  DeprecationRule,
  ScanFinding,
  ScanOptions,
  ScanReport,
  UrgencyLevel,
} from "./types.ts";

const DEFAULT_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const IGNORED_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage", ".next"]);

function toIsoDate(value?: string): string {
  return value === undefined ? new Date().toISOString().slice(0, 10) : validDate(value);
}

/**
 * Classifies sunset proximity relative to asOfDate (YYYY-MM-DD).
 */
export function computeUrgency(
  sunsetDate: string,
  asOfDate: string,
): { daysUntilSunset: number; urgency: UrgencyLevel } {
  const sunsetMs = Date.parse(validDate(sunsetDate));
  const asOfMs = Date.parse(validDate(asOfDate));
  const daysUntilSunset = (sunsetMs - asOfMs) / 86_400_000;

  let urgency: UrgencyLevel;
  if (daysUntilSunset <= 0) {
    urgency = "expired";
  } else if (daysUntilSunset <= 30) {
    urgency = "critical";
  } else if (daysUntilSunset <= 90) {
    urgency = "soon";
  } else {
    urgency = "upcoming";
  }

  return { daysUntilSunset, urgency };
}

function getPropertyChain(expr: ts.Expression): string {
  if (ts.isIdentifier(expr)) {
    return expr.text;
  }
  if (ts.isPropertyAccessExpression(expr)) {
    const left = getPropertyChain(expr.expression);
    return left ? `${left}.${expr.name.text}` : expr.name.text;
  }
  return "";
}

function getObjectPropertyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  return null;
}

function buildTemplatePreview(node: ts.TemplateExpression): string {
  let out = node.head.text;
  for (const span of node.templateSpans) {
    out += "${expr}" + span.literal.text;
  }
  return out;
}

function resolveRules(options: ScanOptions): DeprecationRule[] {
  const rules = options.rulesOverride ?? [...DEFAULT_RULES, ...(options.extraRules ?? [])];
  validateRules(rules);
  return rules;
}

/**
 * Scans an in-memory TypeScript or JavaScript source string using the TypeScript AST parser.
 * Comments are excluded automatically because TypeScript does not emit them as AST nodes.
 */
export function scanSourceText(
  code: string,
  filePath: string,
  options: ScanOptions = {},
): ScanFinding[] {
  const asOfDate = toIsoDate(options.asOfDate);
  return scanFile(code, filePath, asOfDate, resolveRules(options));
}

function scanFile(
  code: string,
  filePath: string,
  asOfDate: string,
  rules: DeprecationRule[],
): ScanFinding[] {
  const sourceFile = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);

  // TypeScript returns a recovery tree even for truncated or invalid input.
  // Require diagnostics to be available before reporting a successful scan.
  const { parseDiagnostics } = sourceFile as ts.SourceFile & {
    parseDiagnostics?: readonly ts.Diagnostic[];
  };
  if (!parseDiagnostics) throw Error("TypeScript parser did not expose syntax diagnostics");
  if (parseDiagnostics.length) {
    const pos = sourceFile.getLineAndCharacterOfPosition(parseDiagnostics[0].start ?? 0);
    throw Error("Cannot parse " + filePath + ":" + (pos.line + 1) + ":" + (pos.character + 1));
  }
  const findings: ScanFinding[] = [];
  const dedupe = new Set<string>();

  function addFinding(rule: DeprecationRule, node: ts.Node, matchedText: string): void {
    const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    const line = pos.line + 1;
    const column = pos.character + 1;
    const key = `${rule.id}:${filePath}:${line}:${column}:${matchedText}`;
    if (dedupe.has(key)) {
      return;
    }
    dedupe.add(key);

    const { daysUntilSunset, urgency } = computeUrgency(rule.sunsetDate, asOfDate);
    findings.push({
      ruleId: rule.id,
      provider: rule.provider,
      kind: rule.kind,
      filePath,
      line,
      column,
      matchedText,
      sunsetDate: rule.sunsetDate,
      daysUntilSunset,
      urgency,
      replacement: rule.replacement,
      message: rule.message,
      referenceUrl: rule.referenceUrl,
      reviewedOn: rule.reviewedOn,
    });
  }

  function matchLiteralValue(text: string, node: ts.Node): void {
    for (const rule of rules) {
      if (rule.kind === "model_id") {
        if (rule.values?.includes(text)) {
          addFinding(rule, node, text);
        }
      } else if (rule.kind === "string_pattern") {
        const literal = rule.values?.find((val) => text.includes(val));
        if (literal) {
          addFinding(rule, node, literal);
        } else if (rule.pattern) {
          const match = new RegExp(rule.pattern, "i").exec(text);
          if (match) addFinding(rule, node, match[0]);
        }
      }
    }
  }

  function visit(node: ts.Node): void {
    if (ts.isPropertyAssignment(node)) {
      const propName = getObjectPropertyName(node.name);
      if (
        propName &&
        (ts.isStringLiteral(node.initializer) ||
          ts.isNoSubstitutionTemplateLiteral(node.initializer))
      ) {
        const val = node.initializer.text.trim();
        for (const rule of rules) {
          if (
            rule.kind === "api_version" &&
            (rule.ignorePropertyCase
              ? rule.propertyName?.toLowerCase() === propName.toLowerCase()
              : rule.propertyName === propName) &&
            /^\d{4}-\d{2}-\d{2}$/.test(val) &&
            (rule.versionEquals
              ? val === rule.versionEquals
              : !!rule.maxDeprecatedVersion && val <= rule.maxDeprecatedVersion)
          ) {
            addFinding(rule, node, `${propName}: "${val}"`);
          }
        }
      }
    }

    if (ts.isCallExpression(node)) {
      const chain = getPropertyChain(node.expression);
      if (chain) {
        for (const rule of rules) {
          if (
            rule.kind === "sdk_method_arg" &&
            rule.methodChain &&
            rule.deprecatedArg &&
            (chain === rule.methodChain || chain.endsWith(`.${rule.methodChain}`))
          ) {
            for (const arg of node.arguments) {
              if (!ts.isObjectLiteralExpression(arg)) {
                continue;
              }
              for (const prop of arg.properties) {
                if (
                  (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) &&
                  getObjectPropertyName(prop.name) === rule.deprecatedArg
                ) {
                  addFinding(rule, prop, `${rule.methodChain}({ ${rule.deprecatedArg} })`);
                }
              }
            }
          } else if (
            rule.kind === "string_pattern" &&
            rule.pattern &&
            new RegExp(rule.pattern, "i").test(chain)
          ) {
            addFinding(rule, node.expression, chain);
          }
        }
      }
    }

    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      matchLiteralValue(node.text, node);
      return;
    }

    if (ts.isTemplateExpression(node)) {
      matchLiteralValue(buildTemplatePreview(node), node);
      for (const span of node.templateSpans) {
        visit(span.expression);
      }
      return;
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return findings;
}

function collectSourceFiles(rootDir: string, extensions: Set<string>, out: string[]): void {
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) {
        collectSourceFiles(path.join(rootDir, entry.name), extensions, out);
      }
    } else if (entry.isFile()) {
      if (extensions.has(path.extname(entry.name).toLowerCase())) {
        out.push(path.join(rootDir, entry.name));
      }
    }
  }
}

/**
 * Recursively scans a directory of TypeScript/JavaScript source files for API sunset risks.
 */
export function scanDirectory(rootDir: string, options: ScanOptions = {}): ScanReport {
  const resolvedRoot = path.resolve(rootDir);
  const asOfDate = toIsoDate(options.asOfDate);
  const rules = resolveRules(options);
  const extensions = options.extensions
    ? new Set(options.extensions.map((ext) => (ext.startsWith(".") ? ext : `.${ext}`)))
    : DEFAULT_EXTENSIONS;

  const files: string[] = [];
  const stat = fs.statSync(resolvedRoot);
  if (stat.isFile()) {
    if (!extensions.has(path.extname(resolvedRoot).toLowerCase()))
      throw Error("Unsupported source extension");
    files.push(resolvedRoot);
  } else {
    collectSourceFiles(resolvedRoot, extensions, files);
  }
  files.sort();

  const findings: ScanFinding[] = [];
  for (const absFile of files) {
    const relPath = stat.isFile() ? path.basename(absFile) : path.relative(resolvedRoot, absFile);
    const bytes = fs.readFileSync(absFile);
    let code: string;
    try {
      code = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw Error("Invalid UTF-8 encoding in " + relPath);
    }
    findings.push(...scanFile(code, relPath, asOfDate, rules));
  }

  const countsByUrgency: Record<UrgencyLevel, number> = {
    expired: 0,
    critical: 0,
    soon: 0,
    upcoming: 0,
  };
  for (const f of findings) {
    countsByUrgency[f.urgency] += 1;
  }

  return {
    rootDir: resolvedRoot,
    asOfDate,
    filesScanned: files.length,
    rulesApplied: rules.length,
    findings,
    countsByUrgency,
  };
}
