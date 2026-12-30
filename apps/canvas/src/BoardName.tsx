// The name of a board in the header, one of the person's own or a team board: press it to change it. A board just made, or Rename… in Mini's sidebar, starts
// with the name ready to type over. The first shared
// board has its workspace's name, which is not Canvas's to change, and to someone who may only look a team board's name is plain words.
import { useEffect, useRef, useState } from "preact/hooks";
import { TITLE_MAX, isGivenName } from "./boards";

export function BoardName({ title, naming, fixed = false, onRename, onDone }: { title: string; /** It cannot be changed here. */ fixed?: boolean; naming: boolean; onRename: (t: string) => void; onDone: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null), began = useRef(title);
  // "Board 2" says nothing yet, so it is only shown behind an empty field to type in. The words are never selected for the
  // person: Mini offers what it can do with selected text (Summarize, Translate…), and would do so over the new board.
  const start = () => { began.current = title; setText(isGivenName(title) ? "" : title); };
  useEffect(() => { if (naming) start(); }, [naming]);
  useEffect(() => {
    const f = field.current;
    if (text === null || !f || document.activeElement === f) return;
    f.focus();
    f.setSelectionRange(f.value.length, f.value.length);
  }, [text]);
  const end = (save: boolean) => {
    if (text === null) return;
    // A field left as it was opened changes nothing, also when a teammate has named the board since.
    if (save && text.trim() && text.trim() !== title && text.trim() !== began.current) onRename(text);
    setText(null);
    onDone();
  };
  if (fixed) return <span class="board-name ell" title={title}>{title}</span>;
  if (text === null) return <button type="button" class="board-name ell" title="Rename this board" aria-label={`${title}. Rename this board`} onClick={start}>{title}</button>;
  return (
    <input ref={field} class="inp board-name-in" aria-label="Board name" maxLength={TITLE_MAX} placeholder={title} value={text} onInput={(e) => setText(e.currentTarget.value)} onBlur={() => end(true)}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); end(true); } else if (e.key === "Escape") { e.preventDefault(); end(false); } }} />
  );
}
