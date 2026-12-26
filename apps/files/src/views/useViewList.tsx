// Folder views (Labs): draws the rows App hands over as icons, or as a list under headings, and only the lines near what is in sight,
// so a folder of thousands stays quick. It also says where the arrow keys lead, and brings a row into sight that is not drawn yet.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useRef, useState, type MutableRef } from "preact/hooks";
import { Icon } from "@mini/kit";
import { formatBytes } from "../core";
import { acrossFor, drawnLines, iconStep, linesOf, topsOf, type Group, type Item, type Line } from "./model";
import type { ViewsState } from "./useViews";

/** Up to this many items all of them are drawn. */
const LONG = 260;
const GAP = 8;

export interface ViewListHost {
  views: ViewsState;
  folder: string;
  shown: readonly Item[];
  /** The list is on the page, with its rows. */
  drawn: boolean;
  list: MutableRef<HTMLElement | null>;
  /** The row with the cursor. */
  at: number;
  narrow: boolean;
  /** The file in the preview, when the person chose it. */
  open: string | null;
  searching: boolean;
  into: (folder: string) => Promise<unknown>;
  out: () => void;
  point: (path: string) => void;
  closePreview: () => void;
}
export interface ViewList {
  /** This draws the rows, not App. */
  on: boolean;
  body: (row: (index: number) => ComponentChildren) => ComponentChildren;
  /** True when it was brought into sight here. */
  show: (index: number) => boolean;
  /** The path to go to, true when the key was dealt with, or false. */
  key: (event: KeyboardEvent, current: string | null | undefined) => string | boolean;
  /** For the list itself. */
  class: string;
  style: Record<string, string> | undefined;
}

