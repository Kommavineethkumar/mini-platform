// Hide parts of a site (Labs, docs/design/hide-parts.md): the bar above a page while the person points at parts of it
// (../hidePartsPick.ts). It says what went, takes the last one back, makes it wider or narrower, and for which pages it holds. It
// stands above the page, never over it. With the focus in it, the arrow keys, Enter and Escape work as they do on the page.
import { useEffect, useRef } from "preact/hooks";
import { Button, Icon, Segmented, useKeepFocus } from "@mini/kit";
import { hiding, type Hiding, lastName, pressKey, setOnly, stepHide, stopHiding, undoHide } from "../hidePartsPick";
import { hidePartsOn } from "../hidePartsLab";
import "./CardPartsBar.css";
import "./HideParts.css";

const ARROW = /^Arrow(?:Up|Down|Left|Right)$/;

export function HidePartsBar({ front }: { front: string | undefined }) {
  const h = hiding.value, on = hidePartsOn.value;
  // It goes with its tab: another tab in front, or the switch turned off, ends it.
  const gone = !!h && (!on || h.tabId !== front);
  useEffect(() => { if (gone) stopHiding(); }, [gone]);
  useEffect(() => stopHiding, []);
  return h && !gone ? <Bar key={h.tabId} h={h} /> : null;
}

function Bar({ h }: { h: Hiding }) {
  const bar = useRef<HTMLElement>(null);
  // Undo takes its own button away: the keyboard goes on beside it.
  useKeepFocus(bar);
  useEffect(() => { bar.current?.focus(); }, []);
  const n = h.done.length, name = lastName(h);
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: the bar takes the focus first, so that the arrow keys outline parts of the page at once.
    <section ref={bar} tabIndex={-1} class="cp-bar hp-bar" aria-label="Hide parts of this page" data-mini-region="hide-parts" data-mini-region-label="Hide parts of this page"
      onKeyDown={(e) => {
        if (e.isComposing) return;
        if (e.key === "Escape") { e.stopPropagation(); stopHiding(); }
        // An arrow goes to the page from anywhere in the bar but the choice below, and Enter follows it there.
        else if (ARROW.test(e.key) && !(e.target as Element).closest?.("[role=radiogroup]")) { e.preventDefault(); e.currentTarget.focus(); pressKey(e.key); }
        else if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); pressKey(e.key); }
      }}>
      <div class="cp-row">
        <Icon name="eyeoff" size={14} />
        <strong class="cp-title">Hide parts</strong>
        {n ? <>
          <span class="hp-said"><span class="cp-says" title={name}>{name}</span><span class="cp-hint">{n > 1 ? `and ${n - 1} more hidden` : "hidden"}</span></span>
          <span class="hp-acts">
            <Button size="sm" kind="ghost" onClick={() => void undoHide()}>Undo</Button>
            <Button size="sm" kind="ghost" title="Hide the part around it too" onClick={() => void stepHide(1)}>Wider</Button>
            {h.wide > 0 && <Button size="sm" kind="ghost" title="Go back to the smaller part" onClick={() => void stepHide(-1)}>Narrower</Button>}
          </span>
        </> : <span class="cp-hint">Press a part of the page and it goes away.</span>}
        <span class="cp-end"><Button size="sm" kind="primary" onClick={stopHiding}>Done</Button></span>
      </div>
      <div class="cp-row hp-where">
        {h.private ? <span class="cp-hint">Hidden until this private tab closes.</span> : <>
          <span class="cp-hint">Hide on</span>
          <Segmented kind="choice" label="Hide on" value={h.only ? "page" : "site"} onChange={(v) => void setOnly(v === "page")}
            items={[{ value: "site", label: `Every page of ${h.host}` }, { value: "page", label: "Only this page" }]} />
        </>}
      </div>
      <p class="hp-note" role="status">{h.note?.text ?? ""}</p>
      <span class="sr-only" aria-live="polite">{h.over ? `Outlined: ${h.over}` : n ? `${name} hidden` : ""}</span>
    </section>
  );
}
