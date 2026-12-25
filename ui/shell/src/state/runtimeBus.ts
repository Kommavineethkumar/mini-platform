// Moving views between windows (docs/design/magnetic-layout-and-runtimes.md § 2.5, § 2.7). One primitive: send
// transfers to a window, wait for it to say what it took, then (the caller) removes those from the source.
//
// Desktop (window.ipc, the desktop relays and validates):
//   source → desktop  {type:"runtime.send", to, edge, nonce, views, closeSource:false}
//   desktop → target  __MINI_SHELL__.runtimeAbsorb({from, edge, nonce, views})
//   target → desktop  {type:"runtime.absorbed", nonce, accepted, reason?}
//   desktop → source  __MINI_SHELL__.runtimeSent({nonce, accepted, reason?})
//   any → desktop     {type:"runtime.views", views} · {type:"runtime.focus", windowId} · {type:"runtime.pull", windowId, edge}
//   desktop → shell   __MINI_SHELL__.runtimeSendAll({to, edge})      (the other side of a pull)
//   any → desktop     {type:"runtime.showTab", windowId, id}         (after a focus: a Browser tab whose page that window holds)
//   desktop → shell   __MINI_SHELL__.runtimeShowTab({id})
// Kin round two hundred and thirty-four: between browser windows only, `{t:"showTab", to, tab:{view, id}}` asks the window
// that holds a Browser view to bring one of its tabs to the front (`showTab`, ids only); the desktop's IPC has no such message.
// Kin round two hundred and sixty-seven: between browser windows only, `{t:"kinMoved", moves, to?}` tells the other windows
// (or the one window that asked) the renames the person made in Files that this window heard for the Agent, and
// `{t:"kinMovedAsk"}` asks the others for theirs (frame/kinMoves.ts). The channel is the shell's own origin: app frames are
// sandboxed without same-origin, so no app can hear or send either.
// Browser (`mini serve`): the same conversation over BroadcastChannel("mini.runtimes"), plus window positions
// (screenX/screenY/outerWidth/outerHeight) so the magnetic offer works without a desktop. Only a focused window that
// really moved starts an offer; changing focus alone never starts or flips one.
//
// No store import (the store imports this).
import { signal, type ReadonlySignal } from "@preact/signals";
import { nearest, opposite, receiveMagnet, type Near, type Rect, type Side } from "./magnet";
import { ANSWER_MS, desktopWindowId, isDesktop, onWindows, postDesktop, windowList, windowsMeta, type PopInfo, type WindowsMeta } from "./popWindows";
import { MAX_TRANSFER_VIEWS, parseTransfers, type AbsorbEdge, type ViewTransfer } from "./runtime";

export const CHANNEL = "mini.runtimes";
export const SAMPLE_MS = 120;
export const SETTLE_MS = 600;
export const BEAT_MS = 2000;
export const PEER_TTL_MS = 7000;
/** How far (px, |dx|+|dy|) a window must really move before it starts an offer or takes one over. */
export const MOVE_MIN = 4;

export interface RuntimeSend { to: string; edge: AbsorbEdge; views: ViewTransfer[] }
export interface SendResult { accepted: number[]; reason?: string }
export interface AbsorbMsg { from: string; edge: AbsorbEdge; nonce: string; views: ViewTransfer[] }
/**
 * A view a window says it shows. `id` is that view's item id in its window (the `ownerInstance` its rows carry), told only
 * between browser windows (`mini serve`, Kin round one hundred and forty-seven); the desktop's windows push has none.
 */
export interface PeerView { appId: string; viewId: string; id?: string }
export interface RuntimePeer { windowId: string; runtimeId?: string; title: string; views: PeerView[]; rect?: Rect; focusedAt: number; main?: boolean; hidden?: boolean }
/**
 * Kin round two hundred and thirty-four: a tab another window should bring to the front, by ids only: the Browser view that
 * holds it (its item id in that window, the tab row's `ownerInstance`) and the tab row's own id. Never a title or an address.
 */
export interface ShowTab { view: string; id: string }
/**
 * Kin round two hundred and sixty-seven: a rename the person made in Files, as one window heard it for the Agent's found rows:
 * `from` became `to` in `workspace`, heard at `at` (unix ms). Two workspace paths, a workspace id and a time; nothing else.
 */
