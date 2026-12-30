// Comment pins (Labs) on a session's board: the pins themselves, the "Comment" pill, a pin's thread and the list of
// every thread. The model is in pins.ts; this file only draws it and writes to the session's pins room.
//
// The layer lies over the lanes and takes no presses except on its pins, so the board works as before under it. A pin on
// a card is placed from the card as it is drawn, so it follows the card when it moves lane, and a pin on a spot keeps its
// place in its lane. Pins closer than a fingertip gather into one round bubble that fans them out when pressed.
import type { JSX, RefObject } from "preact";
import { createPortal } from "preact/compat";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { ErrorNote, Icon, IconButton, motionLevel, peerInitials, Popover, type CollabPeerLike } from "@mini/kit";
import { mini } from "@mini/sdk";
import {
  clusterPoints, fanOut, insertMention, mentionAt, mentionsIn, newNoteId, newPinId, openText, PIN_LIMITS, pinHue, pinsLab, pinsRoomOf,
  readSeen, shortTime, splitMentions, suggestPeople, threadIds, threadLabel, threadsOf, validPin, writeSeen,
  type Pin, type PinAnchor, type PinItem, type PinNote, type PinPerson, type Thread,
} from "./pins";
import { focusLost } from "./keepFocus";
import { explain, useRoom } from "./rooms";
import "./pins.css";

/** The C key: comment on the card that has the keyboard, or start placing a pin anywhere. */
export const PIN_KEY = "c";
/** Pins nearer each other than this (px) gather into one bubble. */
const GATHER = 26;
/** How long a pin that just arrived, a nudge and a resolve's burst play (ms), so the class can go once they have. */
const ARRIVE_MS = 900;
const BURST_MS = 700;

/** Creative's `labsPins` setting, followed live. */
export function usePinsLab(): boolean {
  const [on, setOn] = useState(() => { try { return pinsLab(mini.settings as Record<string, unknown>); } catch { return false; } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(pinsLab(s as Record<string, unknown>))); } catch { return undefined; } }, []);
  return on;
}

export interface SessionPinsProps {
  session: string;
  /** The board: the element that holds the lanes. Pins are drawn over it. */
  lanesRef: RefObject<HTMLElement>;
  me: PinPerson;
  /** Everyone here, for their colours and to mention them. */
  peers: readonly CollabPeerLike[];
  readonly?: boolean;
  /** The comment the session was opened for (landing.ts): its thread is open once the comments have loaded. */
  open?: string;
}

/** Comment pins on a session's board, when the lab is on. */
export function SessionPins(props: SessionPinsProps) {
  return usePinsLab() ? <PinsOn {...props} /> : null;
}

type Site = { key: string; threads: Thread[]; on: PinAnchor; draft?: boolean };
type Placed = { x: number; y: number; edge?: "up" | "down"; scrollTo?: HTMLElement };
type Draft = { on: PinAnchor; key: number };

const anchorKey = (on: PinAnchor): string => ("card" in on ? `c:${on.card}` : `s:${on.area}:${on.x.toFixed(3)}:${Math.round(on.y)}`);
const isTyping = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const liveOf = (p: CollabPeerLike): Record<string, unknown> | undefined => (p as { live?: Record<string, unknown> | null }).live ?? undefined;

