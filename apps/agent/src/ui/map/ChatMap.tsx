// The chat map: every message and answer of the open chat as a tree, with the thread that is open now drawn through it. A
// press on a card goes there, switching direction when it is in another one. Two ways to see it: cards on a plane that
// pans and zooms, and a list; both are one tree to a screen reader and to the arrow keys. Loaded when it is opened.
import { Button, Icon, IconButton, MenuItem, SearchField, Segmented, ago, reducedMotion, useFocusScope, useOverlayHold } from "@mini/kit";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { replyText } from "../../core/chat-export";
import type { Conversation, Run } from "../../core/types";
import type { Controller, UiState } from "../controller";
import { messageBox } from "../keyFocus";
import { runFailure } from "../runFailure";
import { directionNames, directionTo, shortWords, threadTree, type ThreadNode } from "../run/branches";
import { DirectionMenu, type MenuAt } from "./DirectionMenu";
import { canTryIn, tryBlocked, tryFrom } from "./Directions";
import {
  CARD_H, CARD_W, FOLD_IN, bringTo, edgePath, firstView, fitView, inSight, layoutMap, moveFrom, xOf, yOf, zoomAt,
  type MapNode, type Move, type View,
} from "./model";
import { BRANCH_REASONS, MAP_LABEL, TRY_LABEL } from "./words";
import "./map.css";

const READ_AT_ONCE = 12;
const DRAG_FROM = 5;
const HOVER_MS = 350;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

interface Info { who: string; you: boolean; text: string; state?: { word: string; tone: "run" | "wait" | "bad" | "off" }; files: number; at: number }

const STATE: Partial<Record<Run["status"], Info["state"]>> = {
  running: { word: "Working", tone: "run" }, waiting: { word: "Waiting for you", tone: "wait" }, error: { word: "Failed", tone: "bad" },
  stopped: { word: "Stopped", tone: "off" }, interrupted: { word: "Interrupted", tone: "off" },
};

