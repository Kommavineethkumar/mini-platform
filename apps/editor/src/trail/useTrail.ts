// Back and forward (./model), the Editor's half: where the person is now, the keys and mouse buttons, and going there.
import type { RefObject } from "preact";
import { useEffect, useMemo, useRef } from "preact/hooks";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { isApplePlatform } from "@mini/kit";
import { type Edit, type Spot, Trail, lineNow, samePlace } from "./model";

export const backKey = (): string => (isApplePlatform() ? "Ctrl+-" : "Alt+Left");
export const forwardKey = (): string => (isApplePlatform() ? "Ctrl+Shift+-" : "Alt+Right");

/** Which way a key press goes. On a Mac Option with an arrow moves by words, so the keys there are Control with - and Shift. */
export function trailKey(e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">, apple = isApplePlatform()): -1 | 1 | 0 {
  if (e.metaKey) return 0;
  if (apple) return e.ctrlKey && !e.altKey && e.code === "Minus" ? (e.shiftKey ? 1 : -1) : 0;
  if (!e.altKey || e.ctrlKey || e.shiftKey) return 0;
  return e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
}

/** One press that opens a file and then goes to a place in it is one jump, not two. */
const SAME_PRESS_MS = 400;

export interface TrailParts {
  view: RefObject<EditorView>;
  front: RefObject<string | null>;
  /** Whether the view holds the text of this file (it does not for a picture, or one too large). */
  shows(path: string): boolean;
  /** Whether a place can be gone to at all: a draft that was closed can't be opened again from here. */
  usable(path: string): boolean;
  open(path: string, at: { line: number; column: number; quiet: true }): Promise<unknown>;
  /** Where Back and Forward go to has changed. */
  moved?(): void;
}

export function useTrail(parts: TrailParts) {
  const now = useRef(parts);
  now.current = parts;
  const api = useMemo(() => {
    const trail = new Trail();
    let quiet = 0, held: Spot | null = null, left = -Infinity, going = false;
    const here = (): Spot | null => {
      const path = now.current.front.current, v = now.current.view.current;
      if (!path) return null;
      if (!v || !now.current.shows(path)) return { path, line: 1, column: 1 };
      const at = v.state.selection.main.head, line = v.state.doc.lineAt(at);
      return { path, line: line.number, column: at - line.from + 1, text: line.text.trim() };
    };
    const leave = (from: Spot | null, to?: Spot) => { held = null; if (from && trail.leave(from, to)) { left = performance.now(); now.current.moved?.(); } };
    const usable = (s: Spot) => now.current.usable(s.path);
    const next = (dir: -1 | 1) => trail.next(dir, here(), usable);
    return {
      next,
      /** Another file, or a line, comes to the front. */
      leaving(path: string | null, at?: { line?: number; column?: number; quiet?: boolean }) {
        const from = held ?? here();
        if (!path || at?.quiet) { held = null; return; }
        if (from?.path === path && !at?.line) return;
        leave(from, at?.line ? { path, line: at.line, column: at.column ?? 1 } : undefined);
      },
      /** The caret jumped inside the file in front. */
      jumped(from: { line: number; column: number; text?: string }) {
        const path = now.current.front.current;
        if (!path || quiet || held || performance.now() - left < SAME_PRESS_MS) return;
        leave({ path, ...from });
      },
      /** A move that is part of something already kept. */
      quietly(fn: () => void) { quiet++; try { fn(); } finally { quiet--; } },
      /** A list opens that shows places as it is walked: only where the person was before it, and where they end, count. */
      hold() { held = here(); },
      release() { const from = held, at = here(); held = null; if (from && at && !samePlace(from, at)) leave(from, at); },
      edited: (path: string, edits: readonly Edit[], from: Text, to: Text) => trail.edited(path, edits, from, to),
      renamed: (name: (path: string) => string) => trail.renamed(name),
      clear() { held = null; trail.clear(); },
      /** Back (-1) or forward (1). False when there is nowhere to go. */
      async go(dir: -1 | 1): Promise<boolean> {
        const spot = next(dir), from = here();
        if (!spot || going) return false;
        going = true;
        const open = (line: number) => now.current.open(spot.path, { line, column: spot.column, quiet: true });
        try {
          await open(spot.line);
          trail.went(dir, spot, from);
          // A file that was not open since may have been changed elsewhere: to the line that still says the same.
          const doc = now.current.front.current === spot.path && now.current.shows(spot.path) ? now.current.view.current?.state.doc : undefined, line = doc ? lineNow(doc.toString(), spot) : spot.line;
          if (line !== spot.line) await open(line);
          return true;
        }
        catch { trail.drop(spot); return false; } // the Editor said why
        finally { going = false; now.current.moved?.(); }
      },
    };
  }, []);

  useEffect(() => {
    const busy = () => !!document.querySelector('[aria-modal="true"], .ed .qo');
    const key = (e: KeyboardEvent) => {
      const dir = e.isComposing ? 0 : trailKey(e);
      if (!dir || busy()) return;
      e.preventDefault(); // never the web page's own Back, with somewhere to go or without
      e.stopPropagation();
      void api.go(dir);
    };
    // The two side buttons of a mouse. The press is held back so the web page does not go back itself.
    const side = (e: MouseEvent) => (e.button === 3 ? -1 : e.button === 4 ? 1 : 0);
    const hold = (e: MouseEvent) => { if (side(e)) { e.preventDefault(); e.stopPropagation(); } };
    const up = (e: MouseEvent) => { const dir = side(e); if (!dir) return; hold(e); if (!busy()) void api.go(dir); };
    window.addEventListener("keydown", key, true);
    window.addEventListener("mousedown", hold, true);
    window.addEventListener("mouseup", up, true);
    window.addEventListener("auxclick", hold, true);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("mousedown", hold, true); window.removeEventListener("mouseup", up, true); window.removeEventListener("auxclick", hold, true); };
  }, [api]);
  return api;
}
