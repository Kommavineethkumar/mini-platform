// The team's own words where this app shows what people wrote (CONTRACT § 5, "The team's words").
//
//   const mark = useTeamWords(mini.words);              // @mini/kit: a dotted line under each word, its meaning in a card
//   <p>{mark(comment.text)}</p>
//
// The workspace keeps the list; Mini hands this view the words somebody has explained, and says so again when they change. There are none
// in a personal workspace, in an older Mini, or when the person turned the marks off, so an app draws the plain text and asks nothing.
import { type KnownWord, knownWords } from "@mini/types/wordMarks";

export type { KnownWord } from "@mini/types/wordMarks";

export interface MiniWords {
  /** The words to mark now. Empty until `onChange` is used and the shell has answered. */
  list(): readonly KnownWord[];
  /** `fn(words)` on every change. The first listener asks the shell for the list. Returns the stop function. */
  onChange(fn: (words: readonly KnownWord[]) => unknown): () => void;
  /** Open the workspace's list at this word: the person pressed it. */
  open(word: string): void;
}

export interface WordsHost {
  /** Posts to the shell; false while there is no shell to hear it yet. */
  post(type: string, payload: Record<string, unknown>): boolean;
}

export interface WordsRuntime {
  api: MiniWords;
  /** `words` from the shell. */
  heard(raw: unknown): void;
  /** The shell answered `hello`: it knows nothing of this document yet. */
  connected(): void;
}

export function makeWords(host: WordsHost): WordsRuntime {
  let words: readonly KnownWord[] = [];
  let wants = false, asked = false;
  const subs = new Set<(words: readonly KnownWord[]) => unknown>();
  const ask = () => { if (wants && !asked) asked = host.post("words.want", {}); };
  return {
    api: {
      list: () => words,
      onChange(fn) { subs.add(fn); wants = true; ask(); return () => { subs.delete(fn); }; },
      open(word) { if (typeof word === "string" && word.trim()) host.post("words.open", { word }); },
    },
    heard(raw) {
      words = knownWords((raw as { words?: unknown } | null)?.words);
      for (const fn of [...subs]) void (async () => fn(words))().catch((e) => console.error("[mini] words.onChange listener failed", e));
    },
    connected() { asked = false; ask(); },
  };
}