function PinsOn({ session, lanesRef, me: sessionMe, peers, readonly = false, open: opened }: SessionPinsProps) {
  const { room, error: openError } = useRoom<PinItem>(pinsRoomOf(session), validPin);
  const [entries, setEntries] = useState<{ id: string; value: unknown }[]>([]);
  const [pinPeers, setPinPeers] = useState<CollabPeerLike[]>([]);
  useEffect(() => {
    if (!room) { setEntries([]); setPinPeers([]); return; }
    const read = () => setEntries(room.entries().map((e) => ({ id: e.id, value: e.value })));
    const who = () => setPinPeers(room.presence() as unknown as CollabPeerLike[]);
    read(); who();
    const offs = [room.subscribe("change", read), room.subscribe("presence", who)];
    return () => { for (const off of offs) off(); };
  }, [room]);
  const me: PinPerson = room?.scope.self ?? sessionMe;
  const canWrite = !readonly && !!room && !room.readOnly;

  const [seen, setSeen] = useState(() => readSeen(session));
  useEffect(() => setSeen(readSeen(session)), [session]);
  const threads = useMemo(() => threadsOf(entries, me.id, seen), [entries, me.id, seen]);
  const open = useMemo(() => threads.filter((t) => !t.done), [threads]);
  const byId = useMemo(() => new Map(threads.map((t) => [t.id, t])), [threads]);

  const hues = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of [...peers, ...pinPeers]) if (p.id && !m.has(p.id)) m.set(p.id, p.hue);
    return m;
  }, [peers, pinPeers]);
  const hueOf = useCallback((p: PinPerson) => pinHue(p, hues), [hues]);
  const people = useMemo(() => {
    const m = new Map<string, PinPerson>();
    for (const p of peers) if (p.id && p.name) m.set(p.id, { id: p.id, name: p.name });
    for (const t of threads) for (const p of t.people) if (!m.has(p.id)) m.set(p.id, p);
    return [...m.values()];
  }, [peers, threads]);

  const [placing, setPlacing] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [openId, setOpenId] = useState<string | null>(opened ?? null);
  const [fanned, setFanned] = useState<string | null>(null);
  const [listAt, setListAt] = useState<{ x: number; y: number } | null>(null);
  const [said, setSaid] = useState("");
  const [arrived, setArrived] = useState<ReadonlySet<string>>(new Set());
  const [nudged, setNudged] = useState<ReadonlySet<string>>(new Set());
  const [bursts, setBursts] = useState<{ key: number; x: number; y: number; hue: number }[]>([]);
  const ghost = useRef<HTMLSpanElement>(null);
  // Placing started from the keyboard: the cards are what can be chosen, so the keyboard goes to one of them.
  const [byKeys, setByKeys] = useState(false);
  /** Where a comment sat that is being resolved or deleted: its pin goes with it, so the keyboard goes there instead. */
  const leaving = useRef<PinAnchor | null>(null);
  const dock = useRef<HTMLDivElement>(null);

  // ---------------------------------------------------------------- what other people just did
  const known = useRef<{ pins: Set<string>; msgs: Set<string> } | null>(null);
  useEffect(() => {
    const pins = new Set(threads.map((t) => t.id));
    const msgs = new Set(threads.flatMap((t) => t.messages.map((m) => m.id)));
    const was = known.current;
    known.current = { pins, msgs };
    // The first read of the room is what was already there: it arrives quietly.
    if (!was) return;
    const came = new Set<string>(), poked = new Set<string>();
    for (const t of threads) {
      if (!was.pins.has(t.id)) { if (t.by.id !== me.id) came.add(t.id); continue; }
      for (const m of t.messages) {
        if (was.msgs.has(m.id) || m.by.id === me.id) continue;
        poked.add(t.id);
        if (m.to.some((p) => p.id === me.id)) {
          const text = `${m.by.name} mentioned you in a comment`;
          setSaid(text);
          try { mini.ui.toast(text); } catch { /* not hosted */ }
        }
      }
    }
    for (const t of threads) {
      if (came.has(t.id) && t.messages[0]?.to.some((p) => p.id === me.id)) {
        const text = `${t.by.name} mentioned you in a comment`;
        setSaid(text);
        try { mini.ui.toast(text); } catch { /* not hosted */ }
      } else if (came.has(t.id)) setSaid(`${t.by.name} left a comment`);
    }
    if (came.size) setArrived((s) => new Set([...s, ...came]));
    if (poked.size) setNudged((s) => new Set([...s, ...poked]));
    if (came.size || poked.size) {
      const done = setTimeout(() => {
        setArrived((s) => new Set([...s].filter((x) => !came.has(x))));
        setNudged((s) => new Set([...s].filter((x) => !poked.has(x))));
      }, ARRIVE_MS);
      return () => clearTimeout(done);
    }
    return undefined;
  }, [threads, me.id]);

  // Reading an open thread marks it read, as new replies come in too.
  const openThread = openId ? byId.get(openId) : undefined;
  useEffect(() => {
    if (!openThread) return;
    const last = openThread.messages[openThread.messages.length - 1]?.at ?? openThread.at;
    if ((seen[openThread.id] ?? 0) < last) setSeen(writeSeen(session, openThread.id, last));
  }, [openThread, seen, session]);
  // A thread that is taken away while open closes.
  useEffect(() => { if (openId && entries.length && !byId.has(openId)) setOpenId(null); }, [openId, byId, entries.length]);

  // ---------------------------------------------------------------- where each pin goes
  const sites = useMemo((): Site[] => {
    const out = new Map<string, Site>();
    for (const t of open) {
      const key = anchorKey(t.on);
      const s = out.get(key);
      if (s) s.threads.push(t);
      else out.set(key, { key, threads: [t], on: t.on });
    }
    // An opened resolved thread still shows its pin while it is read.
    if (openThread?.done) out.set(`r:${openThread.id}`, { key: `r:${openThread.id}`, threads: [openThread], on: openThread.on });
    if (draft) out.set("draft", { key: "draft", threads: [], on: draft.on, draft: true });
    return [...out.values()];
  }, [open, draft, openThread]);
  const placed = usePlaces(lanesRef, sites);

  const clusters = useMemo(() => {
    const pts = sites.flatMap((s) => { const p = placed.get(s.key); return p && !p.edge ? [{ id: s.key, x: p.x, y: p.y }] : []; });
    return clusterPoints(pts, GATHER);
  }, [sites, placed]);
  // Pins a lane has scrolled out of sight gather at its edge, one marker per lane and side.
  const edges = useMemo(() => {
    const m = new Map<string, { x: number; y: number; edge: "up" | "down"; keys: string[]; to: HTMLElement | undefined }>();
    for (const s of sites) {
      const p = placed.get(s.key);
      if (!p?.edge) continue;
      const k = `${p.edge}:${Math.round(p.x / 40)}:${Math.round(p.y)}`;
      const e = m.get(k);
      if (e) e.keys.push(s.key);
      else m.set(k, { x: p.x, y: p.y, edge: p.edge, keys: [s.key], to: p.scrollTo });
    }
    return [...m.values()];
  }, [sites, placed]);
  const siteByKey = useMemo(() => new Map(sites.map((s) => [s.key, s])), [sites]);

  // ---------------------------------------------------------------- placing a pin
  const startDraft = useCallback((on: PinAnchor) => {
    setPlacing(false);
    setFanned(null);
    setOpenId(null);
    setDraft({ on, key: Date.now() });
  }, []);
  useEffect(() => {
    const lanes = lanesRef.current;
    if (!lanes) return;
    lanes.classList.toggle("pinning", placing);
    if (!placing) return () => lanes.classList.remove("pinning");
    const where = (e: MouseEvent): PinAnchor | null => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target || target.closest(".pins-layer, .pin-dock")) return null;
      const card = target.closest<HTMLElement>(".card[data-card]");
      if (card?.dataset.card) return { card: card.dataset.card };
      const lane = target.closest<HTMLElement>("section.lane[data-lane]");
      if (!lane?.dataset.lane) return null;
      const r = lane.getBoundingClientRect();
      const fx = r.width > 0 ? (e.clientX - r.left) / r.width : 0;
      return { area: lane.dataset.lane, x: Math.min(1, Math.max(0, Math.round(fx * 1000) / 1000)), y: Math.min(PIN_LIMITS.maxY, Math.max(0, Math.round((e.clientY - r.top) / zoomOf(lane, r)))) };
    };
    const stop = (e: Event) => { if (!(e.target instanceof Element && e.target.closest(".pins-layer, .pin-dock"))) { e.preventDefault(); e.stopPropagation(); } };
    const click = (e: MouseEvent) => {
      const at = where(e);
      stop(e);
      if (at) startDraft(at);
    };
    const move = (e: PointerEvent) => {
      const g = ghost.current;
      const box = lanes.getBoundingClientRect();
      if (g) g.style.transform = `translate(${e.clientX - box.left}px, ${e.clientY - box.top}px)`;
      for (const el of lanes.querySelectorAll(".card.pin-target")) el.classList.remove("pin-target");
      (e.target instanceof Element ? e.target.closest(".card[data-card]") : null)?.classList.add("pin-target");
    };
    lanes.addEventListener("pointerdown", stop, true);
    lanes.addEventListener("click", click, true);
    lanes.addEventListener("pointermove", move);
    return () => {
      lanes.removeEventListener("pointerdown", stop, true);
      lanes.removeEventListener("click", click, true);
      lanes.removeEventListener("pointermove", move);
      lanes.classList.remove("pinning");
      for (const el of lanes.querySelectorAll(".card.pin-target")) el.classList.remove("pin-target");
    };
  }, [placing, lanesRef, startDraft]);

  const wasPlacing = useRef(false);
  useEffect(() => {
    if (wasPlacing.current === placing) return;
    wasPlacing.current = placing;
    if (!byKeys || !focusLost()) return;
    if (!placing) { if (!draft) dock.current?.querySelector<HTMLElement>(".pin-dock-add")?.focus(); return; }
    const lanes = lanesRef.current;
    (lanes?.querySelector<HTMLElement>('section.lane:not([hidden]) .card[data-card][tabindex="0"]') ?? dock.current?.querySelector<HTMLElement>("button"))?.focus();
  }, [placing, byKeys, draft, lanesRef]);
  useEffect(() => {
    const on = leaving.current;
    if (openId || !on) return;
    leaving.current = null;
    if (!focusLost()) return;
    const card = "card" in on ? lanesRef.current?.querySelector<HTMLElement>(`.card[data-card="${CSS.escape(on.card)}"]`) : null;
    (card && !card.closest("[hidden]") ? card : dock.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
  }, [openId, lanesRef]);

  // C comments on the card that has the keyboard, or starts placing; Enter or Space then picks the card, Escape stops placing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (e.key === "Escape" && placing) { e.preventDefault(); setPlacing(false); return; }
      if (placing && (e.key === "Enter" || e.key === " ") && !e.repeat && e.target instanceof HTMLElement && e.target.matches(".card[data-card]") && lanesRef.current?.contains(e.target)) {
        e.preventDefault();
        startDraft({ card: e.target.dataset.card ?? "" });
        return;
      }
      if (!canWrite || e.key.toLowerCase() !== PIN_KEY || e.metaKey || e.ctrlKey || e.altKey || e.repeat || isTyping(e.target)) return;
      const card = e.target instanceof Element ? e.target.closest<HTMLElement>(".card[data-card]") : null;
      if (card?.dataset.card && lanesRef.current?.contains(card)) { e.preventDefault(); startDraft({ card: card.dataset.card }); return; }
      if (e.target instanceof Element && e.target.closest("[role=dialog], [role=menu]")) return;
      e.preventDefault();
      setByKeys(true);
      setPlacing((p) => !p);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [canWrite, placing, lanesRef, startDraft]);

  // ---------------------------------------------------------------- writing
  const setWriting = useCallback((what: string | null) => {
    try { room?.setPresence({ live: what ? { writing: what } : null }); } catch { /* presence is a courtesy */ }
  }, [room]);
  useEffect(() => () => setWriting(null), [setWriting]);

  const create = useCallback(async (text: string, to: PinPerson[]): Promise<string | null> => {
    if (!room || !draft) return "The comments are not ready yet.";
    const now = Date.now();
    const id = newPinId(now, Math.random());
    const value: Pin = { t: "pin", on: draft.on, text, by: me, at: now, ...(to.length ? { to } : {}) };
    try {
      await room.update(id, value);
      setDraft(null);
      setOpenId(id);
      setSeen(writeSeen(session, id, now));
      setSaid("Comment pinned");
      return null;
    } catch (e) { return explain(e); }
  }, [room, draft, me, session]);

  const reply = useCallback(async (t: Thread, text: string, to: PinPerson[]): Promise<string | null> => {
    if (!room) return "The comments are not ready yet.";
    const now = Date.now();
    const value: PinNote = { t: "note", pin: t.id, text, by: me, at: now, ...(to.length ? { to } : {}) };
    try {
      await room.update(newNoteId(t.id, now, Math.random()), value);
      setSeen(writeSeen(session, t.id, now));
      return null;
    } catch (e) { return explain(e); }
  }, [room, me, session]);

  const resolve = useCallback(async (t: Thread, done: boolean): Promise<string | null> => {
    const current = room?.get(t.id)?.value;
    if (!room || !current || current.t !== "pin") return "This comment is not here any more.";
    const next: Pin = { ...current, done: done ? { by: me, at: Date.now() } : null };
    try {
      await room.update(t.id, next, { base: current });
      if (done) {
        const p = placed.get(anchorKey(t.on));
        if (p && !p.edge) {
          const key = Date.now();
          setBursts((b) => [...b, { key, x: p.x, y: p.y, hue: hueOf(t.by) }]);
          setTimeout(() => setBursts((b) => b.filter((x) => x.key !== key)), BURST_MS);
        }
        leaving.current = t.on;
        setOpenId(null);
        setSaid(t.by.id === me.id ? "Comment resolved" : `${t.by.name}'s comment resolved`);
      } else setSaid("Comment opened again");
      return null;
    } catch (e) { return explain(e); }
  }, [room, me, placed, hueOf]);

  const remove = useCallback(async (t: Thread): Promise<string | null> => {
    if (!room) return "The comments are not ready yet.";
    try {
      await room.batch(threadIds(t).map((id) => ({ op: "del" as const, id })));
      leaving.current = t.on;
      setOpenId(null);
      setSaid("Comment deleted");
      return null;
    } catch (e) { return explain(e); }
  }, [room]);

  // ---------------------------------------------------------------- drawing
  const writingIn = useCallback((key: string): CollabPeerLike[] =>
    pinPeers.filter((p) => p.id !== me.id && liveOf(p)?.writing === key), [pinPeers, me.id]);

  const pinAt = (s: Site, at: { x: number; y: number }, extra?: { i: number; dx: number; dy: number }): JSX.Element => {
    const t = s.threads[0];
    const lead = s.draft || !t ? me : t.by;
    const unread = s.threads.reduce((n, x) => n + x.unread, 0);
    const forMe = s.threads.some((x) => x.forMe);
    const replies = s.threads.reduce((n, x) => n + x.messages.length, 0) - s.threads.length;
    const someone = s.threads.some((x) => writingIn(x.id).length > 0);
    const isOpen = !!openId && s.threads.some((x) => x.id === openId);
    const label = s.draft ? "Your new comment" : s.threads.length > 1 ? `${s.threads.length} comments on this card${unread ? `, ${unread} new` : ""}` : t ? threadLabel(t, me.id) : "Comment";
    const style = { left: `${at.x}px`, top: `${at.y}px`, ...(extra ? { "--dx": `${extra.dx}px`, "--dy": `${extra.dy}px`, "--i": extra.i } : {}) } as JSX.CSSProperties;
    return (
      <button key={s.key} type="button" class={`pin${s.draft ? " draft" : ""}${t?.done ? " done" : ""}${isOpen ? " open" : ""}${extra ? " fanned" : ""}${s.threads.some((x) => arrived.has(x.id)) ? " arrived" : ""}${s.threads.some((x) => nudged.has(x.id)) ? " nudged" : ""}${forMe ? " for-me" : ""}`}
        data-peer-hue={hueOf(lead)} style={style} aria-label={label} aria-expanded={isOpen} aria-haspopup="dialog" data-pin={s.key}
        onClick={(e) => {
          e.stopPropagation();
          if (s.draft || !t) return;
          setFanned(null);
          // A card with several threads opens its newest; the list beside the thread names the others.
          setOpenId(isOpen ? null : t.id);
        }}>
        <span class="pin-face">{s.threads.length > 1 ? s.threads.length : peerInitials(lead.name)}</span>
        {(unread > 0 || forMe) && <span class="pin-dot" aria-hidden="true" />}
        {replies > 0 && s.threads.length === 1 && <span class="pin-count" aria-hidden="true">{replies}</span>}
        {someone && <span class="pin-typing" aria-hidden="true"><i /><i /><i /></span>}
      </button>
    );
  };

  const layer = lanesRef.current;
  const openSite = openThread ? sites.find((s) => s.threads.some((x) => x.id === openThread.id)) : undefined;
  const pinEl = (key: string | undefined) => (key && layer ? layer.querySelector<HTMLElement>(`.pins-layer [data-pin="${CSS.escape(key)}"]`) : null);
  const draftEl = draft ? pinEl("draft") : null;
  const openEl = openSite ? pinEl(openSite.key) : null;
  const beside = (el: HTMLElement | null): { x: number; y: number } | null => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.right + 10, y: Math.max(8, r.top - 12) };
  };

  return (
    <>
      <div class={`pins-layer${placing ? " placing" : ""}`}>
        {clusters.map((c) => {
          if (c.ids.length === 1) { const s = siteByKey.get(c.ids[0] ?? ""); return s ? pinAt(s, c) : null; }
          const ck = c.ids.join("|");
          const all = c.ids.map((k) => siteByKey.get(k)).filter((s): s is Site => !!s);
          const holdsOpen = all.some((s) => s.draft || s.threads.some((x) => x.id === openId));
          if (fanned === ck || holdsOpen) {
            const spots = fanOut(all.length, Math.max(34, all.length * 7));
            return [
              <span key={`${ck}-hub`} class="pin-hub" style={{ left: `${c.x}px`, top: `${c.y}px` } as JSX.CSSProperties} aria-hidden="true" />,
              ...all.map((s, i) => pinAt(s, c, { i, ...(spots[i] ?? { dx: 0, dy: 0 }) })),
            ];
          }
          const n = all.reduce((k, s) => k + s.threads.length, 0);
          const unread = all.some((s) => s.threads.some((x) => x.unread > 0 || x.forMe));
          const lead = all.flatMap((s) => s.threads).sort((a, b) => b.last - a.last)[0];
          return (
            <button key={ck} type="button" class={`pin-bubble${unread ? " fresh" : ""}${all.some((s) => s.threads.some((x) => arrived.has(x.id))) ? " arrived" : ""}`}
              data-peer-hue={lead ? hueOf(lead.by) : undefined} style={{ left: `${c.x}px`, top: `${c.y}px` } as JSX.CSSProperties}
              aria-label={`${n} comments close together. Show them`} onClick={(e) => { e.stopPropagation(); setFanned(ck); }}>
              <span class="pin-faces" aria-hidden="true">{all.slice(0, 3).map((s) => <i key={s.key} data-peer-hue={hueOf(s.threads[0]?.by ?? me)} />)}</span>
              <b>{n}</b>
            </button>
          );
        })}
        {edges.map((e) => {
          const n = e.keys.reduce((k, key) => k + (siteByKey.get(key)?.threads.length ?? 0), 0);
          return (
            <button key={`${e.edge}${e.x}`} type="button" class={`pin-edge ${e.edge}`} style={{ left: `${e.x}px`, top: `${e.y}px` } as JSX.CSSProperties}
              aria-label={`${n === 1 ? "1 comment" : `${n} comments`} ${e.edge === "up" ? "above" : "below"}. Scroll to ${n === 1 ? "it" : "them"}`}
              onClick={(ev) => { ev.stopPropagation(); e.to?.scrollIntoView({ block: "center", behavior: motionLevel() === "full" ? "smooth" : "auto" }); }}>
              <Icon name={e.edge === "up" ? "up" : "down"} size={12} />{n}
            </button>
          );
        })}
        {bursts.map((b) => (
          <span key={b.key} class="pin-burst" data-peer-hue={b.hue} style={{ left: `${b.x}px`, top: `${b.y}px` } as JSX.CSSProperties} aria-hidden="true">
            {Array.from({ length: 10 }, (_, i) => <i key={i} class="pin-bit" style={{ "--a": `${i * 36}deg`, "--k": (i % 3) + 1 } as JSX.CSSProperties} />)}
          </span>
        ))}
        {placing && <span ref={ghost} class="pin-ghost" data-peer-hue={hueOf(me)} aria-hidden="true"><span class="pin-ghost-face">{peerInitials(me.name)}</span></span>}
      </div>

      {room && (open.length > 0 || canWrite) && outOfZoom(layer, (
        <div ref={dock} class={`pin-dock${placing ? " placing" : ""}`} role="toolbar" aria-label="Comments">
          {placing ? (
            <>
              <span class="pin-dock-hint" role="status">{byKeys ? "Choose a card, then press Enter" : "Choose a card or a spot"}</span>
              <IconButton icon="x" label="Stop placing a comment" onClick={() => setPlacing(false)} />
            </>
          ) : (
            <>
              {canWrite && (
                <button type="button" class="pin-dock-add" aria-keyshortcuts="C" title="Comment (C)" onClick={(e) => { setDraft(null); setOpenId(null); setByKeys(e.detail === 0); setPlacing(true); }}>
                  <span class="pin-glyph" data-peer-hue={hueOf(me)} aria-hidden="true" />Comment
                </button>
              )}
              {threads.length > 0 && (
                <button type="button" class={`pin-dock-list${open.some((t) => t.unread > 0 || t.forMe) ? " fresh" : ""}`} aria-haspopup="dialog" aria-expanded={!!listAt}
                  aria-label={`${openText(open.length)}. Show all comments`}
                  onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setListAt(listAt ? null : { x: r.right - 300, y: r.top - 8 }); }}>
                  {open.length}
                </button>
              )}
            </>
          )}
        </div>
      ))}

      {draft && (
        <Popover key={draft.key} x={beside(draftEl)?.x ?? 80} y={beside(draftEl)?.y ?? 80} width={300} role="dialog" label="New comment"
          onClose={() => { setDraft(null); setWriting(null); }}>
          <div class="pin-thread">
            <p class="pin-on muted">{onText(draft.on, layer)}</p>
            <Composer people={people} me={me} first placeholder="Write a comment. Type @ to mention someone." stopped={canWrite ? null : ONLY_VIEW}
              onWriting={(w) => setWriting(w ? "new" : null)} onSend={create} onCancel={() => setDraft(null)} />
          </div>
        </Popover>
      )}

      {openThread && !draft && (
        <Popover key={openThread.id} x={beside(openEl)?.x ?? 80} y={beside(openEl)?.y ?? 80} width={320} role="dialog" label={threadLabel(openThread, me.id)}
          onClose={() => { setOpenId(null); setWriting(null); }}>
          <ThreadView t={openThread} me={me} people={people} hueOf={hueOf} canWrite={canWrite} layer={layer}
            others={openSite && openSite.threads.length > 1 ? openSite.threads.filter((x) => x.id !== openThread.id) : []}
            writers={writingIn(openThread.id)} onPick={setOpenId}
            onWriting={(w) => setWriting(w ? openThread.id : null)}
            onReply={(text, to) => reply(openThread, text, to)} onResolve={(done) => resolve(openThread, done)} onRemove={() => remove(openThread)} />
        </Popover>
      )}

      {listAt && (
        <Popover x={listAt.x} y={listAt.y} up width={300} role="dialog" label="Comments" onClose={() => setListAt(null)}>
          <ThreadList threads={threads} me={me} hueOf={hueOf} layer={layer}
            onPick={(id) => {
              setListAt(null);
              const t = byId.get(id);
              const on = t?.on;
              const el = !on ? null : "card" in on ? layer?.querySelector<HTMLElement>(`[data-card="${CSS.escape(on.card)}"]`) : layer?.querySelector<HTMLElement>(`section.lane[data-lane="${CSS.escape(on.area)}"]`);
              el?.scrollIntoView({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
              setTimeout(() => setOpenId(id), 60);
            }} />
        </Popover>
      )}
      {openError && <p class="pin-error" role="alert">{`Comments could not open. ${openError}`}</p>}
      <span class="sr-only" role="status" aria-live="polite">{said}</span>
    </>
  );
}

