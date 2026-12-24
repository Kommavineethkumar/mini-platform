// Hypothesis' JSON: the file its sidebar exports (`{ annotations: […] }`) and what its web address for search answers (`{ rows: […] }`).
// Pure; every value is untrusted.
import { hypothesisRows } from "@mini/bring/readings";
import type { Read } from "./model";
import { annotation, timeOf } from "./tables";

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Rec) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
/** "acct:ann@hypothes.is" is Ann's name there. */
const person = (user: unknown): string => /^acct:([^@]+)@/.exec(text(user))?.[1] ?? "";

export function readHypothesis(file: string): Read | null {
  let v: unknown;
  try { v = JSON.parse(file.replace(/^\ufeff/, "")); } catch { return null; }
  const found = hypothesisRows(v);
  if (!found) return null;
  const all = found.map(rec), several = new Set(all.map((a) => text(a.user))).size > 1, out: Read = { tool: "hypothesis", rows: [], left: [], again: 0 };
  for (const a of all) {
    const quote = list(a.target).flatMap((t) => list(rec(t).selector)).map(rec).find((s) => s.type === "TextQuoteSelector"), title = rec(a.document).title;
    const words = text(quote?.exact), note = text(a.text), at = timeOf(text(a.created));
    if (list(a.references).length) { out.left.push({ text: note || words, reason: "reply" }); continue; }
    out.left.push(...annotation(out.rows, { url: text(a.uri), title: text(Array.isArray(title) ? title[0] : title), text: words, note, who: several ? person(a.user) : "", ...(at === undefined ? {} : { at }) }));
  }
  return out;
}
