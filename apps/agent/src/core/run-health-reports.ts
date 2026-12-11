import { THRESHOLDS } from "./run-health";
import type { Step } from "./types";

/** What got in the agent's way, as a closed list (spec section 7). The words go in the note, never in the kind. */
export const REPORT_KINDS = ["missing_context", "tool_broken", "instruction_unclear", "blocked", "other"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const isReportKind = (v: unknown): v is ReportKind => typeof v === "string" && (REPORT_KINDS as readonly string[]).includes(v);
/** The closed words a report step shows as its summary: the kind in plain language, never the model's note. */
export const REPORT_KIND_WORDS: Record<ReportKind, string> = {
  missing_context: "missing context",
  tool_broken: "a tool is broken",
  instruction_unclear: "unclear instructions",
  blocked: "blocked",
  other: "something else",
};

/**
 * The model's words made safe to keep and show: a string only; control and format characters out (bidi overrides,
 * zero-width characters; a ZWJ emoji sequence splits into its parts); runs of white space one space; trimmed;
 * cut to `THRESHOLDS.reportNoteChars` by code point. Empty in, "" out. Never throws.
 * It is text, not HTML: escaping is the renderer's job.
 */
export function cleanNote(v: unknown): string {
  if (typeof v !== "string") return "";
  const text = v.replace(/\p{Cc}/gu, (c) => (/\s/u.test(c) ? " " : "")).replace(/\p{Cf}/gu, "").replace(/\s+/gu, " ").trim();
  return [...text].slice(0, THRESHOLDS.reportNoteChars).join("").trim();
}

export interface Report { kind: ReportKind; note: string; stepId: string }

/** The reports a run holds, from its own steps (`virtualKind === "report"`), oldest first, each re-validated (a record that fails validation is skipped). */
export function reportsOf(run: { steps?: readonly Pick<Step, "id" | "virtualKind" | "input">[] }): Report[] {
  const out: Report[] = [];
  for (const s of run.steps ?? []) {
    if (s.virtualKind !== "report") continue;
    const input = s.input;
    if (typeof input !== "object" || input === null) continue;
    const { kind, note } = input as { kind?: unknown; note?: unknown };
    if (!isReportKind(kind)) continue;
    out.push({ kind, note: cleanNote(note), stepId: s.id });
  }
  return out;
}

export type ReportScope = "off" | "bots" | "all";

/** Who may call it: nobody while run health is off; bots by default; chats too only when `reportIssueChats` is on (spec call 22). */
export function reportScopeOf(s: { runHealth?: boolean; reportIssueChats?: boolean } | undefined): ReportScope {
  if (s?.runHealth === false) return "off";
  return s?.reportIssueChats === true ? "all" : "bots";
}