export function useViewList(host: ViewListHost): ViewList {
  const { views, shown, list, at, drawn } = host, icons = views.look === "icons", on = views.on && drawn && (icons || views.grouped);
  const [across, setAcross] = useState(1), [range, setRange] = useState<[number, number]>([0, 0]), [dims, setDims] = useState({ head: 34, row: 33 });
  const groups = views.grouped ? views.arranged() : [];
  const lines = useMemo(() => on ? linesOf(shown.length, groups, icons ? across : 1) : [], [on, shown, icons ? across : 1, views.state]);
  const tops = useMemo(() => topsOf(lines, dims.head, dims.row), [lines, dims]);
  const long = shown.length > LONG, now = useRef({ on, long, lines, tops, range, icons, size: views.size, dims, across });
  now.current = { on, long, lines, tops, range, icons, size: views.size, dims, across };

  const look = useRef(() => {});
  look.current = () => {
    const el = list.current, was = now.current;
    if (!el || !was.on) return;
    if (was.icons) {
      const css = getComputedStyle(el), wide = el.clientWidth - (Number.parseFloat(css.paddingLeft) || 0) - (Number.parseFloat(css.paddingRight) || 0);
      if (wide > 0) { const n = acrossFor(wide, was.size, GAP); if (n !== was.across) setAcross(n); }
    }
    const tall = (selector: string) => el.querySelector<HTMLElement>(selector)?.getBoundingClientRect().height ?? 0;
    const head = Math.round(tall(".views-head")) || was.dims.head, one = Math.round(tall(".file-row")), row = one && one + (was.icons ? GAP : 1);
    if (head !== was.dims.head || (row && row !== was.dims.row)) setDims({ head, row: row || was.dims.row });
    if (!was.long) return;
    const next = drawnLines(was.tops, el.scrollTop, el.clientHeight || 800);
    if (next[0] !== was.range[0] || next[1] !== was.range[1]) setRange(next);
  };
  useLayoutEffect(() => { look.current(); });
  const heard = useRef<HTMLElement | null>(null), stop = useRef(() => {});
  useLayoutEffect(() => {
    const el = on ? list.current : null;
    if (heard.current === el) return;
    stop.current(); stop.current = () => {};
    heard.current = el;
    if (!el) return;
    const seen = () => look.current();
    el.addEventListener("scroll", seen, { passive: true });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(seen) : null;
    ro?.observe(el);
    stop.current = () => { el.removeEventListener("scroll", seen); ro?.disconnect(); };
  });
  useLayoutEffect(() => () => { stop.current(); heard.current = null; }, []);

  const show = (index: number): boolean => {
    const el = list.current, { on, lines, tops } = now.current;
    if (!on || !el) return false;
    const n = lines.findIndex((l) => "from" in l && index >= l.from && index < l.to);
    if (n < 0) return true;
    // Under a heading that stays in sight, and with its own heading when it is the first of its group.
    const pad = Number.parseFloat(getComputedStyle(el).paddingTop) || 0, first = lines[n - 1] && "head" in (lines[n - 1] as Line);
    const top = pad + (tops[first ? n - 1 : n] ?? 0), bottom = pad + (tops[n + 1] ?? 0), over = views.grouped && !first ? now.current.dims.head : 0;
    if (top - over < el.scrollTop) el.scrollTop = n <= 1 ? 0 : top - over;
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight + GAP;
    look.current();
    return true;
  };

  // Icons that grow, shrink or make room for the preview keep the one with the cursor in sight.
  const laid = `${icons}:${across}:${icons ? views.size : 0}`, was = useRef(laid);
  useLayoutEffect(() => { if (was.current === laid) return; was.current = laid; if (on && at >= 0) show(at); }, [laid]);

  // In the next column by the keyboard: its first row has the cursor.
  const going = useRef<string>();
  useLayoutEffect(() => {
    if (going.current === undefined || going.current !== host.folder) return;
    going.current = undefined;
    if (shown[0]) host.point(shown[0].path);
    list.current?.focus({ preventScroll: true });
  }, [host.folder, shown]);

  const body: ViewList["body"] = (row) => {
    const out: ComponentChildren[] = [], active = document.activeElement, focused = list.current?.contains(active) ? shown.findIndex((item) => item.path === (active as HTMLElement).dataset?.flipKey) : -1;
    const [from, to] = !long ? [0, lines.length] : range[1] === 0 || range[0] >= lines.length ? drawnLines(tops, list.current?.scrollTop ?? 0, list.current?.clientHeight || 800) : range;
    // Wherever the list is scrolled: the heading of the group in sight, the row with the cursor and the one with the keyboard.
    const keep = new Set<number>();
    if (long) {
      for (let i = Math.min(from, lines.length) - 1; i >= 0; i--) if ("head" in (lines[i] as Line)) { keep.add(i); break; }
      for (const index of [at, focused]) if (index >= 0) { const n = lines.findIndex((l) => "from" in l && index >= l.from && index < l.to); if (n >= 0) keep.add(n); }
    }
    let skipped = 0;
    const room = (key: string) => { if (skipped > 0) out.push(<div key={`room:${key}`} class="views-room" aria-hidden="true" style={{ height: `${skipped}px` }} />); skipped = 0; };
    lines.forEach((line, n) => {
      if ((n < from || n >= to) && !keep.has(n)) { skipped += (tops[n + 1] ?? 0) - (tops[n] ?? 0); return; }
      room(String(n));
      if ("head" in line) out.push(<Heading key={`head:${line.head.key}`} group={line.head} first={n === 0} views={views} />);
      // Each row keeps its place in the tree by its path, so a picture is not read again when the icons stand in other lines.
      else for (let i = line.from; i < line.to; i++) out.push(row(i));
    });
    room("end");
    return icons ? <div class="views-grid" role="presentation">{out}</div> : out;
  };

  return {
    on, body, show,
    class: `${icons && on ? " views-icons" : ""}${views.grouped && on ? " views-grouped" : ""}`,
    style: icons && on ? { "--tile": `${views.size}px`, "--across": String(across) } : undefined,
    key(e, current) {
      if (!views.on || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return false;
      const typing = e.target instanceof HTMLInputElement, index = shown.findIndex((item) => item.path === current);
      if (icons && on) {
        // In the filter the keys that move along the text stay with it.
        if (typing && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return false;
        if (e.key === "Escape" && host.open && !host.narrow && !typing) { e.preventDefault(); host.closePreview(); return true; }
        const to = iconStep(e.key, index, shown.length, lines);
        return to === undefined ? false : shown[to]?.path ?? false;
      }
      if (views.look !== "columns" || typing || e.shiftKey || host.searching) return false;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        if (!e.repeat && shown[index]?.kind === "dir") { const to = shown[index].path; going.current = to; void host.into(to); }
        return true;
      }
      if (e.key === "ArrowLeft") { e.preventDefault(); if (!e.repeat && host.folder) host.out(); return true; }
      return false;
    },
  };
}

function Heading({ group, first, views }: { group: Group; first: boolean; views: ViewsState }) {
  const words = `${group.count.toLocaleString("en-US")} ${group.count === 1 ? "item" : "items"}`;
  const key = (e: KeyboardEvent) => {
    // Its own press, not the list's. Up and down go from heading to heading; from there any other key is the list's.
    if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); return; }
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const all = [...(e.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLElement>(".views-head") ?? []], to = all[all.indexOf(e.currentTarget as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1)];
    if (!to) return;
    e.preventDefault(); e.stopPropagation(); to.focus();
  };
  return <button type="button" class={`views-head${first ? " first" : ""}`} aria-expanded={!group.shut} aria-label={`${group.label}, ${words}`} title={`${group.shut ? "Open" : "Fold"} ${group.label}. With Alt: all of them`} onKeyDown={key} onClick={(e) => views.fold(group.key, e.altKey)}>
    <span class="views-turn" data-open={group.shut ? undefined : ""} aria-hidden="true"><Icon name="right" size={12} /></span>
    <span class="views-head-name">{group.label}</span><span class="views-head-count">{group.count.toLocaleString("en-US")}</span>{group.size > 0 && <span class="views-head-size">{formatBytes(group.size)}</span>}
  </button>;
}
