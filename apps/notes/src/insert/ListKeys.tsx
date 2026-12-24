// Lists carry on by themselves in a note's text: Enter, Tab and Shift+Tab on a list's line (listRules.ts). It listens to the text
// box while that is there; each change goes in as typing does (textEdit.ts), so saving, History and Undo see nothing unusual.
// Shift+Enter is always a plain new line, and Escape then Tab always leaves the text.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Ref } from "../ui/types";
import { reveal } from "./QuickInsert";
import { enterIn, tabIn } from "./listRules";
import { applyEdit } from "./textEdit";

export function ListKeys({ taRef, blocked }: {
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
    let leaving = false;
    const onKey = (e: KeyboardEvent) => {
      const leave = leaving;
      if (e.key !== "Shift") leaving = e.key === "Escape";
      // A menu at the caret ("Type / to add") has these keys while it is up.
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey || live.current || ta.readOnly || ta.disabled || ta.hasAttribute("aria-activedescendant")) return;
      const enter = e.key === "Enter" && !e.shiftKey;
      if (!enter && (e.key !== "Tab" || leave)) return;
      const { value, selectionStart: from, selectionEnd: to } = ta;
      const change = enter ? enterIn(value, from, to) : tabIn(value, from, to, e.shiftKey);
      if (!change) return;
      e.preventDefault();
      applyEdit(ta, change);
      if (ta.scrollHeight > ta.clientHeight) reveal(ta);
      if (!enter) setSaid(e.shiftKey ? "Moved out one level." : "Moved in one level. Escape, then Tab, leaves the text.");
    };
    const quiet = () => { leaving = false; setSaid(""); };
    ta.addEventListener("keydown", onKey);
    ta.addEventListener("blur", quiet);
    return () => { ta.removeEventListener("keydown", onKey); ta.removeEventListener("blur", quiet); };
  }, [taRef]);
  return <span class="sr-only" role="status">{said}</span>;
}
