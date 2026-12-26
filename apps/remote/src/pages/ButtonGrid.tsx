// The buttons of one page. Pressed, each says what it is doing in words as well as in colour. While the page is being arranged, a press
// opens the button instead, and it can be dragged, moved with Alt and an arrow key, or sent to another page by dropping it on its name.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, IconButton, Spinner, useListMotion, useRovingGrid } from "@mini/kit";
import type { RemoteAppDescriptor } from "../protocol";
import { AppGlyph, focusFree } from "../ui/bits";
import type { RemoteCtl } from "../ui/state";
import { buttonAsks, buttonProblem, type ButtonPage, type PageButton } from "./model";
import { isLive, type Run } from "./runs";

export interface GridEdit {
  open(b: PageButton): void;
  menu(b: PageButton, at: HTMLElement): void;
  move(b: PageButton, to: number): void;
  remove(b: PageButton): void;
  /** A button is held over a page's name (null: over none), and dropped there. */
  over(pageId: string | null): void;
  send(b: PageButton, pageId: string): void;
}

/** What a button says under its name while it runs, or after. Null: its app. */
export function runWords(run: Run | undefined): string | null {
  if (!run) return null;
  if (run.state === "done") return "Done";
  if (run.state === "failed") return "Didn't run";
  if (run.state === "stopped") return "Stopped";
  if (run.state === "ask") return "Asking you";
  if (run.state === "allow" || run.state === "again") return "Waits for a yes";
  return run.steps.length > 1 ? `Step ${Math.min(run.steps.length, run.steps.filter((s) => s.state === "done").length + 1)} of ${run.steps.length}` : "Running";
}

const appsOf = (b: PageButton, apps: readonly RemoteAppDescriptor[]) => [...new Map(b.steps.map((s) => [s.appId, apps.find((a) => a.id === s.appId) ?? { name: s.appName }])).values()];

/** One button. `still`: a picture of it, in the editor. */
export function Tile({ b, ctl, run, tabIndex, onPress, disabled, place }: { b: PageButton; ctl: RemoteCtl; run?: Run; tabIndex?: number; onPress?: () => void; disabled?: boolean; place?: string }) {
  const apps = ctl.snapshot.apps, problem = buttonProblem(b, apps), said = runWords(run), used = appsOf(b, apps);
  const asks = !problem && buttonAsks(b, apps);
  const words = said ?? (problem ? "Needs a change" : used.map((a) => a.name).slice(0, 2).join(", ") + (used.length > 2 ? ` and ${used.length - 2} more` : ""));
  const state = run ? (isLive(run) ? "live" : run.state) : problem ? "broken" : undefined;
  const inner = (
    <>
      <span class="pg-top" aria-hidden="true">
        <span class="pg-ic" key={state === "done" ? "done" : state === "live" ? "live" : "rest"}>
          {state === "live" && run!.state === "run" ? <Spinner size={16} color="currentColor" /> : <Icon name={state === "done" ? "check" : state === "failed" || state === "broken" ? "warn" : state === "live" ? "bell" : b.icon} size={20} />}
        </span>
        <span class="pg-apps">{used.slice(0, 3).map((a, i) => <AppGlyph key={i} app={"iconUrl" in a ? a : null} size={14} via={ctl.via} />)}</span>
      </span>
      <span class="pg-label">{b.label}{asks && !place && <span class="pg-asks" aria-hidden="true">…</span>}</span>
      <span class="pg-says">{words}</span>
      {b.steps.length > 1 && <span class="pg-steps" aria-hidden="true">{b.steps.map((_, i) => <i key={i} data-state={run?.steps[i]?.state ?? "wait"} />)}</span>}
    </>
  );
  if (!onPress) return <div class="pg-btn" data-state={state}>{inner}</div>;
  return (
    <button type="button" class="pg-btn" data-grid-focus data-state={state} tabIndex={tabIndex} disabled={disabled} title={problem ?? undefined} onClick={onPress} aria-keyshortcuts={place ? "Alt+ArrowLeft Alt+ArrowRight Delete" : undefined}
      aria-label={[b.label, words, b.steps.length > 1 ? `${b.steps.length} steps` : "", asks ? "asks first" : "", place ?? ""].filter(Boolean).join(", ")}>{inner}</button>
  );
}

