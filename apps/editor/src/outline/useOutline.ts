// "Read JSON as an outline" (Labs, `labsJsonView`): which files show as one. The choice is kept per file in the Editor's own
// storage on this device, read and written only while the switch is on. The outline itself loads with the first one shown.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useLabSwitch } from "../labSwitch";
import { holdsLines, isOutlinePath, keepOutline, type OutlineKept, readOutlines } from "./model";

const KEY = "mini.editor.outline.v1";
const store = () => { try { return mini.kv; } catch { return undefined; } };

interface OutlineTab { path: string; name: string; kind: string }
/** Where a file's outline was left, while its tab is open. `caret`: where the text's caret was then. */
export interface OutlinePlace { keep: { current: unknown }; caret: number }

export function useOutline(workspace: () => string) {
  const lab = useLabSwitch("labsJsonView");
  const [kept, setKept] = useState<OutlineKept>({});
  const now = useRef(kept); now.current = kept;
  const touched = useRef(false);
  /** Files shown as text for now, because something led to a line of them: the choice kept for them stays. */
  const [aside, setAside] = useState<ReadonlySet<string>>(() => new Set());
  const places = useMemo(() => new Map<string, OutlinePlace>(), []);
  useEffect(() => {
    if (!lab) { places.clear(); setAside((s) => (s.size ? new Set() : s)); return; }
    let gone = false;
    void store()?.get(KEY).then((v) => { if (!gone && !touched.current) setKept(readOutlines(v)); }).catch(() => {});
    return () => { gone = true; };
  }, [lab, places]);

  const back = useCallback((path: string) => setAside((s) => { if (!s.has(path)) return s; const next = new Set(s); next.delete(path); return next; }), []);
  const offers = (tab: OutlineTab | undefined): boolean => lab && !!tab && tab.kind === "text" && isOutlinePath(tab.name);
  return {
    offers,
    shows: (tab: OutlineTab | undefined): boolean => offers(tab) && !!tab && !aside.has(tab.path) && (kept[workspace()] ?? []).includes(tab.path),
    /** The person chose Outline, or another view, for this file. */
    pick: (path: string, on: boolean) => {
      back(path);
      if ((now.current[workspace()] ?? []).includes(path) === on) return;
      touched.current = true;
      const next = keepOutline(now.current, workspace(), path, on);
      now.current = next;
      setKept(next);
      // Best effort: a choice that could not be kept still holds until the Editor closes.
      void store()?.set(KEY, next).catch(() => {});
    },
    /** Show the text of this file for now. */
    leave: useCallback((path: string) => setAside((s) => (s.has(path) ? s : new Set(s).add(path))), []),
    lines: holdsLines,
    place: (path: string): OutlinePlace => { let p = places.get(path); if (!p) { p = { keep: { current: null }, caret: 0 }; places.set(path, p); } return p; },
    /** The tab closed. */
    forget: (path: string) => { places.delete(path); back(path); },
    clear: () => { places.clear(); setAside(new Set()); },
  };
}
