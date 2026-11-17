import type { Run } from "../core/types";

const sensitive = /(authorization|cookie|set-cookie|password|passwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|private[_-]?key|token)$/i;
export function redactTrace(value: unknown): unknown {
  if (typeof value === "string") {
    let text = value.replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1[REDACTED]@")
      .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, "[REDACTED]")
      .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [REDACTED]")
      .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]+)\b/g, "[REDACTED]")
      .replace(/((?:password|passwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|token)\s*[=:]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s&,;]+)/gi, "$1[REDACTED]");
    // Tool outputs often contain a second layer of JSON.
    try { const parsed: unknown = JSON.parse(value); if (parsed && typeof parsed === "object") text = JSON.stringify(redactTrace(parsed)); } catch { /* plain text */ }
    return text;
  }
  if (Array.isArray(value)) return value.map(redactTrace);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, val]) => [key, sensitive.test(key) ? "[REDACTED]" : redactTrace(val)]));
  return value;
}
export function runTrace(run: Run): string {
  const { steps, segments, childJobs, bgTasks, ...metadata } = run;
  const records = [
    { type: "run", version: 1, ...metadata },
    ...steps.map((step) => ({ type: "step", ...step })),
    ...segments.map((segment) => ({ type: "segment", segment })),
    ...(childJobs ?? []).map((job) => ({ type: "child_job", ...job })),
    ...(bgTasks ?? []).map((task) => ({ type: "background_task", ...task })),
  ];
  return records.map((row) => JSON.stringify(redactTrace(row))).join("\n") + "\n";
}
