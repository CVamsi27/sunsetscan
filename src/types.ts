export type RuleMatchKind =
  | "api_version"
  | "model_id"
  | "string_pattern"
  | "sdk_method_arg";

export type UrgencyLevel = "expired" | "critical" | "soon" | "upcoming";

export type FailThreshold = "expired" | "critical" | "soon" | "any" | "none";

export interface DeprecationRule {
  id: string;
  provider: string;
  kind: RuleMatchKind;
  /** Date on which the endpoint/version/model sunsets (YYYY-MM-DD). */
  sunsetDate: string;
  /** Exact literal matches (used for model_id or string_pattern). */
  values?: string[];
  /** Substring or regex pattern matched against string literals / template text. */
  pattern?: string;
  /** Property name + max version string (for api_version rules, e.g. apiVersion <= 2022-11-15). */
  propertyName?: string;
  maxDeprecatedVersion?: string;
  versionEquals?: string;
  ignorePropertyCase?: boolean;
  /** SDK object/method chain + deprecated object-argument property (e.g. charges.create + source). */
  methodChain?: string;
  deprecatedArg?: string;
  replacement: string;
  message: string;
  referenceUrl?: string;
  reviewedOn?: string;
}

export type ModelContext = "setting" | "option" | "list" | "record" | "unknown";

export interface ScanOptions {
  asOfDate?: string;
  extraRules?: DeprecationRule[];
  rulesOverride?: DeprecationRule[];
  extensions?: string[];
  /** Include strict JSON configuration files in filesystem scans. */
  includeJson?: boolean;
  /** Include .json and .jsonc files with optional line or block comments. */
  includeJsonc?: boolean;
  /** Report JSON model options without failing the urgency threshold. */
  advisoryModelOptions?: boolean;
  /** Relative path prefixes or directory/file names to skip during directory scans. */
  ignorePaths?: string[];
}

export interface ScanFinding {
  ruleId: string;
  provider: string;
  kind: RuleMatchKind;
  filePath: string;
  line: number;
  column: number;
  matchedText: string;
  /** Structural hint for JSON model IDs only, never proof of a runtime call. */
  modelContext?: ModelContext;
  advisory?: true;
  sunsetDate: string;
  daysUntilSunset: number;
  urgency: UrgencyLevel;
  replacement: string;
  message: string;
  referenceUrl?: string;
  reviewedOn?: string;
}

export interface ScanReport {
  baseline?: { added: number; escalated: number; unchanged: number; resolved: number };
  rootDir: string;
  asOfDate: string;
  filesScanned: number;
  rulesApplied: number;
  findings: ScanFinding[];
  countsByUrgency: Record<UrgencyLevel, number>;
}