export interface KinMovedWord { workspace: string; from: string; to: string; at: number }
/** The most renames one `kinMoved` message carries (frame/kinMoves.ts keeps at most 50 per workspace for 20 workspaces). */
export const KIN_MOVED_MAX = 1000;
/** What a window says about itself. */
export interface SelfInfo { runtimeId?: string; title: string; views: PeerView[]; main?: boolean }

export interface RuntimeBus {
  self: string;
  send(msg: RuntimeSend): Promise<SendResult>;
  /** The one handler that takes arriving views; it returns the indexes it accepted. */
  onAbsorb(fn: (m: AbsorbMsg) => number[]): void;
  /** Another window asked for everything this one holds. */
  onSendAll(fn: (m: { to: string; edge: AbsorbEdge }) => void): void;
  peers: ReadonlySignal<RuntimePeer[]>;
  focus(windowId: string): void;
  /**
   * A tab was pressed in this window's sidebar and window `windowId` holds its page: that window puts it in front, as a press on
   * the row there would (frame/sidebar/tabFromWindow.ts). By the row's id alone. A bus that talks to nobody has none.
   */
  pressTab?(windowId: string, id: string): void;
  /**
   * Kin round two hundred and thirty-four: ask `windowId` to bring the tab `tab` to the front in the Browser view that holds
   * it. Only where windows can tell each other (browser windows); the desktop's IPC carries a window id alone, so its bus and
   * a bus that talks to nobody have none.
   */
  showTab?(windowId: string, tab: ShowTab): void;
  /**
   * Kin round two hundred and sixty-seven: tell the other windows (or only `to`, the window that asked) renames this one
   * heard. Browser windows only, as `showTab`; the desktop's bus and a bus that talks to nobody have none.
   */
  kinMoved?(moves: readonly KinMovedWord[], to?: string): void;
  /** Kin round two hundred and sixty-seven: ask every other window for the renames it heard (each answers this one only). */
  askKinMoved?(): void;
  /** Ask `windowId` to send everything it holds here. */
  pull(windowId: string, edge?: AbsorbEdge): void;
  /** Tell the others what this window shows now. */
  publish(info: SelfInfo): void;
  close(): void;
}

export interface Timers { set(f: () => void, ms: number): unknown; clear(t: unknown): void; every(f: () => void, ms: number): unknown; stop(t: unknown): void }
const realTimers: Timers = { set: (f, ms) => setTimeout(f, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>), every: (f, ms) => setInterval(f, ms), stop: (t) => clearInterval(t as ReturnType<typeof setInterval>) };

