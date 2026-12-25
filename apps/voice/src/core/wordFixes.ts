// Words Voice gets wrong ("Pria" for "Priya"), and what the person wants instead. Speech models do not know the names around a person,
// so the same one is misheard every day. Only what the person adds is kept: one `storage.kv` key, `voice.fixes`, sealed at rest, until
// they take it out. It is read by Voice alone, changes the words before they are sent, and goes nowhere by itself; in a team's workspace
// a person can share one (core/teamWords.ts). Pure, apart from `changeFixes`, which takes the store it writes to.

import { oddRows } from "./unread";

export const FIXES_KEY = "voice.fixes";
/** In a team's workspace more than one person may use this computer, so each has a list of their own. */
export const fixesKeyFor = (person: string): string => `${FIXES_KEY}:${encodeURIComponent(person)}`;
export const FIXES_MAX = 50;
/** The longest word or name, in characters. */
export const FIX_TEXT_MAX = 60;

export interface WordFix { /** What Voice hears. */ from: string; /** What to write instead. */ to: string }

const tidy = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, FIX_TEXT_MAX) : "");
/** The same for one word however it is capitalised. */
export const wordKey = (s: string): string => s.toLowerCase();
const key = wordKey;

/** What is kept, checked: newest first, each heard word once. */
export function readFixes(raw: unknown): WordFix[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: WordFix[] = [];
  for (const v of raw as { from?: unknown; to?: unknown }[]) {
    const from = tidy(v?.from), to = tidy(v?.to);
    if (!from || !to || from === to || seen.has(key(from))) continue;
    seen.add(key(from));
    out.push({ from, to });
    if (out.length === FIXES_MAX) break;
  }
  return out;
}

/** The list with one more; a word that is already in it gets its new spelling. Null when there is nothing to add, or no room. */
export function withFix(list: readonly WordFix[], fix: WordFix): WordFix[] | null {
  const from = tidy(fix.from), to = tidy(fix.to);
  if (!from || !to || from === to) return null;
  // A correction of an earlier correction: what was heard then becomes the new word too, since each is made once.
  const rest = list.filter((f) => key(f.from) !== key(from)).map((f) => (key(f.to) === key(from) ? { ...f, to } : f)).filter((f) => f.from !== f.to);
  return rest.length >= FIXES_MAX ? null : [{ from, to }, ...rest];
}
export const withoutFix = (list: readonly WordFix[], from: string): WordFix[] => list.filter((f) => key(f.from) !== key(from));

const WORD = /[\p{L}\p{N}\p{M}]/u;
/** Written without spaces between words, so a name has no edge to look for. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");

interface Piece { text: string; /** A fix wrote this. */ made?: true }

/** A text in pieces, with every fix made once: whole words only, however they were capitalised, the longest first. */
function pieces(text: string, fixes: readonly WordFix[]): Piece[] {
  if (!fixes.length || !text) return [{ text }];
  const out: Piece[] = [];
  let done = 0;
  const byWord = new Map(fixes.map((f) => [key(f.from), f.to]));
  const any = new RegExp([...fixes].sort((a, b) => b.from.length - a.from.length).map((f) => escaped(f.from)).join("|"), "giu");
  for (const { 0: m, index: at } of text.matchAll(any)) {
    const to = byWord.get(key(m.replace(/\s+/g, " ")));
    const edge = NO_SPACES.test(m) || (!WORD.test(text.charAt(at - 1)) && !WORD.test(text.charAt(at + m.length)));
    if (to === undefined || !edge) continue;
    out.push({ text: text.slice(done, at) }, { text: to, made: true });
    done = at + m.length;
  }
  return [...out, { text: text.slice(done) }];
}
const joined = (list: readonly Piece[]): string => list.map((p) => p.text).join("");
/** The pieces nothing was changed in yet, taken apart again with more fixes. */
const further = (list: readonly Piece[], fixes: readonly WordFix[]): Piece[] => list.flatMap((p) => (p.made ? [p] : pieces(p.text, fixes)));

export const applyFixes = (text: string, fixes: readonly WordFix[]): string => joined(pieces(text, fixes));

/**
 * The person's own fixes first, then the team's on the words those left alone. The team's never touch a word the person has a fix
 * for, nor one they fix to, and never change the whole of what was said: a bare answer ("Yes") stays the person's own.
 */
export function applyAllFixes(text: string, own: readonly WordFix[], team: readonly WordFix[]): string {
  const mine = pieces(text, own);
  if (!team.length) return joined(mine);
  const kept = further(mine, own.map(({ to }) => ({ from: to, to }))), all = further(kept, team);
  return kept.some((p) => p.made) || all.some((p) => !p.made && WORD.test(p.text)) ? joined(all) : joined(mine);
}

const bare = (w: string): string => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
/** Longer than this is another way to say it, not a misheard name. */
const SUGGEST_WORDS = 3;

/**
 * The one place where the person corrected a name or a word, or null: they said something else, changed it in several places, or only
 * its number, capitals or punctuation. Offered, never kept without their yes.
 */
export function fixFrom(heard: string, written: string): WordFix | null {
  const a = heard.trim().split(/\s+/), b = written.trim().split(/\s+/);
  const same = (x: string | undefined, y: string | undefined) => x !== undefined && y !== undefined && key(bare(x)) === key(bare(y));
  let start = 0, end = 0;
  while (start < Math.min(a.length, b.length) && same(a[start], b[start])) start++;
  while (end < Math.min(a.length, b.length) - start && same(a[a.length - 1 - end], b[b.length - 1 - end])) end++;
  const from = a.slice(start, a.length - end), to = b.slice(start, b.length - end);
  if (!from.length || !to.length || from.length > SUGGEST_WORDS || to.length > SUGGEST_WORDS || start + end === 0) return null;
  const fix = { from: bare(from.join(" ")), to: bare(to.join(" ")) };
  if (fix.from.length < 2 || !fix.to || fix.from.length > FIX_TEXT_MAX || fix.to.length > FIX_TEXT_MAX) return null;
  return /^[\d\s.,:/-]+$/.test(fix.from) || /^[\d\s.,:/-]+$/.test(fix.to) ? null : fix;
}

/** The part of `storage.kv` this needs (the SDK's `mini.kv` fits). */
export interface FixStore {
  get<T = unknown>(key: string): Promise<T | null | undefined>;
  set(key: string, value: unknown): Promise<unknown>;
  delete(key: string): Promise<unknown>;
}
/** Changes the list from what is kept now. Rejects when that failed; answers false when `change` had nothing to do. */
export async function changeFixes(store: FixStore, at: string, change: (list: WordFix[]) => WordFix[] | null): Promise<boolean> {
  const stored = await store.get(at), next = change(readFixes(stored));
  if (!next) return false;
  const all = [...next, ...oddRows(stored, (row) => readFixes([row]).length > 0, "The words you corrected")];
  await (all.length ? store.set(at, all) : store.delete(at));
  return true;
}
