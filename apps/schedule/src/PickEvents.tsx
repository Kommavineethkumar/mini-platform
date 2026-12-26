// Several events at once, in the week, the month and the agenda: pick them, then move, copy or delete them together. Ctrl or Cmd with a
// press picks one, Shift everything up to it, X the one that has the keyboard, and "Select" is in the menu of every event, which is the
// way in for a finger. While any is picked, a press picks and never opens or drags; Escape ends it. The three views know nothing of it:
// what is picked is marked on their buttons from here.
import { type RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, Icon, IconButton, Popover, MenuItem } from "@mini/kit";
import { dateInput, dayOfInput } from "./form";
import { addDays, rangeLabel, startOfDay, type Occurrence } from "./model";
import { between, daysOn, inOrder, nOf, reach, sameDay } from "./pickPlan";
import { isWholeDays } from "./wholeDays";

const cardOf = (t: EventTarget | null): HTMLElement | null => (t instanceof Element ? t.closest<HTMLElement>("button[data-occ]") : null);
const inOverlay = (t: EventTarget | null): boolean => t instanceof Element && !!t.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]');

export interface Picked { ids: ReadonlySet<string>; items: Occurrence[]; toggle: (id: string) => void; clear: () => void }

/** `on`: no window or menu is open over the events. `view`: another view, week or search ends the picking of what is no longer in sight. */
export function usePicked(page: RefObject<HTMLElement>, shown: readonly Occurrence[], on: boolean): Picked {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const items = useMemo(() => inOrder(shown.filter((o) => ids.has(o.id))), [shown, ids]);
  const now = useRef({ ids, shown, on });
  now.current = { ids, shown, on };
  const toggle = useCallback((id: string) => {
    anchor.current = id;
    setIds((was) => { const next = new Set(was); if (!next.delete(id)) next.add(id); return next; });
  }, []);
  const clear = useCallback(() => { anchor.current = null; setIds((was) => (was.size ? new Set() : was)); }, []);
  // One that was deleted, or is out of sight in another week, is not picked any more: nothing is ever done to what cannot be seen.
  useEffect(() => { if (ids.size > items.length) setIds(new Set(items.map((o) => o.id))); }, [ids, items]);
  useEffect(() => {
    const root = page.current;
    if (!root) return;
    const picks = (e: MouseEvent): HTMLElement | null => {
      const card = now.current.on ? cardOf(e.target) : null;
      // On a Mac a press with Control is a right-click.
      const asks = e.shiftKey || e.metaKey || (e.ctrlKey && !/Mac|iP(hone|ad)/.test(navigator.platform ?? ""));
      return card && e.button === 0 && (asks || (now.current.ids.size > 0 && !e.ctrlKey)) ? card : null;
    };
    // Before the grid hears of it, which would start a drag and open the event at the end of the press.
    const down = (e: PointerEvent) => { if (picks(e)) { e.stopPropagation(); e.preventDefault(); } };
    const click = (e: MouseEvent) => {
      const card = picks(e), id = card?.dataset.occ;
      if (!card || !id) return;
      e.stopPropagation(); e.preventDefault();
      card.focus({ preventScroll: true });
      if (e.shiftKey && anchor.current) { const more = between(now.current.shown, anchor.current, id); setIds((was) => new Set([...was, ...more])); }
      else toggle(id);
    };
    const key = (e: KeyboardEvent) => {
      if (!now.current.on || e.defaultPrevented || e.isComposing || inOverlay(e.target)) return;
      if (e.key === "Escape" && now.current.ids.size > 0) { e.preventDefault(); e.stopPropagation(); clear(); return; }
      const id = e.key.toLowerCase() === "x" && !e.altKey && !e.ctrlKey && !e.metaKey ? cardOf(e.target)?.dataset.occ : undefined;
      if (id) { e.preventDefault(); e.stopPropagation(); toggle(id); }
    };
    root.addEventListener("pointerdown", down, true);
    root.addEventListener("click", click, true);
    document.addEventListener("keydown", key, true);
    return () => { root.removeEventListener("pointerdown", down, true); root.removeEventListener("click", click, true); document.removeEventListener("keydown", key, true); };
  }, [page, toggle, clear]);
  // The views draw their buttons as ever; which are picked is put on them here, also on those drawn later.
  useLayoutEffect(() => {
    const root = page.current;
    if (!root) return;
    const mark = () => {
      root.classList.toggle("picking", ids.size > 0);
      for (const card of root.querySelectorAll<HTMLElement>("button[data-occ]")) {
        if (ids.size === 0) { if (card.hasAttribute("data-picked")) { card.removeAttribute("aria-pressed"); card.removeAttribute("data-picked"); } continue; }
        const is = String(ids.has(card.dataset.occ ?? ""));
        if (card.getAttribute("data-picked") !== is) { card.setAttribute("aria-pressed", is); card.setAttribute("data-picked", is); }
      }
    };
    mark();
    if (ids.size === 0) return;
    const watch = new MutationObserver(mark);
    watch.observe(root, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [page, ids]);
  return { ids, items, toggle, clear };
}

export type PickAct = "move" | "copy" | "delete";
export interface PickBarProps { items: readonly Occurrence[]; canCopy: boolean; onAct: (act: PickAct, days?: number) => void; onClear: () => void }

/** What can be done with them, at the foot of the schedule. */
export function PickBar({ items, canCopy, onAct, onClear }: PickBarProps) {
  const n = items.length, locked = items.filter((o) => o.readOnly).length, may = locked < n;
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const close = () => { setAt(null); wrap.current?.querySelector("button")?.focus({ preventScroll: true }); };
  const go = (days?: number) => () => { setAt(null); onAct("move", days); };
  return (
    <div class="pick-bar" role="toolbar" aria-label={`${nOf(n)} selected`}>
      <span class="pick-n" role="status"><Icon name="check" size={14} />{n} selected{locked > 0 && may ? <span class="pick-locked">{` · ${locked} only to look at`}</span> : null}</span>
      {may && <span ref={wrap}><Button size="sm" icon="cal" onClick={(e: MouseEvent) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setAt(at ? null : { x: r.left, y: r.top - 4 });
      }}>Move</Button></span>}
      {at && <Popover x={at.x} y={at.y} up width={210} label="Move" onClose={close}>
        <MenuItem icon="right" onClick={go(1)}>A day later</MenuItem>
        <MenuItem icon="right" onClick={go(7)}>A week later</MenuItem>
        <MenuItem icon="left" onClick={go(-1)}>A day earlier</MenuItem>
        <MenuItem icon="cal" onClick={go()}>Choose a day…</MenuItem>
      </Popover>}
      {canCopy && <Button size="sm" icon="copy" onClick={() => onAct("copy")}>Copy</Button>}
      {may && <Button size="sm" icon="trash" onClick={() => onAct("delete")}>Delete</Button>}
      <IconButton icon="x" label="Clear the selection" onClick={onClear} />
    </div>
  );
}

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
const spanSaid = ({ first, last }: { first: number; last: number }): string => (sameDay(first, last) ? dayFmt.format(first) : `${dayFmt.format(first)} to ${dayFmt.format(last)}`);
/** How many are listed by name. */
const LISTED = 6;

export interface PickDialogProps {
  act: PickAct;
  items: readonly Occurrence[];
  now: number;
  hour12: boolean;
  /** Others are on one of them, and could be kept on its copy where others see it. */
  hasPeople: boolean;
  /** Some are seen by others too, in words: "Everyone in Acme". Null when all are this person's alone. */
  audience: string | null;
  /** Throws, in plain words, when nothing was changed. */
  onDo: (days: number, keep: boolean) => Promise<void>;
  onClose: () => void;
}
export function PickDialog({ act, items, now, hour12, hasPeople, audience, onDo, onClose }: PickDialogProps) {
  const today = startOfDay(now), at = reach(items), can = act === "copy" ? items : items.filter((o) => !o.readOnly), n = can.length;
  const [date, setDate] = useState(() => { let day = addDays(at.first, 7); while (day < today) day = addDays(day, 7); return dateInput(day); });
  const [keep, setKeep] = useState(false), [busy, setBusy] = useState(false), [failure, setFailure] = useState<string | null>(null);
  const day = dayOfInput(date), days = day === null ? null : daysOn(items, day), wrong = act === "delete" ? undefined : days === null ? "Choose a day." : days === 0 && act === "move" ? "They are on that day already." : undefined;
  const run = async () => {
    if (busy || wrong) return;
    setBusy(true); setFailure(null);
    try { await onDo(days ?? 0, keep); } catch (e) { setFailure(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  const verb = act === "move" ? "Move" : act === "copy" ? "Copy" : "Delete", repeats = can.filter((o) => o.repeating).length;
  const to = days === null ? null : reach(can, days);
  return (
    <Dialog title={`${verb} ${nOf(n)}`} width={440} canEscape={() => !busy} onClose={() => { if (!busy) onClose(); }} footer={<>
      <span class="grow" />
      <Button onClick={onClose} disabled={busy}>Cancel</Button>
      <Button kind={act === "delete" ? "danger" : "primary"} onClick={() => void run()} disabled={busy || !!wrong}>{busy ? "Working…" : `${verb} ${n === 1 ? "it" : "them"}`}</Button>
    </>}>
      <div class="pick-form">
        {act !== "delete" && <Field label={n === 1 ? "To the day" : "The first one goes to"} type="date" name="schedule-pick-day" value={date} onInput={setDate} onEnter={() => void run()} error={wrong} />}
        {act !== "delete" && to && !wrong && <p class="pick-to" aria-live="polite">{spanSaid(to)}{n > 1 ? ". They keep their times and the days between them." : ", at the same time."}{to.first < today ? " That is in the past." : ""}</p>}
        <ul class="pick-list" aria-label={act === "delete" ? "To delete" : "Chosen"}>
          {inOrder(can).slice(0, LISTED).map((o) => <li key={o.id}><span class="t">{o.value.title}</span><span class="when">{dayFmt.format(o.value.start)}, {isWholeDays(o.value) ? "all day" : rangeLabel(o.value.start, o.value.end, hour12)}</span></li>)}
          {n > LISTED && <li class="muted">{`And ${n - LISTED} more`}</li>}
        </ul>
        {repeats > 0 && <p class="muted">{act === "copy" ? "A copy of a repeating event is that one date." : `Of ${repeats === 1 ? "the repeating event" : "repeating events"}, only the ${can.length === 1 || repeats === 1 ? "date" : "dates"} you chose ${act === "delete" ? (repeats === 1 ? "goes" : "go") : (repeats === 1 ? "moves" : "move")}. The other dates stay.`}</p>}
        {n < items.length && <p class="muted">{`${items.length - n} you can only look at ${items.length - n === 1 ? "stays" : "stay"} as ${items.length - n === 1 ? "it is" : "they are"}.`}</p>}
        {act === "copy" && hasPeople && <Checkbox checked={keep} onChange={setKeep} label="Keep the other people on the copies" sub="On the copies that others here see too" />}
        {act !== "copy" && audience && <p class="pick-all"><Icon name="users" size={12} />{act === "delete" ? `${audience} sees some of these. They go for everyone.` : `${audience} sees some of these. They move for everyone.`}</p>}
        {failure && <ErrorNote error={failure} />}
      </div>
    </Dialog>
  );
}
