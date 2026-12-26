// "Text that looks like what it means" (labs): the look over the box a note is written in (layer.ts). It holds no words of its
// own and says nothing: a screen reader reads the box.
import { useLayoutEffect, useRef } from "preact/hooks";
import type { Ref } from "../ui/types";
import { LiveLayer } from "./layer";
import "./livemarks.css";

export function LiveMarks({ taRef, notes, hasNote }: {
  taRef: Ref<HTMLTextAreaElement | null>;
  /** The notes there are: `hasNote` answers from them. */
  notes: readonly unknown[] | null; hasNote: (title: string) => boolean;
}) {
  const at = useRef<HTMLDivElement>(null);
  const live = useRef<LiveLayer | null>(null);
  // Asked once for each title until the notes change: looking one up goes through all of them.
  const known = useRef({ notes, titles: new Map<string, boolean>() });
  if (known.current.notes !== notes) known.current = { notes, titles: new Map() };
  const asks = useRef(hasNote); asks.current = hasNote;
  const there = (title: string): boolean => {
    const { titles } = known.current, had = titles.get(title) ?? asks.current(title);
    titles.set(title, had);
    return had;
  };
  useLayoutEffect(() => {
    const ta = taRef.current, layer = at.current;
    if (!ta || !layer) return;
    const own = new LiveLayer(ta, layer, there);
    live.current = own;
    return () => { live.current = null; own.leave(); };
  }, []);
  // Whatever changed the note (typing, another device, a teammate, an agent, Undo), the box has it by now.
  useLayoutEffect(() => { live.current?.draw(); });
  useLayoutEffect(() => { live.current?.notes(); }, [notes]);
  return <div ref={at} class="live-layer" aria-hidden="true" />;
}
