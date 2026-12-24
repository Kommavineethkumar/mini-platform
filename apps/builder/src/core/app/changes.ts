// What a turn changed, in plain words (Thread › Show changes). It compares the parts a person can see and name in the version
// before the turn and the version it left: headings, buttons and fields. It never guesses at anything else: when those parts
// are the same but the source is not, it says the change is in how the app looks or works. Reads html with DOMParser.
import type { AppDraft, Turn } from "../types";

export type PartKind = "heading" | "button" | "field";
export interface Part { kind: PartKind; text: string }

/** At most this many characters of a part's text are shown. */
const PART_CHARS = 60;
const clean = (s: string | null | undefined) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > PART_CHARS ? `${t.slice(0, PART_CHARS - 1)}…` : t;
};

/** The headings, buttons and fields of a page, in the order they appear. */
export function partsOf(html: string): Part[] {
  if (typeof DOMParser === "undefined") return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  const out: Part[] = [];
  for (const el of doc.body.querySelectorAll("h1, h2, h3, button, input, textarea, select")) {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") ?? "").toLowerCase();
    if (/^h[1-3]$/.test(tag)) {
      const text = clean(el.textContent);
      if (text) out.push({ kind: "heading", text });
    } else if (tag === "button" || type === "button" || type === "submit") {
      const text = clean(el.textContent) || clean(el.getAttribute("value")) || clean(el.getAttribute("aria-label")) || clean(el.getAttribute("title"));
      if (text) out.push({ kind: "button", text });
    } else if (type !== "hidden") {
      const id = el.getAttribute("id");
      const label = id ? doc.querySelector(`label[for="${escapeAttr(id)}"]`) : null;
      const text = clean(el.getAttribute("aria-label")) || clean(label?.textContent) || clean(el.closest("label")?.textContent)
        || clean(el.getAttribute("placeholder")) || clean(el.getAttribute("name"));
      if (text) out.push({ kind: "field", text });
    }
  }
  return out;
}

/** Escapes a value for a quoted attribute selector without relying on CSS.escape (not in every test DOM). */
function escapeAttr(v: string): string {
  return v.replace(/["\\]/g, "\\$&");
}

export type ChangeSummary =
  | { kind: "first" }
  | { kind: "same" }
  | { kind: "unknown" }
  | { kind: "parts"; added: Part[]; removed: Part[] };

const keyOf = (p: Part) => `${p.kind}\u0000${p.text}`;

/** Parts in `a` that are not in `b`, counting repeats (two "Delete" buttons and one left is one removed). */
function minus(a: Part[], b: Part[]): Part[] {
  const left = new Map<string, number>();
  for (const p of b) left.set(keyOf(p), (left.get(keyOf(p)) ?? 0) + 1);
  const out: Part[] = [];
  for (const p of a) {
    const n = left.get(keyOf(p)) ?? 0;
    if (n > 0) left.set(keyOf(p), n - 1);
    else out.push(p);
  }
  return out;
}

/** What turn `i` of `app` changed, from the sources the history still keeps. */
export function turnChanges(app: AppDraft, i: number): ChangeSummary {
  const turn: Turn | undefined = app.turns[i];
  if (!turn) return { kind: "unknown" };
  if (!turn.parent) return { kind: "first" };
  if (turn.parent === turn.sha) return { kind: "same" };
  const before = app.snapshots[turn.parent];
  const after = app.snapshots[turn.sha];
  if (before === undefined || after === undefined) return { kind: "unknown" };
  return summaryOf(before, after);
}

/** What is different between two pages. */
export function summaryOf(before: string, after: string): ChangeSummary {
  const a = partsOf(before);
  const b = partsOf(after);
  return { kind: "parts", added: minus(b, a), removed: minus(a, b) };
}

const WORD: Record<PartKind, string> = { heading: "heading", button: "button", field: "field" };

/** The summary as sentences, at most `max` of them; the rest are counted in the last line. */
export function changeLines(s: ChangeSummary, max = 8): string[] {
  if (s.kind === "first") return ["Made the first version of the app."];
  if (s.kind === "same") return ["The app did not change."];
  if (s.kind === "unknown") return ["Builder doesn't have both versions to compare, so it can't show what changed."];
  const lines = [
    ...s.added.map((p) => `Added the ${WORD[p.kind]} "${p.text}"`),
    ...s.removed.map((p) => `Removed the ${WORD[p.kind]} "${p.text}"`),
  ];
  if (lines.length === 0) return ["No headings, buttons or fields were added or removed. The change is in how the app looks or works."];
  if (lines.length <= max) return lines;
  return [...lines.slice(0, max - 1), `And ${lines.length - (max - 1)} more changes`];
}