interface Drag { id: string; from: number; to: number; dx: number; dy: number; page: string | null }
const DRAG_FROM = 6;

export function ButtonGrid({ ctl, page, of, onPress, edit, disabled }: { ctl: RemoteCtl; page: ButtonPage; of: (id: string) => Run | undefined; onPress: (b: PageButton) => void; edit?: GridEdit; disabled?: boolean }) {
  const list = page.buttons;
  const grid = useRovingGrid<HTMLUListElement>(list.length);
  const box = grid.props.ref;
  const [drag, setDrag] = useState<Drag | null>(null);
  const [said, setSaid] = useState("");
  const slots = useRef<{ x: number; y: number; w: number; h: number }[]>([]);
  const dropped = useRef(false);
  useListMotion(box, list.map((b) => b.id), { selector: "[data-flip-key]", view: page.id, still: dropped.current });
  dropped.current = false;

  // A button that was moved with the keyboard keeps it; one that was deleted gives it to the one in its place.
  const keep = useRef<{ id?: string; at: number } | null>(null);
  useLayoutEffect(() => {
    const k = keep.current;
    if (!k) return;
    const cells = [...(box.current?.querySelectorAll<HTMLElement>("[data-grid-cell]") ?? [])];
    const to = (k.id ? cells.find((c) => c.dataset.flipKey === k.id) : undefined) ?? cells[Math.min(k.at, cells.length - 1)];
    keep.current = null;
    if (to && (k.id || focusFree())) to.querySelector<HTMLElement>("[data-grid-focus]")?.focus();
  }, [list]);

  const move = (b: PageButton, to: number) => {
    const at = Math.max(0, Math.min(to, list.length - 1));
    if (!edit || at === list.indexOf(b)) return;
    keep.current = { id: b.id, at };
    setSaid(`${b.label} is now ${at + 1} of ${list.length}.`);
    edit.move(b, at);
  };
  const columns = () => { const cells = [...(box.current?.children ?? [])] as HTMLElement[]; return Math.max(1, cells.filter((c) => c.offsetTop === cells[0]?.offsetTop).length); };
  const onKey = (e: KeyboardEvent, b: PageButton, i: number) => {
    if (!edit || e.isComposing || e.ctrlKey || e.metaKey) return;
    if (e.altKey) {
      const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns(), ArrowDown: columns() }[e.key];
      if (!by) return;
      e.preventDefault();
      e.stopPropagation();
      if (i + by >= 0 && (i + by < list.length || by === 1)) move(b, i + by);
      else if (by > 1) move(b, list.length - 1);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      keep.current = { at: i };
      edit.remove(b);
    }
  };

  /** Follows the pointer from the press on. It is a press until it has moved a little, so a click still opens the button. */
  const start = (e: PointerEvent, b: PageButton, i: number) => {
    if (!edit || e.button !== 0 || !e.isPrimary || (e.target as Element).closest(".pg-more")) return;
    const x0 = e.clientX, y0 = e.clientY;
    let on = false, now: Drag = { id: b.id, from: i, to: i, dx: 0, dy: 0, page: null };
    const moveTo = (m: PointerEvent) => {
      if (m.pointerId !== e.pointerId) return;
      const dx = m.clientX - x0, dy = m.clientY - y0;
      if (!on) {
        if (Math.hypot(dx, dy) < DRAG_FROM) return;
        on = true;
        slots.current = [...(box.current?.children ?? [])].map((c) => { const el = c as HTMLElement; return { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }; });
      }
      m.preventDefault();
      const s = slots.current[i];
      if (!s) return;
      const cx = s.x + s.w / 2 + dx, cy = s.y + s.h / 2 + dy;
      const pageId = (document.elementFromPoint(m.clientX, m.clientY)?.closest("[data-page-drop]") as HTMLElement | null)?.dataset.pageDrop ?? null;
      let to = now.to, best = Number.POSITIVE_INFINITY;
      if (!pageId) slots.current.forEach((t, n) => { const d = Math.hypot(t.x + t.w / 2 - cx, t.y + t.h / 2 - cy); if (d < best) { best = d; to = n; } });
      else to = i;
      const other = pageId && pageId !== page.id ? pageId : null;
      if (other !== now.page) edit.over(other);
      now = { id: b.id, from: i, to, dx, dy, page: other };
      setDrag(now);
    };
    const end = (keepIt: boolean) => {
      globalThis.removeEventListener("pointermove", moveTo);
      globalThis.removeEventListener("pointerup", up);
      globalThis.removeEventListener("pointercancel", cancel);
      globalThis.removeEventListener("keydown", esc, true);
      if (!on) return;
      // The click that ends a drag is not a press on the button.
      const swallow = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
      globalThis.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => globalThis.removeEventListener("click", swallow, true), 0);
      edit.over(null);
      setDrag(null);
      dropped.current = true;
      if (!keepIt) return;
      if (now.page) edit.send(b, now.page);
      else if (now.to !== i) { setSaid(`${b.label} is now ${now.to + 1} of ${list.length}.`); edit.move(b, now.to); }
    };
    const up = (u: PointerEvent) => { if (u.pointerId === e.pointerId) end(true); };
    const cancel = () => end(false);
    const esc = (k: KeyboardEvent) => { if (k.key === "Escape" && on) { k.preventDefault(); k.stopPropagation(); end(false); } };
    globalThis.addEventListener("pointermove", moveTo, { passive: false });
    globalThis.addEventListener("pointerup", up);
    globalThis.addEventListener("pointercancel", cancel);
    globalThis.addEventListener("keydown", esc, true);
  };

  /** Where each button stands while one is held: the others make room, and nothing in the page is moved before the drop. */
  const shift = (i: number): string | undefined => {
    if (!drag) return undefined;
    if (i === drag.from) return `translate(${drag.dx}px, ${drag.dy + (drag.page ? 44 : 0)}px) scale(${drag.page ? 0.6 : 1.04})`; // over a page's name it is small and lower, so the name can be read
    const n = i > drag.from && i <= drag.to ? i - 1 : i < drag.from && i >= drag.to ? i + 1 : i;
    const a = slots.current[i], z = slots.current[n];
    return n !== i && a && z ? `translate(${z.x - a.x}px, ${z.y - a.y}px)` : undefined;
  };

  return (
    <>
      <ul class={`pg-grid${edit ? " arranging" : ""}${drag ? " dragging" : ""}`} aria-label={page.name} {...grid.props}>
        {list.map((b, i) => (
          // biome-ignore lint/a11y/noNoninteractiveElementInteractions: the drag starts on the cell; the button inside has the keys
          <li key={b.id} class="pg-cell pg-hue" data-tone={b.tone} data-grid-cell data-flip-key={b.id} data-held={drag?.id === b.id ? (drag.page ? "page" : "") : undefined} style={{ transform: shift(i) }}
            onPointerDown={edit ? (e) => start(e, b, i) : undefined} onKeyDown={edit ? (e) => onKey(e, b, i) : undefined}>
            <Tile b={b} ctl={ctl} run={edit ? undefined : of(b.id)} tabIndex={grid.tabIndex(i)} disabled={disabled && !edit} onPress={() => (edit ? edit.open(b) : onPress(b))} place={edit ? `change, ${i + 1} of ${list.length}` : undefined} />
            {edit && <span class="pg-more"><IconButton icon="more" size={14} label={`More for ${b.label}`} haspopup="menu" onClick={(e) => edit.menu(b, e.currentTarget as HTMLElement)} /></span>}
            {edit && <span class="pg-grip" aria-hidden="true"><Icon name="grip" size={14} /></span>}
          </li>
        ))}
      </ul>
      <p class="sr-only" role="status">{said}</p>
    </>
  );
}
