// Lists carry on by themselves in a note's text: Enter, Tab and Shift+Tab on a list's line (listRules.ts). It listens to the text
// box while that is there; each change goes in as typing does (textEdit.ts), so saving, History and Undo see nothing unusual.
// A space after "[]" at the start of a line makes the line a to-do (tickRules.ts), and one after a second "2." under a list takes that
// away again, unless it was just undone. Alt+Shift+Up and Down move a line, an item or a whole part (moveRules.ts).
// Shift+Enter is always a plain new line, and Escape then Tab always leaves the text.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Ref } from "../ui/types";
import { reveal } from "./QuickInsert";
import { enterIn, startTwice, tabIn } from "./listRules";
import { moveIn } from "./moveRules";
import { applyEdit } from "./textEdit";
import { boxTyped } from "./tickRules";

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
    /** The text as it was before the last space changed what was typed: back at it, the person wants it that way. */
    let bare: { text: string; at: number } | null = null;
    const onKey = (e: KeyboardEvent) => {
      const leave = leaving;
      if (e.key !== "Shift") leaving = e.key === "Escape";
      const move = e.altKey && e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown");
      // A menu at the caret ("Type / to add") has these keys while it is up.
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || (e.altKey && !move) || live.current || ta.readOnly || ta.disabled || ta.hasAttribute("aria-activedescendant")) return;
      if (move) {
        const up = e.key === "ArrowUp", moved = moveIn(ta.value, ta.selectionStart, ta.selectionEnd, up ? -1 : 1);
        e.preventDefault();
        if (!moved) { setSaid(up ? "This cannot go further up." : "This cannot go further down."); return; }
        applyEdit(ta, moved.edit);
        if (ta.scrollHeight > ta.clientHeight) reveal(ta);
        setSaid(moved.said);
        return;
      }
      if (e.key === " " && !e.shiftKey && ta.selectionStart === ta.selectionEnd) {
        const at = ta.selectionStart, twice = ta.value === bare?.text ? null : startTwice(ta.value, at);
        const made = twice ? { edit: twice, said: "The list goes on by itself." } : ta.value === bare?.text ? null : boxTyped(ta.value, at);
        bare = made ? { text: ta.value, at: ta.selectionStart } : null;
        if (!made) return;
        e.preventDefault();
        applyEdit(ta, made.edit);
        setSaid(made.said);
        return;
      }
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
    // Undo leaves the brackets chosen, and the next letter would write over them: the caret goes back behind them.
    const onInput = (e: Event) => { if (bare && (e as InputEvent).inputType === "historyUndo" && ta.value === bare.text) ta.setSelectionRange(bare.at, bare.at); };
    ta.addEventListener("keydown", onKey);
    ta.addEventListener("input", onInput);
    ta.addEventListener("blur", quiet);
    return () => { ta.removeEventListener("keydown", onKey); ta.removeEventListener("input", onInput); ta.removeEventListener("blur", quiet); };
  }, [taRef]);
  return <span class="sr-only" role="status">{said}</span>;
}
