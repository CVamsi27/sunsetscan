import type { FailThreshold, RuleMatchKind, ScanFinding, ScanReport } from "./types.ts";

export const PACKAGE_VERSION = "0.4.3";

interface SarifReportingDescriptor {
  id: string;
  shortDescription: { text: string };
  helpUri?: string;
  help: { text: string };
  defaultConfiguration: { level: "error" | "warning" | "note" };
  properties: {
    provider: string;
    kind: RuleMatchKind;
    sunsetDate: string;
    reviewedOn?: string;
    tags: string[];
  };
}

export function formatTextReport(report: ScanReport): string {
  const lines: string[] = [
    `SunsetScan report for ${report.rootDir} (as of ${report.asOfDate})`,
    `Scanned ${report.filesScanned} file(s) with ${report.rulesApplied} rule(s) -> ${report.findings.length} finding(s)`,
  ];

  if (report.baseline) {
    const { added, escalated, unchanged, resolved } = report.baseline;
    lines.push(
      `Baseline: ${added} new, ${escalated} escalated, ${unchanged} unchanged, ${resolved} resolved`,
    );
    if (!report.findings.length) return lines.join("\n");
  }

  if (report.findings.length === 0) {
    lines.push("No deprecated API versions, retired models, or legacy SDK calls detected.");
    return lines.join("\n");
  }

  lines.push("");
  for (const f of report.findings) {
    const timing =
      f.daysUntilSunset <= 0
        ? `EXPIRED ${Math.abs(f.daysUntilSunset)}d ago`
        : `${f.daysUntilSunset}d left (sunset ${f.sunsetDate})`;
    lines.push(
      `[${f.urgency.toUpperCase()}] ${f.filePath}:${f.line}:${f.column} (${f.ruleId} · ${timing})`,
    );
    lines.push(`  Matched: ${f.matchedText}`);
    if (f.modelContext)
      lines.push(`  JSON model: ${f.modelContext}${f.advisory ? " (advisory)" : ""}`);
    lines.push(`  Why: ${f.message}`);
    lines.push(`  Fix: ${f.replacement}`);
    if (f.referenceUrl)
      lines.push(
        `  Source: ${f.referenceUrl}${f.reviewedOn ? " (reviewed " + f.reviewedOn + ")" : ""}`,
      );
  }

  return lines.join("\n");
}

export function formatJsonReport(report: ScanReport): string {
  return JSON.stringify(report, null, 2);
}

function mapUrgencyToSarifLevel(urgency: ScanFinding["urgency"]): "error" | "warning" | "note" {
  if (urgency === "expired" || urgency === "critical") {
    return "error";
  }
  if (urgency === "soon") {
    return "warning";
  }
  return "note";
}

export function formatSarifReport(report: ScanReport): string {
  const ruleMap = new Map<string, SarifReportingDescriptor>();
  for (const f of report.findings) {
    if (ruleMap.has(f.ruleId)) {
      continue;
    }
    const properties: SarifReportingDescriptor["properties"] = {
      provider: f.provider,
      kind: f.kind,
      sunsetDate: f.sunsetDate,
      tags: ["api-deprecation", f.provider, f.kind],
    };
    if (f.reviewedOn) {
      properties.reviewedOn = f.reviewedOn;
    }
    const descriptor: SarifReportingDescriptor = {
      id: f.ruleId,
      shortDescription: { text: f.message },
      help: { text: f.replacement },
      defaultConfiguration: { level: mapUrgencyToSarifLevel(f.urgency) },
      properties,
    };
    if (f.referenceUrl) {
      descriptor.helpUri = f.referenceUrl;
    }
    ruleMap.set(f.ruleId, descriptor);
  }

  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "SunsetScan",
            version: PACKAGE_VERSION,
            informationUri: "https://github.com/CVamsi27/sunsetscan",
            rules: Array.from(ruleMap.values()),
          },
        },
        properties: report.baseline
          ? { asOfDate: report.asOfDate, baseline: report.baseline }
          : { asOfDate: report.asOfDate },
        results: report.findings.map((f) => ({
          ruleId: f.ruleId,
          properties: {
            referenceUrl: f.referenceUrl,
            reviewedOn: f.reviewedOn,
            sunsetDate: f.sunsetDate,
            modelContext: f.modelContext,
            advisory: f.advisory,
          },
          level: f.advisory ? "note" : mapUrgencyToSarifLevel(f.urgency),
          message: {
            text: `${f.message} Matched '${f.matchedText}' (sunset ${f.sunsetDate}). ${f.replacement}`,
          },
          locations: [
            {
              physicalLocation: {
                artifactLocation: {
                  uri: f.filePath
                    .replaceAll("\\", "/")
                    .split("/")
                    .map(encodeURIComponent)
                    .join("/"),
                },
                region: { startLine: f.line, startColumn: f.column },
              },
            },
          ],
        })),
      },
    ],
  };
  return JSON.stringify(sarif, null, 2);
}

export function exceedsFailThreshold(
  findings: readonly ScanFinding[],
  threshold: FailThreshold,
): boolean {
  if (threshold === "none") {
    return false;
  }
  const blocking = findings.filter(f => !f.advisory);
  if (threshold === "any") {
    return blocking.length > 0;
  }
  if (threshold === "expired") {
    return blocking.some((f) => f.urgency === "expired");
  }
  if (threshold === "critical") {
    return blocking.some((f) => f.urgency === "expired" || f.urgency === "critical");
  }
  return blocking.some(
    (f) => f.urgency === "expired" || f.urgency === "critical" || f.urgency === "soon",
  );
}
