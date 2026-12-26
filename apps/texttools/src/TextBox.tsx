// A tall box for a long text. The view reads it a moment after the typing stops when the text is long, so that typing never waits.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";

const LONG = 20_000, WAIT_MS = 350, PICK_MS = 80;

export function TextBox({ label, value, onText, onPick, placeholder, head, children }: {
  label: string; value: string; /** Without it the text is only to read. */ onText?: (v: string) => void; /** The part a person selected, a moment after they did; empty when none is. */ onPick?: (part: string) => void; placeholder?: string; head?: ComponentChildren; children?: ComponentChildren;
}) {
  const box = useRef<HTMLTextAreaElement>(null), wait = useRef(0), given = useRef("");
  useLayoutEffect(() => {
    const el = box.current;
    if (el && value !== given.current) { el.value = value; given.current = value; }
  }, [value]);
  const read = () => { const el = box.current; if (!el) return; given.current = el.value; onText?.(given.current); };
  useEffect(() => () => window.clearTimeout(wait.current), []);
  const pick = useRef(onPick);
  pick.current = onPick;
  useEffect(() => {
    if (!pick.current) return;
    let timer = 0;
    const look = () => { const el = box.current; if (el) pick.current?.(document.activeElement === el ? el.value.slice(el.selectionStart, el.selectionEnd) : ""); };
    const soon = () => { window.clearTimeout(timer); timer = window.setTimeout(look, PICK_MS); };
    const kinds = ["selectionchange", "select", "input", "focusout"];
    for (const k of kinds) document.addEventListener(k, soon);
    return () => { window.clearTimeout(timer); pick.current?.(""); for (const k of kinds) document.removeEventListener(k, soon); };
  }, []);
  return (
    <section class="box" aria-label={label}>
      <div class="box-head"><h2>{label}</h2>{head}</div>
      <textarea ref={box} class="inp" dir="auto" aria-label={label} placeholder={placeholder} readOnly={!onText} spellcheck={!!onText}
        onInput={(e) => {
          window.clearTimeout(wait.current);
          if (e.currentTarget.textLength > LONG) wait.current = window.setTimeout(read, WAIT_MS); else read();
        }}
        onBlur={() => { if (onText) { window.clearTimeout(wait.current); if (box.current?.value !== given.current) read(); } }} />
      {children}
    </section>
  );
}
