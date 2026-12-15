export { compareBaseline, createBaseline, type Baseline } from "./baseline.ts";
export {
  exceedsFailThreshold,
  formatJsonReport,
  formatSarifReport,
  formatTextReport,
} from "./formatter.ts";
export { DEFAULT_RULES } from "./registry/default-rules.ts";
export {
  computeUrgency,
  scanDirectory,
  scanSourceText,
} from "./scanner.ts";
export type {
  DeprecationRule,
  FailThreshold,
  RuleMatchKind,
  ScanFinding,
  ScanOptions,
  ScanReport,
  UrgencyLevel,
} from "./types.ts";
