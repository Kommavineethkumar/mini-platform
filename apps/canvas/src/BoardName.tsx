// The name of a board of the person's own, in the header: press it to change it. A board just made, or Rename… in Mini's sidebar, starts
// with the name ready to type over. The shared board has its workspace's name, which is not Canvas's to change.
import { useEffect, useRef, useState } from "preact/hooks";
import { TITLE_MAX } from "./boards";

export function BoardName({ title, naming, onRename, onDone }: { title: string; naming: boolean; onRename: (t: string) => void; onDone: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (naming) setText(title); }, [naming]);
  useEffect(() => { if (text !== null && document.activeElement !== field.current) { field.current?.focus(); field.current?.select(); } }, [text]);
  const end = (save: boolean) => {
    if (text === null) return;
    if (save && text.trim() && text.trim() !== title) onRename(text);
    setText(null);
    onDone();
  };
  if (text === null) return <button type="button" class="board-name ell" title="Rename this board" aria-label={`${title}. Rename this board`} onClick={() => setText(title)}>{title}</button>;
  return (
    <input ref={field} class="inp board-name-in" aria-label="Board name" maxLength={TITLE_MAX} value={text} onInput={(e) => setText(e.currentTarget.value)} onBlur={() => end(true)}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); end(true); } else if (e.key === "Escape") { e.preventDefault(); end(false); } }} />
  );
}