export function ChatMap({ c, s, conv, onClose, onGo, onCompare }: {
  c: Controller; s: UiState; conv: Conversation; onClose: () => void;
  /** Bring the thread to an item of the open direction, once the map is gone. */ onGo: (itemId: string) => void;
  /** Open Compare directions with `key` (run/compare.ts). */ onCompare?: ((key: string) => void) | undefined;
}) {
  const tree = threadTree(conv);
  const names = directionNames(conv);
  const running = !!s.sessions[conv.id]?.running;
  const agent = conv.bot ? conv.title || "Bot" : "Agent";

  // ---- what the answers say: the open direction's are in the view, the others' are read here, a few at a time
  const [read, setRead] = useState<Record<string, Run>>({});
  const [unread, setUnread] = useState<ReadonlySet<string>>(new Set());
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const ids: string[] = [];
    for (const n of tree.byItem.values()) if (n.item.kind === "run" && !c.state.runs[n.item.runId] && !asked.current.has(n.item.runId)) ids.push(n.item.runId);
    for (const id of ids) asked.current.add(id);
    let live = true;
    void (async () => {
      for (let i = 0; i < ids.length && live; i += READ_AT_ONCE) {
        const some = ids.slice(i, i + READ_AT_ONCE);
        const got: Record<string, Run> = await c.readChatRuns(some).catch(() => ({}));
        if (!live) return;
        setRead((r) => ({ ...r, ...got }));
        const missing = some.filter((id) => !got[id]);
        if (missing.length) setUnread((u) => new Set([...u, ...missing]));
      }
    })();
    return () => { live = false; for (const id of ids) asked.current.delete(id); };
  }, [conv.id, tree]);
  const files = useMemo(() => {
    const m = new Map<string, number>();
    for (const cp of conv.checkpoints ?? []) if (cp.files.length) m.set(cp.runId, new Set(cp.files.map((f) => `${f.app}/${f.path ?? f.id}`)).size);
    return m;
  }, [conv.checkpoints]);
  const infoOf = useCallback((n: ThreadNode): Info => {
    const it = n.item;
    if (it.kind === "user") return { who: "You", you: true, text: it.text.trim() || (it.attachments?.length ? it.attachments.map((a) => a.label).join(", ") : "A message"), files: 0, at: it.at };
    if (it.kind !== "run") return { who: "", you: false, text: "", files: 0, at: it.at };
    const run = s.runs[it.runId] ?? read[it.runId];
    const state = run && STATE[run.status];
    const text = run ? replyText(run) || (run.status === "running" ? "Working on it…" : runFailure(run)?.text || run.error || "No words in this answer") : unread.has(it.runId) ? "This answer could not be read" : "Reading…";
    return { who: agent, you: false, text, files: files.get(it.runId) ?? 0, at: it.at, ...(state ? { state } : {}) };
  }, [s.runs, read, unread, files, agent]);

  // ---- search
  const [q, setQ] = useState("");
  const [hit, setHit] = useState(0);
  const want = q.trim().toLowerCase();
  const nodesOf = useMemo(() => { const all: ThreadNode[] = []; for (const walk = [...tree.roots].reverse(); walk.length; ) { const n = walk.pop()!; all.push(n); for (let i = n.children.length - 1; i >= 0; i--) walk.push(n.children[i]!); } return all; }, [tree]);
  const hits = useMemo(() => (want ? nodesOf.filter((n) => infoOf(n).text.toLowerCase().includes(want)) : []), [want, nodesOf, infoOf]);
  const hitKeys = useMemo(() => new Set(hits.map((n) => n.key)), [hits]);

  // ---- the layout, and the card the keyboard is on
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [openAll, setOpenAll] = useState(false);
  const map = useMemo(() => layoutMap(tree, { open: opened, openAll, show: hitKeys }), [tree, opened, openAll, hitKeys]);
  const [picked, setPicked] = useState<string>();
  const at = (picked !== undefined ? map.byId.get(picked) : undefined) ?? map.here ?? map.nodes[0];

  const [look, setLook] = useState<"map" | "list">("map");
  const box = useRef<HTMLElement>(null);
  const plane = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>();
  const [glide, setGlide] = useState(false);
  const w = size.w || 900, h = size.h || 600;
  useFocusScope(box, { onEscape: onClose, trap: true, first: ".cm-tree" });
  useOverlayHold("chat-map");
  useLayoutEffect(() => {
    const el = plane.current;
    if (!el) return;
    const measure = () => setSize((was) => (was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [look]);
  useLayoutEffect(() => { if (size.w && !view) setView(firstView(map, size.w, size.h)); }, [size, map]);
  const v = view ?? firstView(map, w, h);
  /** Move the view on purpose: it glides there, unless less motion was asked for. */
  const move = (next: View) => { setGlide(!reducedMotion()); setView(next); };
  const zoom = (by: number) => move(zoomAt(v, by, w / 2, h / 2));
  const pick = (n: MapNode, middle = false) => {
    setPicked(n.id);
    setPeek(undefined);
    if (look === "map") { const next = bringTo(v, n, w, h, middle); if (next !== v) move(next); }
    else requestAnimationFrame(() => box.current?.querySelector(`#${CSS.escape(domId(n))}`)?.scrollIntoView?.({ block: "nearest" }));
  };
  // A new search goes to its first find; the arrows beside the count step through the rest.
  const toHit = (i: number) => { const n = hits[(i + hits.length) % hits.length]; const card = n && map.byId.get(n.key); if (card) { setHit((i + hits.length) % hits.length); pick(card, true); } };
  useEffect(() => { if (want && hits.length) toHit(0); }, [want]);

  // ---- going, trying, comparing
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [said, setSaid] = useState("");
  const refuse = (why: string) => setSaid(why);
  const directionOf = (n: MapNode): string => n.direction ?? (n.node ? directionTo(tree, n.node) : directionTo(tree, n.hidden![0]!));
  const open = async (direction: string): Promise<boolean> => {
    if (direction === tree.activeId) return true;
    if (running) { refuse(BRANCH_REASONS.busy!); return false; }
    setBusy(true);
    const ok = await c.switchChatBranch(direction);
    if (alive.current) { setBusy(false); if (!ok) { refuse(c.state.error ?? "Could not go there."); } }
    return ok;
  };
  const go = async (n: MapNode) => {
    if (busy) return;
    if (n.kind === "fold") { unfold(n); return; }
    if (!(await open(directionOf(n)))) return;
    onClose();
    if (n.node) onGo(n.node.item.id);
    else setTimeout(() => messageBox()?.focus({ preventScroll: true }), 60);
  };
  const unfold = (n: MapNode) => { setOpened((o) => new Set([...o, n.id])); setPicked(n.hidden![0]!.key); };
  /** Why no direction can start at a card: asked of the direction it is in, as that one stands. */
  const whyNot = (n: MapNode): string | undefined => {
    if (!n.node) return "Go there and write.";
    const id = directionOf(n);
    const b = id === tree.activeId ? undefined : conv.branches?.find((x) => x.id === id);
    // A direction whose history was let go gets it again when it opens, so only then is it known.
    return tryBlocked(b ? { ...conv, items: b.items, history: b.history } : conv, n.node.item.id, running) === BRANCH_REASONS.compacted && b && !b.history.length
      ? undefined : tryBlocked(b ? { ...conv, items: b.items, history: b.history } : conv, n.node.item.id, running);
  };
  const tryAt = async (n: MapNode) => {
    if (busy || !n.node || !canTryIn(conv)) return;
    const why = whyNot(n);
    if (why) { refuse(why); return; }
    if (!(await open(directionOf(n)))) return;
    if (await tryFrom(c, n.node.item.id)) onClose();
    else if (alive.current) refuse(c.state.error ?? "Could not try another direction there.");
  };
  const compare = (n: MapNode) => { const id = directionOf(n); if (onCompare && id !== tree.activeId) { onClose(); onCompare(`branch:${id}`); } };

  // ---- the menu on a card
  const [menu, setMenu] = useState<(MenuAt & { node: MapNode }) | null>(null);
  const openMenu = (n: MapNode, x: number, y: number) => { setPeek(undefined); if (n.kind !== "fold") { setPicked(n.id); setMenu({ x, y, direction: directionOf(n), node: n }); } };
  const menuAtCard = (n: MapNode) => { const r = box.current?.querySelector(`#${CSS.escape(domId(n))}`)?.getBoundingClientRect(); openMenu(n, (r?.right ?? 300) - 40, (r?.top ?? 200) + 28); };

  const onKey = (e: KeyboardEvent) => {
    if (!at || e.altKey || e.metaKey || e.ctrlKey || e.isComposing) return;
    const go1 = (n: MapNode | undefined) => { e.preventDefault(); if (n) pick(n); };
    const moves: Record<string, Move> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Home: "start", End: "end" };
    const to = moves[e.key];
    if (to) {
      if (look === "list" && (to === "up" || to === "down")) { const i = map.nodes.indexOf(at); go1(map.nodes[i + (to === "up" ? -1 : 1)]); return; }
      if (at.kind === "fold" && to === "right") { e.preventDefault(); unfold(at); return; }
      go1(moveFrom(map, at, to));
      return;
    }
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (!e.repeat) void go(at); }
    else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey) || e.key === "m") { e.preventDefault(); menuAtCard(at); }
    else if (e.key === "t") { e.preventDefault(); void tryAt(at); }
    else if (e.key === "c") { e.preventDefault(); compare(at); }
    else if (look === "map" && (e.key === "+" || e.key === "=")) { e.preventDefault(); zoom(1.25); }
    else if (look === "map" && e.key === "-") { e.preventDefault(); zoom(0.8); }
    else if (look === "map" && (e.key === "0" || e.key === "f")) { e.preventDefault(); move(fitView(map, w, h)); }
  };

  // ---- pan, wheel and pinch
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ x: number; y: number; from: View; moved: boolean; spread?: number }>();
  const latest = useRef(v);
  latest.current = v;
  const local = (x: number, y: number) => { const r = plane.current!.getBoundingClientRect(); return { x: x - r.left, y: y - r.top }; };
  const mid = () => { const p = [...fingers.current.values()]; return { x: p.reduce((a, b) => a + b.x, 0) / p.length, y: p.reduce((a, b) => a + b.y, 0) / p.length, spread: p.length > 1 ? Math.hypot(p[0]!.x - p[1]!.x, p[0]!.y - p[1]!.y) : 0 }; };
  const grab = () => { const m = mid(); drag.current = { x: m.x, y: m.y, from: latest.current, moved: drag.current?.moved ?? false, ...(m.spread ? { spread: m.spread } : {}) }; };
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || (e.target as Element).closest(".cm-card button")) return;
    if (!fingers.current.size) drag.current = undefined;
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    grab();
  };
  const onMove = (e: PointerEvent) => {
    if (!fingers.current.has(e.pointerId) || !drag.current) return;
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const d = drag.current, m = mid();
    if (!d.moved && Math.hypot(m.x - d.x, m.y - d.y) < DRAG_FROM && !d.spread) return;
    if (!d.moved) { d.moved = true; plane.current?.setPointerCapture?.(e.pointerId); setPeek(undefined); }
    setGlide(false);
    const moved = { ...d.from, x: d.from.x + m.x - d.x, y: d.from.y + m.y - d.y };
    const c0 = local(m.x, m.y);
    setView(d.spread && m.spread ? zoomAt(moved, m.spread / d.spread, c0.x, c0.y) : moved);
  };
  const onUp = (e: PointerEvent) => { if (fingers.current.delete(e.pointerId) && fingers.current.size) grab(); };
  useEffect(() => {
    const el = plane.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      setGlide(false);
      setPeek(undefined);
      const p = local(e.clientX, e.clientY), step = e.deltaMode === 1 ? 16 : 1;
      setView((was) => { const now = was ?? latest.current; return e.ctrlKey || e.metaKey ? zoomAt(now, Math.exp(-e.deltaY * step * 0.006), p.x, p.y) : { ...now, x: now.x - (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * step, y: now.y - (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * step }; });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [look]);

  // ---- a longer look at a card under the pointer
  const [peek, setPeek] = useState<string>();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const hover = (n: MapNode | undefined) => { clearTimeout(timer.current); if (n?.kind !== "item") setPeek(undefined); else timer.current = setTimeout(() => setPeek(n.id), HOVER_MS); };
  useEffect(() => () => clearTimeout(timer.current), []);

  const uid = conv.id.replace(/\W/g, "");
  const domId = (n: MapNode) => `cm-${uid}-${n.id.replace(/[^\w-]/g, "_")}`;
  /** A direction's name stands once, on the card where it stops. */
  const tagOf = (n: MapNode): string | undefined => {
    if (tree.directions.length < 2) return undefined;
    // A new one says so itself.
    const ends = n.kind === "open" ? [n.direction!].filter((id) => names.get(id) !== "New direction") : n.node && !n.children.length ? n.node.ends : [];
    return ends.length ? ends.map((id) => names.get(id)).join(", ") : undefined;
  };
  const nameFor = (n: MapNode): string => {
    if (n.kind === "fold") return `${plural(n.hidden!.length, "message")} folded. Press Enter to show them`;
    const tag = tagOf(n);
    const head = tag ? `End of ${tag}. ` : "";
    if (n.kind === "open") return `${tag && tag !== "New direction" ? head : ""}New direction, nothing said yet${n.onPath ? ", you are here" : ""}`;
    const i = infoOf(n.node!);
    return `${head}${i.who}: ${shortWords(i.text, 140)}${i.state ? `, ${i.state.word}` : ""}${i.files ? `, changed ${plural(i.files, "file")}` : ""}${n.children.length > 1 ? `, splits ${n.children.length} ways` : ""}${n === map.here ? ", you are here" : n.onPath ? "" : ", in another direction"}`;
  };
  const cardClass = (n: MapNode) => [
    n.kind === "fold" ? "fold" : n.kind === "open" ? "open" : infoOf(n.node!).you ? "you" : "bot",
    n.onPath ? "on" : "", n === map.here ? "here" : "", n === at ? "at" : "",
    want ? (n.node && hitKeys.has(n.node.key) ? "hit" : "dim") : "",
  ].filter(Boolean).join(" ");
  const body = (n: MapNode, max: number) => {
    if (n.kind === "fold") return <span class="t">{plural(n.hidden!.length, "message")}</span>;
    if (n.kind === "open") return <><span class="who"><Icon name="branch" size={12} />New direction</span><span class="t muted">{conv.branches?.find((b) => b.id === n.direction)?.draft ? `Draft: ${shortWords(conv.branches.find((b) => b.id === n.direction)!.draft!, 60)}` : "Nothing said yet"}</span></>;
    const i = infoOf(n.node!);
    return (
      <>
        <span class="who">
          <Icon name={i.you ? "user" : "agent"} size={12} />{i.who}
          {i.state && <span class={`st ${i.state.tone}`}>{i.state.word}</span>}
          {i.files > 0 && <span class="f" title={`Changed ${plural(i.files, "file")}`}><Icon name="file" size={10} />{i.files}</span>}
        </span>
        <span class="t">{shortWords(i.text, max)}</span>
      </>
    );
  };
  const cards = look === "map" ? inSight(map, v, w, h) : [];
  if (at && look === "map" && !cards.includes(at)) cards.push(at);
  const [offPath, onPathD] = useMemo(() => {
    let off = "", on = "";
    for (const n of map.nodes) if (n.parent) { if (n.onPath) on += edgePath(n.parent, n); else off += edgePath(n.parent, n); }
    return [off, on];
  }, [map]);
  const peeked = peek !== undefined ? map.byId.get(peek) : undefined;
  // The dots keep their distance as the map gets small.
  let dots = 24 * v.k;
  while (dots < 16) dots *= 2;
  const wide = map.width * v.k > w * 1.15 || map.height * v.k > h * 1.15;
  const treeProps = {
    role: "tree", tabIndex: 0, "aria-label": `${MAP_LABEL}. Arrow keys move, Enter goes there, T tries another direction, M opens the menu`,
    "aria-activedescendant": at ? domId(at) : undefined, onKeyDown: onKey,
  } as const;
  const itemProps = (n: MapNode) => {
    const kin = n.parent ? n.parent.children : map.nodes.filter((x) => !x.parent);
    return {
      id: domId(n), role: "treeitem", "aria-level": n.row + 1, "aria-setsize": kin.length, "aria-posinset": kin.indexOf(n) + 1,
      "aria-selected": n === at, "aria-label": nameFor(n), ...(n === map.here ? { "aria-current": "true" as const } : {}),
      ...(n.kind === "fold" ? { "aria-expanded": false } : {}),
      onContextMenu: (e: MouseEvent) => { e.preventDefault(); openMenu(n, e.clientX, e.clientY); },
    } as const;
  };
  const moreButton = (n: MapNode) => n.kind !== "fold" && (
    <button type="button" class="cm-more" aria-label="More for this message" aria-haspopup="menu" title="More" tabIndex={-1} onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); openMenu(n, r.left, r.bottom + 2); }}><Icon name="more" size={14} /></button>
  );
  const messages = nodesOf.length;
  return (
    <section ref={box} class="cm" role="dialog" aria-modal="true" aria-label={MAP_LABEL} data-mini-region="chat-map" data-mini-region-label={MAP_LABEL}>
      <header class="cm-head">
        <div class="cm-title"><h2>{MAP_LABEL}</h2><span class="muted">{plural(messages, "message")} · {plural(tree.directions.length, "direction")}</span></div>
        <div class="cm-find">
          <SearchField label="Find in this chat" value={q} onInput={setQ} onEnter={() => toHit(hit + 1)} />
          {want && <span class="muted cm-count" role="status">{hits.length ? `${Math.min(hit + 1, hits.length)} of ${hits.length}` : "Nothing found"}</span>}
          {want && hits.length > 1 && <><IconButton icon="up" size={14} label="Previous find" onClick={() => toHit(hit - 1)} /><IconButton icon="down" size={14} label="Next find" onClick={() => toHit(hit + 1)} /></>}
        </div>
        <Segmented label="Show as" value={look} onChange={setLook} items={[{ value: "map", label: "Map" }, { value: "list", label: "List" }]} />
        <IconButton icon="x" label="Close the map" onClick={onClose} />
      </header>
      {said && <div class="cm-said" role="alert"><Icon name="info" size={14} /><span>{said}</span><Button size="sm" kind="ghost" onClick={() => setSaid("")}>OK</Button></div>}
      {!map.nodes.length ? (
        <div class="cm-none"><Icon name="branch" size={24} color="var(--muted)" /><p>Nothing to map yet.</p><p class="muted">Send a message, and the chat draws itself here.</p></div>
      ) : look === "list" ? (
        <div class="cm-tree cm-list" {...treeProps}>
          {map.nodes.map((n) => {
            const tag = tagOf(n);
            return (
              // biome-ignore lint/a11y/noStaticElementInteractions: a tree item; the tree has the focus and the keys (aria-activedescendant).
              // biome-ignore lint/a11y/useKeyWithClickEvents: a tree item; the tree has the focus and the keys (aria-activedescendant).
              <div key={n.id} class={`cm-row ${cardClass(n)}`} style={{ "--in": Math.min(n.col, 8) }} {...itemProps(n)} onClick={() => void go(n)}>
                <span class="cm-body">{body(n, 160)}</span>
                {tag && <span class="cm-tag" title={tag}>{tag}</span>}
                {n === map.here && <span class="cm-here">You are here</span>}
                {moreButton(n)}
              </div>
            );
          })}
        </div>
      ) : (
        <div ref={plane} class={`cm-tree cm-plane${v.k < 0.25 ? " far farther" : v.k < 0.5 ? " far" : ""}`} {...treeProps}
          style={{ "--k": v.k, backgroundPosition: `${v.x}px ${v.y}px`, backgroundSize: `${dots}px ${dots}px` }}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <div class={`cm-world${glide ? " glide" : ""}`} role="presentation" style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.k})`, width: map.width, height: map.height }}>
            <svg class="cm-lines" width={map.width} height={map.height} aria-hidden="true"><path class="off" d={offPath} /><path class="on" d={onPathD} /></svg>
            {cards.map((n) => {
              const tag = tagOf(n);
              return (
                // biome-ignore lint/a11y/noStaticElementInteractions: a tree item; the tree has the focus and the keys (aria-activedescendant).
                // biome-ignore lint/a11y/useKeyWithClickEvents: a tree item; the tree has the focus and the keys (aria-activedescendant).
                <div key={n.id} class={`cm-card ${cardClass(n)}`} style={n.kind === "fold" ? { left: xOf(n) + FOLD_IN.x, top: yOf(n) + FOLD_IN.y, width: CARD_W - 2 * FOLD_IN.x, height: CARD_H - 2 * FOLD_IN.y } : { left: xOf(n), top: yOf(n), width: CARD_W, height: CARD_H }} {...itemProps(n)}
                  onPointerEnter={(e) => { if (e.pointerType === "mouse") hover(n); }} onPointerLeave={() => hover(undefined)}
                  onClick={() => { if (drag.current?.moved) { drag.current = undefined; return; } void go(n); }}>
                  {tag && <span class="cm-tag" title={tag}>{tag}</span>}
                  {body(n, 88)}
                  {n === map.here && <span class="cm-here">You are here</span>}
                  {moreButton(n)}
                </div>
              );
            })}
          </div>
          {peeked?.node && (infoOf(peeked.node).text.length > 60 || infoOf(peeked.node).files > 0 || v.k < 0.6) && <Peek n={peeked} info={infoOf(peeked.node)} v={v} w={w} h={h} />}
          {wide && <Mini map={map.nodes} width={map.width} height={map.height} v={v} w={w} h={h} here={map.here} onMove={(next) => { setGlide(false); setView(next); }} />}
        </div>
      )}
      <footer class="cm-foot">
        {map.folds > 0 && <Button size="sm" kind="ghost" onClick={() => { setOpenAll(!openAll); setOpened(new Set()); }}>{openAll ? "Fold long stretches" : "Show every message"}</Button>}
        <span class="cm-hint muted">Press a card to go there</span>
        <span style={{ flex: 1 }} />
        <Button size="sm" kind="ghost" disabled={!map.here} onClick={() => { if (map.here) pick(map.here, true); }}>Where I am</Button>
        {look === "map" && map.nodes.length > 0 && (
          <span class="cm-zoom" role="group" aria-label="Zoom">
            <IconButton icon="minus" size={14} label="Zoom out" onClick={() => zoom(0.8)} />
            <span class="muted num">{Math.round(v.k * 100)}%</span>
            <IconButton icon="plus" size={14} label="Zoom in" onClick={() => zoom(1.25)} />
            <IconButton icon="fit" size={14} label="Show the whole map" onClick={() => move(fitView(map, w, h))} />
          </span>
        )}
      </footer>
      {menu && (
        <DirectionMenu c={c} conv={conv} at={menu} busy={running ? BRANCH_REASONS.busy : undefined} onClose={() => { setMenu(null); box.current?.querySelector<HTMLElement>(".cm-tree")?.focus({ preventScroll: true }); }}
          onCompare={onCompare && menu.direction !== tree.activeId ? () => compare(menu.node) : undefined}>
          <MenuItem icon="right" onClick={() => { const n = menu.node; setMenu(null); void go(n); }}>Go there</MenuItem>
          {menu.node.node && canTryIn(conv) && <MenuItem icon="branch" disabled={!!whyNot(menu.node)} sub={whyNot(menu.node) ?? (menu.node.node.item.kind === "user" ? "Change this message and send it again" : "Go on from this answer differently")} onClick={() => { const n = menu.node; setMenu(null); void tryAt(n); }}>{TRY_LABEL}</MenuItem>}
        </DirectionMenu>
      )}
    </section>
  );
}

/** More of a card's words beside it, for the pointer: the cards themselves say the same to a screen reader. */
function Peek({ n, info, v, w, h }: { n: MapNode; info: Info; v: View; w: number; h: number }) {
  const width = Math.min(320, w - 24);
  const right = (xOf(n) + CARD_W) * v.k + v.x + 10, left = xOf(n) * v.k + v.x - width - 10;
  const x = right + width < w ? right : left > 8 ? left : Math.max(8, w - width - 8);
  const y = Math.max(8, Math.min(h - 180, yOf(n) * v.k + v.y));
  return (
    <div class="cm-peek" aria-hidden="true" style={{ left: x, top: y, width }}>
      <span class="who">{info.who}<span class="muted">{ago(info.at)}</span></span>
      <p>{shortWords(info.text, 360)}</p>
      {info.files > 0 && <span class="muted f"><Icon name="file" size={12} />Changed {plural(info.files, "file")}</span>}
    </div>
  );
}

/** The whole map in the corner, with the part in view framed; press or drag in it to go there. */
function Mini({ map, width, height, v, w, h, here, onMove }: { map: readonly MapNode[]; width: number; height: number; v: View; w: number; h: number; here?: MapNode | undefined; onMove: (v: View) => void }) {
  const k = Math.min(132 / width, 108 / height);
  const to = (e: PointerEvent) => {
    const r = (e.currentTarget as Element).getBoundingClientRect();
    onMove({ ...v, x: w / 2 - ((e.clientX - r.left) / k) * v.k, y: h / 2 - ((e.clientY - r.top) / k) * v.k });
  };
  const [off, on] = useMemo(() => {
    let a = "", b = "";
    for (const n of map) { const d = `M${xOf(n)} ${yOf(n)}h${CARD_W}v${CARD_H}h${-CARD_W}z`; if (n.onPath) b += d; else a += d; }
    return [a, b];
  }, [map]);
  return (
    <svg class="cm-mini" aria-hidden="true" width={Math.max(24, width * k)} height={Math.max(24, height * k)} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMinYMin meet"
      onPointerDown={(e) => { e.stopPropagation(); e.currentTarget.setPointerCapture?.(e.pointerId); to(e); }} onPointerMove={(e) => { if (e.buttons) { e.stopPropagation(); to(e); } }} onClick={(e) => e.stopPropagation()}>
      <path class="off" d={off} /><path class="on" d={on} />
      {here && <rect class="here" x={xOf(here)} y={yOf(here)} width={CARD_W} height={CARD_H} />}
      <rect class="frame" x={-v.x / v.k} y={-v.y / v.k} width={w / v.k} height={h / v.k} vector-effect="non-scaling-stroke" />
    </svg>
  );
}
