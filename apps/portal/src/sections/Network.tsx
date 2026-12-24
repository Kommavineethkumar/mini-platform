// The network canvas: people as orbs, bots as tiles, who reports to whom, who owns which bot, and which bots hand work
// to which. Pan, zoom, focus a node, drag a person onto another to change their manager. The design and the look are in
// docs/superpowers/specs/2026-11-19-people-network-design.md; the List view stays the accessible full alternative.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { BotAvatar, Icon, MenuItem, MenuSep, Pill, Popover, gridStep, onMotion, reducedMotion } from "@mini/kit";
import {
  boundsOf, chainOf, filterCounts, firstName, hashId, hubCount, isWorking, layoutNetwork, matchingIds, orbGradient, relTime,
  tierColorVar, TIER_LABEL,
  type NetFilter, type NetLink, type NetLinkState, type NetTier, type NetworkData, type Pt, type Selection,
} from "../network";
import { botSeed } from "../bots";
import { SlashHint, usePageSearch } from "../pageSearch";
import { plural } from "../util";

export type { NetFilter } from "../network";

const K_MIN = 0.2, K_MAX = 3;
const clampK = (k: number) => Math.max(K_MIN, Math.min(K_MAX, k));
const DRAG_START = 4; // px of movement before a press becomes a drag
const DROP_RADIUS = 24; // world px around a person that counts as dropping onto them

// ---------------------------------------------------------------- toolbar

const TABS: { value: NetFilter; label: string }[] = [
  { value: "all", label: "All" }, { value: "people", label: "People" }, { value: "bots", label: "Bots" },
  { value: "leads", label: "Leads" }, { value: "live", label: "Live" },
];

/** Text tabs with counts, a search, a team filter, and how many bots are working right now. */
export function NetworkToolbar({ data, filter, onFilter, query, onQuery }: { data: NetworkData; filter: NetFilter; onFilter(f: NetFilter): void; query: string; onQuery(q: string): void }) {
  const field = useRef<HTMLInputElement>(null);
  const slash = usePageSearch(field);
  const counts = useMemo(() => filterCounts(data), [data]);
  const working = useMemo(() => data.bots.filter(isWorking).length, [data]);
  const teams = useMemo(() => {
    const names = new Set<string>();
    for (const p of data.people) for (const t of p.teams) if (t.name) names.add(t.name);
    for (const b of data.bots) if (b.workspaceName) names.add(b.workspaceName);
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [data]);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const team = teams.find((t) => t.toLowerCase() === query.trim().toLowerCase()) ?? null;

  return (
    <div class="net-toolbar">
      <div class="net-tabs" role="group" aria-label="Show">
        {TABS.map((t) => (
          <button key={t.value} type="button" class="net-tab" aria-pressed={filter === t.value} onClick={() => onFilter(t.value)}>
            {t.label}{counts[t.value] > 0 && <> <span class="net-tab-n">{counts[t.value]}</span></>}
          </button>
        ))}
      </div>
      <div class="net-tools">
        <label class="net-search">
          <Icon name="search" size={14} />
          <input ref={field} type="search" value={query} placeholder="Search people and bots" aria-label="Search people and bots" spellcheck={false}
            onInput={(e) => onQuery((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && query) { e.preventDefault(); e.stopPropagation(); onQuery(""); } }} />
          {slash && !query && <SlashHint what="search people and bots" />}
        </label>
        <button type="button" class="net-tbtn" aria-haspopup="menu" aria-expanded={!!menu} aria-pressed={!!team}
          onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: r.left, y: r.bottom + 4 }); }}>
          <Icon name="filter" size={14} />{team ?? "Filter by team"}
        </button>
        {menu && (
          <Popover x={menu.x} y={menu.y} width={220} label="Filter by team" onClose={() => setMenu(null)}>
            {teams.length === 0 && <MenuItem disabled>No teams yet</MenuItem>}
            {teams.map((t) => <MenuItem key={t} icon="users" check={team === t} onClick={() => { onQuery(team === t ? "" : t); setMenu(null); }}>{t}</MenuItem>)}
            {team && <><MenuSep /><MenuItem icon="x" onClick={() => { onQuery(""); setMenu(null); }}>All teams</MenuItem></>}
          </Popover>
        )}
        <span class={`net-working${working ? " on" : ""}`} role="status">
          <span class="net-working-dot" aria-hidden="true" />
          {working ? `${plural(working, "bot")} working now` : "No bots working now"}
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- canvas helpers

