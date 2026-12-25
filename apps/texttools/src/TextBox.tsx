// A tall box for a long text. The view reads it a moment after the typing stops when the text is long, so that typing never waits.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";

const LONG = 20_000, WAIT_MS = 350;

export function TextBox({ label, value, onText, placeholder, head, children }: {
  label: string; value: string; /** Without it the text is only to read. */ onText?: (v: string) => void; placeholder?: string; head?: ComponentChildren; children?: ComponentChildren;
}) {
  const box = useRef<HTMLTextAreaElement>(null), wait = useRef(0), given = useRef("");
  useLayoutEffect(() => {
    const el = box.current;
    if (el && value !== given.current) { el.value = value; given.current = value; }
  }, [value]);
  const read = () => { const el = box.current; if (!el) return; given.current = el.value; onText?.(given.current); };
  useEffect(() => () => window.clearTimeout(wait.current), []);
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
