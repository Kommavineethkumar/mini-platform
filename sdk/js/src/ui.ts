import { ROOM_PASTE_TEXT_MAX, type Context, type Slot, type EngineActionRequest, type EngineActionResult, type RoomAskRefusal, type RoomPasteAnswer, type TabDragState } from "@mini/types";
import type { Bridge } from "./bridge";
import { frameRect, type FrameRect } from "./webview";
import { readBesideItem, type BesideItem } from "./besideItem";
import { sourceKey } from "./source";
import { makeOcclude, type OccludeUi } from "./occlude";
import { makeSelection, type SelectionUi } from "./selection";

export interface ContextMenuItem { id: string; label: string; icon?: string; shortcut?: string; danger?: boolean; disabled?: boolean }
export interface OpenViewOptions {
  /** App id; defaults to this app. */
  app?: string; view: string; slot?: Slot; params?: unknown;
  instance?: string; newInstance?: boolean;
  /** Compatibility alias for slot: "window". */
  popout?: boolean;
  /**
   * Open the view in another workspace the person has (for example a project board in an org workspace while they
   * are in Personal). The shell checks it is one of theirs, switches to it, then opens the view. Omit to stay here.
   */
  context?: Context;
  /**
   * With a `context` that is not the window's (shell 2026-12-24 or later; an older one switches there as usual): show the view
   * in a pane beside what is open, and leave the window where it is. For "look at this", such as a task on another project's
   * board; leave it out when the person asked to go there. It never takes the place of an open pane, so `slot`, `instance` and
   * `newInstance` do not count. With no room Mini says so and offers to go there instead. With this window's own context it
   * changes nothing. The pane says which workspace or project it shows.
   */
  beside?: boolean;
  /**
   * The name of what opens (a task's title). The shell then says "Opened “name” in a pane" and, when the open put a new
   * pane on screen, offers Undo while the panes are as it left them. Only for this app's own views and Mini's pages.
   */
  undoName?: string;
  /**
   * Only hand `params` to this view where it is already open (keep a panel you opened beside you current as the person
   * moves on): the shell never opens it and never moves the focus for it. Nothing happens when it is not open. Ignored with
   * `context` or `newInstance`. Another app's view still needs `shell.views`.
   */
  ifOpen?: boolean;
  /**
   * How a pane this adds arrives (shell 2026-12-24 or later; an older one opens it as usual). `"glow"`: a line of light
   * sweeps from the pane's outer edge to the divider, over a pane that is already there and usable. For a pane the app opens
   * by itself, so the person sees where it came from; leave it out for one they pressed for. Never for a view that is
   * already open, and nothing extra under reduced motion.
   */
  arrive?: "glow";
}

