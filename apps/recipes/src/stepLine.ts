// A step of a recipe on one line, for the editor's folded steps: what it is given, in words. "Text: To-dos, [Today’s date]" is
// worth more than the field's name alone, so the values lead and only the first few are said; the rest is in the step. Pure.
import type { StepField } from "./stepFields";
import { fits } from "./stepFields";
import { thingsOf } from "./stepChoices";
import { extrasLine, stepOfPath, wholePath, type StepWhen } from "./stepEach";
import { type WordsFor, pathWords, piecesOf, shownOf } from "./stepWords";

const MOST = 3, LONG = 90;
const MOMENTS: Readonly<Record<string, string>> = { weekAgoMs: "a week ago", monthAgoMs: "a month ago", dayStartMs: "the start of today", nowMs: "now", dayEndMs: "the end of today", weekEndMs: "the end of this week" };
const clip = (s: string) => { const one = s.replace(/\s+/g, " ").trim(); return one.length > LONG ? `${one.slice(0, LONG - 1).trimEnd()}…` : one; };

/** One value as the person would say it, or nothing when only its name could be said. */
function saidValue(f: StepField, v: unknown, w: WordsFor): string {
  if (!fits(f, v)) return "";
  const path = typeof v === "string" ? wholePath(v) : undefined;
  switch (f.kind) {
    case "found": { const [, , , key] = (path ?? "").split("."); return path && key ? `the ${thingsOf(key)} step ${(stepOfPath(path) ?? 0) + 1} finds` : ""; }
    case "moment": return path ? MOMENTS[path] ?? pathWords(path, w) : "a set moment";
    case "yesno": return v === true ? "yes" : v === false ? "no" : path ? pathWords(path, w) : "";
    case "choice": return f.options?.find((o) => o.value === v)?.label.toLowerCase() ?? (path ? pathWords(path, w) : "");
    case "list": return shownOf(piecesOf((Array.isArray(v) ? v : [v]).join(", "), w));
    default: return shownOf(piecesOf(String(v), w));
  }
}

export function stepLine(s: { input: Record<string, unknown> | null; each?: string | undefined; when?: StepWhen | undefined; ask?: boolean | undefined }, at: number, fields: readonly StepField[] | null, w: WordsFor): string {
  const given = (fields ?? []).flatMap((f) => {
    const v = s.input?.[f.key], said = v === undefined ? "" : saidValue(f, v, w);
    return said ? [`${f.label}: ${clip(said)}`] : [];
  });
  return [...given.slice(0, MOST), extrasLine({ ...(s.each ? { each: s.each } : {}), ...(s.when?.value ? { when: s.when } : {}) }, w.inputs, at), s.ask ? "Asks you first" : ""].filter(Boolean).join(" · ");
}
