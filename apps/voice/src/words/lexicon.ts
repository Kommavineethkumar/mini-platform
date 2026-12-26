// What a person taught Voice besides the words it gets wrong (core/wordFixes.ts, `voice.fixes`): names and terms that are only to be
// spelled their way, phrases that stand for a saved text, and the writing style of each place dictated words go to. One key,
// `voice.words`, sealed at rest; in a team's workspace each person who signs in has a list of their own, as with the fixes. Pure, apart
// from `changeWords`, which takes the store it writes to.
import { DEFAULT_STYLES, isStyle, PLACES, phraseKey, type Snippet, type Styles } from "@mini/sdk/dictation";
import { oddRows } from "../core/unread";
import { FIX_TEXT_MAX, FIXES_KEY, type FixStore, wordKey } from "../core/wordFixes";

export const WORDS_KEY = "voice.words";
/** Beside the person's own fixes, wherever those are kept (session/teamOf.ts). */
export const wordsKeyBeside = (fixesKey: string): string => WORDS_KEY + fixesKey.slice(FIXES_KEY.length);

export const TERMS_MAX = 200;
export const SNIPPETS_MAX = 100;
export const PHRASE_MAX = 60;
export const TEXT_MAX = 2000;

export interface Taught {
  terms: string[];
  snippets: Snippet[];
  styles: Styles;
  /** The names and terms go to the speech service with each recording. Only after the person said so. */
  hint: boolean;
}
export const NOTHING: Taught = { terms: [], snippets: [], styles: DEFAULT_STYLES, hint: false };

export const cleanTerm = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, FIX_TEXT_MAX) : "");
const cleanSay = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, PHRASE_MAX) : "");
/** A saved text keeps its lines; only what is around it goes. */
export const cleanText = (v: unknown): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/^\s*\n|\s+$/g, "").slice(0, TEXT_MAX) : "");

const readTerms = (raw: unknown): string[] => {
  const seen = new Set<string>();
  return (Array.isArray(raw) ? raw : []).map(cleanTerm).filter((t) => t && !seen.has(wordKey(t)) && !!seen.add(wordKey(t))).slice(0, TERMS_MAX);
};
const readSnippets = (raw: unknown): Snippet[] => {
  const seen = new Set<string>(), out: Snippet[] = [];
  for (const v of (Array.isArray(raw) ? raw : []) as { say?: unknown; text?: unknown }[]) {
    const say = cleanSay(v?.say), text = cleanText(v?.text), k = phraseKey(say);
    if (!k || !text || seen.has(k)) continue;
    seen.add(k); out.push({ say, text });
    if (out.length === SNIPPETS_MAX) break;
  }
  return out;
};

/** What is kept, checked: newest first, each term and each phrase once. */
export function readTaught(raw: unknown): Taught {
  const r = (raw && typeof raw === "object" ? raw : {}) as { terms?: unknown; snippets?: unknown; styles?: Record<string, unknown>; hint?: unknown };
  const styles = { ...DEFAULT_STYLES };
  for (const p of PLACES) { const s = r.styles?.[p]; if (isStyle(s)) styles[p] = s; }
  return { terms: readTerms(r.terms), snippets: readSnippets(r.snippets), styles, hint: r.hint === true };
}

/** The list with one more term, null when there is nothing to add or no room. */
export function withTerm(list: readonly string[], term: string): string[] | null {
  const t = cleanTerm(term);
  if (!t) return null;
  const rest = list.filter((x) => wordKey(x) !== wordKey(t));
  return rest.length >= TERMS_MAX ? null : [t, ...rest];
}
export const withoutTerm = (list: readonly string[], term: string): string[] => list.filter((x) => wordKey(x) !== wordKey(term));

/** Why this cannot be a saved text, in words for the person, or "" when it can. */
export function snippetProblem(list: readonly Snippet[], { say, text }: Snippet, was?: string): string {
  const k = phraseKey(cleanSay(say));
  if (!k) return "Say which words stand for it.";
  // One word turns up in ordinary talk, and what was meant would be gone from the sentence.
  if (k.split(" ").length < 2 && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(k)) return "Use at least two words, like “my home address”, so it does not turn up in ordinary talk.";
  if (/^literal(ly)? /.test(k)) return "“Literal” is what you say to keep a phrase as it is. Start with another word.";
  if (!cleanText(text)) return "Write the text it stands for.";
  if (phraseKey(text) === k) return "Those are the same.";
  if (list.some((s) => phraseKey(s.say) === k && phraseKey(s.say) !== phraseKey(was ?? ""))) return `“${cleanSay(say)}” is in the list already.`;
  if (was === undefined && list.length >= SNIPPETS_MAX) return `Voice keeps ${SNIPPETS_MAX} saved texts. Remove one first.`;
  return "";
}
/** The list with one more, or with `was` changed in its place. Null when it cannot be. */
export function withSnippet(list: readonly Snippet[], s: Snippet, was?: string): Snippet[] | null {
  if (snippetProblem(list, s, was)) return null;
  const next = { say: cleanSay(s.say), text: cleanText(s.text) }, at = was === undefined ? -1 : list.findIndex((x) => phraseKey(x.say) === phraseKey(was));
  return at < 0 ? [next, ...list] : list.map((x, i) => (i === at ? next : x));
}
export const withoutSnippet = (list: readonly Snippet[], say: string): Snippet[] => list.filter((s) => phraseKey(s.say) !== phraseKey(say));

/** Changes what is kept from what is kept now, one change at a time in this frame. False when `change` had nothing to do; rejects when it failed. */
let turn: Promise<unknown> = Promise.resolve();
export function changeWords(store: FixStore, at: string, change: (now: Taught) => Partial<Taught> | null): Promise<boolean> {
  const mine = turn.then(async () => {
    const stored = await store.get<Record<string, unknown>>(at), now = readTaught(stored), part = change(now);
    if (!part) return false;
    const next = { ...now, ...part };
    // What this version cannot read is left as it is.
    const odd = <T,>(raw: unknown, read: (row: unknown) => boolean, what: string) => (Array.isArray(raw) ? oddRows(raw, read, what) : []) as T[];
    await store.set(at, {
      ...(stored && typeof stored === "object" ? stored : {}), v: 1, styles: next.styles, hint: next.hint,
      terms: [...next.terms, ...odd<string>(stored?.terms, (r) => readTerms([r]).length > 0, "Your terms")],
      snippets: [...next.snippets, ...odd<Snippet>(stored?.snippets, (r) => readSnippets([r]).length > 0, "Your saved texts")],
    });
    return true;
  });
  turn = mine.catch(() => undefined);
  return mine;
}
