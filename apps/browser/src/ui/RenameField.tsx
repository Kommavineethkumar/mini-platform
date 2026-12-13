// BRW-17: rename in place in the Bookmarks manager. The field opens with the name selected; Enter or leaving the field saves,
// Escape puts the name back. A blank name saves nothing.
import { useLayoutEffect, useRef } from "preact/hooks";

export function RenameField(props: { value: string; label: string; opener: HTMLButtonElement; onSave: (name: string) => void; onCancel: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  const composing = useRef(false);
  const blurred = useRef(false);
  const settleBlur = useRef<ReturnType<typeof setTimeout>>();
  useLayoutEffect(() => {
    const el = input.current;
    if (el) { el.focus(); el.select(); }
    return () => clearTimeout(settleBlur.current);
  }, []);
  const finish = (save: boolean, restoreFocus = false) => {
    if (settled.current) return;
    settled.current = true;
    const name = input.current?.value.trim() ?? "";
    // Restore before the input unmounts; the resulting blur must not save the canceled draft.
    if (restoreFocus && document.activeElement === input.current && props.opener.isConnected && !props.opener.disabled) {
      props.opener.focus({ preventScroll: true });
    }
    if (save && name && name !== props.value) props.onSave(name); else props.onCancel();
  };
  return (
    <input ref={input} class="inp" type="text" aria-label={props.label} defaultValue={props.value} style={{ flex: 1, minWidth: 0 }}
      onKeyDown={(e) => {
        if (composing.current || e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") { e.preventDefault(); finish(true); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false, true); }
      }}
      onFocus={() => { blurred.current = false; }}
      onCompositionStart={() => {
        clearTimeout(settleBlur.current);
        settleBlur.current = undefined;
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
        // The final input can arrive just after compositionend.
        settleBlur.current = setTimeout(() => {
          settleBlur.current = undefined;
          if (blurred.current && !composing.current) finish(true);
        }, 0);
      }}
      onBlur={() => {
        blurred.current = true;
        if (!composing.current && settleBlur.current === undefined) finish(true);
      }} />
  );
}