/** The Comment pill stands in the pane's corner. On a board that zooms (Labs) a fixed place would be one on the board, under the map and
 *  as small as the cards, so there it is drawn in the session itself. */
const outOfZoom = (lanes: HTMLElement | null, pill: JSX.Element) => {
  const app = lanes?.closest(".board-world") ? lanes.closest<HTMLElement>(".creative-app") : null;
  return app ? createPortal(pill, app) : pill;
};

/** How large a lane is drawn: 1, or the board's zoom (Zoom and board map, Labs). A pin's height in its lane is kept as at 100%. */
const zoomOf = (lane: HTMLElement, r: DOMRect): number => (lane.offsetHeight > 0 && r.height > 0 ? r.height / lane.offsetHeight : 1);

/** Where a pin is, in a few words: "On “Ship the smallest version”", "In Ideas". */
function onText(on: PinAnchor, lanes: HTMLElement | null): string {
  if ("card" in on) {
    const text = lanes?.querySelector(`[data-card="${CSS.escape(on.card)}"] .card-text`)?.textContent?.trim();
    return text ? `On “${text.length > 48 ? `${text.slice(0, 47)}…` : text}”` : "On a card that is no longer on the board";
  }
  const lane = lanes?.querySelector(`section.lane[data-lane="${CSS.escape(on.area)}"]`)?.getAttribute("aria-label");
  return lane ? `In ${lane}` : "On the board";
}

