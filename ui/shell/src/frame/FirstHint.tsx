// First-run hints (flow ONB-22; rules in state/firstHintsModel.ts, live state in state/firstHints.ts): the one-line chip by
// the control the person just used the slow way, with the key that does it faster.
//
// It sits beside its control and off what the person is reading (pane bodies, an open palette): `placeHint` picks the side.
// It never takes focus. Screen readers hear it once through the shell's polite announcer, so the chip itself is a plain
// note (no live region of its own, or it would be read twice). The close button is a real button with a name. The pointer
// or focus on it holds it past its time. Reduced motion: it appears without the slide (firstHint.css).
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, Kbd } from "@mini/kit";
import { dismissHint, hintLost, hintPlaced, holdHint, shownHint, type ShownHint } from "../state/firstHints";
import { placeHint, type Placement, type Rect } from "../state/firstHintsModel";
import "./firstHint.css";

const rectOf = (el: Element): Rect => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; };

/** What the person is reading, which a hint must not cover: the pane bodies and an open palette. */
export function readingRects(doc: Document = document): Rect[] {
  return [...doc.querySelectorAll(".pbody, .palette")].map(rectOf).filter((r) => r.width > 0 && r.height > 0);
}

export function FirstHintMount() {
  const hint = shownHint.value;
  if (!hint) return null;
  return <FirstHint key={hint.line.id} hint={hint} />;
}

function FirstHint({ hint }: { hint: ShownHint }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<Placement | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current;
      const anchor = hint.anchor();
      if (!el) return;
      if (!anchor) { hintLost(); return; } // its control left the screen: nothing to point at
      setAt(placeHint(anchor, { width: el.offsetWidth, height: el.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }, readingRects()));
      hintPlaced(hint.line.id);
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [hint]);
  const { line } = hint;
  return (
    <div ref={ref} class="first-hint" role="note" aria-label="Tip" data-hint={line.id} data-side={at?.side} data-placed={at ? "" : undefined}
      style={at ? { left: `${at.left}px`, top: `${at.top}px` } : undefined}
      onPointerEnter={() => holdHint(true)} onPointerLeave={() => holdHint(false)}
      onFocusIn={() => holdHint(true)} onFocusOut={() => holdHint(false)}>
      <Icon name="keyboard" size={14} />
      <span class="first-hint-text">{line.lead} <span class="first-hint-keys" aria-hidden="true">{line.keys.map((k, i) => <Kbd key={i}>{k}</Kbd>)}</span><span class="sr-only">{line.spokenKeys}</span></span>
      <button type="button" class="ib first-hint-close" aria-label="Close tip" title="Close tip" onClick={dismissHint}><Icon name="x" size={12} /></button>
    </div>
  );
}