const EDGES: readonly AbsorbEdge[] = ["left", "right", "dock", "side", "top", "auto"];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const WIN = /^[A-Za-z0-9_:-]{1,80}$/;
const win = (v: unknown): v is string => typeof v === "string" && WIN.test(v);
const edge = (v: unknown, d: AbsorbEdge = "auto"): AbsorbEdge => (EDGES.includes(v as AbsorbEdge) ? (v as AbsorbEdge) : d);
const indexes = (v: unknown): number[] => (Array.isArray(v) ? [...new Set(v.filter((n): n is number => Number.isInteger(n) && n >= 0 && n < MAX_TRANSFER_VIEWS))] : []);
let seq = 0;
const newNonce = () => `s${Date.now().toString(36)}${(++seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NO_ANSWER = "The other window did not answer. Nothing was moved.";

/** No control characters (the host refuses them in a row id). */
const plain = (s: string): boolean => { for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c < 32 || c === 127) return false; } return true; };
/** The longest tab row id kept (the host refuses a sidebar row id longer than 200). */
const TAB_ID_MAX = 200;
const rowIdOk = (id: unknown): id is string => typeof id === "string" && !!id && id.length <= TAB_ID_MAX && plain(id);
/** Kin round two hundred and thirty-four: a `showTab` ask's tab, checked (a view id as peers tell it, a row id of 1–200 plain characters), or null. */
export function parseShowTab(raw: unknown): ShowTab | null {
  if (!isObj(raw)) return null;
  const view = viewIdOf(raw.view);
  const id = raw.id;
  if (!view || !plain(view)) return null;
  if (!rowIdOk(id)) return null;
  return { view, id };
}

/** A workspace path as the shell takes one from Files (state/bridgeMsg.ts `movedPath`): relative, no empty, `.` or `..` part, no control character. */
const movedPathOk = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 4096 && plain(v)
  && v.split("/").every((part) => part !== "" && part !== "." && part !== "..");
/**
 * Kin round two hundred and sixty-seven: the renames a `kinMoved` message carries, checked: at most KIN_MOVED_MAX, each a
 * workspace id of 1–4096 plain characters, two different workspace paths and a positive whole time, only those four kept;
 * entries that fail are dropped. Null when it is not a list.
 */
export function parseKinMoved(raw: unknown): KinMovedWord[] | null {
  if (!Array.isArray(raw)) return null;
  const out: KinMovedWord[] = [];
  for (const m of raw.slice(0, KIN_MOVED_MAX)) {
    if (!isObj(m)) continue;
    const { workspace, from, to, at } = m;
    if (typeof workspace !== "string" || !workspace || workspace.length > 4096 || !plain(workspace)) continue;
    if (!movedPathOk(from) || !movedPathOk(to) || from === to) continue;
    if (typeof at !== "number" || !Number.isSafeInteger(at) || at <= 0) continue;
    out.push({ workspace, from, to, at });
  }
  return out;
}

/** Validate an absorb message. */
export function parseAbsorb(raw: unknown): AbsorbMsg | null {
  if (!isObj(raw) || !win(raw.from) || typeof raw.nonce !== "string" || !raw.nonce || raw.nonce.length > 64) return null;
  const views = parseTransfers(raw.views);
  return views ? { from: raw.from, edge: edge(raw.edge), nonce: raw.nonce, views } : null;
}

/** The part both transports share: pending sends and the absorb handler. */
function core(timers: Timers, ms: number) {
  const waiting = new Map<string, (r: SendResult) => void>();
  let absorb: (m: AbsorbMsg) => number[] = () => [];
  let sendAll: (m: { to: string; edge: AbsorbEdge }) => void = () => {};
  return {
    ask(post: (nonce: string) => void): Promise<SendResult> {
      const nonce = newNonce();
      return new Promise<SendResult>((resolve) => {
        const t = timers.set(() => { if (waiting.delete(nonce)) resolve({ accepted: [], reason: NO_ANSWER }); }, ms);
        waiting.set(nonce, (r) => { timers.clear(t); resolve(r); });
        post(nonce);
      });
    },
    answer(raw: unknown): boolean {
      if (!isObj(raw) || typeof raw.nonce !== "string") return false;
      const done = waiting.get(raw.nonce);
      if (!done) return false;
      waiting.delete(raw.nonce);
      done({ accepted: indexes(raw.accepted), ...(typeof raw.reason === "string" && raw.reason ? { reason: raw.reason.slice(0, 300) } : {}) });
      return true;
    },
    take(m: AbsorbMsg): number[] { try { return indexes(absorb(m)).filter((i) => i < m.views.length); } catch (e) { console.warn("[mini] absorb failed", e); return []; } },
    askAll(raw: unknown): boolean { if (!isObj(raw) || !win(raw.to)) return false; sendAll({ to: raw.to, edge: edge(raw.edge) }); return true; },
    onAbsorb(fn: (m: AbsorbMsg) => number[]) { absorb = fn; },
    onSendAll(fn: (m: { to: string; edge: AbsorbEdge }) => void) { sendAll = fn; },
    drop() { for (const done of waiting.values()) done({ accepted: [], reason: NO_ANSWER }); waiting.clear(); },
  };
}

// ---------------------------------------------------------------- desktop
export interface DesktopBus extends RuntimeBus {
  /** `__MINI_SHELL__.runtimeAbsorb` */ receiveAbsorb(raw: unknown): boolean;
  /** `__MINI_SHELL__.runtimeSent` */ receiveSent(raw: unknown): boolean;
  /** `__MINI_SHELL__.runtimeSendAll` */ receiveSendAll(raw: unknown): boolean;
  /** `__MINI_SHELL__.runtimeShowTab` */ receiveShowTab(raw: unknown): boolean;
  /** The windows push changed. */ windows(list: readonly PopInfo[], meta: WindowsMeta): void;
}

/** Peers from the desktop's windows push (one row per view a window shows; the main window is not listed). */
export function peersFromWindows(list: readonly PopInfo[], meta: WindowsMeta, self: string): RuntimePeer[] {
  const out = new Map<string, RuntimePeer>();
  if (self !== "main") out.set("main", { windowId: "main", title: "Main", views: [], focusedAt: meta.primary === "main" ? 1 : 0, main: true, ...(meta.mainVisible === false ? { hidden: true } : {}) });
  for (const r of list) {
    if (r.id === self) continue;
    const p = out.get(r.id) ?? { windowId: r.id, title: r.title ?? r.appId, views: [], focusedAt: meta.primary === r.id ? 1 : 0, ...(r.runtimeId ? { runtimeId: r.runtimeId } : {}) };
    p.views.push({ appId: r.appId, viewId: r.viewId });
    out.set(r.id, p);
  }
  return [...out.values()];
}

export function createDesktopBus(o: { self: string; post: (m: Record<string, unknown>) => void; timers?: Timers; ms?: number }): DesktopBus {
  const c = core(o.timers ?? realTimers, o.ms ?? ANSWER_MS);
  // Desktop IPC (window.ipc), not an app-frame message: named `tell` so it is not read as a bridge message.
  const tell = o.post;
  const peers = signal<RuntimePeer[]>([]);
  let lastViews = "";
  return {
    self: o.self, peers,
    // Older desktop builds read closeSource. The source Shell now decides after applying the reply.
    send: (m) => c.ask((nonce) => tell({ type: "runtime.send", to: m.to, edge: m.edge, nonce, views: m.views, closeSource: false })),
    onAbsorb: c.onAbsorb, onSendAll: c.onSendAll,
    focus: (windowId) => tell({ type: "runtime.focus", windowId }),
    pressTab: (windowId, id) => { if (rowIdOk(id)) tell({ type: "runtime.showTab", windowId, id }); },
    pull: (windowId, e = "auto") => tell({ type: "runtime.pull", windowId, edge: e }),
    publish(info) {
      // The main window is not a row of the desktop's list; only runtime windows report their views.
      // `runtime.views` carries `{appId, viewId}` only, as before (CONTRACT.md); a view's item id stays in the shell.
      const views = info.views.slice(0, MAX_TRANSFER_VIEWS).map((v) => ({ appId: v.appId, viewId: v.viewId }));
      const key = JSON.stringify(views);
      if (o.self === "main" || key === lastViews) return;
      lastViews = key;
      tell({ type: "runtime.views", views });
    },
    receiveAbsorb(raw) {
      const m = parseAbsorb(raw);
      if (!m) return false;
      tell({ type: "runtime.absorbed", nonce: m.nonce, accepted: c.take(m) });
      return true;
    },
    receiveSent: c.answer,
    receiveSendAll: c.askAll,
    receiveShowTab(raw) {
      const id = isObj(raw) ? raw.id : undefined;
      if (!rowIdOk(id)) return false;
      pressTabHere(id);
      return true;
    },
    windows(list, meta) { peers.value = peersFromWindows(list, meta, o.self); },
    close: c.drop,
  };
}

// ---------------------------------------------------------------- browser
export interface ChannelLike { postMessage(data: unknown): void; close(): void; onmessage: ((ev: { data: unknown }) => void) | null }
export interface BrowserEnv {
  self: string;
  channel: ChannelLike;
  timers?: Timers;
  ms?: number;
  now?: () => number;
  /** This window's outer rect in screen px, or null when it cannot be read. */
  rect?: () => Rect | null;
  focused?: () => boolean;
  /** Bring this window to the front (a browser may refuse). */
  raise?: () => void;
  /** Where magnet offers go (state/magnet.ts `receiveMagnet`). */
  magnet?: (raw: unknown) => void;
  /** Kin round two hundred and thirty-four: where another window's ask to bring a tab to the front goes, already checked. */
  showTab?: (t: ShowTab) => void;
  pressTab?: (id: string) => void;
  /** Kin round two hundred and sixty-seven: where another window's renames go, already checked. */
  kinMoved?: (moves: KinMovedWord[]) => void;
  /** Kin round two hundred and sixty-seven: another window (`from`) asked for the renames this one heard. */
  kinMovedAsk?: (from: string) => void;
}
export interface BrowserBus extends RuntimeBus { /** One geometry sample (the bus runs it every SAMPLE_MS). */ sample(): void }

const sameRect = (a: Rect | undefined | null, b: Rect | undefined | null) => !!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
const rectOf = (v: unknown): Rect | undefined => (isObj(v) && [v.x, v.y, v.w, v.h].every((n) => typeof n === "number" && Number.isFinite(n)) && (v.w as number) > 0 && (v.h as number) > 0 ? { x: v.x as number, y: v.y as number, w: v.w as number, h: v.h as number } : undefined);
const sideOf = (v: unknown): Side | null => (v === "left" || v === "right" || v === "top" || v === "bottom" ? v : null);
/** The longest view item id kept from a peer (the host keeps an `ownerInstance` of at most 128). */
const VIEW_ID_MAX = 128;
const viewIdOf = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= VIEW_ID_MAX ? v : undefined);
const viewsOf = (v: unknown): PeerView[] => (Array.isArray(v) ? v.filter((x): x is PeerView => isObj(x) && typeof x.appId === "string" && typeof x.viewId === "string").slice(0, MAX_TRANSFER_VIEWS).map((x) => { const id = viewIdOf(x.id); return { appId: x.appId, viewId: x.viewId, ...(id ? { id } : {}) }; }) : []);

export function createBrowserBus(env: BrowserEnv): BrowserBus {
  const timers = env.timers ?? realTimers, now = env.now ?? (() => Date.now());
  const c = core(timers, env.ms ?? ANSWER_MS);
  const peers = signal<RuntimePeer[]>([]);
  const seen = new Map<string, number>();
  const toMagnet = env.magnet ?? (() => {});
  let info: SelfInfo = { title: "Mini", views: [] };
  let rect: Rect | null = null, focusedAt = 0, closed = false;
  // The offer this window made (it is the source) and the one a peer made to it (it is the target): never both.
  let near: Near | null = null, lastMove = 0, moved = false, armed = false;
  let peerOffer: { peer: string; side: Side | null } | null = null;
  // Where this window was at the last sample that counted as "focused and looked at", and whether the sample before
  // this one was focused. Gaining focus (⌘`, a click) is not a move: it must never start or flip an offer.
  let last: Rect | null = null, wasFocused = false;

  const say = (m: Record<string, unknown>) => { if (!closed) { try { env.channel.postMessage({ ...m, from: env.self }); } catch { /* the channel is closed */ } } };
  const state = () => say({ t: "state", info: { ...info, rect, focusedAt } });
  const setPeer = (id: string, p: RuntimePeer | null) => {
    const rest = peers.value.filter((x) => x.windowId !== id);
    if (p) seen.set(id, now()); else seen.delete(id);
    peers.value = p ? [...rest, p] : rest;
    if (!p && (near?.peer === id || peerOffer?.peer === id)) { near = null; peerOffer = null; armed = false; moved = false; toMagnet(null); }
  };
  const resolve = (to: string) => (to === "main" ? peers.value.find((p) => p.main)?.windowId ?? to : to);

  env.channel.onmessage = (ev) => {
    const m = ev.data;
    if (closed || !isObj(m) || !win(m.from) || m.from === env.self) return;
    const mine = m.to === env.self;
    switch (m.t) {
      case "hello": state(); break;
      case "state": {
        const i = isObj(m.info) ? m.info : {};
        setPeer(m.from, { windowId: m.from, title: typeof i.title === "string" && i.title ? i.title.slice(0, 200) : "Mini", views: viewsOf(i.views), focusedAt: typeof i.focusedAt === "number" ? i.focusedAt : 0, ...(typeof i.runtimeId === "string" ? { runtimeId: i.runtimeId } : {}), ...(rectOf(i.rect) ? { rect: rectOf(i.rect) } : {}), ...(i.main === true ? { main: true } : {}) });
        break;
      }
      case "bye": setPeer(m.from, null); break;
      case "send": {
        if (!mine) break;
        const a = parseAbsorb({ from: m.from, edge: m.edge, nonce: m.nonce, views: m.views });
        say({ t: "absorbed", to: m.from, nonce: m.nonce, accepted: a ? c.take(a) : [], ...(a ? {} : { reason: "That could not be moved." }) });
        if (a) env.raise?.();
        break;
      }
      case "absorbed": if (mine) c.answer(m); break;
      case "pull": if (mine) c.askAll({ to: m.from, edge: m.edge }); break;
      case "focus": if (mine) env.raise?.(); break;
      case "showTab": {
        if (!mine) break;
        const t = parseShowTab(m.tab);
        if (t) { try { env.showTab?.(t); } catch (e) { console.warn("[mini] showTab failed", e); } }
        break;
      }
      case "pressTab":
        if (mine && rowIdOk(m.id)) { try { env.pressTab?.(m.id); } catch (e) { console.warn("[mini] pressTab failed", e); } }
        break;
      case "kinMoved": {
        // To every window, or only the one that asked.
        if (m.to !== undefined && !mine) break;
        const moves = parseKinMoved(m.moves);
        if (moves?.length) { try { env.kinMoved?.(moves); } catch (e) { console.warn("[mini] kinMoved failed", e); } }
        break;
      }
      case "kinMovedAsk": {
        try { env.kinMovedAsk?.(m.from); } catch (e) { console.warn("[mini] kinMovedAsk failed", e); }
        break;
      }
      case "magnet": {
        if (!mine) break;
        if (m.msg === null) {
          // The peer ended the offer between us, whichever of us had made it.
          if (near?.peer !== m.from && peerOffer?.peer !== m.from) break;
          near = null; peerOffer = null; armed = false; moved = false;
          toMagnet(null);
        } else if (isObj(m.msg)) {
          // The peer is the source now: an offer of ours ends (it took ours over, or we were offering to a third window).
          if (near && near.peer !== m.from) say({ t: "magnet", to: near.peer, msg: null });
          near = null; armed = false; moved = false;
          peerOffer = { peer: m.from, side: sideOf(m.msg.side) };
          toMagnet({ ...m.msg, peer: m.from, role: "target" });
        } else toMagnet(undefined);
        break;
      }
    }
  };

  /** Leave the offer this window made: both windows hear it. */
  const leave = () => { if (!near) return; say({ t: "magnet", to: near.peer, msg: null }); near = null; armed = false; moved = false; toMagnet(null); };
  const others = () => peers.value.filter((p) => p.rect).map((p) => ({ id: p.windowId, rect: p.rect! }));
  const offer = (n: Near, isArmed = false) => {
    const side = n.side === "top" ? "bottom" : n.side;
    toMagnet({ role: "source", peer: n.peer, peerTitle: peers.value.find((p) => p.windowId === n.peer)?.title, side, gap: n.gap, ...(isArmed ? { armed: true } : {}) });
  };

  /** This window really moved to `r`: start, update, take over or end an offer. */
  function track(r: Rect) {
    const me = { id: env.self, rect: r }, all = others();
    const was = near;
    const next = nearest(me, all, was);
    if (was && (!next || next.peer !== was.peer)) say({ t: "magnet", to: was.peer, msg: null });
    if (!next) {
      if (was) { near = null; armed = false; toMagnet(null); }
      else if (peerOffer) {
        // We are the target and moved. The source is not looking (it is not focused), so we judge its offer for it,
        // with the same hysteresis it would use; an offer that still holds is left exactly as it is.
        const held = peerOffer, p = all.find((o) => o.id === held.peer);
        const still = p && nearest(p, [me], held.side ? { peer: env.self, side: opposite(held.side), gap: 0 } : null);
        if (!still) { say({ t: "magnet", to: held.peer, msg: null }); peerOffer = null; toMagnet(null); }
      }
      return;
    }
    // Moved next to a window: this one is the source now (taking over an offer that peer had made to us, if any).
    if (peerOffer && peerOffer.peer !== next.peer) say({ t: "magnet", to: peerOffer.peer, msg: null });
    peerOffer = null;
    near = next; armed = false; // moving again takes "let go" back
    offer(next);
    say({ t: "magnet", to: next.peer, msg: { side: opposite(next.side), gap: next.gap, peerTitle: info.title } });
  }

  function sample() {
    if (closed) return;
    const t = now();
    for (const [id, at] of seen) if (t - at > PEER_TTL_MS) setPeer(id, null); // a window that went away without a goodbye
    const isFocused = !env.focused || env.focused();
    const r = env.rect?.() ?? null;
    if (r && isFocused && !focusedAt) focusedAt = t;
    // Peers need this window's rect whether or not it has focus (a stale one is what made offers flip).
    if (r && !sameRect(r, rect)) { rect = r; state(); }
    if (!isFocused) { wasFocused = false; return; } // only the window being dragged can start an offer; `last` is kept
    if (!r) return;
    if (!wasFocused || !last) {
      // The first look, or focus just came back: where the window is now is not a move.
      wasFocused = true;
      // An offer of ours that stopped being true while we were not looking ends; nothing is ever started here.
      if (near && last && !sameRect(r, last) && !nearest({ id: env.self, rect: r }, others().filter((o) => o.id === near!.peer), near)) leave();
      last = r;
      return;
    }
    if (near) {
      if (sameRect(r, last)) {
        // No "drag ended" in a browser: a window that stopped moving while near was let go. Said once, then quiet.
        if (moved && !armed && t - lastMove >= SETTLE_MS) { armed = true; offer(near, true); }
        return;
      }
      last = r; lastMove = t; moved = true;
      track(r);
      return;
    }
    // No offer of ours: only a real move starts one (or takes a peer's over). Small drift adds up against `last`.
    if (Math.abs(r.x - last.x) + Math.abs(r.y - last.y) < MOVE_MIN) return;
    last = r; lastMove = t; moved = true;
    track(r);
  }

  const tick = timers.every(sample, SAMPLE_MS);
  const beat = timers.every(state, BEAT_MS);
  say({ t: "hello" });
  state();

  return {
    self: env.self, peers, sample,
    send(m) {
      const to = resolve(m.to);
      if (!peers.value.some((p) => p.windowId === to)) return Promise.resolve({ accepted: [], reason: "That window is not open any more." });
      return c.ask((nonce) => say({ t: "send", to, edge: m.edge, nonce, views: m.views }));
    },
    onAbsorb: c.onAbsorb, onSendAll: c.onSendAll,
    focus: (windowId) => say({ t: "focus", to: resolve(windowId) }),
    pressTab: (windowId, id) => { if (rowIdOk(id)) say({ t: "pressTab", to: resolve(windowId), id }); },
    showTab: (windowId, tab) => { const t = parseShowTab(tab); if (t) say({ t: "showTab", to: resolve(windowId), tab: t }); },
    kinMoved(moves, to) {
      const checked = parseKinMoved(moves);
      if (!checked?.length || (to !== undefined && !win(to))) return;
      say({ t: "kinMoved", moves: checked, ...(to !== undefined ? { to } : {}) });
    },
    askKinMoved: () => say({ t: "kinMovedAsk" }),
    pull: (windowId, e = "auto") => say({ t: "pull", to: resolve(windowId), edge: e }),
    publish(next) { const same = JSON.stringify(next) === JSON.stringify(info); info = next; if (!same) state(); },
    close() {
      if (closed) return;
      leave(); say({ t: "bye" });
      closed = true;
      timers.stop(tick); timers.stop(beat); c.drop();
      env.channel.onmessage = null;
      try { env.channel.close(); } catch { /* already closed */ }
    },
  };
}