/**
 * Where each site's pin is drawn, in px from the board's top-left corner, measured from the cards and lanes as they are
 * drawn: again when the board changes size, scrolls, or its cards move.
 */
function usePlaces(lanesRef: RefObject<HTMLElement>, sites: readonly Site[]): ReadonlyMap<string, Placed> {
  const [placed, setPlaced] = useState<ReadonlyMap<string, Placed>>(new Map());
  const sitesRef = useRef(sites);
  sitesRef.current = sites;
  const measure = useCallback(() => {
    const lanes = lanesRef.current;
    if (!lanes) return;
    const box = lanes.getBoundingClientRect();
    const rtl = getComputedStyle(lanes).direction === "rtl";
    const next = new Map<string, Placed>();
    for (const s of sitesRef.current) {
      if ("card" in s.on) {
        const card = lanes.querySelector<HTMLElement>(`.card[data-card="${CSS.escape(s.on.card)}"]`);
        if (!card || card.closest("[hidden]")) continue;
        const r = card.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        const x = (rtl ? r.left + 6 : r.right - 6) - box.left, y = r.top + 6 - box.top;
        const list = card.closest("ul");
        const lr = list?.getBoundingClientRect();
        if (lr && lr.height > 0 && (r.top + 6 < lr.top || r.top + 6 > lr.bottom)) {
          const up = r.top + 6 < lr.top;
          next.set(s.key, { x: (lr.left + lr.right) / 2 - box.left, y: (up ? lr.top + 4 : lr.bottom - 4) - box.top, edge: up ? "up" : "down", scrollTo: card });
        } else next.set(s.key, { x, y });
      } else {
        const lane = lanes.querySelector<HTMLElement>(`section.lane[data-lane="${CSS.escape(s.on.area)}"]`);
        if (!lane || lane.hidden) continue;
        const r = lane.getBoundingClientRect();
        if (r.width === 0) continue;
        const y = Math.min(s.on.y * zoomOf(lane, r), Math.max(0, r.height - 8));
        next.set(s.key, { x: r.left + s.on.x * r.width - box.left, y: r.top + y - box.top });
      }
    }
    setPlaced((prev) => (same(prev, next) ? prev : next));
  }, [lanesRef]);
  useLayoutEffect(measure, [measure, sites]);
  useEffect(() => {
    const lanes = lanesRef.current;
    if (!lanes) return;
    let frame = 0, until = 0;
    // Cards glide when they move (FLIP), so the pins follow them for a moment after any change.
    const follow = () => {
      until = performance.now() + 450;
      if (frame) return;
      const step = () => { measure(); frame = performance.now() < until ? requestAnimationFrame(step) : 0; };
      frame = requestAnimationFrame(step);
    };
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(follow);
    ro?.observe(lanes);
    const mo = typeof MutationObserver === "undefined" ? null : new MutationObserver((records) => {
      if (records.every((r) => r.target instanceof Element && r.target.closest(".pins-layer"))) return;
      follow();
    });
    mo?.observe(lanes, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "class"] });
    lanes.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => {
      ro?.disconnect(); mo?.disconnect();
      lanes.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [lanesRef, measure]);
  return placed;
}

