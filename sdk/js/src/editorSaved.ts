// `editor.saved` v1 (docs/INTEGRATION.md): that a file was saved in the Editor, for Terminal's "Run again when you save" and the
// Browser's "Refresh when files are saved". A frame link relayed by the shell: the Editor provides, and lets in those two alone.
//
//   const stop = onEditorSave(mini.link, () => runAgain());      // hears each save until `stop()`
import type { MiniLink } from "./link";

export const EDITOR_SAVED_LINK = "editor.saved";
export const EDITOR_SAVED_RANGE = "^1.0.0";

const whole = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
/** `{count, at, path?}`, read defensively: null for anything else. The path is left out: no consumer here needs it. */
export function parseSaved(v: unknown): { count: number; at: number } | null {
  const s = v as { count?: unknown; at?: unknown } | null;
  return whole(s?.count) && whole(s?.at) ? { count: s.count, at: s.at } : null;
}

/** Hear each save in the Editor. What it says first, each time it comes, is where its count stands and no save; nor is one from before. */
export function onEditorSave(links: MiniLink | undefined, onSave: () => void): () => void {
  if (!links) return () => {};
  const since = Date.now();
  let known: number | null = null;
  const link = links.consume(EDITOR_SAVED_LINK, { range: EDITOR_SAVED_RANGE });
  const offs = [
    link.on("status", (s) => { if (s.state !== "up") known = null; }),
    link.on("state", (v) => {
      const now = parseSaved(v), was = known;
      if (!now) return;
      known = now.count;
      if (was !== null && now.count > was && now.at >= since) onSave();
    }),
  ];
  return () => { for (const off of offs) off(); link.close(); };
}
