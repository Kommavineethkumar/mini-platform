// Fonts must be ready before xterm measures its cells: measuring with a fallback font and drawing with the real one
// gives stretched or clipped glyphs and a grid that is the wrong width.
import { splitFamilies } from "./settings";

export interface FontDeps {
  fonts?: { load(font: string, text?: string): Promise<unknown>; ready: Promise<unknown> } | null;
  timeoutMs?: number;
}

/**
 * Resolve when the first families of `stack` are loaded (system fonts resolve at once) and `document.fonts.ready` has
 * settled, or after `timeoutMs` (default 1500) so a slow font never blocks the terminal. Never rejects.
 */
export async function fontsReady(stack: string, size: number, deps: FontDeps = {}): Promise<boolean> {
  const fonts = deps.fonts === undefined ? (typeof document !== "undefined" ? document.fonts : null) : deps.fonts;
  if (!fonts) return true;
  const families = splitFamilies(stack).slice(0, 4);
  const work = Promise.all(families.map((f) => fonts.load(`${size}px ${/^[a-z-]+$/i.test(f) ? f : `"${f.replace(/"/g, "")}"`}`, "Mg0 ─█").catch(() => null))).then(() => fonts.ready).then(() => true, () => true);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((ok) => { timer = setTimeout(() => ok(false), deps.timeoutMs ?? 1500); });
  try { return await Promise.race([work, timeout]); } finally { if (timer) clearTimeout(timer); }
}
