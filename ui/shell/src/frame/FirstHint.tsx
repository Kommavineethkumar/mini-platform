// First-run hints (flow ONB-22; rules in state/firstHintsModel.ts, live state in state/firstHints.ts): the one-line chip by
// the control the person just used the slow way, with the key that does it faster.
//
// It sits beside its control and off what the person is reading (pane bodies, an open palette): `placeHint` picks the side;
// only when no side is free does it cover part of a page, and then it holds occlusion so a native page steps aside.
// It never takes focus. Screen readers hear it once through the shell's polite announcer, so the chip itself is a plain
// note (no live region of its own, or it would be read twice). A moment (state/moments.ts) is the same chip with one button
// that does the thing it speaks of; it stands above the sidebar's footer, where it covers no page, or in the top bar. The close button is a real button with a name. The pointer
// or focus on it holds it past its time. Reduced motion: it appears without the slide (firstHint.css).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, Kbd, useExit } from "@mini/kit";
import { dismissHint, hintLost, hintPlaced, holdHint, pressMoment, shownHint, type ShownHint } from "../state/firstHints";
import { isDesktop } from "../state/popWindows";
import { overlapArea, placeHint, type Placement, type Rect } from "../state/firstHintsModel";
import { occlude } from "../state/occlusion";
import "./firstHint.css";

const rectOf = (el: Element): Rect => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; };

/** What the person is reading, which a hint must not cover: the pane bodies and an open palette. */
export function readingRects(doc: Document = document): Rect[] {
  return [...doc.querySelectorAll(".pbody, .palette")].map(rectOf).filter((r) => r.width > 0 && r.height > 0);
}

/** Long enough for the sidebar's and the panes' own transitions to finish. */
const SETTLE_MS = 320;

export function FirstHintMount() {
  const hint = shownHint.value;
  if (!hint) return null;
  return <FirstHint key={hint.line.id} hint={hint} />;
}

function FirstHint({ hint }: { hint: ShownHint }) {
  const ref = useRef<HTMLDivElement>(null);
  useExit(ref);
  const [at, setAt] = useState<Placement | null>(null);
  // Placed off every page when there is room; when there was none, it covers part of one, and a native page must step
  // aside for it (CONTRACT § 5, "Pop-ups over native pages") for as long as it does.
  const [covers, setCovers] = useState(false);
  useEffect(() => (covers ? occlude("first-hint") : undefined), [covers]);
  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current;
      const anchor = hint.anchor();
      if (!el) return;
      if (!anchor) { hintLost(); return; } // its control left the screen: nothing to point at
      const size = { width: el.offsetWidth, height: el.offsetHeight };
      const reading = readingRects();
      const p = placeHint(anchor, size, { width: window.innerWidth, height: window.innerHeight }, reading);
      const over = reading.some((r) => overlapArea({ left: p.left, top: p.top, ...size }, r) > 0);
      // A moment stays for a while: it never turns a live page into a picture for that long. It waits for another time instead.
      if (over && hint.moment && isDesktop()) { hintLost(); return; }
      setAt(p);
      setCovers(over);
      hintPlaced(hint.line.id);
    };
    place();
    // The sidebar and the panes it just moved may still be sliding: look again once they have settled.
    const again = setTimeout(place, SETTLE_MS);
    window.addEventListener("resize", place);
    return () => { clearTimeout(again); window.removeEventListener("resize", place); };
  }, [hint]);
  const { line, moment } = hint;
  // On the sidebar's footer it is as wide as the footer, with its button on a line of its own; by the top bar it is one line.
  const stand = moment ? hint.anchor() : null;
  const inSidebar = !!stand && stand.top > window.innerHeight / 2;
  return (
    <div ref={ref} class={`first-hint${moment ? " moment" : ""}`} role="note" aria-label="Tip" data-hint={line.id} data-side={at?.side} data-placed={at ? "" : undefined}
      data-in={inSidebar ? "sidebar" : undefined}
      style={{ ...(at ? { left: `${at.left}px`, top: `${at.top}px` } : {}), ...(inSidebar && stand ? { width: `${stand.width}px` } : {}) }}
      onPointerEnter={() => holdHint(true)} onPointerLeave={() => holdHint(false)}
      onFocusIn={() => holdHint(true)} onFocusOut={() => holdHint(false)}>
      <Icon name={moment ? "info" : "keyboard"} size={14} />
      <span class="first-hint-text">{line.lead}{line.keys.length > 0 && <> <span class="first-hint-keys" aria-hidden="true">{line.keys.map((k, i) => <Kbd key={i}>{k}</Kbd>)}</span><span class="sr-only">{line.spokenKeys}</span></>}</span>
      {moment && <Button size="sm" onClick={pressMoment}>{hint.line.action}</Button>}
      <button type="button" class="ib first-hint-close" aria-label="Close tip" title="Close tip" onClick={dismissHint}><Icon name="x" size={12} /></button>
    </div>
  );
}
