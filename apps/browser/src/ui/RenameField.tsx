// BRW-17: rename in place in the Bookmarks manager. The field opens with the name selected; Enter or leaving the field saves,
// Escape puts the name back. A blank name saves nothing.
import { useLayoutEffect, useRef } from "preact/hooks";

export function RenameField(props: { value: string; label: string; onSave: (name: string) => void; onCancel: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  useLayoutEffect(() => { const el = input.current; if (el) { el.focus(); el.select(); } }, []);
  const finish = (save: boolean) => {
    if (settled.current) return;
    settled.current = true;
    const name = input.current?.value.trim() ?? "";
    if (save && name && name !== props.value) props.onSave(name); else props.onCancel();
  };
  return (
    <input ref={input} class="inp" type="text" aria-label={props.label} defaultValue={props.value} style={{ flex: 1, minWidth: 0 }}
      onKeyDown={(e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") { e.preventDefault(); finish(true); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
      }}
      onBlur={() => finish(true)} />
  );
}
