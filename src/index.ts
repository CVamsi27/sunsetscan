export { compareBaseline, createBaseline, type Baseline } from "./baseline.ts";
export {
  PACKAGE_VERSION,
  exceedsFailThreshold,
  formatJsonReport,
  formatSarifReport,
  formatTextReport,
} from "./formatter.ts";
export { EXAMPLE_RULES } from "./registry/examples.ts";
export { DEFAULT_RULES, REVIEWED_ON } from "./registry/default-rules.ts";
export {
  computeUrgency,
  scanDirectory,
  scanSourceText,
} from "./scanner.ts";
export type {
  DeprecationRule,
  FailThreshold,
  ModelContext,
  RuleMatchKind,
  ScanFinding,
  ScanOptions,
  ScanReport,
  UrgencyLevel,
} from "./types.ts";
export { verifySpeechMigration, type SpeechReport, type SpeechResult } from "./speech.ts";
