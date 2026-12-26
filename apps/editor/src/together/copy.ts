// Edit together (Labs, `labsTogether`): one person's copy of a text several people type in. `base` is the text as everyone has it at
// version `v`; `sent` is the step of this person's that is on its way, `waiting` what they typed since. What is on screen is always
// `base`, then `sent`, then `waiting`. Pure: no SDK, no view. Design: docs/design/editor-edit-together.md.
import { ChangeSet, type ChangeSpec, type Text } from "@codemirror/state";
import { diffLines } from "../diff";

export interface Copy { base: Text; v: number; sent: ChangeSet | null; waiting: ChangeSet | null }

const joined = (a: ChangeSet | null, b: ChangeSet | null): ChangeSet | null => (a && b ? a.compose(b) : a ?? b);
export const copyAt = (base: Text, v: number): Copy => ({ base, v, sent: null, waiting: null });
/** Everything of this person's that the others do not have yet. */
export const unsent = (c: Copy): ChangeSet | null => joined(c.sent, c.waiting);
export const onScreen = (c: Copy): Text => unsent(c)?.apply(c.base) ?? c.base;

export const typed = (c: Copy, changes: ChangeSet): Copy => ({ ...c, waiting: joined(c.waiting, changes) });

/** The next step is this person's own: `sent` becomes part of what everyone has. */
export const arrived = (c: Copy): Copy => ({ ...c, base: c.sent ? c.sent.apply(c.base) : c.base, v: c.v + 1, sent: null });

/** The next step is somebody else's: what is unsent moves over it, and `changes` brings the text on screen up to date. */
export function received(c: Copy, step: ChangeSet): { copy: Copy; changes: ChangeSet } {
  let on = step;
  const over = (mine: ChangeSet | null): ChangeSet | null => {
    if (!mine) return null;
    const moved = mine.map(on);
    on = on.map(mine, true);
    return moved.empty ? null : moved;
  };
  const sent = over(c.sent), waiting = over(c.waiting);
  // A step that moved to nothing (its place was deleted) changes no text, so leaving it out leaves the rest where it was.
  return { copy: { base: step.apply(c.base), v: c.v + 1, sent, waiting }, changes: on };
}

const encoder = new TextEncoder();
export const bytesOf = (value: unknown): number => encoder.encode(JSON.stringify(value)).length;

/** As much of the start of `text` as fits in `room` bytes once written down, never half of a pair of units. At least one letter. */
function fitting(text: Text, room: number): number {
  let n = Math.min(text.length, Math.max(1, room));
  while (n > 1 && bytesOf(text.slice(0, n).toJSON()) > room) n = Math.max(1, n >> 1);
  const last = text.sliceString(n - 1, n).charCodeAt(0);
  if (n < text.length && last >= 0xd800 && last < 0xdc00) n = n > 1 ? n - 1 : 2;
  return n;
}

/** `changes` in two that do the same one after the other, the first of them small enough for one entry. */
export function split(changes: ChangeSet, limit: number): [ChangeSet, ChangeSet | null] {
  if (bytesOf(changes.toJSON()) <= limit) return [changes, null];
  const first: ChangeSpec[] = [], rest: ChangeSpec[] = [];
  let used = 0, shift = 0, full = false;
  changes.iterChanges((from, to, _a, _b, insert) => {
    const cost = bytesOf(insert.toJSON()) + 24;
    if (!full && used + cost <= limit) { first.push({ from, to, insert }); used += cost; shift += insert.length - (to - from); return; }
    if (full) { rest.push({ from: from + shift, to: to + shift, insert }); return; }
    full = true;
    const room = limit - used - 24;
    if (insert.length && (!first.length || room > 200)) {
      const n = fitting(insert, Math.max(room, 200));
      first.push({ from, to, insert: insert.slice(0, n) });
      shift += n - (to - from);
      if (n < insert.length) rest.push({ from: to + shift, insert: insert.slice(n) });
    } else if (!first.length) { first.push({ from, to, insert }); shift += insert.length - (to - from); }
    else rest.push({ from: from + shift, to: to + shift, insert });
  }, true);
  const one = ChangeSet.of(first, changes.length);
  return [one, rest.length ? ChangeSet.of(rest, one.newLength) : null];
}

/** The place is inside one letter outside the first plane, such as an emoji. */
const inside = (t: Text, at: number): boolean => /^[\ud800-\udbff][\udc00-\udfff]$/.test(t.sliceString(Math.max(0, at - 1), at + 1));
/**
 * `changes` with every letter whole. Two emoji often begin with the same half, so putting one in place of the other can be a change of
 * the second half alone, and half a letter does not survive the way to the others.
 */