function same(a: ReadonlyMap<string, Placed>, b: ReadonlyMap<string, Placed>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of b) {
    const w = a.get(k);
    if (!w || Math.abs(w.x - v.x) > 0.5 || Math.abs(w.y - v.y) > 0.5 || w.edge !== v.edge) return false;
  }
  return true;
}

// ---------------------------------------------------------------- a thread

function Face({ p, hue, size = "md" }: { p: PinPerson; hue: number; size?: "sm" | "md" }) {
  return <span class={`pin-avatar ${size}`} data-peer-hue={hue} aria-hidden="true">{peerInitials(p.name)}</span>;
}

function Words({ text, to, me }: { text: string; to: readonly PinPerson[]; me: string }) {
  return <>{splitMentions(text, to).map((part, i) => ("person" in part ? <span key={i} class={`pin-mention${part.person.id === me ? " me" : ""}`}>@{part.person.name}</span> : part.text))}</>;
}

function ThreadView({ t, me, people, hueOf, canWrite, layer, others, writers, onPick, onWriting, onReply, onResolve, onRemove }: {
  t: Thread; me: PinPerson; people: readonly PinPerson[]; hueOf: (p: PinPerson) => number; canWrite: boolean; layer: HTMLElement | null;
  others: readonly Thread[]; writers: readonly CollabPeerLike[]; onPick: (id: string) => void; onWriting: (w: boolean) => void;
  onReply: (text: string, to: PinPerson[]) => Promise<string | null>; onResolve: (done: boolean) => Promise<string | null>; onRemove: () => Promise<string | null>;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const now = Date.now();
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => { const l = list.current; if (l) l.scrollTop = l.scrollHeight; }, [t.messages.length]);
  const run = async (f: () => Promise<string | null>) => { setBusy(true); setProblem(await f()); setBusy(false); };
  return (
    <div class="pin-thread">
      <div class="pin-thread-head">
        <p class="pin-on muted">{onText(t.on, layer)}</p>
        {canWrite && (t.done
          ? <button type="button" class="btn sm ghost" disabled={busy} onClick={() => void run(() => onResolve(false))}><Icon name="refresh" size={14} />Open again</button>
          : <button type="button" class="btn sm pin-resolve" disabled={busy} onClick={() => void run(() => onResolve(true))}><Icon name="check" size={14} />Resolve</button>)}
      </div>
      {t.done && <p class="pin-done muted"><Icon name="check" size={12} />{`Resolved by ${t.done.by.id === me.id ? "you" : t.done.by.name}`}</p>}
      <ol ref={list} class="pin-msgs">
        {t.messages.map((m, i) => (
          <li key={m.id} class="pin-msg" style={{ "--i": Math.max(0, i - t.messages.length + 4) } as JSX.CSSProperties}>
            <Face p={m.by} hue={hueOf(m.by)} />
            <div>
              <p class="pin-msg-who"><b>{m.by.id === me.id ? "You" : m.by.name}</b> <span class="muted">{shortTime(m.at, now)}</span></p>
              <p class="pin-msg-text"><Words text={m.text} to={m.to} me={me.id} /></p>
            </div>
          </li>
        ))}
      </ol>
      {writers.length > 0 && <p class="pin-writing muted" aria-live="polite"><span class="pin-typing" aria-hidden="true"><i /><i /><i /></span>{`${writers.map((w) => w.name).join(" and ")} ${writers.length === 1 ? "is" : "are"} replying`}</p>}
      <Composer people={people} me={me} placeholder="Reply. Type @ to mention someone." stopped={!canWrite ? ONLY_VIEW : t.done ? "This was resolved before you sent your reply." : null} onWriting={onWriting} onSend={onReply} />
      <ErrorNote error={problem} />
      {(others.length > 0 || (canWrite && t.mineAlone)) && (
        <div class="pin-thread-foot">
          {others.length > 0 && <button type="button" class="btn sm ghost" onClick={() => { if (others[0]) onPick(others[0].id); }}>{others.length === 1 ? "1 more comment on this card" : `${others.length} more comments on this card`}</button>}
          {canWrite && t.mineAlone && <button type="button" class="btn sm ghost pin-delete" disabled={busy} onClick={() => void run(onRemove)}><Icon name="trash" size={14} />Delete</button>}
        </div>
      )}
    </div>
  );
}

