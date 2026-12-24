// CSV export (RFC 4180) for the audit log. Pure, unit-tested in csv.test.ts.
import type { AuditRow } from "./types";

/**
 * One cell. Quotes when needed, doubles inner quotes, and neutralises spreadsheet formulas: a value that starts with
 * `=`, `+`, `-`, `@`, tab or carriage return gets a leading `'` so Excel, Numbers and Sheets show it as text.
 */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Header row plus rows, CRLF line endings. */
export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export const AUDIT_CSV_HEADERS = ["time", "actor", "actor_kind", "action", "target_kind", "target_id", "target", "detail"];

/** Plain label of what an audit row is about (shared with the Audit table so the export matches the screen). */
export function auditTargetLabel(r: AuditRow): string {
  const d = r.detail ?? {};
  return String(d.name ?? d.email ?? d.title ?? d.summary ?? d.area ?? "");
}

/** The audit rows as CSV, same columns as the table plus the raw detail. Times are ISO 8601 UTC. */
export function auditCsv(rows: AuditRow[], nameOf: (id?: string | null) => string): string {
  return toCsv(AUDIT_CSV_HEADERS, rows.map((r) => [
    new Date(r.at).toISOString(),
    r.actorKind === "user" ? r.actor?.name ?? nameOf(r.actorUserId) : r.actorKind === "agent" ? "Agent" : "System",
    r.actorKind,
    r.action,
    r.targetKind,
    r.targetId,
    auditTargetLabel(r),
    r.detail && Object.keys(r.detail).length ? r.detail : "",
  ]));
}

/** `audit-acme-2026-11-11.csv` */
export function csvFileName(prefix: string, org: string, now = new Date()): string {
  const slug = org.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "org";
  return `${prefix}-${slug}-${now.toISOString().slice(0, 10)}.csv`;
}

/** Text search over what an audit row is about: its target kind, id, label and detail values, and `about`, the words the page shows for it. */
export function auditMatchesTarget(r: AuditRow, q: string, about = ""): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  const hay = `${r.targetKind} ${r.targetId} ${auditTargetLabel(r)} ${r.detail ? JSON.stringify(r.detail) : ""} ${about}`.toLowerCase();
  return t.split(/\s+/).every((w) => hay.includes(w));
}

/** Records in a CSV text, header included: line breaks inside quoted cells do not count. */
export function csvRecords(text: string): number {
  let n = 0, quoted = false, empty = true;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    if (!quoted && (c === "\n" || c === "\r")) {
      if (!empty) n++;
      empty = true;
      if (c === "\r" && text[i + 1] === "\n") i++;
      continue;
    }
    if (c !== "\ufeff") empty = false;
  }
  return empty ? n : n + 1;
}
