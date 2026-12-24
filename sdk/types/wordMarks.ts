// Where a team's own words are used in a text (docs/design/project-starters.md, "The words you use"). Pure, and without imports, so that the kit can use it.
//
// Only whole words count, the longest one wins, and each is found once in a text: a second mark of the same word says nothing new.

/** What a mark needs to know of a word: teamWords.ts has the whole of it. */
export interface KnownWord { id: string; word: string; means?: string; by?: { name: string }; via?: string }
/** The most words a list holds (teamWords.ts), and what an app is sent of it. */
export const KNOWN_WORDS_MAX = 500;
const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() && v.length <= max ? v : undefined);
/** The words as an app is told them (`words`, CONTRACT § 5 "The team's words"): only those somebody has explained, and only what a mark shows. */
export function knownWords(v: unknown): KnownWord[] {
  if (!Array.isArray(v)) return [];
  const out: KnownWord[] = [];
  for (const raw of v.slice(0, KNOWN_WORDS_MAX)) {
    const w = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const id = str(w.id, 200), word = str(w.word, 200), means = str(w.means, 4_000), name = str((w.by as { name?: unknown } | undefined)?.name, 200), via = str(w.via, 200);
    if (id && word && means) out.push({ id, word, means, ...(name ? { by: { name } } : {}), ...(via ? { via } : {}) });
  }
  return out;
}
export type WordPart<W extends KnownWord = KnownWord> = string | { text: string; word: W };

/** "NPI", "QBR2" and "iOS" are written just so: "it" is not "IT". "Ship room" and "Standup" are found however they are written. */
const asWritten = (word: string): boolean => !/\s/.test(word) && (/.\p{Lu}/u.test(word) || [...word].length === 1);
const plain = (c: string): string => c.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");
const anyCase = (c: string): string => {
  const lower = c.toLowerCase(), upper = c.toUpperCase();
  return lower === upper || [...lower].length !== 1 || [...upper].length !== 1 ? plain(c) : `[${lower}${upper}]`;
};
const patternOf = (word: string): string => {
  const exact = asWritten(word);
  return word.split(/\s+/).map((w) => [...w].map(exact ? plain : anyCase).join("")).join("\\s+");
};
const fold = (s: string): string => s.toLowerCase().replace(/\s+/g, " ");

interface Finder<W> { find: RegExp; exact: Map<string, W>; folded: Map<string, W> }
const finders = new WeakMap<readonly KnownWord[], Finder<KnownWord> | null>();
function finderOf<W extends KnownWord>(words: readonly W[]): Finder<W> | null {
  const kept = finders.get(words);
  if (kept !== undefined) return kept as Finder<W> | null;
  const known = words.filter((w) => w.means && w.word.trim()).sort((a, b) => b.word.length - a.word.length);
  const exact = new Map(known.map((w) => [w.word.replace(/\s+/g, " ").trim(), w])), folded = new Map(known.map((w) => [fold(w.word.trim()), w]));
  // Not inside another word, nor in a file's name or an address. "NPIs" and "the NPI's date" are still the NPI.
  const made = known.length ? { find: new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_@\\\\.])(${known.map((w) => patternOf(w.word.trim())).join("|")})(?=(?:['\u2019]?s)?(?![\\p{L}\\p{M}\\p{N}_+#@\\\\]|\\.[\\p{L}\\p{N}]))`, "gu"), exact, folded } : null;
  finders.set(words, made);
  return made as Finder<W> | null;
}

/** `text` in parts: what is plain, and each word of the team in it that somebody has explained. `seen` holds the words marked already, for a
 *  text that comes in several pieces. */
export function wordParts<W extends KnownWord>(text: string, words: readonly W[], seen: Set<string> = new Set()): WordPart<W>[] {
  const f = text ? finderOf(words) : null;
  if (!f) return text ? [text] : [];
  const out: WordPart<W>[] = [];
  let from = 0;
  for (const m of text.matchAll(f.find)) {
    const said = m[1], word = f.exact.get(said.replace(/\s+/g, " ")) ?? f.folded.get(fold(said));
    if (!word || seen.has(word.id)) continue;
    seen.add(word.id);
    if (m.index > from) out.push(text.slice(from, m.index));
    out.push({ text: said, word });
    from = m.index + said.length;
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}
