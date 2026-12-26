// "Read it at a glance" (Labs, this app's `labsAtAGlance` setting, off by default). A check-in as three lists to read, in place of
// its raw text. Pure: GlanceBody.tsx draws it.
//
// Nothing a person wrote is dropped: every line that is not blank is kept, in order, repeats included. Only the bullet goes, as the
// list draws its own, and a part that holds no more than "None" is left out. A body in another shape is null and shows as it was written.
import { answersIn, saysNothing, writtenParts, type CheckinParts } from "./checkinBody";

/** `level`: how far it is set in under the line above it. */
export interface GlanceLine { text: string; level: number }
/** `asked`: an answer to one of the project's own questions, which is its title. */
export interface GlancePart { id: keyof CheckinParts | `asked${number}`; asked?: true; title: string; lines: GlanceLine[]; /** Things listed, not counting the lines set in under them. */ count: number }

const PARTS = [["done", "Completed"], ["next", "Up next"], ["blockers", "Blockers"]] as const;
const DEEPEST = 3;
/** Lines of a part that show while it is folded. A part one line longer shows whole: a button would take as much room. */
export const FOLD = 3;

const indent = (line: string): number => (/^\s*/.exec(line)?.[0] ?? "").replace(/\t/g, "  ").length;
/** Numbers and boxes stay: they are words the person chose. A bullet with nothing after it stays too. */
const text = (line: string): string => { const t = line.trim(); return t.replace(/^[-*•+]\s+/, "") || t; };

function leveled(part: readonly string[]): GlanceLine[] {
  const steps: number[] = [];
  return part.filter(l => l.trim()).map(l => {
    const at = indent(l);
    while (steps.length && (steps.at(-1) ?? 0) > at) steps.pop();
    if (steps.at(-1) !== at) steps.push(at);
    return { text: text(l), level: Math.min(DEEPEST, steps.length - 1) };
  });
}

export function glance(body: string): GlancePart[] | null {
  const parts = writtenParts(body);
  if (!parts) return null;
  const usual = PARTS.flatMap(([id, title]): GlancePart[] => {
    const lines = leveled(parts[id]);
    return parts[id].every(l => !l.trim() || saysNothing(l)) ? [] : [{ id, title, lines, count: lines.filter(l => l.level === 0).length }];
  });
  // An answer shows whatever it says: "Nothing" is one too.
  return [...usual, ...answersIn(body).map((a, i): GlancePart => { const lines = leveled(a.lines); return { id: `asked${i}`, asked: true, title: a.asked, lines, count: lines.filter(l => l.level === 0).length }; })];
}

export const folds = (part: GlancePart): boolean => part.lines.length > FOLD + 1;
export const shownLines = (part: GlancePart, open: boolean): GlanceLine[] => open || !folds(part) ? part.lines : part.lines.slice(0, FOLD);
export const hiddenCount = (parts: readonly GlancePart[]): number => parts.reduce((n, p) => n + (folds(p) ? p.lines.length - FOLD : 0), 0);

/** Whether a search finds one of its words in a line that is folded away. */
export function findsHidden(parts: readonly GlancePart[], query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length > 0 && parts.some(p => folds(p) && p.lines.slice(FOLD).some(l => words.some(w => l.text.toLowerCase().includes(w))));
}