export function whole(changes: ChangeSet, before: Text, after: Text): ChangeSet {
  let cut = false;
  const specs: { from: number; to: number; insert: Text }[] = [];
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    // What is beside a change is the same in both texts, so both grow by the same unit.
    const left = inside(before, fromA) || inside(after, fromB) ? 1 : 0, right = inside(before, toA) || inside(after, toB) ? 1 : 0;
    if (left || right) cut = true;
    specs.push({ from: fromA - left, to: toA + right, insert: after.slice(fromB - left, toB + right) });
  });
  return cut ? ChangeSet.of(specs, before.length) : changes;
}

/** What turns `a` into `b`, line by line, so that a file read again from the disk moves only the lines that differ. */
export function between(a: Text, b: Text): ChangeSet {
  if (a.eq(b)) return ChangeSet.empty(a.length);
  const specs: { from: number; to: number; insert: string }[] = [];
  const start = (n: number): number => (n > a.lines ? a.length + 1 : a.line(n).from);
  let at = 1, gone = 0, added: string[] = [];
  const flush = () => {
    if (!gone && !added.length) return;
    let from = start(at), to = start(at + gone), insert = added.map((l) => `${l}\n`).join("");
    // The last line has no line break after it: the one before it goes along instead.
    if (to > a.length) { to = a.length; insert = insert.slice(0, -1); if (from > 0) { from--; insert = added.length ? `\n${insert}` : ""; } }
    const old = a.sliceString(from, to), most = Math.min(old.length, insert.length);
    let head = 0, tail = 0;
    while (head < most && old[head] === insert[head]) head++;
    while (tail < most - head && old[old.length - 1 - tail] === insert[insert.length - 1 - tail]) tail++;
    specs.push({ from: from + head, to: to - tail, insert: insert.slice(head, insert.length - tail) });
    at += gone; gone = 0; added = [];
  };
  for (const r of diffLines(a.toString(), b.toString())) {
    if (r.kind === "del") gone++;
    else if (r.kind === "add") added.push(r.text);
    else { flush(); at++; }
  }
  flush();
  try { const made = ChangeSet.of(specs, a.length); if (made.apply(a).eq(b)) return whole(made, a, b); } catch { /* below */ }
  return ChangeSet.of({ from: 0, to: a.length, insert: b }, a.length);
}

/** An edit as the others get it: letters whole, and a large text in place of a large text (a file read again, a document laid out) as only what differs. */
export function lean(changes: ChangeSet, before: Text, after: Text): ChangeSet {
  let big = false;
  changes.iterChangedRanges((fromA, toA, fromB, toB) => { if (toA - fromA > 400 && toB - fromB > 400) big = true; });
  return big ? between(before, after) : whole(changes, before, after);
}

/** The words `mine` puts in. */
export const wordsOf = (mine: ChangeSet): string => { const parts: string[] = []; mine.iterChanges((_a, _b, _c, _d, insert) => { if (insert.length) parts.push(insert.toString()); }); return parts.join("\n"); };

/**
 * The steps in between are gone, and this is the text at `v` now. What is unsent moves over the difference. Where the place it was typed
 * in was changed meanwhile, nobody can say where it belongs: it is taken out and comes back as `aside`. `had`: the step on its way did
 * arrive, and is in `base` already.
 */
export function caughtUp(c: Copy, base: Text, v: number, had: boolean): { copy: Copy; changes: ChangeSet; aside: string | null } {
  const was = had && c.sent ? c.sent.apply(c.base) : c.base, mine = had ? c.waiting : unsent(c);
  const step = between(was, base);
  if (!mine) return { copy: copyAt(base, v), changes: step, aside: null };
  let clash = false;
  const theirs: [number, number][] = [];
  step.iterChangedRanges((from, to) => { if (to > from) theirs.push([from, to]); }, true);
  mine.iterChangedRanges((from, to) => { if (theirs.some(([a, b]) => (from === to ? a < from && from < b : a < to && from < b))) clash = true; }, true);
  if (clash) return { copy: copyAt(base, v), changes: between(mine.apply(was), base), aside: wordsOf(mine) || null };
  const waiting = mine.map(step);
  return { copy: { base, v, sent: null, waiting: waiting.empty ? null : waiting }, changes: step.map(mine, true), aside: null };
}
