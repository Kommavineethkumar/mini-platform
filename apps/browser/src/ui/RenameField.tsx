// BRW-17: rename in place in the Bookmarks manager. The field opens with the name selected; Enter or leaving the field saves,
// Escape puts the name back. A blank name saves nothing.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";

export function RenameField(props: { value: string; label: string; opener: HTMLButtonElement; onSave: (name: string) => Promise<"unconfirmed" | void>; onCancel: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const phase = useRef<"editing" | "saving" | "unconfirmed" | "settled">("editing");
  const [status, setStatus] = useState<"saving" | "unconfirmed">();
  const composing = useRef(false);
  const blurred = useRef(false);
  const settleBlur = useRef<ReturnType<typeof setTimeout>>();
  useLayoutEffect(() => {
    const el = input.current;
    if (el) { el.focus(); el.select(); }
    return () => clearTimeout(settleBlur.current);
  }, []);
  const finish = (save: boolean, restoreFocus = false, discard?: EventTarget | null) => {
    if (phase.current !== "editing" && (save || phase.current !== "unconfirmed")) return;
    const field = input.current;
    const name = field?.value.trim() ?? "";
    if (save && name && name !== props.value) {
      phase.current = "saving";
      setStatus("saving");
      void props.onSave(name).then(result => {
        if (result !== "unconfirmed" || !field?.isConnected || input.current !== field) return;
        phase.current = "unconfirmed";
        setStatus("unconfirmed");
      });
      return;
    }
    phase.current = "settled";
    // Restore before the input unmounts; the resulting blur must not save the canceled draft.
    if (restoreFocus && (document.activeElement === field || document.activeElement === discard)
      && props.opener.isConnected && !props.opener.disabled) props.opener.focus({ preventScroll: true });
    props.onCancel();
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
      <input ref={input} class="inp" type="text" aria-label={props.label} defaultValue={props.value}
        readOnly={!!status} aria-busy={status === "saving"} style={{ minWidth: 0 }}
      onKeyDown={(e) => {
        if (composing.current || e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) finish(true); }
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
      {status === "unconfirmed" && <>
        <small role="alert">Couldn’t confirm the rename. You can copy this name. Check the saved name before trying again.</small>
        <Button size="sm" kind="ghost" onClick={(e) => finish(false, true, e.currentTarget)}>Discard draft</Button>
      </>}
    </div>
  );
}
