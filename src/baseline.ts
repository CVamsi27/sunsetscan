import { createHash } from "node:crypto";
import type { ScanFinding, ScanReport, UrgencyLevel } from "./types.ts";

const levels = ["upcoming", "soon", "critical", "expired"] as const;
interface Entry {
  key: string;
  urgency: UrgencyLevel;
  count: number;
}

export interface Baseline {
  version: 1;
  entries: Entry[];
}

// Paths are relative to the scan root. Keep source literals (including URLs)
// out of the checked-in file. Moving a line within a file preserves its key.
function fingerprint(finding: ScanFinding) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        finding.filePath.replaceAll("\\", "/"),
        finding.ruleId,
        finding.sunsetDate,
        finding.matchedText,
        // A selector can replace an option without increasing the match count.
        // Preserve existing keys for all other rule kinds and JS/TS sources.
        ...(finding.modelContext ? [finding.modelContext] : []),
      ]),
    )
    .digest("hex");
}

export function createBaseline(report: ScanReport): Baseline {
  if (report.baseline) throw new Error("Take a baseline from a full report");
  const entries = new Map<string, Entry>();
  for (const finding of report.findings) {
    const key = fingerprint(finding);
    const entry = entries.get(key) ?? { key, urgency: finding.urgency, count: 0 };
    entry.count++;
    entries.set(key, entry);
  }
  return {
    version: 1,
    entries: Array.from(entries.values()).sort((a, b) => a.key.localeCompare(b.key)),
  };
}

export function compareBaseline(report: ScanReport, baseline: Baseline): ScanReport {
  if (report.baseline) throw new Error("Compare a full report only once");
  if (baseline?.version !== 1 || !Array.isArray(baseline.entries))
    throw new Error("Invalid baseline format");
  const remaining = new Map<string, Entry>();
  for (const entry of baseline.entries) {
    if (
      !entry ||
      typeof entry.key !== "string" ||
      !/^[0-9a-f]{64}$/.test(entry.key) ||
      !Number.isSafeInteger(entry.count) ||
      entry.count < 1 ||
      !levels.includes(entry.urgency) ||
      remaining.has(entry.key)
    )
      throw new Error("Invalid or duplicate baseline entry");
    remaining.set(entry.key, { ...entry });
  }
  const summary = { added: 0, escalated: 0, unchanged: 0, resolved: 0 };
  const findings = report.findings.filter((finding) => {
    const previous = remaining.get(fingerprint(finding));
    if (!previous?.count) {
      summary.added++;
      return true;
    }
    previous.count--;
    if (levels.indexOf(finding.urgency) > levels.indexOf(previous.urgency)) {
      summary.escalated++;
      return true;
    }
    summary.unchanged++;
    return false;
  });
  for (const entry of remaining.values()) summary.resolved += entry.count;
  const countsByUrgency = { upcoming: 0, soon: 0, critical: 0, expired: 0 };
  for (const finding of findings) countsByUrgency[finding.urgency]++;
  return { ...report, countsByUrgency, findings, baseline: summary };
}
