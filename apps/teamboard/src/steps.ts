// Steps in a task: the lines of its notes written "- [ ] text" or "- [x] text", as a list that can be ticked. Nothing new is
// stored: the Agent, other apps and older versions read the same notes. Pure text in, text out.
//
// A change names its step by its words, not by its place, so it can be made again on notes someone else changed meanwhile. It
// answers null when that step is no longer there as it was seen. Every other character of the notes stays as it is.

/** The longest notes a board takes. */
export const NOTES_MAX = 10_000;
/** Steps taken from one paste. */
export const PASTE_MAX = 200;

export interface Step {
  text: string;
  done: boolean;
  /** 0 for a step that stands under no other step. */
  depth: number;
  /** The step it stands under, as an index in the list, or -1. */
  parent: number;
  /** Its own line in the notes, without the line break. */
  start: number; end: number;
  /** Where all of it ends: its line and what stands further in under it. */
  blockEnd: number;
}
/** A step as it was seen: its words, and which one it is of those with the same words. */
export interface StepKey { text: string; nth: number; of: number; block: string }
export interface NewStep { text: string; done: boolean }
export type StepChange =
  | { kind: "tick"; step: StepKey; done: boolean }
  | { kind: "rename"; step: StepKey; text: string }
  | { kind: "remove"; step: StepKey }
  /** It takes the place of another step that stands under the same one. */
  | { kind: "move"; step: StepKey; to: StepKey }
  | { kind: "add"; items: NewStep[] }
  /** The lines of a plain list become steps. */
  | { kind: "turn" }
  /** What was made of `was` is taken back, wherever it stands now. */
  | { kind: "undo"; was: string; made: string };

interface Line { start: number; end: number; next: number; text: string }
function linesOf(notes: string): Line[] {
  const out: Line[] = [], eol = /\r\n|\n|\r|$/g;
  for (let start = 0; ; ) {
    eol.lastIndex = start;
    const m = eol.exec(notes), end = m?.index ?? notes.length, next = end + (m?.[0].length ?? 0);
    out.push({ start, end, next, text: notes.slice(start, end) });
    if (next === end) return out;
    start = next;
  }
}

