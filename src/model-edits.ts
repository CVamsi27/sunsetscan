import ts from "typescript";
import type { ScanFinding } from "./types.ts";

const tests = {
  fallback: "Test with the model override unset.",
  "parameter-default": "Test with the model argument omitted.",
  "model-field": "Check the model field sent to the provider.",
  "provider-call": "Check the model selected by the provider client.",
};
type Role = keyof typeof tests;
export interface ModelEditWarning extends Pick<ScanFinding,
  "ruleId" | "provider" | "filePath" | "line" | "column" | "sunsetDate" | "urgency" | "referenceUrl"> {
  role: Role;
  change: "added" | "role-changed";
  suggestion: string;
}

export interface ModelUse {
  finding: ScanFinding;
  role: Role | "reference";
}

function namesModel(node: ts.Node): boolean {
  const name = ts.isPropertyAccessExpression(node) ? node.name : node;
  return ts.isIdentifier(name) && (/^(model|modelId)$/i.test(name.text) || /(?:_MODEL(?:_ID)?|Model(?:Id)?)$/.test(name.text));
}

// These are local syntax hints. Do not infer the endpoint behind a proxy or alias.
export function modelRole(node: ts.Node, provider: string): ModelUse["role"] {
  let fallback = false;
  let parent = node.parent;
  while (
    (ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) ||
      ts.isSatisfiesExpression(parent) || ts.isTypeAssertionExpression(parent) ||
      ts.isNonNullExpression(parent)) && parent.expression === node
  ) {
    node = parent;
    parent = node.parent;
  }
  if (ts.isBinaryExpression(parent) && parent.right === node &&
    (parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
     parent.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
    if (namesModel(parent.left)) return "fallback";
    node = parent;
    parent = node.parent;
    fallback = true;
    if (ts.isVariableDeclaration(parent) && namesModel(parent.name)) return "fallback";
  }

  if (ts.isParameter(parent) && parent.initializer === node && ts.isIdentifier(parent.name) &&
    /^(model|modelId)$/i.test(parent.name.text)) return fallback ? "fallback" : "parameter-default";

  if (ts.isPropertyAssignment(parent) && parent.initializer === node &&
    (ts.isIdentifier(parent.name) || ts.isStringLiteral(parent.name)) &&
    parent.name.text === "model") return fallback ? "fallback" : "model-field";

  if (ts.isCallExpression(parent) && parent.arguments[0] === node) {
    const callee = parent.expression;
    const client = ts.isPropertyAccessExpression(callee) && callee.name.text === "languageModel"
      ? callee.expression : callee;
    if (ts.isIdentifier(client) && client.text === provider) return fallback ? "fallback" : "provider-call";
  }
  return "reference";
}

function identity({ finding }: ModelUse): string {
  return JSON.stringify([finding.ruleId, finding.matchedText]);
}

export function compareModelUses(before: ModelUse[], after: ModelUse[]): ModelEditWarning[] {
  // Reserve every unchanged use first, even if it occurs later in the edited file.
  const counts = new Map<string, number>();
  const remaining = new Map<string, number>();
  for (const use of before) {
    const key = identity(use);
    const roleKey = key + use.role;
    counts.set(roleKey, (counts.get(roleKey) ?? 0) + 1);
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  const added = after.filter((use) => {
    const key = identity(use);
    const roleKey = key + use.role;
    const count = counts.get(roleKey) ?? 0;
    if (!count) return true;
    counts.set(roleKey, count - 1);
    remaining.set(key, remaining.get(key)! - 1);
    return false;
  });

  const warnings: ModelEditWarning[] = [];
  for (const use of added) {
    const { finding, role } = use;
    if (role === "reference") continue;
    const key = identity(use);
    const prior = remaining.get(key) ?? 0;
    if (prior) remaining.set(key, prior - 1);
    const { ruleId, provider, filePath, line, column, sunsetDate, urgency, referenceUrl } = finding;
    warnings.push({
      ruleId, provider, filePath, line, column, sunsetDate, urgency, referenceUrl, role,
      change: prior ? "role-changed" : "added",
      suggestion: tests[role] + " Verify the provider's migration guidance and rerun your evaluations.",
    });
  }
  return warnings;
}