type View = { x: number; y: number; k: number };
type Kind = "person" | "bot";
type DrawLink = { id: string; kind: "report" | "owner" | "delegates"; from: string; to: string; link: NetLink | null };
type Drag = { id: string; x: number; y: number; over: string | null };
type Move = { to: string; pending: boolean; was: Pt | undefined };

/** A gentle quadratic curve from a to b; `t` is the point at the middle of the curve (where the ⓘ sits). */
function curve(a: Pt, b: Pt, id: string) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const bend = Math.min(60, len * 0.16) * (hashId(id) & 1 ? 1 : -1);
  const c = { x: (a.x + b.x) / 2 - (dy / len) * bend, y: (a.y + b.y) / 2 + (dx / len) * bend };
  const at = (t: number): Pt => ({ x: (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * c.x + t * t * b.x, y: (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * c.y + t * t * b.y });
  return { d: `M${a.x.toFixed(1)} ${a.y.toFixed(1)}Q${c.x.toFixed(1)} ${c.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`, at };
}

const STATE_LABEL: Record<NetLinkState, string> = { running: "Running", queued: "Queued", waiting: "Waiting", idle: "Idle" };
const STATE_KIND: Record<NetLinkState, "progress" | "warn" | "neutral"> = { running: "progress", queued: "neutral", waiting: "warn", idle: "neutral" };

/** Reduced motion from the app setting, else the system, kept current. */
function useReducedMotion(): boolean {
  const [r, setR] = useState(reducedMotion);
  useEffect(() => {
    const update = () => setR(reducedMotion());
    const off = onMotion(update);
    const mq = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
    mq?.addEventListener?.("change", update);
    return () => { off(); mq?.removeEventListener?.("change", update); };
  }, []);
  return r;
}

function FitIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />
    </svg>
  );
}

// ---------------------------------------------------------------- canvas

