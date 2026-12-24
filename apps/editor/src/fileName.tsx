// A file's name in a tight place. The end of a name says the most (its kind, and what tells it from its neighbours), so a long
// one gives way in its middle: "a-form-field-with…folder.tsx", not "a-form-field-with-a-lo…".
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** Names up to this long are drawn whole and left to the row to cut, if it ever has to. */
const WHOLE = 20;

/** Where the part that always shows starts: the ending and the few letters before it. 0: draw the name as one piece. */
export function tailStart(name: string): number {
  if (name.length <= WHOLE) return 0;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 8 ? name.length - dot : 0;
  let at = name.length - Math.max(8, ext + 5);
  // Never between the two halves of one character (an emoji).
  if (/[\uDC00-\uDFFF]/.test(name[at] ?? "")) at--;
  return at;
}

// The browser cuts the first half at a whole letter and leaves what is over between its "…" and the ending, a hole in the middle of
// the name. So the first half is made exactly as wide as what it shows, and the two halves meet. All names of one turn are measured
// together, once, before they are painted. A wrong measure can only leave the hole there was: the cut
// stays the browser's own.
const waiting = new Set<HTMLElement>(), seen = new Set<HTMLElement>();

/** The first letters of `el` that may be the ones shown, each as it would be drawn with its "…". Out of sight beside it, to be measured. */
function tries(el: HTMLElement): HTMLElement[] {
  // All in pixels as they are drawn: a tab that is just coming in is still a little smaller than it will be (fit undoes it).
  const { width: room, left: from } = el.getBoundingClientRect(), letter = document.createRange();
  letter.selectNodeContents(el);
  // In parts of a pixel: that little too much is enough for the browser to cut a letter.
  if (!room || letter.getBoundingClientRect().width <= room) return [];
  const ends: [Node, number][] = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), spare = Number.parseFloat(getComputedStyle(el).fontSize) / 2;
  out: for (let n = walk.nextNode(); n; n = walk.nextNode()) for (let i = 1; i <= (n.nodeValue?.length ?? 0); i++) {
    letter.setStart(n, i - 1);
    letter.setEnd(n, i);
    if (letter.getBoundingClientRect().right - from + spare > room) break out;
    if (!/[\uDC00-\uDFFF]/.test(n.nodeValue?.[i] ?? "")) ends.push([n, i]); // never half an emoji
  }
  return ends.slice(-4).map(([n, i]) => {
    const probe = document.createElement("span"), part = document.createRange();
    part.setStart(el, 0);
    part.setEnd(n, i);
    probe.append(part.cloneContents(), "…");
    probe.style.cssText = "position: absolute; visibility: hidden";
    return probe;
  });
}

function fit() {
  const all = [...waiting].filter((el) => el.isConnected);
  waiting.clear();
  for (const el of all) { el.style.maxWidth = ""; el.style.textOverflow = "clip"; }
  const seenAs = all.map((el) => ({ el, room: el.getBoundingClientRect().width, probes: tries(el) }));
  for (const { el, probes } of seenAs) el.parentElement?.append(...probes);
  // A pixel to spare each time: the browser rounds up, and would give way a letter sooner.
  const widths = seenAs.map(({ room, probes }) => Math.max(0, ...probes.map((p) => p.getBoundingClientRect().width).filter((w) => w + 1 <= room)));
  const scales = seenAs.map(({ el, room }) => room / (Number.parseFloat(getComputedStyle(el).width) || room));
  seenAs.forEach(({ el, probes }, i) => {
    for (const p of probes) p.remove();
    el.style.textOverflow = "";
    if (widths[i]) el.style.maxWidth = `${Math.ceil(widths[i] / (scales[i] ?? 1)) + 1}px`;
  });
}
const measure = (el: HTMLElement) => { if (!waiting.size) requestAnimationFrame(fit); waiting.add(el); };
const again = () => { for (const el of seen) measure(el); };
/** The window's size and a font that arrives late (the heavier one, with the first open file) change where names are cut. */
const listen = (on: boolean) => {
  const how = on ? "addEventListener" : "removeEventListener";
  window[how]("resize", again);
  document.fonts?.[how]?.("loadingdone", again);
};

function LongName({ head, tail }: { head: ComponentChildren; tail: ComponentChildren }) {
  const a = useRef<HTMLSpanElement>(null);
  // After every drawing: the open file's name is heavier, so it is cut elsewhere.
  useLayoutEffect(() => { if (a.current) measure(a.current); });
  useLayoutEffect(() => {
    const el = a.current, box = el?.parentElement;
    if (!el || !box) return;
    if (!seen.size) listen(true);
    seen.add(el);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure(el));
    ro?.observe(box);
    return () => { ro?.disconnect(); seen.delete(el); waiting.delete(el); if (!seen.size) listen(false); };
  }, []);
  return <span class="fn"><span ref={a} class="fn-a">{head}</span><span class="fn-z">{tail}</span></span>;
}

/** `part`: how a piece of the name is drawn (its matched letters marked), given where it starts. */
export function FileName({ name, part = (text) => text }: { name: string; part?(text: string, at: number): ComponentChildren }) {
  const at = tailStart(name);
  if (!at) return <>{part(name, 0)}</>;
  return <LongName head={part(name.slice(0, at), 0)} tail={part(name.slice(at), at)} />;
}
