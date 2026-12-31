import { validateRules, validDate } from "./registry/validate.ts";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { DEFAULT_RULES } from "./registry/default-rules.ts";
import type {
  DeprecationRule,
  ModelContext,
  ScanFinding,
  ScanOptions,
  ScanReport,
  UrgencyLevel,
} from "./types.ts";

const DEFAULT_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  "out",
  ".vercel",
]);
const HEADER_SETTER_METHODS = new Set(["set", "append", "setHeader"]);
const PROVIDER_MODEL_PREFIX = /^(?:openai|anthropic|google|google-genai|gemini|vertex|models)[/:](.+)$/i;
const URL_MODEL_SEGMENT = /(?:^|\/)models\/([a-z0-9][a-z0-9._-]*)(?=[:/?#]|$)/gi;
const SUPPRESSION_DIRECTIVE =
  /^(?:sunsetscan-ignore-(next-line|line))(?:\s+(?!--)([a-z0-9_.-]+(?:[\s,]+[a-z0-9_.-]+)*))?(?:\s+--.*)?$/i;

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

function getObjectPropertyName(
  name: ts.PropertyName,
  constStrings: ReadonlyMap<string, string>,
): string | null {
  if (ts.isComputedPropertyName(name)) return resolveStringValue(name.expression, constStrings);
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  return null;
}

function unwrapExpression(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

// Reuse partial results when a dynamic chain falls back to visiting its children.
const staticStrings = new WeakMap<ts.BinaryExpression | ts.TemplateExpression, string | null>();

function unwrapStringLiteral(expr: ts.Expression): string | null {
  const inner = unwrapExpression(expr);
  if (ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) {
    return inner.text;
  }
  if (ts.isTemplateExpression(inner)) {
    // A tag can change the meaning of both the strings and substitutions.
    if (ts.isTaggedTemplateExpression(inner.parent)) return null;
    const known = staticStrings.get(inner);
    if (known !== undefined) return known;
    let value = inner.head.text;
    for (const span of inner.templateSpans) {
      const part = unwrapStringLiteral(span.expression);
      if (part === null) {
        staticStrings.set(inner, null);
        return null;
      }
      value += part + span.literal.text;
    }
    staticStrings.set(inner, value);
    return value;
  }
  if (ts.isBinaryExpression(inner) && inner.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const known = staticStrings.get(inner);
    if (known !== undefined) return known;
    const left = unwrapStringLiteral(inner.left);
    const right = left === null ? null : unwrapStringLiteral(inner.right);
    const value = left !== null && right !== null ? left + right : null;
    staticStrings.set(inner, value);
    return value;
  }
  return null;
}

function resolveStringValue(
  expr: ts.Expression,
  constStrings: ReadonlyMap<string, string>,
): string | null {
  const direct = unwrapStringLiteral(expr);
  if (direct !== null) return direct;
  const inner = unwrapExpression(expr);
  if (ts.isIdentifier(inner)) {
    return constStrings.get(inner.text) ?? null;
  }
  return null;
}

function extractModelCandidates(text: string): string[] {
  const candidates = [text];
  const prefixMatch = PROVIDER_MODEL_PREFIX.exec(text);
  if (prefixMatch?.[1]) {
    candidates.push(prefixMatch[1]);
  }
  // A query or fragment can contain another path, e.g. a return URL.
  const modelPath = text.split(/[?#]/, 1)[0]!;
  URL_MODEL_SEGMENT.lastIndex = 0;
  let urlMatch: RegExpExecArray | null;
  while ((urlMatch = URL_MODEL_SEGMENT.exec(modelPath)) !== null) {
    if (urlMatch[1]) {
      candidates.push(urlMatch[1]);
    }
  }
  return candidates;
}

function collectConstStrings(sourceFile: ts.SourceFile): Map<string, string> {
  const bindings = new Map<string, string | null>();
  const record = (name: ts.Identifier, value: string | null): void => {
    if (bindings.has(name.text)) {
      bindings.set(name.text, null);
    } else {
      bindings.set(name.text, value);
    }
  };
  const walk = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const list = node.parent;
      const isConst =
        ts.isVariableDeclarationList(list) && Boolean(list.flags & ts.NodeFlags.Const);
      const value = isConst && node.initializer ? unwrapStringLiteral(node.initializer) : null;
      record(node.name, value);
    } else if (ts.isParameter(node) && ts.isIdentifier(node.name)) {
      record(node.name, null);
    } else if (ts.isFunctionDeclaration(node) && node.name) {
      record(node.name, null);
    } else if (ts.isClassDeclaration(node) && node.name) {
      record(node.name, null);
    } else if (ts.isImportClause(node) && node.name) {
      record(node.name, null);
    } else if (ts.isImportSpecifier(node)) {
      record(node.name, null);
    } else if (ts.isNamespaceImport(node)) {
      record(node.name, null);
    } else if (ts.isBindingElement(node) && ts.isIdentifier(node.name)) {
      record(node.name, null);
    }
    ts.forEachChild(node, walk);
  };
  walk(sourceFile);
  const result = new Map<string, string>();
  for (const [k, v] of bindings) {
    if (v !== null) result.set(k, v);
  }
  return result;
}

function collectInlineSuppressions(sourceFile: ts.SourceFile): Map<number, "*" | Set<string>> {
  const suppressions = new Map<number, "*" | Set<string>>();
  const text = sourceFile.text;
  if (!/sunsetscan-ignore-/i.test(text)) return suppressions;
  const seenRanges = new Set<string>();

  const inspectRanges = (ranges: readonly ts.CommentRange[] | undefined): void => {
    if (!ranges) return;
    for (const range of ranges) {
      const key = `${range.pos}:${range.end}`;
      if (seenRanges.has(key)) continue;
      seenRanges.add(key);
      const raw = text.slice(range.pos, range.end);
      const body = raw
        .replace(/^\/\/|^\/\*/, "")
        .replace(/\*\/$/, "")
        .trim();
      const match = SUPPRESSION_DIRECTIVE.exec(body);
      if (!match) continue;
      const mode = match[1]!.toLowerCase();
      const targetLine =
        mode === "next-line"
          ? sourceFile.getLineAndCharacterOfPosition(range.end).line + 2
          : sourceFile.getLineAndCharacterOfPosition(range.pos).line + 1;
      const rawRules = match[2];
      if (!rawRules) {
        suppressions.set(targetLine, "*");
        continue;
      }
      const existing = suppressions.get(targetLine);
      if (existing === "*") continue;
      const set = existing ?? new Set<string>();
      for (const id of rawRules.split(/[\s,]+/)) {
        if (id) set.add(id);
      }
      suppressions.set(targetLine, set);
    }
  };

  const walk = (node: ts.Node): void => {
    inspectRanges(ts.getLeadingCommentRanges(text, node.getFullStart()));
    inspectRanges(ts.getTrailingCommentRanges(text, node.getEnd()));
    ts.forEachChild(node, walk, (nodes) => {
      if (nodes.length > 1 || nodes.hasTrailingComma) {
        // The AST walk skips list separators, but comments can follow those tokens.
        const list = node.getChildren(sourceFile).find(
          (child) => child.kind === ts.SyntaxKind.SyntaxList && child.pos === nodes.pos && child.end === nodes.end,
        );
        for (const child of list?.getChildren(sourceFile) ?? []) {
          if (child.kind === ts.SyntaxKind.CommaToken) {
            inspectRanges(ts.getTrailingCommentRanges(text, child.getEnd()));
          }
        }
      }
      for (const child of nodes) walk(child);
    });
  };
  walk(sourceFile);
  return suppressions;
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

function compileRulePatterns(rules: readonly DeprecationRule[]): Map<string, RegExp> {
  const compiled = new Map<string, RegExp>();
  for (const rule of rules) {
    if (rule.kind === "string_pattern" && rule.pattern) {
      compiled.set(rule.id, new RegExp(rule.pattern, "i"));
    }
  }
  return compiled;
}

/**
 * Scans an in-memory TypeScript, JavaScript, JSON or JSONC source string using the TypeScript AST parser.
 * Comments are excluded automatically because TypeScript does not emit them as AST nodes.
 */
export function scanSourceText(
  code: string,
  filePath: string,
  options: ScanOptions = {},
): ScanFinding[] {
  const asOfDate = toIsoDate(options.asOfDate);
  const rules = resolveRules(options);
  return scanFile(code, filePath, asOfDate, rules, compileRulePatterns(rules), options);
}

function isMisplacedHashbang(code: string, errorLine: number): boolean {
  if (errorLine === 1) return false;
  const lines = code.split(/\r?\n/);
  const target = lines[errorLine - 1];
  return typeof target === "string" && target.startsWith("#!");
}

// Normalize a copy only for validation. Scan the original text for locations.
// Tokenizing keeps URLs, commas and comment delimiters inside strings intact.
function normalizeJsonc(code: string): string {
  const { SyntaxKind: kind } = ts;
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, code);
  const parts: string[] = [];
  let previous: ts.SyntaxKind = kind.Unknown;
  let comma = -1;
  for (let token = scanner.scan(); token !== kind.EndOfFileToken; token = scanner.scan()) {
    if (token === kind.SingleLineCommentTrivia || token === kind.MultiLineCommentTrivia) {
      if (scanner.isUnterminated()) throw Error("Unterminated comment");
      // A space prevents two number fragments from becoming one valid literal.
      parts.push(" ");
      continue;
    }
    if (token !== kind.WhitespaceTrivia && token !== kind.NewLineTrivia) {
      if (comma >= 0 && (token === kind.CloseBracketToken || token === kind.CloseBraceToken)) {
        parts[comma] = "";
      }
      // Reject empty slots such as [,] and {,}. JSON.parse checks all other syntax.
      comma = token === kind.CommaToken && previous !== kind.OpenBracketToken &&
        previous !== kind.OpenBraceToken ? parts.length : -1;
      previous = token;
    }
    parts.push(scanner.getTokenText());
  }
  return parts.join("");
}

function jsonKey(value: ts.Node): string | undefined {
  const prop = value.parent;
  return ts.isPropertyAssignment(prop) && ts.isStringLiteral(prop.name) ? prop.name.text : undefined;
}

function modelField(key: string | undefined): boolean {
  return !!key && /^(?:default|chat|transcription|speech|tts|embedding|image)?[_-]?model(?:[_-]?(?:name|id))?$/i.test(key);
}

function markedSelection(item: ts.ObjectLiteralExpression): boolean {
  return item.properties.some(prop =>
    ts.isPropertyAssignment(prop) && ts.isStringLiteral(prop.name) &&
    /^(?:is[_-]?)?(?:selected|default)$/i.test(prop.name.text) &&
    prop.initializer.kind === ts.SyntaxKind.TrueKeyword
  );
}

// Only direct members of a model selector qualify. A nested model reference
// in the metadata of a choice might itself control a separate request.
function modelOptions(array: ts.ArrayLiteralExpression): boolean {
  const key = jsonKey(array);
  return (key === "options" || key === "choices") && modelField(jsonKey(array.parent.parent));
}

function repeatsOptionName(node: ts.StringLiteral, array: ts.ArrayLiteralExpression): boolean {
  if (jsonKey(array) !== "reasoning_models") return false;
  const metadata = array.parent.parent;
  if (jsonKey(metadata) !== "metadata") return false;
  const item = metadata.parent.parent;
  if (!ts.isObjectLiteralExpression(item) || !ts.isArrayLiteralExpression(item.parent) ||
      !modelOptions(item.parent) || markedSelection(item)) return false;
  return item.properties.some(prop =>
    ts.isPropertyAssignment(prop) && ts.isStringLiteral(prop.name) && prop.name.text === "name" &&
    ts.isStringLiteral(prop.initializer) && prop.initializer.text === node.text
  );
}

// Return a structural hint without emitting arbitrary keys or sibling values.
// A setting can still belong to a fixture.
function jsonModelContext(node: ts.Node): ModelContext {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isPropertyAssignment(parent) && ts.isStringLiteral(parent.name) &&
        ["observations", "response_metadata", "frames", "recordings"].includes(parent.name.text)) {
      return "record";
    }
  }
  if (!ts.isStringLiteral(node)) return "unknown";
  const key = jsonKey(node);
  if (modelField(key)) return "setting";
  if ((key === "value" || key === "default") && modelField(jsonKey(node.parent.parent))) return "setting";

  let item: ts.StringLiteral | ts.ObjectLiteralExpression = node;
  if (key && ["name", "id", "value", "llm_name"].includes(key)) {
    const object = node.parent.parent;
    if (ts.isObjectLiteralExpression(object)) item = object;
  }
  const array = item.parent;
  if (!ts.isArrayLiteralExpression(array)) return "unknown";
  const list = jsonKey(array);
  if (list === "models" || list === "llm") return "list";
  if (list === "value" && modelField(jsonKey(array.parent.parent))) return "setting";
  if (modelOptions(array)) return ts.isObjectLiteralExpression(item) && markedSelection(item) ? "setting" : "option";
  if (item === node && (list === "enum" || repeatsOptionName(node, array))) return "option";
  return "unknown";
}

function scanFile(
  code: string,
  filePath: string,
  asOfDate: string,
  rules: DeprecationRule[],
  compiledPatterns: ReadonlyMap<string, RegExp>,
  { includeJsonc, advisoryModelOptions }: ScanOptions = {},
): ScanFinding[] {
  const ext = path.extname(filePath).toLowerCase();
  const json = ext === ".json" || ext === ".jsonc";
  if (json) {
    // The TypeScript parser also accepts comments and trailing commas.
    // Do not forward JSON.parse errors, which may contain source fragments.
    try {
      JSON.parse(includeJsonc ? normalizeJsonc(code) : code);
    } catch {
      throw Error("Cannot parse " + filePath);
    }
  }
  const sourceFile = ts.createSourceFile(
    filePath, code, ts.ScriptTarget.Latest, true, json ? ts.ScriptKind.JSON : undefined,
  );

  // TypeScript returns a recovery tree even for truncated or invalid input.
  // Require diagnostics to be available before reporting a successful scan.
  const { parseDiagnostics } = sourceFile as ts.SourceFile & {
    parseDiagnostics?: readonly ts.Diagnostic[];
  };
  if (!parseDiagnostics) throw Error("TypeScript parser did not expose syntax diagnostics");
  if (parseDiagnostics.length) {
    const pos = sourceFile.getLineAndCharacterOfPosition(parseDiagnostics[0].start ?? 0);
    const line = pos.line + 1;
    const column = pos.character + 1;
    const location = filePath + ":" + line + ":" + column;
    // A hashbang is only legal on line 1. Node and every ESM loader reject a
    // file that puts `#!/usr/bin/env node` on a later line, so name the cause
    // instead of reporting a bare parse failure.
    if (column === 1 && isMisplacedHashbang(code, line)) {
      throw Error(
        "Cannot parse " +
          location +
          ": hashbang must be on line 1, found it on line " +
          line +
          " (this file cannot be executed by node)",
      );
    }
    throw Error("Cannot parse " + location);
  }
  const findings: ScanFinding[] = [];
  const dedupe = new Set<string>();
  const constStrings = collectConstStrings(sourceFile);
  const suppressions = collectInlineSuppressions(sourceFile);

  function addFinding(rule: DeprecationRule, node: ts.Node, matchedText: string): void {
    const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    const line = pos.line + 1;
    const column = pos.character + 1;
    const suppressed = suppressions.get(line);
    if (suppressed === "*" || (suppressed && suppressed.has(rule.id))) {
      return;
    }
    const key = `${rule.id}:${filePath}:${line}:${column}:${matchedText}`;
    if (dedupe.has(key)) {
      return;
    }
    dedupe.add(key);

    const { daysUntilSunset, urgency } = computeUrgency(rule.sunsetDate, asOfDate);
    const modelContext = json && rule.kind === "model_id" ? jsonModelContext(node) : undefined;
    findings.push({
      ...(modelContext && { modelContext }),
      ...(advisoryModelOptions && modelContext === "option" && { advisory: true }),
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

  function checkApiVersion(propName: string, rawVal: string, node: ts.Node): void {
    const val = rawVal.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      return;
    }
    for (const rule of rules) {
      if (
        rule.kind === "api_version" &&
        (rule.ignorePropertyCase
          ? rule.propertyName?.toLowerCase() === propName.toLowerCase()
          : rule.propertyName === propName) &&
        (rule.versionEquals
          ? val === rule.versionEquals
          : !!rule.maxDeprecatedVersion && val <= rule.maxDeprecatedVersion)
      ) {
        addFinding(rule, node, `${propName}: "${val}"`);
      }
    }
  }

  function matchLiteralValue(text: string, node: ts.Node): void {
    const modelCandidates = extractModelCandidates(text);
    for (const rule of rules) {
      if (rule.kind === "model_id") {
        for (const candidate of modelCandidates) {
          if (rule.values?.includes(candidate)) {
            addFinding(rule, node, candidate);
          }
        }
      } else if (rule.kind === "string_pattern") {
        let matchedValue = false;
        if (rule.values) {
          for (const val of rule.values) {
            if (text.includes(val)) {
              matchedValue = true;
              addFinding(rule, node, val);
            }
          }
        }
        if (!matchedValue) {
          const match = compiledPatterns.get(rule.id)?.exec(text);
          if (match) addFinding(rule, node, match[0]);
        }
      }
    }
  }

  function checkHeaderPair(key: ts.Expression, value: ts.Expression, node: ts.Node) {
    const name = resolveStringValue(key, constStrings);
    const version = resolveStringValue(value, constStrings);
    if (name !== null && version !== null) checkApiVersion(name, version, node);
  }

  // A tuple is only a header in a Headers initializer or a headers property.
  function checkHeaderList(expr: ts.Expression) {
    const list = unwrapExpression(expr);
    if (!ts.isArrayLiteralExpression(list)) return;
    for (const element of list.elements) {
      const pair = unwrapExpression(element);
      if (ts.isArrayLiteralExpression(pair) && pair.elements.length === 2) {
        checkHeaderPair(pair.elements[0]!, pair.elements[1]!, pair);
      }
    }
  }

  function visit(node: ts.Node): void {
    if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "Headers" &&
      node.arguments?.[0]
    ) {
      checkHeaderList(node.arguments[0]);
    }

    if (ts.isPropertyAssignment(node)) {
      const propName = getObjectPropertyName(node.name, constStrings);
      if (propName === "headers") checkHeaderList(node.initializer);
      if (propName) {
        const rawVal = resolveStringValue(node.initializer, constStrings);
        if (rawVal !== null) {
          checkApiVersion(propName, rawVal, node);
        }
      }
    }

    if (json && ts.isPropertyAssignment(node)) {
      // A model catalog key can name a disabled route. Scan values only.
      visit(node.initializer);
      return;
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
              const innerArg = unwrapExpression(arg);
              if (!ts.isObjectLiteralExpression(innerArg)) {
                continue;
              }
              for (const prop of innerArg.properties) {
                if (
                  (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) &&
                  getObjectPropertyName(prop.name, constStrings) === rule.deprecatedArg
                ) {
                  addFinding(rule, prop, `${rule.methodChain}({ ${rule.deprecatedArg} })`);
                }
              }
            }
          } else if (rule.kind === "string_pattern") {
            const match = compiledPatterns.get(rule.id)?.exec(chain);
            if (match) addFinding(rule, node.expression, match[0]);
          }
        }
      }

      const method = ts.isPropertyAccessExpression(node.expression)
        ? node.expression.name.text
        : ts.isElementAccessExpression(node.expression)
          ? unwrapStringLiteral(node.expression.argumentExpression)
          : null;
      if (method && HEADER_SETTER_METHODS.has(method) && node.arguments.length >= 2) {
        checkHeaderPair(node.arguments[0]!, node.arguments[1]!, node);
      }
    }

    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isElementAccessExpression(node.left)
    ) {
      checkHeaderPair(node.left.argumentExpression, node.right, node);
    }

    if (
      ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isBinaryExpression(node) || ts.isTemplateExpression(node)
    ) {
      const literal = unwrapStringLiteral(node);
      if (literal !== null) {
        matchLiteralValue(literal, node);
        return;
      }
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

function normalizeIgnorePaths(ignorePaths?: string[]): string[] {
  if (!ignorePaths) return [];
  const normalized: string[] = [];
  for (const raw of ignorePaths) {
    const cleaned = raw
      .trim()
      .replaceAll("\\", "/")
      .replace(/^(?:\.\/)+/, "")
      .replace(/^\/+|\/+$/g, "");
    if (cleaned) {
      normalized.push(cleaned);
    }
  }
  return normalized;
}

function isIgnoredPath(relPath: string, entryName: string, ignorePaths: readonly string[]): boolean {
  for (const pattern of ignorePaths) {
    if (pattern.includes("/")) {
      if (relPath === pattern || relPath.startsWith(pattern + "/")) {
        return true;
      }
    } else if (entryName === pattern || relPath === pattern || relPath.startsWith(pattern + "/")) {
      return true;
    }
  }
  return false;
}

function collectSourceFiles(
  currentDir: string,
  rootDir: string,
  extensions: Set<string>,
  ignorePaths: readonly string[],
  out: string[],
): void {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    const relPath = path.relative(rootDir, fullPath).replaceAll("\\", "/");
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name) && !isIgnoredPath(relPath, entry.name, ignorePaths)) {
        collectSourceFiles(fullPath, rootDir, extensions, ignorePaths, out);
      }
    } else if (entry.isFile()) {
      if (
        extensions.has(path.extname(entry.name).toLowerCase()) &&
        !isIgnoredPath(relPath, entry.name, ignorePaths)
      ) {
        out.push(fullPath);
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
  const compiledPatterns = compileRulePatterns(rules);
  const ignorePaths = normalizeIgnorePaths(options.ignorePaths);
  const extensions = options.extensions
    ? new Set(options.extensions.map((ext) => (ext.startsWith(".") ? ext : `.${ext}`)))
    : new Set(DEFAULT_EXTENSIONS);
  if (options.includeJson || options.includeJsonc) extensions.add(".json");
  if (options.includeJsonc) extensions.add(".jsonc");

  const files: string[] = [];
  const stat = fs.statSync(resolvedRoot);
  if (stat.isFile()) {
    if (!extensions.has(path.extname(resolvedRoot).toLowerCase()))
      throw Error("Unsupported source extension");
    files.push(resolvedRoot);
  } else {
    collectSourceFiles(resolvedRoot, resolvedRoot, extensions, ignorePaths, files);
  }
  files.sort();

  const findings: ScanFinding[] = [];
  for (const absFile of files) {
    const relPath = stat.isFile() ? path.basename(absFile) : path.relative(resolvedRoot, absFile);
    const code = decodeSource(fs.readFileSync(absFile), relPath);
    findings.push(...scanFile(code, relPath, asOfDate, rules, compiledPatterns, options));
  }

  return makeReport(resolvedRoot, asOfDate, files.length, rules.length, findings);
}

function decodeSource(bytes: Uint8Array, file: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw Error("Invalid UTF-8 encoding in " + file);
  }
}

export function scanStdin(bytes: Uint8Array, options: ScanOptions = {}, name = "stdin.ts"): ScanReport {
  if (/[\\:\x00-\x1f\x7f]/.test(name) ||
      name.split("/").some((part) => !part || part === "." || part === "..") ||
      !DEFAULT_EXTENSIONS.has(path.extname(name).toLowerCase())) {
    throw Error("Expected a relative JS or TS path for --stdin-filename");
  }
  const code = decodeSource(bytes, name);
  if (!code.trim() || code.includes("\0")) throw Error("Expected nonempty source in " + name);
  const asOfDate = toIsoDate(options.asOfDate);
  const rules = resolveRules(options);
  const findings = scanFile(code, name, asOfDate, rules, compileRulePatterns(rules));
  return makeReport(name, asOfDate, 1, rules.length, findings);
}

function makeReport(
  rootDir: string,
  asOfDate: string,
  filesScanned: number,
  rulesApplied: number,
  findings: ScanFinding[],
): ScanReport {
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
    rootDir,
    asOfDate,
    filesScanned,
    rulesApplied,
    findings,
    countsByUrgency,
  };
}
