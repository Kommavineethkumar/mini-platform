// The text of a file a person puts on a message, from what the app that read it answered. Files answers a preview
// (`files.read.v1`, apps/files/src/core.ts `previewOf`): the raw text is `source` where `content` is a rendering of it (JSON,
// HTML), a table comes as rows, and a picture, a file that is not text or one that is too big has no text at all. The Editor
// (`editor.read.v1`) answers the text itself. Pure.

/** The last line of a text that is only the start of its file. */
const ONLY_START = "Only the start of this file is here";
const CUT_LINE = new RegExp(`\\n\\(${ONLY_START}: [^\\n]*\\)$`);
/** Whether a file's text says that it was cut (`fileText`). */
export const saysCut = (text: string): boolean => CUT_LINE.test(text);

export interface FileText {
  text: string;
  /** How many characters the file's text had, when only its start fitted. */
  cutFrom?: number;
  /** It has no text to read: a picture, a file that is not text, one that is too big. `text` says so. */
  none?: true;
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const cell = (v: unknown, mark: string): string => { const t = typeof v === "string" ? v : ""; return t.includes(mark) || /["\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };

/** At most `max` characters, with a last line that says where it stops when something is left out (`rows`: how many of a longer table there are). */
function fitted(text: string, max: number, rows?: number): FileText {
  if (text.length <= max && !rows) return { text };
  const n = (v: number) => v.toLocaleString("en-GB");
  const line = (kept: number) => `\n\n(${ONLY_START}: ${text.length > max ? `the first ${n(kept)} of ${rows ? "more than " : ""}${n(text.length)} characters` : `the first ${n(rows ?? 0)} rows`}.)`;
  const kept = Math.min(text.length, max - line(max).length);
  return { text: `${text.slice(0, kept).replace(/[\ud800-\udbff]$/, "")}${line(kept)}`, ...(text.length > max ? { cutFrom: text.length } : {}) };
}

/** A file's words as `out` has them, or undefined when that is no answer about a file. One with no text says what it is instead. */
export function fileText(out: unknown, max: number, path = ""): FileText | undefined {
  if (typeof out === "string") return fitted(out, max);
  const o = rec(out), p = rec(o.preview);
  if (o.preview === undefined) return typeof o.content === "string" ? fitted(o.content, max) : typeof o.text === "string" ? fitted(o.text, max) : undefined;
  if (Array.isArray(p.rows)) {
    const mark = /\.tsv$/i.test(typeof o.path === "string" ? o.path : path) ? "\t" : ",", rows = p.rows.filter(Array.isArray) as unknown[][];
    // Files says in `summary` when the file has more rows than it gave, and in no other case.
    return fitted(rows.map((r) => r.map((v) => cell(v, mark)).join(mark)).join("\n"), max, p.summary ? rows.length : undefined);
  }
  const text = typeof p.source === "string" ? p.source : p.content;
  if (typeof text === "string") return fitted(text, max);
  const what = typeof p.summary === "string" ? p.summary.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  return typeof p.kind === "string" ? { text: `(No text was read from this file.${what ? ` ${what}` : ""})`, none: true } : undefined;
}