const ONLY_VIEW = "You can only view this session now, so this can't be sent.";

/** `stopped`: why nothing can be sent now. Words that were being written then stay, to be copied; without any there is no box. */
function Composer({ people, me, placeholder, first = false, stopped = null, onWriting, onSend, onCancel }: {
  people: readonly PinPerson[]; me: PinPerson; placeholder: string; first?: boolean; stopped?: string | null; onWriting: (w: boolean) => void;
  onSend: (text: string, to: PinPerson[]) => Promise<string | null>; onCancel?: () => void;
}) {
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<PinPerson[]>([]);
  const [at, setAt] = useState<{ start: number; query: string } | null>(null);
  const [pick, setPick] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  const choices = useMemo(() => (at ? suggestPeople(at.query, people, me.id) : []), [at, people, me.id]);
  useEffect(() => setPick(0), [at?.query]);
  useLayoutEffect(() => {
    const f = field.current;
    if (f && caret.current !== null) { f.setSelectionRange(caret.current, caret.current); caret.current = null; }
  });
  const writing = useRef(false);
  const tell = (w: boolean) => { if (w !== writing.current) { writing.current = w; onWriting(w); } };
  const choose = (p: PinPerson) => {
    if (!at) return;
    const next = insertMention(text, at, p);
    setText(next.text);
    setPicked((ps) => (ps.some((x) => x.id === p.id) ? ps : [...ps, p]));
    setAt(null);
    caret.current = next.caret;
    field.current?.focus();
  };
  const send = async () => {
    const words = text.trim();
    if (!words || sending || stopped) return;
    if (words.length > PIN_LIMITS.text) { setProblem(`Keep a comment under ${PIN_LIMITS.text} characters.`); return; }
    setSending(true);
    const problemNow = await onSend(words, mentionsIn(words, picked));
    setSending(false);
    setProblem(problemNow);
    if (problemNow === null) { setText(""); setPicked([]); tell(false); }
  };
  const listId = useMemo(() => `pin-people-${Math.random().toString(36).slice(2, 8)}`, []);
  if (stopped && !text.trim()) return null;
  return (
    <form class="pin-compose" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <textarea ref={field} class="inp" rows={first ? 2 : 1} value={text} placeholder={placeholder} aria-label={first ? "Comment" : "Reply"}
        maxLength={PIN_LIMITS.text} role="combobox" aria-expanded={choices.length > 0} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={choices.length ? `${listId}-${pick}` : undefined}
        onInput={(e) => {
          const el = e.currentTarget;
          setText(el.value);
          setAt(mentionAt(el.value, el.selectionStart ?? el.value.length));
          tell(el.value.trim() !== "");
        }}
        onBlur={() => tell(false)}
        onKeyDown={(e) => {
          if (choices.length > 0) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setPick((i) => (i + (e.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length); return; }
            if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); const c = choices[pick]; if (c) choose(c); return; }
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setAt(null); return; }
          }
          if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void send(); }
          if (e.key === "Escape" && onCancel && text.trim() === "") { e.preventDefault(); onCancel(); }
        }} />
      {choices.length > 0 && (
        <div id={listId} class="pin-people" role="listbox" aria-label="People to mention">
          {choices.map((p, i) => (
            <div key={p.id} id={`${listId}-${i}`} role="option" tabIndex={-1} aria-selected={i === pick} onPointerDown={(e) => { e.preventDefault(); choose(p); }}>
              {p.name}
            </div>
          ))}
        </div>
      )}
      <ErrorNote error={problem} />
      {stopped && <p class="answer-note muted" role="status">{stopped} Copy your words if you still need them.</p>}
      <div class="pin-compose-foot">
        <span class="grow" />
        <button type="submit" class="btn sm primary" disabled={!text.trim() || sending || !!stopped}>{first ? "Pin comment" : "Reply"}</button>
      </div>
    </form>
  );
}

