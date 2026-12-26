// The word check at the message box: words that leave the Agent to guess get a wavy line, and one line under the box says what is
// missing, as a spelling check does (core/harness/request.ts). It is shown only in a chat with a setup that says how to work, it
// never holds a message back, and the text itself is never touched: the marks are drawn on a copy behind the box.
import { type RefObject, Fragment } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { RequestCheck } from "../../core/harness/request";
import "./work.css";

export function WordMarks({ text, check, box }: { text: string; check: RequestCheck; box: RefObject<HTMLTextAreaElement> }) {
  const copy = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // The copy is set as the box is, whatever the look, the size of the text or the screen makes of it.
    const own = copy.current, set = getComputedStyle(el);
    // Each part of the font by itself: WebKit answers "" for `font` when one part has no place in the short form.
    if (own) for (const k of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "fontStretch", "fontVariationSettings", "fontFeatureSettings", "lineHeight", "letterSpacing", "padding", "textAlign", "direction"] as const) own.style[k] = set[k];
    const follow = () => { if (copy.current) copy.current.scrollTop = el.scrollTop; };
    follow();
    el.addEventListener("scroll", follow, { passive: true });
    return () => el.removeEventListener("scroll", follow);
  }, [text]);
  let at = 0;
  return (
    <div ref={copy} class="wp-marks" aria-hidden="true">
      {check.marks.map((m) => { const before = text.slice(at, m.from); at = m.to; return <Fragment key={m.from}>{before}<mark>{text.slice(m.from, m.to)}</mark></Fragment>; })}
      {text.slice(at)}{"\n"}
    </div>
  );
}

const SHOWN = 2;
export function WordLine({ check }: { check: RequestCheck }) {
  const rest = check.marks.length - SHOWN;
  return (
    <p class="wp-words muted" role="status">
      {check.marks.slice(0, SHOWN).map((m) => <span key={m.from}><b>{m.words}</b> {m.why} </span>)}
      {rest > 0 && <span>{rest} more</span>}
    </p>
  );
}
