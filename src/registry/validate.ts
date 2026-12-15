import type { DeprecationRule } from "../types.ts";

export function validDate(value: string): string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  ) {
    throw new Error("Expected a valid calendar date (YYYY-MM-DD)");
  }
  return value;
}

function text(value: unknown): value is string {
  return typeof value === "string" && !!value.trim();
}

export function validateRules(rules: readonly DeprecationRule[]) {
  const ids = new Set<string>();
  for (const rule of rules) {
    if (!rule || ![rule.id, rule.provider, rule.message, rule.replacement].every(text)) {
      throw new Error("Each rule requires an ID, provider, message and replacement");
    }
    if (ids.has(rule.id)) throw new Error(`Duplicate rule ID: ${rule.id}`);
    ids.add(rule.id);
    validDate(rule.sunsetDate);
    if (rule.reviewedOn !== undefined) validDate(rule.reviewedOn);
    if (rule.ignorePropertyCase !== undefined && typeof rule.ignorePropertyCase !== "boolean") {
      throw new Error("ignorePropertyCase must be a boolean");
    }
    const values = rule.values;
    if (values !== undefined && (!Array.isArray(values) || !values.length || !values.every(text))) {
      throw new Error(`Invalid values for ${rule.id}`);
    }
    switch (rule.kind) {
      case "model_id":
        if (values) continue;
        break;
      case "string_pattern":
        if (rule.pattern !== undefined) {
          if (!text(rule.pattern)) break;
          new RegExp(rule.pattern, "i");
          continue;
        }
        if (values) continue;
        break;
      case "api_version":
        if (
          !text(rule.propertyName) ||
          (rule.maxDeprecatedVersion !== undefined && rule.versionEquals !== undefined)
        )
          break;
        validDate(rule.maxDeprecatedVersion ?? rule.versionEquals ?? "");
        continue;
      case "sdk_method_arg":
        if (text(rule.methodChain) && text(rule.deprecatedArg)) continue;
        break;
    }
    throw new Error(`Invalid match configuration for rule ${rule.id}`);
  }
}
