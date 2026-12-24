// The name of a board of the person's own, in the header: press it to change it. A board just made, or Rename… in Mini's sidebar, starts
// with the name ready to type over. The shared board has its workspace's name, which is not Canvas's to change.
import { useEffect, useRef, useState } from "preact/hooks";
import { TITLE_MAX, isGivenName } from "./boards";

export function BoardName({ title, naming, onRename, onDone }: { title: string; naming: boolean; onRename: (t: string) => void; onDone: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  // "Board 2" says nothing yet, so it is only shown behind an empty field to type in. The words are never selected for the
  // person: Mini offers what it can do with selected text (Summarize, Translate…), and would do so over the new board.
  const start = () => setText(isGivenName(title) ? "" : title);
  useEffect(() => { if (naming) start(); }, [naming]);
  useEffect(() => {
    const f = field.current;
    if (text === null || !f || document.activeElement === f) return;
    f.focus();
    f.setSelectionRange(f.value.length, f.value.length);
  }, [text]);
  const end = (save: boolean) => {
    if (text === null) return;
    if (save && text.trim() && text.trim() !== title) onRename(text);
    setText(null);
    onDone();
  };
  if (text === null) return <button type="button" class="board-name ell" title="Rename this board" aria-label={`${title}. Rename this board`} onClick={start}>{title}</button>;
  return (
    <input ref={field} class="inp board-name-in" aria-label="Board name" maxLength={TITLE_MAX} placeholder={title} value={text} onInput={(e) => setText(e.currentTarget.value)} onBlur={() => end(true)}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); end(true); } else if (e.key === "Escape") { e.preventDefault(); end(false); } }} />
  );
}
