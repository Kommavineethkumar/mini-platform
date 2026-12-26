// "Show one at a time": the sidebar's widgets as one open card and a row of small named dots. The card in front is what matters now
// (state/widgetNow.ts says which and why), so the block stays one card high however many widgets there are. It never changes while the
// person is on it: the pointer, the focus, an open menu or words typed in its box all keep it, and a card they flipped to holds.
import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { countsDownTo, Icon, useScrollEdges, useTicks } from "@mini/kit";
import type { WidgetData } from "@mini/types";
import { recordWidgetUse } from "../../state/usage";
import { audienceFilter } from "../../state/widgetAudience";
import { flipTo, nextInStack, STACK_START, whatMattersNow, type StackAt, type StackWidget } from "../../state/widgetNow";
import { titleWithChoice } from "../../state/widgetOptions";
import { appById, widgetNow, widgetStates } from "../../state/widgets";
import { instanceKey, type SidebarWidget } from "../../state/widgetsModel";

/** Where the stack stands. Kept while the window lives, so folding the block or hiding the sidebar does not lose a flip by hand. */
export const stackAt = signal<StackAt>(STACK_START);

export interface OneCard { /** Why it is in front: "Starts in 8 min". */ why?: string; /** A menu or a sheet of the card is open. */ onHold: (open: boolean) => void }

const defOf = (w: SidebarWidget) => appById.value.get(w.app)?.manifest.widgets?.find((x) => x.id === w.widget);

/** What the choice may read: a widget the person sees in full. One that is hidden, redacted, off or not read yet offers nothing. */
function candidate(w: SidebarWidget): StackWidget {
  const st = widgetStates.value[instanceKey(w.app, w.widget, w.input)];
  if (!st?.data || st.status === "off") return { id: w.id };
  const f = audienceFilter(st.data, defOf(w)?.privacy, "sidebar", instanceKey(w.app, w.widget, w.input));
  return { id: w.id, data: f.level === "full" ? f.data as unknown as WidgetData : null };
}

export function WidgetStack({ list, card }: { list: SidebarWidget[]; card: (w: SidebarWidget, index: number, one: OneCard) => ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  const over = useRef(false);
  const held = useRef(false);
  void widgetNow.value; // its tick (every half minute) is when a quiet card may change
  const now = Date.now();
  const all = list.map(candidate);
  const inUse = (): boolean => {
    const el = box.current;
    if (!el) return false;
    return over.current || held.current || el.contains(document.activeElement) || [...el.querySelectorAll("input")].some((i) => i.value.trim() !== "");
  };
  const at = nextInStack(stackAt.value, all, now, inUse());
  useLayoutEffect(() => { if (at !== stackAt.peek()) stackAt.value = at; });
  const scroller = useRef<HTMLDivElement>(null);
  useScrollEdges(scroller, at.id);
  const index = Math.max(0, list.findIndex((w) => w.id === at.id));
  const end = countsDownTo(all[index]?.data);
  useTicks(end === null ? [] : [end]);
  const w = list[index];
  if (!w) return null;
  const mine = all[index];
  // Its own reason, whether the block chose it or the person flipped to it.
  const why = mine ? whatMattersNow([mine], now)?.why : undefined;
  const nameOf = (x: SidebarWidget) => titleWithChoice(x, defOf(x)?.title ?? x.widget);

  const flip = (i: number, focus = false) => {
    const to = list[(i + list.length) % list.length];
    if (!to) return;
    stackAt.value = flipTo(to.id, Date.now());
    recordWidgetUse(to.app);
    if (focus) box.current?.querySelectorAll<HTMLElement>("[data-stack-dot]")[list.indexOf(to)]?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const el = e.currentTarget as HTMLElement;
    const back = getComputedStyle(el).direction === "rtl" ? "ArrowRight" : "ArrowLeft";
    const to = e.key === "ArrowLeft" || e.key === "ArrowRight" ? index + (e.key === back ? -1 : 1)
      : e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    flip(to, true);
  };
  return (
    <div ref={box} class="sw-stack" data-testid="widget-stack" onPointerEnter={() => { over.current = true; }} onPointerLeave={() => { over.current = false; }}>
      <div ref={scroller} class="sw-list mini-scroll-fade" id="sw-stack-card" role="tabpanel" aria-label={nameOf(w)}>
        <div key={w.id} class="sw-stack-in">{card(w, index, { why, onHold: (open) => { held.current = open; } })}</div>
      </div>
      {list.length > 1 && (
        <div class="sw-dots">
          {/* The arrows are for the pointer: the dots are one tab stop, with the arrow keys, Home and End. */}
          <button type="button" class="sw-flip" tabIndex={-1} aria-label="Previous widget" title="Previous widget" onClick={() => flip(index - 1)}><Icon name="left" size={12} /></button>
          <div class="sw-dots-row" role="tablist" aria-label="Widgets" onKeyDown={onKeyDown as never}>
            {list.map((x, i) => (
              <button key={x.id} type="button" role="tab" class="sw-dot" data-stack-dot="" aria-selected={i === index} aria-controls="sw-stack-card" aria-label={nameOf(x)} title={nameOf(x)}
                tabIndex={i === index ? 0 : -1} onClick={() => flip(i)} />
            ))}
          </div>
          <button type="button" class="sw-flip" tabIndex={-1} aria-label="Next widget" title="Next widget" onClick={() => flip(index + 1)}><Icon name="right" size={12} /></button>
        </div>
      )}
    </div>
  );
}
