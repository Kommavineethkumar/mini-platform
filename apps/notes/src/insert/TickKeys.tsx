// A to-do is ticked where it is written: a press on its box, or Mod+Enter on its line (tickRules.ts). Like the other keys of a
// list (ListKeys.tsx) it listens to the text box while that is there, and each change goes in as typing does.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Ref } from "../ui/types";
import { applyEdit } from "./textEdit";
import { tickAt, tickLines, type Ticked } from "./tickRules";

export function TickKeys({ taRef, blocked }: {
  taRef: Ref<HTMLTextAreaElement | null>;
  /** The text is not the person's to change now (view only, being deleted, or two versions to choose from). */
  blocked: boolean;
}) {
  const [said, setSaid] = useState("");
  const live = useRef(blocked);
  live.current = blocked;
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    const fixed = () => live.current || ta.readOnly || ta.disabled;
    const make = (change: Ticked | null, e: Event) => {
      if (!change) return;
      e.preventDefault();
      applyEdit(ta, change.edit);
      setSaid(change.said);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.repeat || e.defaultPrevented || e.isComposing || e.keyCode === 229 || fixed()) return;
      make(tickLines(ta.value, ta.selectionStart, ta.selectionEnd), e);
    };
    const onClick = (e: MouseEvent) => {
      // The second press of a double press is the one that chooses a word, and one that ends a drag chose some text.
      if (e.button !== 0 || e.detail > 1 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.defaultPrevented || fixed() || ta.selectionStart !== ta.selectionEnd) return;
      make(tickAt(ta.value, ta.selectionStart), e);
    };
    const quiet = () => setSaid("");
    ta.addEventListener("keydown", onKey);
    ta.addEventListener("click", onClick);
    ta.addEventListener("blur", quiet);
    return () => { ta.removeEventListener("keydown", onKey); ta.removeEventListener("click", onClick); ta.removeEventListener("blur", quiet); };
  }, [taRef]);
  return <span class="sr-only" role="status">{said}</span>;
}