// ---------------------------------------------------------------- this window's bus
/** This window's id on the bus when there is no desktop. */
export const browserSelf = `browser:${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
/** This window's id: the desktop's (`main`, `win_3`) or `browser:<random>`. */
export const selfWindowId = () => desktopWindowId() ?? browserSelf;

let current: RuntimeBus | null = null;
let pressTabHere: (id: string) => void = () => {};
/** Set what this window does when a tab whose page it holds is pressed in another window's sidebar. */
export function setPressTabHandler(fn: (id: string) => void): void { pressTabHere = fn; }
/** Kin round two hundred and thirty-four: what this window does with another window's `showTab` ask (frame/sidebar/kinShowTab.ts). */
let showTabHere: (t: ShowTab) => void = () => {};
/** Set what this window does with another window's ask to bring a tab to the front. Reads nothing; the handler checks the lab. */
export function setShowTabHandler(fn: (t: ShowTab) => void): void { showTabHere = fn; }
/** Kin round two hundred and sixty-seven: what this window does with other windows' renames and asks (frame/kinMoves.ts). */
export interface KinMovedHandlers { heard(moves: KinMovedWord[]): void; asked(from: string): void }
const noKinMoved: KinMovedHandlers = { heard() {}, asked() {} };
let kinMovedHere: KinMovedHandlers = noKinMoved;
/** Set (or with null, clear) what this window does with other windows' renames. Reads nothing; the handlers check the lab. */
export function setKinMovedHandlers(h: KinMovedHandlers | null): void { kinMovedHere = h ?? noKinMoved; }
/** What this window's bus calls for another window's renames: the handlers set now. Exported so tests make the same bus. */
export const kinMovedHeardHere = (moves: KinMovedWord[]): void => { kinMovedHere.heard(moves); };
/** What this window's bus calls for another window's ask. */
export const kinMovedAskedHere = (from: string): void => { kinMovedHere.asked(from); };
let desktop: DesktopBus | null = null;
const inert = (): RuntimeBus => ({ self: selfWindowId(), peers: signal<RuntimePeer[]>([]), send: async () => ({ accepted: [], reason: "Windows cannot talk to each other in this browser." }), onAbsorb() {}, onSendAll() {}, focus() {}, pull() {}, publish() {}, close() {} });

/** The bus of this window, made on first use: the desktop's IPC, else a BroadcastChannel, else nothing. */
export function runtimeBus(): RuntimeBus {
  if (current) return current;
  if (isDesktop()) {
    desktop = createDesktopBus({ self: selfWindowId(), post: postDesktop });
    desktop.windows(windowList(), windowsMeta());
    onWindows((l, m) => desktop?.windows(l, m));
    current = desktop;
    return current;
  }
  if (typeof BroadcastChannel === "undefined" || typeof window === "undefined") return (current = inert());
  const bus = createBrowserBus({
    self: browserSelf,
    channel: new BroadcastChannel(CHANNEL) as unknown as ChannelLike,
    rect: () => { const w = window.outerWidth, h = window.outerHeight; return w > 0 && h > 0 ? { x: window.screenX, y: window.screenY, w, h } : null; },
    focused: () => document.hasFocus?.() ?? true,
    raise: () => { try { window.focus(); } catch { /* the browser said no */ } },
    magnet: receiveMagnet,
    showTab: (t) => showTabHere(t),
    pressTab: (id) => pressTabHere(id),
    kinMoved: kinMovedHeardHere,
    kinMovedAsk: kinMovedAskedHere,
  });
  window.addEventListener("pagehide", () => bus.close());
  current = bus;
  return current;
}

/** This window's bus if one was made already, else null; never makes one (Kin round two hundred and sixty-seven). */
export const existingRuntimeBus = (): RuntimeBus | null => current;

/** The desktop's calls (`__MINI_SHELL__.runtimeAbsorb` / `runtimeSent` / `runtimeSendAll` / `runtimeShowTab`). False when not on the desktop. */
export const receiveRuntimeAbsorb = (raw: unknown): boolean => { runtimeBus(); return desktop?.receiveAbsorb(raw) ?? false; };
export const receiveRuntimeSent = (raw: unknown): boolean => { runtimeBus(); return desktop?.receiveSent(raw) ?? false; };
export const receiveRuntimeSendAll = (raw: unknown): boolean => { runtimeBus(); return desktop?.receiveSendAll(raw) ?? false; };
export const receiveRuntimeShowTab = (raw: unknown): boolean => { runtimeBus(); return desktop?.receiveShowTab(raw) ?? false; };
/** Tests: forget the bus. */
export function resetRuntimeBus(next: RuntimeBus | null = null) { current?.close(); current = next; desktop = null; }