export function NetworkCanvas(props: {
  data: NetworkData;
  selected: Selection;
  onSelect(s: Selection): void;
  onReassign(userId: string, managerUserId: string): Promise<void>;
  onOpenTask(taskId: string): void;
  filter: NetFilter;
  query: string;
}) {
  const { data, selected, onSelect, onReassign, onOpenTask, filter, query } = props;
  const reduced = useReducedMotion();
  const canvasRef = useRef<HTMLDivElement>(null);

  // -- optimistic manager changes, kept until the portal's next answer arrives (or rolled back when it refuses)
  const [moves, setMoves] = useState<Map<string, Move>>(() => new Map());
  useEffect(() => {
    setMoves((m) => {
      if (![...m.values()].some((x) => !x.pending)) return m;
      return new Map([...m].filter(([, x]) => x.pending));
    });
  }, [data]);
  const eff = useMemo<NetworkData>(() => (moves.size
    ? { ...data, people: data.people.map((p) => (moves.has(p.userId) ? { ...p, managerUserId: moves.get(p.userId)!.to } : p)) }
    : data), [data, moves]);

  // -- layout: positions survive refreshes per node id
  const posRef = useRef<Map<string, Pt>>(new Map());
  const pos = useMemo(() => {
    const next = layoutNetwork(eff, posRef.current);
    posRef.current = next;
    return next;
  }, [eff]);

  const byPerson = useMemo(() => new Map(eff.people.map((p) => [p.userId, p])), [eff]);
  const byBot = useMemo(() => new Map(eff.bots.map((b) => [b.address, b])), [eff]);
  const nameOf = (id: string) => byPerson.get(id)?.name ?? byBot.get(id)?.name ?? "Someone";
  const chain = useMemo(() => chainOf(eff, eff.viewerUserId), [eff]);
  const hubs = useMemo(() => new Map(eff.people.map((p) => [p.userId, hubCount(eff, p.userId)])), [eff]);
  const match = useMemo(() => matchingIds(eff, filter, query), [eff, filter, query]);

  const links = useMemo<DrawLink[]>(() => {
    const out: DrawLink[] = [];
    for (const p of eff.people) if (p.managerUserId && p.managerUserId !== p.userId && byPerson.has(p.managerUserId)) out.push({ id: `r:${p.userId}`, kind: "report", from: p.userId, to: p.managerUserId, link: null });
    for (const b of eff.bots) if (b.ownerUserId && byPerson.has(b.ownerUserId)) out.push({ id: `o:${b.address}`, kind: "owner", from: b.address, to: b.ownerUserId, link: null });
    for (const l of eff.links) out.push({ id: `d:${l.id}`, kind: "delegates", from: l.from, to: l.to, link: l });
    return out;
  }, [eff, byPerson]);

  // Reading order: each person, then their bots, then the people who report to them.
  const order = useMemo(() => {
    const out: { id: string; kind: Kind }[] = [];
    const seen = new Set<string>();
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
    const reports = new Map<string, typeof eff.people>();
    const owned = new Map<string, typeof eff.bots>();
    for (const p of eff.people) if (p.managerUserId && byPerson.has(p.managerUserId)) reports.set(p.managerUserId, [...(reports.get(p.managerUserId) ?? []), p]);
    for (const b of eff.bots) if (b.ownerUserId && byPerson.has(b.ownerUserId)) owned.set(b.ownerUserId, [...(owned.get(b.ownerUserId) ?? []), b]);
    const visit = (id: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      out.push({ id, kind: "person" });
      for (const b of [...(owned.get(id) ?? [])].sort(byName)) { seen.add(b.address); out.push({ id: b.address, kind: "bot" }); }
      for (const r of [...(reports.get(id) ?? [])].sort(byName)) visit(r.userId);
    };
    for (const p of [...eff.people].sort(byName)) if (!p.managerUserId || !byPerson.has(p.managerUserId)) visit(p.userId);
    for (const p of [...eff.people].sort(byName)) visit(p.userId); // anyone left in a reporting loop
    for (const b of [...eff.bots].sort(byName)) if (!seen.has(b.address)) out.push({ id: b.address, kind: "bot" });
    return out;
  }, [eff, byPerson]);

  // -- view: pan and zoom
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setViewState] = useState<View | null>(null);
  const viewRef = useRef<View>({ x: 0, y: 0, k: 1 });
  const setView = (v: View) => { viewRef.current = v; setViewState(v); };
  const [easing, setEasing] = useState(false);
  const easeTimer = useRef<number>();
  const eased = (v: View) => {
    if (!reduced) { setEasing(true); clearTimeout(easeTimer.current); easeTimer.current = window.setTimeout(() => setEasing(false), 240); }
    setView(v);
  };
  useEffect(() => () => clearTimeout(easeTimer.current), []);

  useLayoutEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const measure = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    if (typeof ResizeObserver === "undefined") { window.addEventListener("resize", measure); return () => window.removeEventListener("resize", measure); }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitView = (): View | null => {
    const b = boundsOf(pos.values());
    if (!b || !size.w || !size.h) return null;
    // room for labels around the outermost nodes, and for the legend and the zoom pill
    const bw = b.maxX - b.minX + 140, bh = b.maxY - b.minY + 120;
    const k = clampK(Math.min(1.5, (size.w - 32) / bw, (size.h - 96) / bh));
    return { k, x: size.w / 2 - ((b.minX + b.maxX) / 2) * k, y: (size.h - 40) / 2 - ((b.minY + b.maxY) / 2) * k + 8 };
  };
  useLayoutEffect(() => {
    if (view || !size.w || !pos.size) return;
    const v = fitView();
    if (v) setView(v);
  });

  const zoomAt = (k: number, sx: number, sy: number, ease = false) => {
    const v = viewRef.current;
    const nk = clampK(k);
    const next = { k: nk, x: sx - ((sx - v.x) * nk) / v.k, y: sy - ((sy - v.y) * nk) / v.k };
    if (ease) eased(next); else setView(next);
  };
  const zoomBy = (f: number) => zoomAt(viewRef.current.k * f, size.w / 2, size.h / 2, true);
  const fit = () => { const v = fitView(); if (v) eased(v); };

  // wheel and trackpad pinch (a pinch arrives as a ctrl-wheel; Safari sends gesture events)
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element | null)?.closest?.(".net-pop")) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const f = Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015));
      zoomAtRef.current(viewRef.current.k * f, e.clientX - r.left, e.clientY - r.top);
    };
    let g0 = 1;
    const gStart = (e: Event) => { e.preventDefault(); g0 = viewRef.current.k; };
    const gChange = (e: Event) => {
      e.preventDefault();
      const ge = e as Event & { scale?: number; clientX?: number; clientY?: number };
      const r = el.getBoundingClientRect();
      zoomAtRef.current(g0 * (ge.scale ?? 1), (ge.clientX ?? r.left + r.width / 2) - r.left, (ge.clientY ?? r.top + r.height / 2) - r.top);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("gesturestart", gStart);
    el.addEventListener("gesturechange", gChange);
    return () => { el.removeEventListener("wheel", wheel); el.removeEventListener("gesturestart", gStart); el.removeEventListener("gesturechange", gChange); };
  }, []);
  const zoomAtRef = useRef(zoomAt);
  zoomAtRef.current = zoomAt;

  // -- hover, link popover, drag
  const [hoverNode, setHoverNode] = useState<string | null>(null);
  const [hoverLink, setHoverLink] = useState<string | null>(null);
  const [pop, setPop] = useState<{ id: string; pinned: boolean; focus: boolean } | null>(null);
  const popTimer = useRef<number>();
  const popRef = useRef<HTMLDivElement>(null);
  useEffect(() => () => clearTimeout(popTimer.current), []);
  const hoverPop = (id: string) => { clearTimeout(popTimer.current); setPop((p) => (p?.pinned ? p : { id, pinned: false, focus: false })); };
  const leavePop = () => { clearTimeout(popTimer.current); popTimer.current = window.setTimeout(() => setPop((p) => (p && !p.pinned ? null : p)), 200); };
  const closePop = (restoreFocus: boolean) => {
    const id = pop?.id;
    setPop(null);
    if (restoreFocus && id) canvasRef.current?.querySelector<HTMLElement>(`[data-info="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  };
  useEffect(() => { if (pop?.focus) popRef.current?.querySelector<HTMLElement>("button:not([disabled])")?.focus({ preventScroll: true }); }, [pop?.id, pop?.focus]);
  // the link can vanish on a refresh
  useEffect(() => { if (pop && !links.some((l) => l.id === pop.id)) setPop(null); }, [links]);

  const [drag, setDragState] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const setDrag = (d: Drag | null) => { dragRef.current = d; setDragState(d); };

  type Gesture = { mode: "idle" | "press" | "pan" | "pinch" | "reassign"; pid: number; sx: number; sy: number; vx: number; vy: number; node: { id: string; kind: Kind } | null; moved: boolean; offX: number; offY: number; pinch: { d0: number; k0: number; wx: number; wy: number } | null };
  const idle: Gesture = { mode: "idle", pid: -1, sx: 0, sy: 0, vx: 0, vy: 0, node: null, moved: false, offX: 0, offY: 0, pinch: null };
  const gesture = useRef<Gesture>(idle);
  const pointers = useRef(new Map<number, Pt>());
  const suppressClick = useRef(false);
  const swallowNextClick = () => { suppressClick.current = true; window.setTimeout(() => { suppressClick.current = false; }, 0); };

  const local = (e: PointerEvent | MouseEvent): Pt => { const r = canvasRef.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const toWorld = (p: Pt): Pt => { const v = viewRef.current; return { x: (p.x - v.x) / v.k, y: (p.y - v.y) / v.k }; };

  const cancelDrag = () => {
    const g = gesture.current;
    try { if (g.pid >= 0) canvasRef.current?.releasePointerCapture(g.pid); } catch { /* already released */ }
    gesture.current = { ...idle, moved: true, pid: g.pid };
    setDrag(null);
  };
  useEffect(() => {
    if (!drag) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelDrag(); } };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [!!drag]);

  const dropTarget = (selfId: string, w: Pt): string | null => {
    const current = byPerson.get(selfId)?.managerUserId ?? null;
    let best: string | null = null, bestD = DROP_RADIUS;
    for (const p of eff.people) {
      if (p.userId === selfId || p.userId === current) continue;
      const q = pos.get(p.userId);
      if (!q) continue;
      const d = Math.hypot(q.x - w.x, q.y - w.y);
      if (d < bestD) { bestD = d; best = p.userId; }
    }
    return best;
  };

  const reassign = (userId: string, managerUserId: string) => {
    const was = posRef.current.get(userId);
    // let the layout seat them next to their new manager
    posRef.current = new Map(posRef.current);
    posRef.current.delete(userId);
    setMoves((m) => new Map(m).set(userId, { to: managerUserId, pending: true, was }));
    onReassign(userId, managerUserId).then(
      () => setMoves((m) => { const x = m.get(userId); return x && x.to === managerUserId ? new Map(m).set(userId, { ...x, pending: false }) : m; }),
      () => {
        // refused (a reporting loop, say): the caller showed the portal's words; put them back where they were
        if (was) { posRef.current = new Map(posRef.current); posRef.current.set(userId, was); }
        setMoves((m) => { if (m.get(userId)?.to !== managerUserId) return m; const n = new Map(m); n.delete(userId); return n; });
      },
    );
  };

  const onPointerDown = (e: PointerEvent) => {
    const el = canvasRef.current;
    const t = e.target as Element;
    if (!el || t.closest(".net-chrome")) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    if (pop?.pinned) setPop(null);
    const v = viewRef.current;
    if (pointers.current.size === 2) {
      if (dragRef.current) setDrag(null);
      const [a, b] = [...pointers.current.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      try { el.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
      gesture.current = { ...idle, mode: "pinch", moved: true, pinch: { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, k0: v.k, wx: (mid.x - v.x) / v.k, wy: (mid.y - v.y) / v.k } };
      return;
    }
    if (pointers.current.size > 2) return;
    const nodeEl = t.closest<HTMLElement>("[data-node]");
    const node = nodeEl ? { id: nodeEl.dataset.node!, kind: nodeEl.dataset.kind as Kind } : null;
    gesture.current = { ...idle, mode: node ? "press" : "pan", pid: e.pointerId, sx: p.x, sy: p.y, vx: v.x, vy: v.y, node };
    // a plain press on a node must reach the button as a click, so capture only once it turns into a drag
    if (!node) { try { el.setPointerCapture(e.pointerId); } catch { /* not capturable */ } }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const g = gesture.current;
    if (g.mode === "pinch" && g.pinch && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const k = clampK(g.pinch.k0 * (Math.hypot(a.x - b.x, a.y - b.y) / g.pinch.d0));
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      setView({ k, x: mid.x - g.pinch.wx * k, y: mid.y - g.pinch.wy * k });
      return;
    }
    if (g.pid !== e.pointerId || g.mode === "idle") return;
    const dx = p.x - g.sx, dy = p.y - g.sy;
    if (!g.moved) {
      if (Math.hypot(dx, dy) < DRAG_START) return;
      g.moved = true;
      try { canvasRef.current?.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
      if (g.mode === "press") {
        const at = g.node ? pos.get(g.node.id) : undefined;
        if (g.node?.kind === "person" && eff.canManage && at) {
          const w = toWorld({ x: g.sx, y: g.sy });
          g.mode = "reassign"; g.offX = at.x - w.x; g.offY = at.y - w.y;
          setPop(null);
        } else g.mode = "pan";
      }
    }
    if (g.mode === "pan") setView({ ...viewRef.current, x: g.vx + dx, y: g.vy + dy });
    else if (g.mode === "reassign" && g.node) {
      const w = toWorld(p);
      setDrag({ id: g.node.id, x: w.x + g.offX, y: w.y + g.offY, over: dropTarget(g.node.id, w) });
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    const known = pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (g.mode === "pinch") { if (pointers.current.size === 0) gesture.current = idle; swallowNextClick(); return; }
    if (!known || g.pid !== e.pointerId) return;
    if (g.mode === "reassign") {
      const d = dragRef.current;
      setDrag(null);
      if (d?.over && e.type === "pointerup") reassign(d.id, d.over);
    } else if (g.mode === "pan" && !g.moved && !g.node && e.type === "pointerup") {
      onSelect(null);
    }
    if (g.moved) swallowNextClick();
    gesture.current = idle;
  };

  // -- keyboard: Escape backs out one step, + and − zoom
  const onKeyDown = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select, [contenteditable]")) return;
    if (e.key === "Escape") {
      if (pop) { e.preventDefault(); e.stopPropagation(); closePop(true); }
      else if (selected) { e.preventDefault(); e.stopPropagation(); onSelect(null); }
    } else if ((e.key === "+" || e.key === "=") && !e.metaKey && !e.ctrlKey) { e.preventDefault(); zoomBy(1.25); }
    else if (e.key === "-" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); zoomBy(0.8); }
    else moveNode(e, t);
  };

  // The map is one Tab stop: the arrows go from node to node as they sit on it, Home and End to the ends of a row. Tab then
  // goes on to that node's handoffs and to the zoom buttons, not through everyone in the organisation.
  const [stop, setStop] = useState<string | null>(null);
  const stopId = [stop, selected?.id].find((id) => id && order.some((o) => o.id === id)) ?? order[0]?.id;
  const moveNode = (e: KeyboardEvent, t: HTMLElement) => {
    const from = order.findIndex((o) => o.id === t.dataset.node);
    if (from < 0 || e.defaultPrevented || e.altKey || e.shiftKey || e.isComposing) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key !== "Home" && e.key !== "End") return;
    const rects = order.map(({ id }) => { const p = pos.get(id) ?? { x: 0, y: 0 }; return { left: p.x - 18, top: p.y - 18, width: 36, height: 36 }; });
    const to = gridStep(e.key, from, order.length, { rects, ctrl });
    if (to === null) return;
    e.preventDefault();
    const next = order[to]?.id ?? "";
    canvasRef.current?.querySelector<HTMLElement>(`[data-node="${CSS.escape(next)}"]`)?.focus({ preventScroll: true });
  };

  // Tab can land on a node outside the view: bring it in. The canvas never scrolls; it pans.
  const onNodeFocus = (id: string) => {
    const p = pos.get(id);
    const v = viewRef.current;
    if (!p || !size.w) return;
    const sx = p.x * v.k + v.x, sy = p.y * v.k + v.y;
    if (sx < 56 || sx > size.w - 56 || sy < 56 || sy > size.h - 72) eased({ ...v, x: size.w / 2 - p.x * v.k, y: size.h / 2 - p.y * v.k });
  };

  // -- what to show
  const selId = selected?.id ?? null;
  const focusSet = useMemo(() => {
    if (!selId || !pos.has(selId)) return null;
    const s = new Set([selId]);
    for (const l of links) { if (l.from === selId) s.add(l.to); if (l.to === selId) s.add(l.from); }
    return s;
  }, [selId, links, pos]);
  const dimNode = (id: string) => (!!focusSet && !focusSet.has(id)) || (!!match && !match.has(id));
  const at = (id: string): Pt | undefined => (drag?.id === id ? drag : pos.get(id));

  const v = view ?? viewRef.current;
  let pitch = 16 * v.k;
  while (pitch < 10) pitch *= 2;
  while (pitch > 32) pitch /= 2;

  const world = useMemo(() => {
    const drawn = links.map((l) => {
      const a = at(l.from), b = at(l.to);
      if (!a || !b) return null;
      return { l, ...curve(a, b, l.id) };
    }).filter((x): x is NonNullable<typeof x> => x !== null);

    const linkClass = (l: DrawLink) => {
      const touches = !!selId && (l.from === selId || l.to === selId);
      const dim = (!!focusSet && !touches) || (!!match && (!match.has(l.from) || !match.has(l.to)));
      return `net-link${l.link?.live ? " live" : ""}${touches ? " focus" : ""}${dim ? " dim" : ""}${drag && l.id === `r:${drag.id}` ? " fade" : ""}`;
    };

    return (
      <>
        <svg class="net-links" width="1" height="1" aria-hidden="true">
          {drawn.map(({ l, d, at: pt }) => {
            const live = !!l.link?.live;
            const still = pt(0.3);
            return (
              <g key={l.id} class={linkClass(l)}>
                <path class="net-curve" d={d} />
                {l.kind === "delegates" && (
                  <path class="net-hit" d={d} onMouseEnter={() => setHoverLink(l.id)} onMouseLeave={() => setHoverLink((h) => (h === l.id ? null : h))} />
                )}
                {live && (reduced
                  ? <circle class="net-dot" r="2.5" cx={still.x} cy={still.y} />
                  : <circle class="net-dot" r="2.5"><animateMotion dur="2.4s" repeatCount="indefinite" {...({ path: d } as Record<string, string>)} /></circle>)}
              </g>
            );
          })}
        </svg>
        {order.map(({ id, kind }) => {
          const p = at(id);
          if (!p) return null;
          const isSel = selId === id;
          const cls = `net-node net-${kind}${isSel ? " sel" : ""}${dimNode(id) ? " dim" : ""}${drag?.id === id ? " dragging" : ""}${drag?.over === id ? " target" : ""}`;
          const common = {
            "data-node": id, "data-kind": kind, type: "button" as const, class: cls, "aria-pressed": isSel, tabIndex: id === stopId ? 0 : -1,
            onClick: () => { if (!suppressClick.current) onSelect({ kind, id }); },
            onFocus: () => { setStop(id); onNodeFocus(id); },
            onMouseEnter: () => setHoverNode(id),
            onMouseLeave: () => setHoverNode((h) => (h === id ? null : h)),
          };
          if (kind === "person") {
            const person = byPerson.get(id)!;
            const hub = hubs.get(id) ?? 0;
            const mine = chain.has(id);
            const label = [person.name, person.title, hub ? `${hub} below them` : null, mine ? "your team" : null].filter(Boolean).join(", ");
            return (
              <button key={id} {...common} aria-label={label} style={{ transform: `translate(${p.x}px, ${p.y}px) translate(-50%, -18px)` }}>
                <span class="net-orb" style={{ background: orbGradient(id) }} />
                {hub
                  ? <span class="net-hub">{firstName(person.name)} <span class="net-hub-n">{hub}</span></span>
                  : <span class="net-name">{person.name}</span>}
              </button>
            );
          }
          const bot = byBot.get(id)!;
          const label = [bot.name, "bot", bot.score.rank, isWorking(bot) ? "working now" : null].filter(Boolean).join(", ");
          return (
            <button key={id} {...common} aria-label={label} style={{ transform: `translate(${p.x}px, ${p.y}px) translate(-50%, -18px)` }}>
              <span class="net-tile-wrap">
                <BotAvatar seed={botSeed(bot)} state={isWorking(bot) ? "working" : "idle"} size={36} />
                <span class="net-tier" style={{ background: tierColorVar(bot.score.tier) }} />
                <span class="net-lv">Lv {bot.score.level}</span>
              </span>
              <span class="net-name">{bot.name}</span>
            </button>
          );
        })}
        {drawn.filter(({ l }) => l.kind === "delegates").map(({ l, at: pt }) => {
          const m = pt(0.5);
          const show = !!l.link?.live || hoverLink === l.id || pop?.id === l.id || hoverNode === l.from || hoverNode === l.to || selId === l.from || selId === l.to;
          const dim = (!!focusSet && selId !== l.from && selId !== l.to) || (!!match && (!match.has(l.from) || !match.has(l.to)));
          return (
            <button key={l.id} type="button" data-info={l.id} tabIndex={stopId === l.from || stopId === l.to || pop?.id === l.id ? 0 : -1} class={`net-info net-chrome${show ? " show" : ""}${dim ? " dim" : ""}`}
              style={{ transform: `translate(${m.x}px, ${m.y}px) translate(-50%, -50%)` }}
              aria-label={`Handoffs from ${nameOf(l.from)} to ${nameOf(l.to)}`} title={`Handoffs from ${nameOf(l.from)} to ${nameOf(l.to)}`} aria-haspopup="dialog" aria-expanded={pop?.id === l.id}
              onMouseEnter={() => { setHoverLink(l.id); hoverPop(l.id); }}
              onMouseLeave={() => { setHoverLink((h) => (h === l.id ? null : h)); leavePop(); }}
              onClick={(e) => { clearTimeout(popTimer.current); setPop({ id: l.id, pinned: true, focus: e.detail === 0 }); }}>
              <Icon name="info" size={12} />
            </button>
          );
        })}
      </>
    );
  }, [links, order, pos, drag, selId, stopId, focusSet, match, hoverLink, hoverNode, pop?.id, reduced, byPerson, byBot, hubs, chain, size, onSelect]);

  // -- screen-space chrome
  const toScreen = (p: Pt): Pt => ({ x: p.x * v.k + v.x, y: p.y * v.k + v.y });
  const popLink = pop ? links.find((l) => l.id === pop.id)?.link ?? null : null;
  let popBox: ComponentChildren = null;
  if (pop && popLink) {
    const a = pos.get(popLink.from), b = pos.get(popLink.to);
    if (a && b) {
      const m = toScreen(curve(a, b, pop.id).at(0.5));
      const left = Math.max(8, Math.min(m.x - 140, size.w - 288));
      const below = m.y < size.h - 200;
      const latest = popLink.latest;
      const when = latest?.at ? `Started ${relTime(latest.at)}` : popLink.lastAt ? `Last handoff ${relTime(popLink.lastAt)}` : "No handoffs yet";
      popBox = (
        <div ref={popRef} class="net-pop net-chrome" role="dialog" aria-label={`${nameOf(popLink.from)} to ${nameOf(popLink.to)}`}
          style={below ? { left, top: m.y + 14 } : { left, bottom: size.h - m.y + 14 }}
          onMouseEnter={() => clearTimeout(popTimer.current)} onMouseLeave={leavePop}
          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePop(true); } }}>
          <div class="net-pop-head">
            <span class="net-pop-title">{nameOf(popLink.from)} <span aria-hidden="true">→</span><span class="sr-only"> to </span> {nameOf(popLink.to)}</span>
            <Pill kind={STATE_KIND[popLink.state]} dot>{STATE_LABEL[popLink.state]}</Pill>
          </div>
          <div class={`net-pop-task${latest?.title ? "" : " none"}`}>{latest?.title || "Nothing you can read"}</div>
          <div class="net-pop-meta">{when} · {plural(popLink.count90, "handoff")} in 90 days</div>
          <div class="net-pop-actions">
            <button type="button" class="net-btn" disabled={!latest} onClick={() => { if (latest) { setPop(null); onOpenTask(latest.taskId); } }}>Open task</button>
            <button type="button" class="net-btn" onClick={() => closePop(true)}>Close</button>
          </div>
        </div>
      );
    }
  }

  const hint = drag?.over ? (() => { const s = toScreen(drag); return <div class="net-hint" role="status" style={{ left: s.x, top: s.y + 30 * v.k + 12 }}>Report to {nameOf(drag.over)}</div>; })() : null;

  const [zoomMenu, setZoomMenu] = useState<{ x: number; y: number } | null>(null);
  // The key is on demand from the zoom menu; the canvas still keeps its room (see the layout above) so nothing jumps.
  const [showKey, setShowKey] = useState(false);
  const pct = Math.round(v.k * 100);
  const tiers: NetTier[] = ["strong", "good", "weak", "cold"];

  return (
    <div ref={canvasRef} class={`net-canvas${drag ? " is-dragging" : ""}${easing ? " easing" : ""}`} role="group" aria-label="Network of people and bots"
      style={{ backgroundSize: `${pitch}px ${pitch}px`, backgroundPosition: `${v.x}px ${v.y}px` }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
      onLostPointerCapture={(e) => { if (gesture.current.mode === "reassign" && gesture.current.pid === e.pointerId) cancelDrag(); }}
      onKeyDown={onKeyDown}
      onScroll={(e) => { const el = e.currentTarget as HTMLElement; el.scrollLeft = 0; el.scrollTop = 0; }}>
      <div class="net-world" style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.k})`, visibility: view ? undefined : "hidden" }}>
        {world}
      </div>

      {showKey && <div class="net-legend net-chrome" role="group" aria-label="Legend">
        <span class="net-leg"><span class="net-leg-line" />Reports to</span>
        <span class="net-leg"><span class="net-leg-line dotted" />Owns bot</span>
        <span class="net-leg"><span class="net-leg-line live" />Bots talking</span>
        <span class="net-leg-gap" aria-hidden="true" />
        {tiers.map((t) => <span key={t} class="net-leg"><span class="net-leg-dot" style={{ background: tierColorVar(t) }} />{TIER_LABEL[t]}</span>)}
      </div>}

      {popBox}
      {hint}

      <div class="net-zoom net-chrome" role="toolbar" aria-label="Zoom">
        <button type="button" class="net-zbtn" aria-label="Zoom out" title="Zoom out" disabled={v.k <= K_MIN + 1e-6} onClick={() => zoomBy(0.8)}><Icon name="minus" size={14} /></button>
        <button type="button" class="net-zpct" aria-label={`Zoom ${pct}%`} aria-haspopup="menu" aria-expanded={!!zoomMenu}
          onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setZoomMenu(zoomMenu ? null : { x: r.left - 20, y: r.top - 6 }); }}>
          {pct}% <Icon name="down" size={12} />
        </button>
        <button type="button" class="net-zbtn" aria-label="Zoom in" title="Zoom in" disabled={v.k >= K_MAX - 1e-6} onClick={() => zoomBy(1.25)}><Icon name="plus" size={14} /></button>
        <span class="net-zsep" aria-hidden="true" />
        <button type="button" class="net-zbtn" aria-label="Fit to screen" title="Fit to screen" onClick={fit}><FitIcon /></button>
      </div>
      {zoomMenu && (
        <Popover x={zoomMenu.x} y={zoomMenu.y} up width={150} label="Zoom" onClose={() => setZoomMenu(null)}>
          {[50, 75, 100, 150].map((z) => (
            <MenuItem key={z} check={pct === z} onClick={() => { setZoomMenu(null); zoomAt(z / 100, size.w / 2, size.h / 2, true); }}>{z}%</MenuItem>
          ))}
          <MenuSep />
          <MenuItem check={showKey} onClick={() => { setZoomMenu(null); setShowKey(!showKey); }}>Show key</MenuItem>
        </Popover>
      )}
    </div>
  );
}
