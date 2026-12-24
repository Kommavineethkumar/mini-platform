// A team's own word where somebody has used it: a dotted line under it, and what it means in a card when the pointer or the keyboard
// rests on it. The rules of what is found are in `@mini/types/wordMarks`; where the words come from is the caller's.
import type { VNode } from "preact";
import { useEffect, useId, useState } from "preact/hooks";
import { type KnownWord, wordParts } from "@mini/types/wordMarks";
import { HoverCard, useHoverCard } from "./hovercard";

export type { KnownWord } from "@mini/types/wordMarks";

function WordMark({ text, word, onOpen }: { text: string; word: KnownWord; onOpen: (word: KnownWord) => void }) {
  const id = useId(), hc = useHoverCard({ id: `word-${id}`, disabled: false });
  const open = (): void => { if (!window.getSelection()?.toString()) onOpen(word); };
  return <>
    {/* Not a button element: its text could not be selected and copied with the sentence around it. */}
    {/* biome-ignore lint/a11y/useSemanticElements: see above */}
    <span class="mini-word" role="button" tabIndex={0} aria-describedby={hc.describedBy} {...hc.props} onClick={(e) => { e.stopPropagation(); open(); }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); onOpen(word); } }}>{text}</span>
    {hc.open && hc.anchor && hc.describedBy && (
      <HoverCard anchor={hc.anchor} id={hc.describedBy} fits={word.means}>
        <span class="mini-hovercard-title">{word.word}</span>
        <span class="mini-word-means">{word.means}</span>
        {word.by && <span class="mini-word-by">{word.by.name}{word.via ? ` via ${word.via}` : ""}</span>}
      </HoverCard>
    )}
  </>;
}

/** `text` with the team's words in it marked, each one once. A function and not a component, so that a text drawn in several pieces can share `seen`:
 *  make that anew in every render. `onOpen`: the word was pressed. */
export function markWords(text: string, words: readonly KnownWord[] | null | undefined, onOpen: (word: KnownWord) => void, seen?: Set<string>): (string | VNode)[] {
  if (!words?.length) return [text];
  return wordParts(text, words, seen).map((p) => (typeof p === "string" ? p : <WordMark key={p.word.id} text={p.text} word={p.word} onOpen={onOpen} />));
}

/** Where an app's words come from: `mini.words` of the SDK. */
export interface WordSource { list(): readonly KnownWord[]; onChange(fn: (words: readonly KnownWord[]) => unknown): () => void; open(word: string): void }

/** `mark(text, seen?)` for an app that shows what people wrote: the same as `markWords`, with the words kept up to date. The plain text while there
 *  are none, and without a source. */
export function useTeamWords(source: WordSource | undefined): (text: string, seen?: Set<string>) => (string | VNode)[] {
  const [words, setWords] = useState<readonly KnownWord[]>(() => source?.list() ?? []);
  useEffect(() => { if (!source) return; setWords(source.list()); return source.onChange(setWords); }, [source]);
  return (text, seen) => markWords(text, source && words, (w) => source?.open(w.word), seen);
}