/** Shell-mediated UI: title, island, toasts, opening views, focus, context menus, the iframe rectangle. */
export interface MiniUi extends OccludeUi, SelectionUi {
  setTitle(title: string, subtitle?: string): void;
  /** Dynamic-island content: state is a short word ("working", "done", …). */
  island(state: string, text: string, progress?: number): void;
  /**
   * A toast with up to two buttons. A press sends this app `command toast.action {action}` with the label pressed.
   * `secondAction` (shell 2026-12-16 or later; an older shell shows `action` alone) is drawn after `action`, only with one,
   * and is left out when it has the same label. Neither is kept once the toast is gone.
   */
  toast(text: string, action?: string, secondAction?: string): void;
  /** A toast for something that did not work ("Couldn't copy the link"): drawn with the failure icon and colour, not the neutral check mark. */
  toastError(text: string): void;
  /** Ask the shell to open a view (of this app, or another installed app). */
  openView(opts: OpenViewOptions): void;
  /**
   * Ask the shell to close this view (the one this document is), as the person's Close view would: a sheet another app
   * opened, done once the person saved or cancelled. Only this app's own view; the shell decides (a view not on screen is
   * left open). An older shell ignores it, so keep a way for the person to move on.
   */
  close(): void;
  engineAction(req: EngineActionRequest): Promise<EngineActionResult>;
  setTabDrag(drag: TabDragState): void;
  focus(): void;
  /** Native-style context menu; resolves with the chosen item id or null when dismissed. */
  contextMenu(items: ContextMenuItem[], at?: { x: number; y: number }): Promise<string | null>;
  /** The iframe's rectangle in window coordinates. */
  rect(): Promise<FrameRect>;
  /**
   * Ask the shell to offer "Turn on developer mode?" (a shell dialog, never the app's own). Resolves with whether developer
   * mode is on afterwards; `reason` says why not (`declined`, `locked` by the organization, or `error`). Only the person can
   * turn it on; the app learns nothing else.
   */
  askDeveloperMode(): Promise<{ enabled: boolean; reason?: "declined" | "locked" | "error" }>;
  /**
   * Open a web address outside Mini, in a tab of its own of the browser Mini is shown in (the computer's own browser from the desktop
   * window). A window an app opens by itself keeps the app's sandbox, where most sites can't sign anybody in; this one does not. Only
   * for Mini's own apps that show web pages, and only right after a press in the app: call it from the press. Resolves false when
   * the shell did not open it, an older shell among them.
   */
  openOutside(url: string): Promise<boolean>;
  /**
   * Customs (labs), the crossing: ask the shell to take a question to another Room (`room.ask`, CONTRACT § 5). The shell shows
   * its own card naming the Room and the question; only the person's press there switches the window's Room and puts the
   * question in the Agent's composer in that Room, unsent. Resolves `{ok: true}` once that is done, else `{ok: false, reason}`
   * (`declined`, `refused`, `busy`, `failed`; an unanswered or older shell resolves `refused`). Only the Agent is ever answered yes.
   * `{fresh: true}` with an empty `text` is "Start fresh in <room>": nothing crosses, and the Agent there opens an empty new chat.
   */
  askInRoom(room: string, text: string, opts?: { fresh?: boolean }): Promise<{ ok: true } | { ok: false; reason: RoomAskRefusal }>;
  /**
   * Customs (labs), a paste from another Room's pane (`room.paste`, CONTRACT § 5): ask the shell whether words pasted into the
   * message box match text the person selected in a pane while the window was in another Room. Resolves `{room: {id, name}}`
   * for that Room, `{here: true}` when they match text selected in this Room or the hallway, and `{}` when the shell knows
   * nothing (also for an older shell, a slow answer or any app but the Agent). It never returns the selected words.
   */
  pasteRoom(text: string): Promise<RoomPasteAnswer>;
  /**
   * What sits beside this view (`beside.list`, CONTRACT § 5): the web pages, notes, tasks, events, files… open next to it on
   * screen, by id and title only, in on-screen order, at most six. Only the Agent is answered; any other app, an older shell and
   * a slow answer give `[]`. No thing's words are here: read them with its app's own read action.
   */
  besideViews(): Promise<BesideView[]>;
  /**
   * Say which one thing of this app's own the view has open (a task, an event, a PDF, a file, an app being made), or null for
   * none, so that an Agent beside it can offer it (`beside.item`, CONTRACT § 5). Its kind, its ids and its title go, never its
   * words. Leave out what only the person may see. A repeat is not sent again, and an older shell ignores it.
   *
   * It answers a function that takes it back, for an effect: `useEffect(() => mini.ui.besideItem(item), [item?.id, item?.title])`.
   */
  besideItem(item: BesideItem | null): () => void;
}

/** A view beside the asking one: a Browser page (its active tab), a Notes note, or the thing another app says it has open. Mirrors ui/shell/src/state/besideViews.ts. */
export type BesideView =
  | { kind: "page"; itemId: string; tabId: string; title: string; host: string }
  | { kind: "note"; itemId: string; noteId: string; title: string }
  | { kind: "item"; itemId: string; title: string; item: BesideItem };

/** At most this many views come back, and a title is cut to this many characters. */
export const BESIDE_VIEWS_MAX = 6;
const BESIDE_TITLE_MAX = 120;
/** The shell may take a moment while it answers; past this the answer counts as none. */
export const BESIDE_VIEWS_TIMEOUT_MS = 3000;

