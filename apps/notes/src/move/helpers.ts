// Three small pieces of useMovePart.tsx: the panel, whose code comes when it is first asked for; the key that asks where to move;
// and when the text box last undid or redid something.
import type { ComponentType } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Ref } from "../ui/types";
import type { MovePanelProps } from "./MovePanel";

let Panel: ComponentType<MovePanelProps> | undefined;
/** The panel once `wanted`; undefined until its code is here. */
export function useMovePanel(wanted: boolean, failed: () => void): ComponentType<MovePanelProps> | undefined {
  const [, drawn] = useState(false);
  useEffect(() => {
    if (!wanted || Panel) return;
    let live = true;
    import("./MovePanel").then((m) => { Panel = m.MovePanel; if (live) drawn(true); }, () => { if (live) failed(); });
    return () => { live = false; };
  }, [wanted]);
  return Panel;
}

/** Mod+Shift+J in the text box, for the chosen words or what the caret is in. */
export function useMoveKey(on: boolean, taRef: Ref<HTMLTextAreaElement | null>, start: () => void): void {
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target !== taRef.current || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.altKey || !e.shiftKey || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "j") return;
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) start();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [on, start]);
}

/** When (as `Date.now()`) the text box last had an undo or a redo in it, by a key or by the browser's menu. */
export function useBoxUndo(on: boolean, taRef: Ref<HTMLTextAreaElement | null>): Ref<number> {
  const undoAt = useRef(0);
  useEffect(() => {
    if (!on) return;
    const near = (e: Event) => {
      if (e.target !== taRef.current) return;
      const k = e as KeyboardEvent & InputEvent, key = k.key?.toLowerCase();
      if (e.type === "keydown" ? (k.metaKey || k.ctrlKey) && (key === "z" || key === "y") : /^history/.test(k.inputType ?? "")) undoAt.current = Date.now();
    };
    document.addEventListener("keydown", near, true); document.addEventListener("beforeinput", near, true); document.addEventListener("input", near, true);
    return () => { document.removeEventListener("keydown", near, true); document.removeEventListener("beforeinput", near, true); document.removeEventListener("input", near, true); };
  }, [on]);
  return undoAt;
}
