// An answer in words, and whether two answers are the same one. Pure.
import { cut } from "../../watch/core/page";
import { valueKey } from "./find";
import { LINE_CHARS, PART_CHARS, PARTS_MAX, type PageAnswer, type Part } from "./types";

export const NOT_SAID = "The page doesn’t seem to say.";
export const NOT_SAID_LONG = "Mini didn’t find this in the parts it read. The page is very long.";
export const STILL_LOADING = "The page was still loading when Mini read it. Look again in a moment.";
export const NOT_SURE = "Mini can’t tell which part of the page answers this.";
/** Why an answer may be missing that the person can see in their own tab. */
export const AS_VISITOR = "Mini read the page without signing in, so it may see less than you do.";

/** The answer to show: the page's own words, one piece on a line, or a plain sentence that there is none. */
export function answerWords(a: PageAnswer): string {
  if (a.says === "none") return a.partly ? NOT_SAID_LONG : NOT_SAID;
  if (a.says === "unsure") return a.late ? STILL_LOADING : NOT_SURE;
  return a.parts.map((p) => p.text).join("\n");
}

/** Whether it says the same as before: how a price or an hour is written, and the order of a list, do not count. */
export function sameAnswer(a: PageAnswer, b: PageAnswer): boolean {
  const key = (x: PageAnswer) => (x.says === "found" ? x.parts.map((p) => valueKey(p.text)).sort().join("\n") : x.says);
  return key(a) === key(b);
}

/** The words to check the answer by: each line once, and not again when the line is the answer itself. */
export function proof(a: PageAnswer): { line: string; label?: string }[] {
  const seen = new Set<string>();
  return a.parts.flatMap((p) => {
    if (seen.has(p.line) || (p.line === p.text && !p.label)) return [];
    seen.add(p.line);
    // Two boxes with nothing between them on the page ("Sunset18:09") are shown apart.
    const at = p.line.indexOf(p.text), apart = at > 0 && /[\p{L}\p{N}]$/u.test(p.line.slice(0, at)) && /^[\p{L}\p{N}]/u.test(p.text);
    return [{ line: apart ? `${p.line.slice(0, at)} ${p.line.slice(at)}` : p.line, ...(p.label ? { label: p.label } : {}) }];
  });
}

/** A stored answer, as untrusted input. */
export function readPageAnswer(raw: unknown): PageAnswer | undefined {
  const a = raw as { says?: unknown; parts?: unknown; by?: unknown; partly?: unknown; late?: unknown } | null;
  if (!a || typeof a !== "object" || (a.says !== "found" && a.says !== "none" && a.says !== "unsure")) return undefined;
  const parts = (Array.isArray(a.parts) ? a.parts : []).flatMap((p: { text?: unknown; line?: unknown; label?: unknown } | null): Part[] =>
    typeof p?.text === "string" && p.text && typeof p.line === "string" ? [{ text: cut(p.text, PART_CHARS), line: cut(p.line, LINE_CHARS), ...(typeof p.label === "string" && p.label ? { label: cut(p.label, 60) } : {}) }] : []).slice(0, PARTS_MAX);
  if (a.says === "found" && !parts.length) return undefined;
  return { says: a.says, parts: a.says === "found" ? parts : [], by: a.by === "model" ? "model" : "mini", ...(a.partly === true ? { partly: true as const } : {}), ...(a.late === true ? { late: true as const } : {}) };
}

/** The notice for an answer that came on its schedule: what was asked, and the page's words in quotes, never read as Mini's own. */
export function answerNotice(ask: string, page: string, a: PageAnswer | undefined): string {
  const asked = cut(ask, 60);
  if (a?.says !== "found") return `${page}: ${a?.says === "unsure" ? "Mini can’t tell this time" : "the page no longer seems to say"} (${asked}).`;
  return `${asked}: “${cut(a.parts.map((p) => p.text.replace(/[“”]/g, '"')).join(", "), 110)}” (${page})`;
}
