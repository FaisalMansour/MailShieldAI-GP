/**
 * A header-only report that scored LOW while a MEDIUM or HIGH rule finding was
 * present. The body, links, and attachments were never read, so "LOW" would
 * read as "safe" when the honest answer is "not enough to decide". This only
 * changes how the report is labeled; the stored score and severity, and the
 * notification rules, stay the same.
 */
export function isInconclusiveHeaderCheck(
  report: { analysisScope: string; severity: string },
  findings: { severity: string }[],
) {
  return (
    report.analysisScope === "HEADERS_ONLY" &&
    report.severity === "LOW" &&
    findings.some((item) => item.severity !== "LOW")
  );
}
