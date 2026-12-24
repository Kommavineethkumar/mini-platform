// A person's own word for a thing the launcher found (a note, a file, a page, a chat, a recipe): typed, it puts that thing first.
// The words for the launcher's own rows are in its setting (state/launcherSettings.ts, `aliases`), which the agent and the host
// read. A found thing has a name of the person's own and belongs to one workspace, so its word is kept as "Pick up again" is
// (state/openedLately.ts): on this device only, what it is and its name, never a word of what is inside it.
import { signal } from "@preact/signals";
import { launcherAliasOk } from "@mini/types/launcherSettings";
import type { CrossHit, CrossKind } from "./crossSearch";
import { openedOf, placeOf, readOpened, type Opened } from "./openedLately";

export const FOUND_WORDS_KEY = "mini.palette.words";
/** The most words kept, over every workspace. */
export const FOUND_WORDS_MAX = 100;

/** The thing (`at`: when the word was given) and the word. */
export interface FoundWord extends Opened { word: string }

const read = (v: unknown): FoundWord[] => (Array.isArray(v) ? v : []).flatMap((x) => {
  const o = readOpened(x), word = (x as { word?: unknown } | null)?.word;
  return o && launcherAliasOk(word) ? [{ ...o, word }] : [];
}).slice(0, FOUND_WORDS_MAX);

/** Can this thing have a word? Not one that is private or the Vault's, nor one that does not come back by its id alone. */
export const canHaveWord = (h: CrossHit, ws: string): boolean => !!openedOf(h, h.workspace ?? ws, 0, true);

/** The word `h` has in `ws`, however it was found. */
export function wordOfHit(list: readonly FoundWord[], h: CrossHit | undefined, ws: string): string | undefined {
  if (!h?.id || !list.length) return undefined;
  const place = placeOf({ ws: h.workspace ?? ws, kind: h.kind, id: h.id, ref: h.ref });
  return list.find((o) => placeOf(o) === place)?.word;
}

/** The thing `typed` is the word of in `ws`. */
export const hitOfWord = (list: readonly FoundWord[], typed: string, ws: string): FoundWord | undefined => {
  const word = typed.trim().toLowerCase();
  return word ? list.find((o) => o.ws === ws && o.word === word) : undefined;
};

/** `list` with `word` for `h`, or without one for it. */
export function withWord(list: readonly FoundWord[], h: CrossHit, ws: string, word: string | null, at: number): FoundWord[] {
  const o = openedOf(h, h.workspace ?? ws, at, true);
  if (!o) return [...list];
  const rest = list.filter((x) => placeOf(x) !== placeOf(o));
  return word === null ? rest : [...rest, { ...o, word }];
}

/** Pages a person visited: what a browsing-data clear covers. A bookmark was kept on purpose and stays. */
const VISITED: ReadonlySet<CrossKind> = new Set<CrossKind>(["tab", "teampage", "history"]);

// ---------------------------------------------------------------- this device

export const foundWords = signal<readonly FoundWord[]>([]);

/** Read the device again: another window may have changed it. */
export function reloadFoundWords(): void {
  try {
    const next = read(JSON.parse(localStorage.getItem(FOUND_WORDS_KEY) ?? "[]"));
    if (JSON.stringify(next) !== JSON.stringify(foundWords.peek())) foundWords.value = next;
  } catch { /* nothing readable: what this window has stands */ }
}

function write(next: readonly FoundWord[]): boolean {
  try {
    if (next.length) localStorage.setItem(FOUND_WORDS_KEY, JSON.stringify(next));
    else localStorage.removeItem(FOUND_WORDS_KEY);
  } catch { return false; }
  foundWords.value = next;
  return true;
}

/** Keep `word` for `h`, or take its word off (null). Answers why not, or null once it is kept. */
export function setFoundWord(h: CrossHit, ws: string, word: string | null, now = Date.now()): string | null {
  reloadFoundWords();
  const next = withWord(foundWords.peek(), h, ws, word, now);
  if (next.length > FOUND_WORDS_MAX) return `You have ${FOUND_WORDS_MAX} words for things you found, which is the most Mini keeps. Take one off in Settings first.`;
  return write(next) ? null : "Mini could not save that.";
}

export const clearFoundWords = (): void => { write([]); };

/** Browsing data was deleted (state/historyCleared.ts): the words for pages in that range go too. */
export function forgetBrowsedWords(c: { since?: number; until: number; agentOnly?: boolean }): void {
  if (c.agentOnly) return;
  reloadFoundWords();
  const next = foundWords.peek().filter((o) => !VISITED.has(o.kind) || o.at > c.until || (c.since !== undefined && o.at < c.since));
  if (next.length !== foundWords.peek().length) write(next);
}