/** "- [ ] text", "* [x] text", "1. [ ] text": what stands before the mark, the mark, and the words with the space before them. */
const STEP = /^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]{1,4}\[)([ xX])(\])(?:([ \t]+)([\s\S]*))?$/;
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)([\s\S]*)$/;
const FENCE = /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(`{3,}|~{3,})([\s\S]*)$/;
const blank = (s: string): boolean => /^[ \t]*$/.test(s);
const leading = (s: string): string => /^[ \t]*/.exec(s)?.[0] ?? "";
function width(space: string): number {
  let n = 0;
  for (const c of space) n = c === "\t" ? n + 4 - (n % 4) : n + 1;
  return n;
}

/** For each line, the line its code block began on, or -1; and whether the notes end inside one. */
function fences(lines: Line[]): { of: number[]; open: boolean } {
  const of: number[] = [];
  let at = -1, mark = "";
  lines.forEach((l, i) => {
    if (at < 0) {
      const m = FENCE.exec(l.text);
      if (m?.[1] && !(m[1][0] === "`" && m[2]?.includes("`"))) { at = i; mark = m[1]; }
      of.push(at);
      return;
    }
    of.push(at);
    const close = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(l.text)?.[1];
    if (close && close[0] === mark[0] && close.length >= mark.length) at = -1;
  });
  return { of, open: at >= 0 };
}

interface Found { step: Step; line: number; /** What stands before its words, as written. */ head: string; space: string; mark: string }
function read(notes: string): Found[] {
  if (!mayHaveSteps(notes)) return [];
  const lines = linesOf(notes), code = fences(lines).of, out: Found[] = [];
  let inList = false;
  lines.forEach((l, i) => {
    if ((code[i] ?? -1) >= 0) return;
    const space = leading(l.text), w = width(space), item = ITEM.test(l.text);
    // Four spaces in with no list above is code, as every reader of Markdown has it.
    const isCode = w >= 4 && !inList;
    if (item && !isCode) inList = true;
    else if (!blank(l.text) && w === 0) inList = false;
    const m = isCode ? null : STEP.exec(l.text);
    if (!m) return;
    let last = i;
    for (let j = i + 1; j < lines.length; j++) {
      const n = lines[j];
      if (!n) break;
      const from = code[j] ?? -1;
      if (from > i && from < j && from <= last) { last = j; continue; } // the rest of a code block that began inside it
      if (blank(n.text)) continue;
      if (width(leading(n.text)) <= w) break;
      last = j;
    }
    let parent = out.length - 1;
    while (parent >= 0 && (out[parent]?.step.blockEnd ?? 0) <= l.start) parent = out[parent]?.step.parent ?? -1;
    out.push({
      line: i, head: (m[1] ?? "") + m[2] + m[3] + (m[4] ?? ""), space, mark: ITEM.exec(l.text)?.[2] ?? "-",
      step: { text: (m[5] ?? "").trim(), done: m[2] !== " ", depth: parent < 0 ? 0 : (out[parent]?.step.depth ?? 0) + 1, parent, start: l.start, end: l.end, blockEnd: lines[last]?.end ?? l.end },
    });
  });
  return out;
}
/** The lines of the notes that are no code, each with where it stands and where the next one begins. */
export function linesOutsideCode(notes: string): { text: string; start: number; end: number; next: number }[] {
  const lines = linesOf(notes), code = fences(lines).of;
  return lines.filter((_, i) => (code[i] ?? -1) < 0);
}
/** A quick look, so the many tasks without steps cost nothing. */
const mayHaveSteps = (notes: string): boolean => /\[[ xX]\]/.test(notes);

export const stepsOf = (notes: string): Step[] => read(notes).map((f) => f.step);

/** Whether the notes hold steps and nothing else, so the list already says all of them. */
export function onlySteps(notes: string): boolean {
  const at = new Set(read(notes).map((f) => f.line));
  return at.size > 0 && linesOf(notes).every((l, i) => at.has(i) || blank(l.text));
}

/** The notes with every step open again, for a copy of the task. */
export function openSteps(notes: string): string {
  let out = notes;
  for (const f of read(notes).reverse()) if (f.step.done) out = splice(out, f.step.start + f.head.lastIndexOf("[") + 1, f.step.start + f.head.lastIndexOf("[") + 2, " ");
  return out;
}

export interface StepCount { done: number; total: number }
/** How many steps are done, or null when the notes hold none. */
export function countSteps(notes: string): StepCount | null {
  const all = stepsOf(notes);
  return all.length ? { done: all.filter((s) => s.done).length, total: all.length } : null;
}

const unticked = (block: string): string => block.replace(/^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]{1,4}\[)[xX](\])/gm, "$1 $2").replace(/\r\n?/g, "\n");
export function keyOf(notes: string, steps: readonly Step[], i: number): StepKey {
  const s = steps[i], same = steps.filter((x) => x.text === s?.text);
  return { text: s?.text ?? "", nth: s ? same.indexOf(s) : 0, of: same.length, block: s ? unticked(notes.slice(s.start, s.blockEnd)) : "" };
}
/** Where a step stands now, or -1: gone, renamed, or no longer to be told apart from others with the same words. */
export function placeOf(steps: readonly Step[], key: StepKey): number {
  const same = steps.flatMap((s, i) => (s.text === key.text ? [i] : []));
  return same.length === key.of ? same[key.nth] ?? -1 : -1;
}

/** Words for one step: one line, with nothing in it a board turns down. */
export const cleanStep = (text: string): string => text.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").replace(/ {2,}/g, " ").trim();

const eolOf = (notes: string): string => /\r\n|\n|\r/.exec(notes)?.[0] ?? "\n";
const splice = (s: string, from: number, to: number, put: string): string => s.slice(0, from) + put + s.slice(to);

function addTo(notes: string, items: readonly NewStep[]): string {
  const found = read(notes), eol = eolOf(notes);
  const words = items.map((x) => ({ text: cleanStep(x.text), done: x.done })).filter((x) => x.text);
  if (!words.length) return notes;
  const write = (space: string, mark: string) => words.map((x, i) => {
    const n = /^(\d+)([.)])$/.exec(mark);
    return `${space}${n ? `${Number(n[1]) + i + 1}${n[2]}` : mark} [${x.done ? "x" : " "}] ${x.text}`;
  }).join(eol);
  const last = found.filter((f) => f.step.depth === 0).at(-1);
  if (last) return splice(notes, last.step.blockEnd, last.step.blockEnd, eol + write(last.space, last.mark));
  const made = write("", "-");
  if (blank(notes.replace(/[\r\n]+/g, ""))) return made;
  const lines = linesOf(notes);
  // Notes that end inside a code block that was never closed: anything after it would be code.
  if (fences(lines).open) return made + eol + eol + notes;
  const end = lines.at(-1), before = lines.at(-2);
  if (end && !blank(end.text)) return notes + eol + eol + made;
  return notes + (before && !blank(before.text) ? eol : "") + made;
}

/** The first line of a block moved to another place takes that place's indent, and its lines under it move with it. */
function placed(block: string, f: Found, slot: Found): string {
  let head = block;
  if (/\d/.test(f.mark) && /\d/.test(slot.mark)) head = f.space + slot.mark + block.slice(f.space.length + f.mark.length);
  if (f.space === slot.space) return head;
  return head.split(/(\r\n|\n|\r)/).map((part, i) => (i % 2 === 0 && part.startsWith(f.space) ? slot.space + part.slice(f.space.length) : part)).join("");
}

function moveIn(notes: string, found: readonly Found[], from: number, to: number): string | null {
  const a = found[from], b = found[to];
  if (!a || !b || a.step.parent !== b.step.parent) return null;
  const all = found.flatMap((f, i) => (f.step.parent === a.step.parent ? [i] : []));
  const order = [...all];
  order.splice(all.indexOf(to), 0, ...order.splice(all.indexOf(from), 1));
  // The steps change places; whatever is written between them stays where it is.
  let out = notes;
  for (let i = all.length - 1; i >= 0; i--) {
    const slot = found[all[i] ?? -1], put = found[order[i] ?? -1];
    if (slot && put && slot !== put) out = splice(out, slot.step.start, slot.step.blockEnd, placed(notes.slice(put.step.start, put.step.blockEnd), put, slot));
  }
  return out;
}

/** Lines of a plain list, outside code: "- text", "1. text", and boxes written without a bullet. */
const LOOSE_BOX = /^([ \t]*)(?:\[([ xX]?)\]|([☐☑☒✓✔✅]))[ \t]+(?=\S)/u;
function plainLines(notes: string): { line: Line; put: string }[] {
  const lines = linesOf(notes), code = fences(lines).of;
  let inList = false;
  return lines.flatMap((line, i) => {
    if ((code[i] ?? -1) >= 0) return [];
    const w = width(leading(line.text)), box = LOOSE_BOX.exec(line.text), item = ITEM.exec(line.text);
    const isCode = w >= 4 && !inList;
    if (item && !isCode) inList = true;
    else if (!blank(line.text) && w === 0) inList = false;
    if (isCode) return [];
    if (box) return [{ line, put: `${box[1]}- [${/[xX]/.test(box[2] ?? "") || /[☑☒✓✔✅]/u.test(box[3] ?? "") ? "x" : " "}] ${line.text.slice(box[0].length)}` }];
    if (!item || !/[\p{L}\p{N}]/u.test(item[4] ?? "")) return [];
    const inner = LOOSE_BOX.exec(item[4] ?? "");
    const head = `${item[1]}${item[2]}${(item[3] ?? " ").length > 4 ? " " : item[3]}`;
    return [{ line, put: inner ? `${head}[${/[xX]/.test(inner[2] ?? "") || /[☑☒✓✔✅]/u.test(inner[3] ?? "") ? "x" : " "}] ${(item[4] ?? "").slice(inner[0].length)}` : `${head}[ ] ${item[4]}` }];
  });
}
/** How many lines of a plain list could be steps: 0 when there are steps already, or no list of at least two lines. */
export function listLines(notes: string): number {
  if (!/^[ \t]*(?:[-*+]|\d{1,9}[.)]|\[[ xX]?\]|[☐☑☒✓✔✅])[ \t]/mu.test(notes) || stepsOf(notes).length) return 0;
  const n = plainLines(notes).length;
  return n >= 2 ? n : 0;
}

/** Takes back what turned `was` into `made`, in notes that may have changed since. Null when that place is not there any more. */
function takeBack(notes: string, was: string, made: string): string | null {
  if (notes === made) return was;
  // The board keeps no blank space at the end of notes.
  if (notes === made.trimEnd()) return was.trimEnd();
  const a = made.split("\n"), b = was.split("\n"), now = notes.split("\n");
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const cut = a.slice(head, a.length - tail), put = b.slice(head, b.length - tail);
  // Found by its own lines and the one before and after them; by fewer when one of those was changed.
  for (const [up, down] of [[1, 1], [1, 0], [0, 1], [0, 0]] as const) {
    const from = head - Math.min(up, head), to = a.length - tail + Math.min(down, tail), look = a.slice(from, to);
    if (!look.length || (up + down === 0 && !cut.length)) continue;
    const at = now.flatMap((_, i) => (look.every((l, k) => now[i + k] === l) ? [i] : []));
    const first = at[0];
    if (at.length !== 1 || first === undefined) continue;
    const start = first + head - from;
    // Taking the first step off notes that hold others by now leaves no empty line behind.
    return [...now.slice(0, start), ...(was || now.length === cut.length ? put : []), ...now.slice(start + cut.length)].join("\n");
  }
  return null;
}

/** The notes with the change made; the same notes when it already is so; null when it cannot be made on them. */
export function changeSteps(notes: string, change: StepChange): string | null {
  if (change.kind === "add") return addTo(notes, change.items);
  if (change.kind === "undo") return takeBack(notes, change.was, change.made);
  if (change.kind === "turn") return listLines(notes) ? plainLines(notes).reverse().reduce((s, { line, put }) => splice(s, line.start, line.end, put), notes) : null;
  const found = read(notes), steps = found.map((f) => f.step), at = placeOf(steps, change.step), f = found[at];
  if (!f) return null;
  const { step } = f;
  if (change.kind === "tick") {
    if (step.done === change.done) return notes;
    const box = step.start + (/\[/.exec(f.head)?.index ?? 0) + 1;
    return splice(notes, box, box + 1, change.done ? "x" : " ");
  }
  if (change.kind === "rename") {
    const text = cleanStep(change.text);
    return text && text !== step.text ? splice(notes, step.start, step.end, `${f.head.replace(/\]$/, "] ")}${text}`) : notes;
  }
  if (change.kind === "move") return moveIn(notes, found, at, placeOf(steps, change.to));
  // Something was added under it since: that is not thrown away with it.
  if (unticked(notes.slice(step.start, step.blockEnd)) !== change.step.block) return null;
  const br = /^(?:\r\n|\n|\r)/.exec(notes.slice(step.blockEnd))?.[0].length ?? 0;
  if (br) return splice(notes, step.start, step.blockEnd + br, "");
  const before = /(?:\r\n|\n|\r)$/.exec(notes.slice(0, step.start))?.[0].length ?? 0;
  return splice(notes, step.start - before, step.blockEnd, "");
}

const LINE_MARK = /^\s*(?:[-*+•‣◦▪●·–—]\s+|\d{1,3}[.)]\s+)?(?:\[([ xX✓✔]?)\]\s*|([☐☑☒✓✔✅])\s*)?/u;
/** Pasted lines as steps, without their bullets, numbers and boxes; a box that was ticked stays ticked. */
export function pastedSteps(text: string): NewStep[] {
  return text.split(/\r\n|\n|\r/).flatMap((line) => {
    const m = LINE_MARK.exec(line), words = cleanStep(line.slice(m?.[0].length ?? 0));
    return words ? [{ text: words, done: /[xX✓✔]/.test(m?.[1] ?? "") || /[☑☒✓✔✅]/u.test(m?.[2] ?? "") }] : [];
  }).slice(0, PASTE_MAX);
}

/** The siblings a step can change places with, up and down, as indexes, or -1. */
export function beside(steps: readonly Step[], i: number): { up: number; down: number } {
  const all = steps.flatMap((s, k) => (s.parent === steps[i]?.parent ? [k] : [])), at = all.indexOf(i);
  return { up: all[at - 1] ?? -1, down: at < 0 ? -1 : all[at + 1] ?? -1 };
}
/** A name for a row that stays with its step when it moves or is ticked. */
export const rowKey = (steps: readonly Step[], i: number): string => {
  let n = 0;
  for (let k = 0; k < i; k++) if (steps[k]?.text === steps[i]?.text) n++;
  return `${steps[i]?.text}\n${n}`;
};
/** What a textarea gives back always breaks lines with "\n": notes written with "\r\n" throughout keep them. */
export const keepBreaks = (was: string, typed: string): string => (/\r\n/.test(was) && !/(?:^|[^\r])\n/.test(was) ? typed.replace(/\r?\n/g, "\r\n") : typed);

export const quoteStep = (text: string): string => (text ? `“${text.length > 60 ? `${text.slice(0, 57).replace(/[\uD800-\uDBFF]$/, "")}…` : text}”` : "the empty step");
export const countWords = (c: StepCount): string => `${c.done} of ${c.total}`;
