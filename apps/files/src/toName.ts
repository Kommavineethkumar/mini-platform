// Letters typed in the file list go to the next name that begins with them, as in the file windows of every computer. Letters typed
// one soon after the other are one word; the same letter again goes on to the next such name.
import { useRef } from "preact/hooks";

/** ms between two letters of one word. */
const PAUSE = 800;
const plain = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The index of the name `typed` leads to from `at` (-1: nowhere yet), or -1 with none. */
export function nameFor(names: readonly string[], typed: string, at: number): number {
  const word = plain(typed), one = [...word].every((c) => c === word[0]);
  // A word being typed stays where it is while that still fits; a single letter always moves on.
  const start = one ? at + 1 : Math.max(0, at), looked = one && word.length > 1 ? word[0] ?? "" : word;
  for (let i = 0; i < names.length; i++) {
    const n = (start + i) % names.length;
    if (plain(names[n] ?? "").startsWith(looked)) return n;
  }
  return -1;
}

/** Answers the index to go to, -1 for a letter that leads nowhere, or null for a key that is no letter of a name. */
export function useToName(): (e: KeyboardEvent, names: readonly string[], at: number) => number | null {
  const typed = useRef({ word: "", when: 0 });
  return (e, names, at) => {
    const now = Date.now(), going = now - typed.current.when < PAUSE;
    if ([...e.key].length !== 1 || e.altKey || e.ctrlKey || e.metaKey || e.key === "/" || (e.key === " " && !(going && typed.current.word))) return null;
    const word = going ? typed.current.word + e.key : e.key;
    typed.current = { word, when: now };
    return nameFor(names, word, at);
  };
}
