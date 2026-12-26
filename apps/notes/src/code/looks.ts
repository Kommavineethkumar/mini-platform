// How the code kept in a note reads in its file now, as the Editor answers it (`editor.code.look.v1`). No view: the cards ask
// `Looks` what is known of their code and hear when that changes, so a word on one card does not draw the note again.
import { mini, type CodeSource } from "@mini/sdk";
import { blockKey, type CodeBlock } from "./block";

export const LOOK_ACTION = "editor.code.look.v1";
/** The most pieces asked about in one go. The rest of a note stays plain cards. */
export const MAX_LOOKS = 20;

export type Look =
  | { state: "same" }
  | { state: "moved"; line: number; to: number }
  /** `cut`: the lines go on past the text, so the note can't take them whole. */
  | { state: "changed"; line: number; to: number; text: string; cut?: true }
  | { state: "gone" }
  | { state: "nofile" };

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});

/** One answer read strictly: null for one that says nothing a card could show. */
function readLook(raw: unknown): Look | null {
  const { state, line, to, text } = rec(raw);
  if (state === "same" || state === "gone" || state === "nofile") return { state };
  if (!Number.isSafeInteger(line) || !Number.isSafeInteger(to) || (line as number) < 1 || (to as number) < (line as number)) return null;
  const at = { line: line as number, to: to as number };
  if (state === "moved") return { state, ...at };
  if (state !== "changed" || typeof text !== "string" || !text.trim()) return null;
  return { state, ...at, text, ...(text.split("\n").length <= at.to - at.line ? { cut: true as const } : {}) };
}

/** The answers for `n` pieces, in the order they were asked; null for each one without. */
export function readLooks(answer: unknown, n: number): (Look | null)[] {
  const { items } = rec(answer);
  return Array.from({ length: n }, (_, i) => (Array.isArray(items) && items.length === n ? readLook(items[i]) : null));
}

/** What the Editor says of these pieces. Every one is null when it is not there, off, older, or may not say. */
export async function askEditor(blocks: readonly CodeBlock[]): Promise<(Look | null)[]> {
  try {
    // An action nobody offers is a failed request in Mini's log, so the list is read first; one that cannot be read stops nothing.
    const { actions } = rec(await mini.cap<unknown>("actions.invoke", "list", {}).catch(() => null));
    if (Array.isArray(actions) && !actions.some((a) => rec(a).id === LOOK_ACTION)) return blocks.map(() => null);
    const items = blocks.map(({ source: { path, line, to = line }, code }) => ({ path, line, to, text: code }));
    return readLooks(await mini.call<unknown>(LOOK_ACTION, { items }), blocks.length);
  } catch { return blocks.map(() => null); }
}

export class Looks {
  private known = new Map<string, { source: CodeSource; look: Look }>();
  private hearing = new Set<() => void>();

  of(key: string): Look | null { return this.known.get(key)?.look ?? null; }
  hear(fn: () => void): () => void { this.hearing.add(fn); return () => { this.hearing.delete(fn); }; }
  /** What was just said of these pieces. One without an answer is known no longer: an old word could be wrong by now. */
  say(said: readonly { block: CodeBlock; look: Look | null }[]): void {
    for (const { block, look } of said) { if (look) this.known.set(blockKey(block), { source: block.source, look }); else this.known.delete(blockKey(block)); }
    for (const fn of [...this.hearing]) fn();
  }
  clear(): void { this.known.clear(); for (const fn of [...this.hearing]) fn(); }
  /** Where these lines are now, as far as anyone said: the way to them from the note's text too. */
  now(source: CodeSource): CodeSource {
    for (const { source: s, look } of this.known.values()) {
      if (s.path === source.path && s.line === source.line && s.to === source.to && "line" in look) return { ...source, line: look.line, to: look.to };
    }
    return source;
  }
}
