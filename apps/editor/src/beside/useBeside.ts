// Write beside the preview (Labs, `labsBeside`): whether Both is on offer, chosen and showing. The choice and the divider's
// place are kept in the Editor's own storage on this device, read and written only while the switch is on.
import type { RefObject } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { useLabSwitch } from "../labSwitch";
import { BESIDE_MIN, type BesideKept, readKept } from "./model";

const KEY = "mini.editor.beside.v1";
const store = () => { try { return mini.kv; } catch { return undefined; } };

export interface Beside {
  /** The switch is on and there is room: the View control offers Both. */
  offered: boolean;
  /** Both was the last choice of Edit and Both, here or the last time. */
  chosen: boolean;
  choose(on: boolean): void;
  /** The text's part of the width. `keep`: the drag is over, or an arrow was pressed. */
  part: number;
  setPart(part: number, keep: boolean): void;
  /** Called on every edit of the file in front. */
  edited(): void;
  /** Be told of the edits; answers how to stop. */
  onEdit(fn: () => void): () => void;
}

/** `area`: the element that holds the text, whose width decides whether two sides fit. */
export function useBeside(area: RefObject<HTMLElement>): Beside {
  const lab = useLabSwitch("labsBeside");
  // Only which side of the least width it is on matters, so a drag of the window re-renders once per crossing.
  const [wide, setWide] = useState(false);
  const [kept, setKept] = useState<BesideKept>({ on: false, part: 0.5 });
  const keptRef = useRef(kept);
  const touched = useRef(false);
  const listeners = useRef(new Set<() => void>());

  useEffect(() => {
    if (!lab) return;
    let gone = false;
    void store()?.get(KEY).then((v) => {
      if (gone || touched.current) return; // a press made while it was read is the newer choice
      keptRef.current = readKept(v);
      setKept(keptRef.current);
    }).catch(() => {});
    const el = area.current;
    if (!el) return () => { gone = true; };
    const measure = (w: number) => setWide(w >= BESIDE_MIN);
    measure(el.clientWidth);
    const ro = new ResizeObserver(([e]) => { if (e) measure(e.contentRect.width); });
    ro.observe(el);
    return () => { gone = true; ro.disconnect(); };
  }, [lab, area]);

  const put = useCallback((next: BesideKept, keep: boolean) => {
    touched.current = true;
    keptRef.current = next;
    setKept(next);
    // Best effort: a choice that could not be kept still holds until the Editor closes.
    if (keep) void store()?.set(KEY, next).catch(() => {});
  }, []);
  const choose = useCallback((on: boolean) => { if (keptRef.current.on !== on) put({ ...keptRef.current, on }, true); }, [put]);
  const setPart = useCallback((part: number, keep: boolean) => put({ ...keptRef.current, part }, keep), [put]);
  const edited = useCallback(() => { for (const fn of listeners.current) fn(); }, []);
  const onEdit = useCallback((fn: () => void) => { listeners.current.add(fn); return () => { listeners.current.delete(fn); }; }, []);
  return { offered: lab && wide, chosen: lab && kept.on, choose, part: kept.part, setPart, edited, onEdit };
}