function ThreadList({ threads, me, hueOf, layer, onPick }: { threads: readonly Thread[]; me: PinPerson; hueOf: (p: PinPerson) => number; layer: HTMLElement | null; onPick: (id: string) => void }) {
  const [showDone, setShowDone] = useState(false);
  const open = threads.filter((t) => !t.done);
  const done = threads.filter((t) => t.done);
  // Threads that mention you or have news come first, then the rest as they were last active.
  const sorted = [...open].sort((a, b) => Number(b.forMe) - Number(a.forMe) || Number(b.unread > 0) - Number(a.unread > 0) || b.last - a.last);
  const row = (t: Thread) => (
    <li key={t.id}>
      <button type="button" class={`pin-row${t.unread ? " fresh" : ""}${t.done ? " done" : ""}`} onClick={() => onPick(t.id)}>
        <Face p={t.by} hue={hueOf(t.by)} size="sm" />
        <span class="pin-row-text">
          <span class="pin-row-first">{t.messages[0]?.text}</span>
          <span class="muted">{[onText(t.on, layer), t.messages.length > 1 ? `${t.messages.length - 1} ${t.messages.length === 2 ? "reply" : "replies"}` : "", t.forMe ? "Mentions you" : t.unread ? `${t.unread} new` : ""].filter(Boolean).join(" · ")}</span>
        </span>
      </button>
    </li>
  );
  return (
    <div class="pin-list">
      <p class="pin-list-head"><b>Comments</b> <span class="muted">{openText(open.length)}</span></p>
      {open.length === 0 && <p class="muted pin-list-empty">{me && "Everything here is resolved."}</p>}
      <ul>{sorted.map(row)}</ul>
      {done.length > 0 && (
        <>
          <button type="button" class="btn sm ghost pin-list-more" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
            {showDone ? "Hide resolved" : done.length === 1 ? "Show 1 resolved" : `Show ${done.length} resolved`}
          </button>
          {showDone && <ul>{done.map(row)}</ul>}
        </>
      )}
    </div>
  );
}
