// Text pasted from a web page, a mail or a document keeps its headings, lists and links (fromHtml.ts). Undo once for the plain
// text; paste without formatting (Mod+Shift+V) is always plain.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Ref } from "../ui/types";
import { reveal } from "./QuickInsert";
import { markdownFromHtml } from "./fromHtml";
import { pasteRich } from "./pasteRich";
import { applyEdit } from "./textEdit";

export function RichPaste({ taRef, blocked }: {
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
    let plainKeys = false;
    const onKey = (e: KeyboardEvent) => { plainKeys = (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "v"; };
    const onPaste = (e: ClipboardEvent) => {
      const keep = plainKeys;
      plainKeys = false;
      // Cells and addresses belong to "Type / to add", which is asked first (its listener is there before this one).
      if (keep || e.defaultPrevented || live.current || ta.readOnly || ta.disabled) return;
      const raw = e.clipboardData?.getData("text/plain"), html = e.clipboardData?.getData("text/html");
      const rich = raw && html ? markdownFromHtml(html) : null;
      const made = raw && rich && rich !== raw.trim() ? pasteRich(ta.value, ta.selectionStart, ta.selectionEnd, raw, rich) : null;
      if (!made) return;
      e.preventDefault();
      applyEdit(ta, made.plain);
      applyEdit(ta, made.rich);
      reveal(ta);
      setSaid("Pasted with its formatting. Undo to keep the plain text.");
    };
    const quiet = () => setSaid("");
    ta.addEventListener("keydown", onKey);
    ta.addEventListener("paste", onPaste);
    ta.addEventListener("blur", quiet);
    return () => { ta.removeEventListener("keydown", onKey); ta.removeEventListener("paste", onPaste); ta.removeEventListener("blur", quiet); };
  }, [taRef]);
  return <span class="sr-only" role="status">{said}</span>;
}