const word = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.slice(0, max) : undefined);

/** The shell's `beside.list.result`, read strictly: only rows of a known kind with their ids, each thing once, bounded. */
export function readBesideViews(r: unknown): BesideView[] {
  const list = r && typeof r === "object" ? (r as { views?: unknown }).views : undefined;
  if (!Array.isArray(list)) return [];
  const out: BesideView[] = [];
  const seen = new Set<string>();
  for (const v of list) {
    if (out.length >= BESIDE_VIEWS_MAX) break;
    if (!v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    const itemId = word(o.itemId, 200), title = word(o.title, BESIDE_TITLE_MAX);
    if (!itemId || !title) continue;
    if (o.kind === "page") {
      const tabId = word(o.tabId, 200), host = word(o.host, 253);
      if (!tabId || !host || seen.has(`p:${tabId}`)) continue;
      seen.add(`p:${tabId}`);
      out.push({ kind: "page", itemId, tabId, title, host });
    } else if (o.kind === "note") {
      const noteId = word(o.noteId, 200);
      if (!noteId || seen.has(`n:${noteId}`)) continue;
      seen.add(`n:${noteId}`);
      out.push({ kind: "note", itemId, noteId, title });
    } else if (o.kind === "item") {
      const item = readBesideItem(o.item), key = item && `i:${sourceKey(item)}`;
      if (!item || !key || seen.has(key)) continue;
      seen.add(key);
      out.push({ kind: "item", itemId, title, item });
    }
  }
  return out;
}

const ROOM_ASK_REASONS: readonly RoomAskRefusal[] = ["declined", "refused", "busy", "failed"];
/** The person may leave the shell's card up a while; past this the ask counts as refused (an older shell never answers). */
export /** The shell answers at once. An older one never does, and the press is worth nothing after a few seconds. */
const OPEN_OUTSIDE_TIMEOUT_MS = 800;
const ROOM_ASK_TIMEOUT_MS = 15 * 60_000;

/** A paste check runs while the person looks at the box: past this the shell's answer counts as none. */
export const ROOM_PASTE_TIMEOUT_MS = 3000;

/** The shell's `room.paste.result`, read strictly: a Room only with a non-empty id and name, `here` only as `true`. */
export function readRoomPaste(r: unknown): RoomPasteAnswer {
  if (!r || typeof r !== "object") return {};
  const o = r as { here?: unknown; room?: unknown };
  if (o.here === true) return { here: true };
  const room = o.room as { id?: unknown; name?: unknown } | undefined;
  if (room && typeof room === "object" && typeof room.id === "string" && room.id && typeof room.name === "string" && room.name) {
    return { room: { id: room.id.slice(0, 64), name: room.name.slice(0, 120) } };
  }
  return {};
}

const dragStops = new WeakMap<Bridge, () => void>();

export function makeUi(bridge: Bridge, doc?: Document): MiniUi {
  // What the shell was last told is open here: it starts out knowing of none.
  let told: string | null = null;
  const tellItem = (item: BesideItem | null) => {
    const next = item && JSON.stringify(item);
    if (next === told) return;
    told = next;
    bridge.post("beside.item", { item });
  };
  return {
    ...makeOcclude(bridge),
    ...makeSelection(bridge),
    setTitle: (title, subtitle) => bridge.post("setTitle", { title, ...(subtitle !== undefined ? { subtitle } : {}) }),
    island: (state, text, progress) => bridge.post("island", { state, text, ...(progress !== undefined ? { progress } : {}) }),
    toast: (text, action, secondAction) => bridge.post("toast", { text, ...(action ? { action } : {}), ...(action && secondAction ? { secondAction } : {}) }),
    toastError: (text) => bridge.post("toast", { text, tone: "error" }),
    openView: (o) => {
      const { context, popout, ...rest } = o;
      const { ifOpen, beside, ...open } = rest;
      const there = context && typeof context.workspace === "string" && context.workspace ? { context: { ...context }, ...(beside ? { beside: true } : {}) } : {};
      bridge.post("openView", { ...open, ...(ifOpen ? { ifOpen: true } : {}), ...(popout ? { slot: "window" } : {}), ...there });
    },
    close: () => bridge.post("closeView"),
    async engineAction(req) {
      try {
        const r = await bridge.request("ui/engineAction", { ...req }, 10 * 60_000);
        return r.ok === true ? { ok: true, result: r.result } : { ok: false, error: typeof r.error === "string" ? r.error : "Engine action failed." };
      } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
    },
    setTabDrag(drag) {
      dragStops.get(bridge)?.();
      bridge.post("ui/tabDrag", { ...drag });
      if (!drag.active || !doc) return;
      const stop = () => {
        doc.removeEventListener("dragend", end, true);
        doc.removeEventListener("drop", clear, true);
        doc.removeEventListener("keydown", key, true);
        doc.defaultView?.removeEventListener("blur", clear);
        dragStops.delete(bridge);
      };
      const clear = () => { stop(); bridge.post("ui/tabDrag", { active: false }); };
      // Coordinates are relative to this iframe. The shell converts them to its viewport before offering a window.
      const end = (e: DragEvent) => { stop(); bridge.post("ui/tabDrag", { active: false, end: { x: e.clientX, y: e.clientY, unhandled: e.dataTransfer?.dropEffect === "none" } }); };
      const key = (e: KeyboardEvent) => { if (e.key === "Escape") clear(); };
      doc.addEventListener("dragend", end, true);
      doc.addEventListener("drop", clear, true);
      doc.addEventListener("keydown", key, true);
      doc.defaultView?.addEventListener("blur", clear);
      dragStops.set(bridge, stop);
    },
    focus: () => bridge.post("focus"),
    async contextMenu(items, at) {
      // The shell answers `commandResult {re, output: {selected: <item id> | null}}` (CONTRACT § 5).
      const r = await bridge.request("contextMenu", { items, ...(at ? { x: at.x, y: at.y } : {}) }, 60_000);
      const item = (r as any).output?.selected ?? (r as any).item ?? (r as any).output?.item ?? (r as any).output?.id;
      return typeof item === "string" ? item : null;
    },
    async askDeveloperMode() {
      // The person may take a while to answer.
      const r = (await bridge.request("developerMode.ask", {}, 10 * 60_000)) as any;
      return r.enabled === true ? { enabled: true } : { enabled: false, reason: r.reason === "locked" || r.reason === "error" ? r.reason : "declined" };
    },
    async openOutside(url) {
      try { return ((await bridge.request("open.outside", { url }, OPEN_OUTSIDE_TIMEOUT_MS)) as any).ok === true; } catch { return false; }
    },
    async askInRoom(room, text, opts) {
      try {
        const r = (await bridge.request("room.ask", { room, text, ...(opts?.fresh ? { fresh: true } : {}) }, ROOM_ASK_TIMEOUT_MS)) as any;
        if (r.ok === true) return { ok: true };
        return { ok: false, reason: ROOM_ASK_REASONS.includes(r.reason) ? r.reason : "refused" };
      } catch { return { ok: false, reason: "refused" }; }
    },
    async pasteRoom(text) {
      const t = typeof text === "string" ? text.slice(0, ROOM_PASTE_TEXT_MAX) : "";
      if (!t.trim()) return {};
      try {
        return readRoomPaste(await bridge.request("room.paste", { text: t }, ROOM_PASTE_TIMEOUT_MS));
      } catch { return {}; }
    },
    async besideViews() {
      try { return readBesideViews(await bridge.request("beside.list", {}, BESIDE_VIEWS_TIMEOUT_MS)); } catch { return []; }
    },
    besideItem(item) {
      const open = readBesideItem(item), mine = open && JSON.stringify(open);
      tellItem(open);
      return () => { if (mine && told === mine) tellItem(null); };
    },
    async rect() {
      const r = (await bridge.request("requestRect")) as any;
      return frameRect(r);
    },
  };
}
