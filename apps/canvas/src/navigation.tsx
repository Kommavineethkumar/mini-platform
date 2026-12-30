// Getting around a board: the command menu, presenting frames as slides, and links to a frame or a selection.
// App.tsx calls `useNavigation` once with what it already has and mounts what comes back; everything else is here
// and in commands.ts, boardCommands.ts, slides.ts, links.ts and fit.ts.
//
// Keys. The shell keeps Mod+K (and Mod+Shift+K) for its own palette and takes them even while an app has focus
// (sdk/types/shellKeys.ts, SHELL_KEYS), so the Canvas's menu opens on Mod+J, and on "/" while the board has focus.
// Links. A link is view params (links.ts): the shell hands them over as `mini.view.params` and `view.params`.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, IconButton } from "@mini/kit";
import { mini, type Kv } from "@mini/sdk";
import type { CollabPeer } from "@mini/types";
import { livePresent } from "./collab";
import { clipOps } from "./clip";
import type { EditConfirmation } from "./edits";
import { boardCommands, frameCommands, registerAll, type BoardActions, type PanelEntry } from "./boardCommands";
import { CommandMenu } from "./CommandMenu";
import { aboutSelection, commands, pushRecent, readRecents, type Command, type CommandContext } from "./commands";
import { boundsOfAll, fitViewport, type BoundsSource } from "./fit";
import { letterKey } from "./letterKey";
import { LINK_ELSEWHERE, LINK_GONE, LINK_HELD, LINK_NO_BOARD, LINK_NO_TEAM_BOARD, encodeLink, linkIsHere, linkOfParams, linkTooMany, planLink, resolveLink, wholeBoardOf, type LinkPlace, type LinkTarget } from "./links";
import { frameOf } from "./review";
import { easeInOutCubic, SLIDE_EASE_MS } from "./motion";
import { selectable } from "./layerFlags";
import { textOf, type Doc, type DocOp, type ShapeId, type Tree } from "./model";
import { lateView } from "./late";
import type { PresentModeProps } from "./PresentMode";
import { slideOrder, slidesSkipped, toggleSkip, type PresentState } from "./slides";
import { isTeamBoard } from "./teamBoards";
import type { Tool, Viewport } from "./tools";
import type { EaseHow } from "./useViewport";
import "./navigation.css";

const PresentMode = lateView("Presenting", () => import("./PresentMode").then((m) => m.PresentMode), (p: PresentModeProps) => p.onExit());
const SLIDE_GLIDE: EaseHow = { ms: SLIDE_EASE_MS, curve: easeInOutCubic, keepOnPress: true };

/**
 * Presenting: how much of the stage's top and bottom the slide counter and the presenting bar (PresentMode.tsx) cover,
 * so a slide is fitted between them instead of under them. Zero where they are not laid out.
 */
function presentClear(stage: HTMLElement | null): { top: number; bottom: number } {
  const app = stage?.closest(".canvas-app");
  if (!stage || !app) return { top: 0, bottom: 0 };
  const s = stage.getBoundingClientRect();
  const box = (sel: string) => { const r = app.querySelector(sel)?.getBoundingClientRect(); return r && r.height > 0 ? r : null; };
  const counter = box(".canvas-present-counter"), bar = box(".canvas-present .canvas-present-bar");
  return { top: counter ? Math.max(0, counter.bottom - s.top) : 0, bottom: bar ? Math.max(0, s.bottom - bar.top) : 0 };
}

/** The menu's own key, in the platform's spelling. */
export const MENU_SHORTCUT = "Mod+J";
/** Where the recently used commands are kept on this device. */
export const RECENTS_KEY = "canvas.commands.recent";

export interface NavigationHost {
  /** The board has loaded (a link waits for this). */
  ready: boolean;
  /** Local layout and teammate presence may be stale until the shared Canvas reconnects. */
  boardOffline?: boolean;
  readOnly: boolean;
  selection: readonly ShapeId[];
  /** The layout as it is drawn now: read on every use, never kept. */
  layout: () => BoundsSource & { doc: Doc; tree: Tree };
  stage: () => HTMLElement | null;
  viewport: () => Viewport;
  setViewport: (v: Viewport, immediate?: boolean) => void;
  /** Go to `v` with the picture gliding there (useViewport). Absent: the slide changes at once. */
  easeTo?: ((v: Viewport, how?: EaseHow) => void) | undefined;
  setSelection: (ids: ShapeId[]) => void;
  /** Change the board, as one undo step. False when nothing was written (a view-only board). */
  commit: (ops: DocOp[]) => boolean;
  commitConfirmed(ops: DocOp[]): Promise<EditConfirmation>;
  skipStillPending(id: ShapeId): boolean;
  zoom: { min: number; max: number };
  /** The copy or team board this view shows, or null for the shared board. */
  board: string | null;
  /** Where this Canvas is open (the workspace, and the project of a project's board): written into a link, and checked on one that arrives. */
  place: () => LinkPlace | null;
  /** Keep clipboard fallback and feedback on the reviewed readable opening, including its board generation. */
  linkCopyTarget: () => (() => boolean) | null;
  /** Checking a copy may take time. Only the current link may switch boards after the check. */
  /** "followed": it moved to another workspace, and Mini opened it there. */
  boardOnDevice: (board: string | null) => Promise<boolean | "followed">;
  openBoard: (board: string | null) => void;
  /** Put away what a link would otherwise lose or hide before it is followed: the text being typed is kept, board history is left. */
  settle: () => void;
  /** Don't replace the board underneath a newer inline edit, its confirmation, or its unsaved text copy. */
  inlineLinkHold?: "editing" | "saving" | "recovery" | null;
  frameName: (id: ShapeId) => string;
  toast: (text: string) => void;
  /** Read out only, for what the board shows by itself. */
  say: (text: string) => void;
  /** Something went as asked and nothing on the board shows it: said in sight, in passing. */
  done: (text: string) => void;
  kv?: Kv | undefined;
  tools: readonly { value: Tool; label: string; key: string }[];
  setTool: (tool: Tool) => void;
  travel: (dir: "undo" | "redo") => void;
  canUndo: boolean;
  canRedo: boolean;
  removeSelection: () => void;
  duplicateSelection: () => void;
  reorderSelection: (side: "front" | "back") => void;
  walk?: ((dir: 1 | -1) => void) | undefined;
  zoomBy: (factor: number) => void;
  fit: () => void;
  /** The overview in the stage's corner (Overview.tsx): whether it is wanted, and the switch. */
  overview?: { on: boolean; set(on: boolean): void } | undefined;
  panels: readonly PanelEntry[];
  /** The people here now. One whose presence carries a presentation can be followed. Absent: nobody to follow. */
  peers?: readonly Pick<CollabPeer, "session" | "name" | "live">[] | undefined;
  /** Tell teammates where this person's presentation stands, or (null) that it is over. Presence only. */
  present?: ((state: PresentState | null) => void) | undefined;
  /** A frame's speaker notes (Labs, speakerNotes.ts), shown to the person presenting. Absent while the switch is off. */
  speakerNotes?: ((id: ShapeId) => string) | undefined;
  /** The paired phone (`mini.phone`), which steers the show while this person presents. */
  phone?: PresentModeProps["phone"];
}

export interface Navigation {
  /** A presentation is running, this person's or one they follow: the host hides its editing chrome. */
  presenting: boolean;
  /** View params handed over while the Canvas is open: follows them when they are a link, ignores them otherwise. */
  openParams: (params: unknown) => void;
  /** A replacement generation must not inherit the previous board's slideshow or its saved selection. */
  retirePresentation(): void;
  /** Opens the command menu (the board's More menu has a row for it). */
  openMenu: () => void;
  /** The command menu is open. */
  menuOpen: boolean;
  /** The board has frames to present. */
  canPresent: boolean;
  /** Presents the frames as slides, from the one selected frame when there is one. */
  startPresent: () => void;
  /** The menu and the presentation, when open. */
  overlay: ComponentChildren;
  /** Copy a link to these shapes (the toolbar's Copy link for a selection or one frame), as the command menu does. */
  copyLink(ids: readonly ShapeId[], what: "frame" | "selection"): void;
  /** Pan and zoom to these shapes and select them (Zoom to selection). */
  goTo(ids: readonly ShapeId[]): void;
  /** The commands used last, newest first (what the menu shows under Recent). */
  recents: readonly string[];
  /** Runs a command from outside the menu (the liquid selection bar), and remembers it under Recent as the menu does. */
  runCommand(command: Command): void;
}

export async function copyText(text: string, current = () => true): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* no clipboard grant here: the older way */ }
  if (!current()) return false;
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    const ok = typeof document.execCommand === "function" && document.execCommand("copy");
    ta.remove();
    return !!ok;
  } catch { return false; }
}

export const isTyping = (t: HTMLElement | null): boolean => !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);

/** A dialog other than the command menu is up: it may hold work in progress that only it knows of. */
const dialogOpen = (): boolean =>
  typeof document !== "undefined" && [...document.querySelectorAll('[aria-modal="true"]')].some((el) => !el.closest(".canvas-cmd") && !el.querySelector(".canvas-cmd"));

function afterDialog(wake: () => void): () => void {
  const watcher = new MutationObserver(() => { if (!dialogOpen()) wake(); });
  watcher.observe(document.body, { childList: true, subtree: true, attributeFilter: ["aria-modal"] });
  return () => watcher.disconnect();
}

/** A link without a place is local to where it arrives, not wherever a slow device check finishes. */
function linkAt(params: unknown, here: LinkPlace | null): LinkTarget | null {
  const target = linkOfParams(params);
  return target && !target.place ? { ...target, place: here } : target;
}

export function useNavigation(host: NavigationHost): Navigation {
  const [menu, showMenu] = useState<symbol>();
  const activeMenu = useRef<symbol>();
  const menuOpen = menu !== undefined;
  const setMenuOpen = (open: boolean) => {
    activeMenu.current = open ? activeMenu.current ?? Symbol() : undefined;
    showMenu(activeMenu.current);
  };
  const [show, setShow] = useState<{ from: ShapeId | null } | null>(null);
  const [recents, setRecents] = useState<string[]>([]);
  const [registered, setRegistered] = useState(0);
  /** A link that has arrived and is not acted on yet: the one the Canvas was opened with, or one handed over since. */
  const [arrived, setArrived] = useState<LinkTarget | null>(() => {
    try { return linkAt(mini.view.params, host.place()); } catch { return null; /* not hosted yet */ }
  });
  /** A link whose board is the one on screen, waiting for it to load. */
  const [checked, setChecked] = useState<LinkTarget | null>(null);
  const [pending, setPending] = useState<LinkTarget | null>(null);
  /** Each arrival has its own identity, even before the effect runs or a dialog lets it proceed. */
  const latestLink = useRef(arrived);
  useEffect(() => () => { latestLink.current = null; activeMenu.current = undefined; }, []);
  const copySeq = useRef(0);
  const [dialogs, setDialogs] = useState(0);
  const live = useRef(host);
  live.current = host;
  const currentLink = (target: LinkTarget) => latestLink.current === target && linkIsHere(target, live.current.place());
  // Following a presenter: whose show (their session), and the name to say when it ends. Local, like `show`.
  const [followed, setFollowed] = useState<{ session: string; name: string } | null>(null);
  const [dismissed, setDismissed] = useState<readonly string[]>([]);
  const presenters = (host.peers ?? []).flatMap((p) => { const state = livePresent(p); return state ? [{ session: p.session, name: p.name, state }] : []; });
  const leader = followed ? presenters.find((p) => p.session === followed.session) ?? null : null;
  const presenting = show !== null || followed !== null;
  const before = useRef<{ viewport: Viewport; selection: ShapeId[]; top: number; up: number | null } | null>(null);
  const slide = useRef<PresentState>({ slide: null, index: 0 });
  const pendingSkips = useRef(new Map<ShapeId, { previous: boolean; settled: boolean }>());
  const [, redrawSkips] = useState(0);

  useLayoutEffect(() => {
    for (const [id, pending] of pendingSkips.current) {
      if (pending.settled && !live.current.skipStillPending(id)) pendingSkips.current.delete(id);
    }
  });
  const { doc, tree } = host.layout();
  const order = slideOrder(doc, tree);
  const name = (id: ShapeId): string => textOf(doc.get(id))?.trim() || host.frameName(id);

  const stageTop = () => live.current.stage()?.getBoundingClientRect().top ?? 0;
  /** Pan and zoom so these shapes fill the stage. False when none of them has a box. */
  const frameOn = (ids: readonly ShapeId[], pad: number, cap = Infinity, glide?: EaseHow, clear?: { top: number; bottom: number }): boolean => {
    const h = live.current, st = h.stage();
    const b = boundsOfAll(h.layout(), ids);
    if (!b) return false;
    const w = st?.clientWidth ?? 0, ht = st?.clientHeight ?? 0;
    if (!w || !ht) return true;
    // A band kept clear at the top and the bottom (presenting: the slide counter and the bar) is left out of the fit,
    // unless it would take more than half the stage.
    const keep = clear && clear.top + clear.bottom < ht / 2 ? clear : { top: 0, bottom: 0 };
    const fitted = fitViewport(b, { width: w, height: ht - keep.top - keep.bottom, pad, zoomMin: h.zoom.min, zoomMax: Math.min(h.zoom.max, cap) });
    const to = { ...fitted, y: fitted.y - keep.top / fitted.zoom };
    if (glide && h.easeTo) h.easeTo(to, glide); else h.setViewport(to, true);
    return true;
  };
  const goTo = (ids: readonly ShapeId[]) => {
    const h = live.current, there = ids.filter((id) => h.layout().doc.has(id));
    if (!there.length) return;
    frameOn(there, 40, 1);
    h.setSelection(there);
  };
  const copyLink = (ids: readonly ShapeId[], what: "frame" | "selection") => {
    const h = live.current, { doc: d, tree: t } = h.layout();
    const target = h.linkCopyTarget();
    if (!h.ready || !target?.()) return;
    // The clicked toolbar can still show a selection that a teammate has already changed.
    if (ids.some(id => !d.has(id))) {
      h.toast(what === "frame" ? "That frame is no longer on this board." : "The selection changed. Select what you want to share and copy the link again.");
      return;
    }
    // A link never names only some of what was selected: past its limit it names the one frame they all sit in, or there is no link.
    const plan = what === "frame" ? { kind: "shapes" as const, ids: [...ids] } : planLink(ids, (id) => frameOf(d, t, id));
    if (plan.kind === "none") return;
    if (plan.kind === "too_many") { h.toast(linkTooMany(plan.count)); return; }
    const place = h.place();
    const link = encodeLink(plan.kind === "frame" ? [plan.frame] : plan.ids, h.board, place);
    if (!link) return;
    const copied = plan.kind === "frame"
      ? `Link to the frame "${name(plan.frame)}" copied. It holds all ${plan.count} selected shapes, more than a link can name.`
      : what === "frame" ? "Link to this frame copied." : "Link to the selection copied.";
    const request = ++copySeq.current;
    const current = () => {
      const now = live.current, here = now.place();
      return request === copySeq.current && now.board === h.board && target() &&
        here?.workspace === place?.workspace && here?.project === place?.project;
    };
    void copyText(link, current).then((ok) => {
      if (!current()) return;
      // The frame in place of the selection is news the person must see before they send the link, so it is shown, not only announced.
      if (ok && plan.kind !== "frame") live.current.done(copied); else live.current.toast(ok ? copied : "Couldn't copy the link.");
    });
  };
  /** Into the presented view, this person's show or one they follow: what to come back to is kept once. */
  const enter = () => {
    const h = live.current;
    if (before.current === null) before.current = { viewport: { ...h.viewport() }, selection: [...h.selection], top: stageTop(), up: null };
    // Selection outlines are editing chrome too. Presence only: nothing is written to the board.
    if (h.selection.length) h.setSelection([]);
    setMenuOpen(false);
  };
  const present = (from: ShapeId | null) => {
    enter();
    setFollowed(null);
    setShow({ from });
  };
  const follow = (who: { session: string; name: string }) => {
    // A notice can still receive an activation in the turn that entered another presentation.
    if (before.current || live.current.boardOffline || !live.current.peers?.some(peer => peer.session === who.session && livePresent(peer))) return;
    enter();
    setShow(null);
    slide.current = { slide: null, index: 0 };
    setFollowed({ session: who.session, name: who.name });
  };
  const resetPresentation = () => {
    const was = before.current;
    before.current = null;
    if (show && was) live.current.present?.(null);
    setShow(null);
    setFollowed(null);
    slide.current = { slide: null, index: 0 };
    return was;
  };
  const leave = () => {
    const h = live.current;
    if (followed || show) {
      const stage = h.stage();
      const view = stage?.closest(".canvas-app")?.querySelector(followed ? ".canvas-present[data-following]" : ".canvas-present:not([data-following])");
      // The focused control is about to vanish. Return to the board only when focus is still in that view.
      if (view?.contains(view.ownerDocument.activeElement)) {
        stage?.querySelector<HTMLCanvasElement>("canvas:not([hidden])")?.focus({ preventScroll: true });
      }
    }
    const was = resetPresentation();
    if (!was) return;
    // Back to where the person stood, as they were brought here: gliding, so it is plain where on the board the slide was.
    if (h.easeTo) h.easeTo(was.viewport, { ms: SLIDE_EASE_MS, curve: easeInOutCubic, ...(was.up ? { stageBy: was.up } : {}) }); else h.setViewport(was.viewport, true);
    const still = was.selection.filter((id) => h.layout().doc.has(id));
    if (still.length) h.setSelection(still);
  };

  const retirePresentation = () => {
    pendingSkips.current.clear();
    resetPresentation();
  };
  const setSlideSkipped = (id: ShapeId, skip: boolean) => {
    const h = live.current, { doc, tree } = h.layout();
    if (!before.current || h.readOnly || pendingSkips.current.has(id) || !slideOrder(doc, tree).includes(id)) return;
    const previous = slidesSkipped(doc, [id]).has(id);
    if (previous === skip) return;
    const pending = { previous, settled: false };
    pendingSkips.current.set(id, pending);
    redrawSkips(n => n + 1);
    const settle = () => {
      if (pendingSkips.current.get(id) !== pending) return;
      pending.settled = true;
      // The SDK can settle the call while a durable offline queue still owns the optimistic value.
      if (!live.current.skipStillPending(id)) pendingSkips.current.delete(id);
      redrawSkips(n => n + 1);
    };
    void h.commitConfirmed(toggleSkip(doc, id)).then(settle, settle);
  };

  const actions = (): BoardActions => {
    const h = live.current;
    return {
      tools: h.tools, setTool: h.setTool, travel: h.travel, canUndo: h.canUndo, canRedo: h.canRedo,
      removeSelection: h.removeSelection, duplicateSelection: h.duplicateSelection, reorderSelection: h.reorderSelection,
      selectAll: () => h.setSelection(selectable(h.layout())),
      walk: (dir) => h.walk?.(dir), zoomBy: h.zoomBy, fit: h.fit, panels: h.panels, ...(h.overview ? { overview: h.overview } : {}),
      present, hasSlides: slideOrder(h.layout().doc, h.layout().tree).length > 0, copyLink, goTo,
      clipFrames: (ids, on) => { const ops = clipOps(h.layout().doc, ids, on); if (ops.length) h.commit(ops); },
    };
  };
  const act = useRef(actions);
  act.current = actions;

  // The registry is populated here, once: the standing commands, then one per frame as the board's frames change.
  useEffect(() => {
    const stop = commands.subscribe(() => setRegistered((n) => n + 1));
    const undo = registerAll(commands, boardCommands(() => act.current()));
    return () => { undo(); stop(); };
  }, []);
  const frames = [...tree.order].filter((id) => doc.get(id)?.kind === "frame").map((id) => ({ id, name: name(id) }));
  const framesKey = frames.map((f) => `${f.id}\u0000${f.name}`).join("\u0001");
  useEffect(() => registerAll(commands, frameCommands(frames, () => act.current())), [framesKey]);

  // Recently used commands, kept on this device.
  useEffect(() => {
    let gone = false;
    const kv = live.current.kv;
    if (!kv) return;
    void Promise.resolve().then(() => kv.get(RECENTS_KEY)).then((v) => { if (!gone) setRecents((now) => (now.length ? now : readRecents(v))); }).catch(() => { /* none kept */ });
    return () => { gone = true; };
  }, [host.kv]);

  const ctx: CommandContext = { selection: host.selection, readOnly: host.readOnly, doc, presenting };
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  // `registered` and the context's parts are what change which commands apply.
  const available = useMemo(() => (menuOpen ? commands.available(ctx) : []), [menuOpen, registered, host.selection, host.readOnly, doc, presenting, host.canUndo, host.canRedo, host.panels, host.overview?.on]);
  const about = useMemo(() => (menuOpen ? aboutSelection(commands, ctx) : undefined), [available]);

  const run = (command: Command) => {
    if (!menu || activeMenu.current !== menu) return;
    setMenuOpen(false);
    runCommand(command);
  };
  const runCommand = (command: Command) => {
    const next = pushRecent(recents, command.id);
    setRecents(next);
    const kv = live.current.kv;
    if (kv) void Promise.resolve().then(() => kv.set(RECENTS_KEY, next)).catch(() => { /* kept for this visit only */ });
    // After the menu has closed and handed focus back, so a command that moves focus keeps it.
    void Promise.resolve().then(() => command.run(ctxRef.current)).catch(() => live.current.toast(`"${command.label}" did not finish.`));
  };

  // The menu's key. Before the board's own keys, so it works from anywhere in the Canvas, the presentation included.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return;
      const mod = e.metaKey || e.ctrlKey, t = e.target as HTMLElement | null;
      const chord = mod && !e.altKey && !e.shiftKey && letterKey(e) === "j";
      const slash = !mod && !e.altKey && e.key === "/" && !isTyping(t) && !t?.closest?.('[role="dialog"], [role="alertdialog"]');
      if (!chord && !slash) return;
      e.preventDefault(); e.stopPropagation();
      // A non-command dialog owns the board until it closes, even if a disabled button dropped focus.
      if (dialogOpen()) return;
      setMenuOpen(activeMenu.current === undefined);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // A link that arrives while the Canvas is open: the shell hands new view params to the view that is already there.
  // App.tsx has the one `view.params` listener (a host may keep one handler per event) and passes them here.
  const openParams = useCallback((params: unknown) => {
    let target = linkAt(params, live.current.place());
    if (!target) {
      // A whole board (links.ts `wholeBoardOf`): gone to the same way, with no shapes to find once there.
      const board = wholeBoardOf((params as { params?: unknown } | null | undefined)?.params);
      if (board === undefined) return;
      target = { ids: [], board, place: live.current.place() };
    }
    latestLink.current = target;
    setChecked(null);
    setPending(null);
    setArrived(target);
  }, []);
  // A link is followed the same way whether the Canvas was opened with it or already open: go to its board, then to
  // its shapes. Nothing is lost on the way. The text being typed is kept and history and a presentation are left
  // (they are views, and the person asked for the link). A dialog may hold work only it knows of, so the link waits
  // for it to close; the command menu holds none and closes.
  useEffect(() => {
    if (!arrived || latestLink.current !== arrived) return;
    const h = live.current;
    if (!linkIsHere(arrived, h.place())) { setArrived(null); h.toast(LINK_ELSEWHERE); return; }
    if (dialogOpen()) {
      h.toast(LINK_HELD);
      return afterDialog(() => setDialogs(n => n + 1));
    }
    setArrived(null);
    setMenuOpen(false);
    h.settle();
    if (presenting) leave();
    if (arrived.board === h.board) { if (arrived.ids.length) setPending(arrived); return; }
    const noBoard = isTeamBoard(arrived.board) ? LINK_NO_TEAM_BOARD : LINK_NO_BOARD;
    void h.boardOnDevice(arrived.board).then((ok) => {
      if (!currentLink(arrived)) return;
      if (ok === "followed") return;
      if (!ok) { live.current.toast(noBoard); return; }
      setChecked(arrived);
    }, () => { if (currentLink(arrived)) live.current.toast(noBoard); });
  }, [arrived, dialogs]);
  // A slow copy check can finish after another editor opens. Keep the checked link, not a second device lookup.
  useEffect(() => {
    if (!checked) return;
    if (!currentLink(checked)) { setChecked(null); return; }
    const h = live.current;
    if (h.inlineLinkHold) return; // Only the person finishes the edit or dismisses its private recovery copy.
    if (dialogOpen()) {
      h.toast(LINK_HELD);
      return afterDialog(() => setDialogs(n => n + 1));
    }
    setChecked(null);
    if (checked.board !== h.board) h.openBoard(checked.board);
    if (checked.ids.length) setPending(checked);
  }, [checked, dialogs, host.inlineLinkHold]);
  const needsLiveLink = (found: ReturnType<typeof resolveLink>) => found.kind === "gone" || found.missing > 0;
  const pendingFound = pending && host.ready && pending.board === host.board && currentLink(pending) ? resolveLink(pending, doc) : null;
  const waitingForLink = !!(pendingFound && host.boardOffline && needsLiveLink(pendingFound));
  const editHoldingLink = ((checked && currentLink(checked)) || (pendingFound && pendingFound.kind !== "gone" && !waitingForLink))
    ? host.inlineLinkHold : null;
  // A complete cached link works offline; missing shapes can only be judged when the shared board is current.
  useEffect(() => {
    if (!pending || !host.ready || pending.board !== host.board) return;
    if (!currentLink(pending)) { setPending(null); return; }
    const found = resolveLink(pending, live.current.layout().doc);
    if (live.current.boardOffline && needsLiveLink(found)) return;
    // Reconnect can make the target available behind a newer inline edit. Wait without finishing it on the person's behalf.
    if (found.kind !== "gone" && live.current.inlineLinkHold) return;
    // A link deferred for reconnect can outlive the interaction it arrived in.
    if (dialogOpen()) {
      live.current.toast(LINK_HELD);
      return afterDialog(() => setDialogs(n => n + 1));
    }
    setPending(null);
    if (found.kind === "gone") { live.current.toast(LINK_GONE); return; }
    goTo(found.ids);
    if (found.missing) live.current.say(found.missing === 1 ? "One linked shape was deleted." : `${found.missing} linked shapes were deleted.`);
  }, [pending, host.ready, host.board, host.boardOffline, doc, dialogs, host.inlineLinkHold]);

  // While presenting, the slide stays fitted: as it changes, as a teammate moves or resizes its frame, as the stage resizes.
  const shown = presenting ? slide.current.slide : null;
  const box = shown ? boundsOfAll(host.layout(), [shown]) : null;
  const boxKey = box ? `${box.x},${box.y},${box.w},${box.h}` : "";
  const [stageSize, setStageSize] = useState("");
  const [slideTick, setSlideTick] = useState(0);
  useEffect(() => {
    if (!presenting) return;
    const st = live.current.stage();
    const measure = () => setStageSize(`${st?.clientWidth ?? 0}x${st?.clientHeight ?? 0}`);
    measure();
    const ro = st && typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    if (st) ro?.observe(st);
    window.addEventListener("resize", measure);
    return () => { ro?.disconnect(); window.removeEventListener("resize", measure); };
  }, [presenting]);
  // The view glides from slide to slide (instant with reduced motion); a key pressed on the way sets off from where the
  // picture is. A press on the stage is Next, so it does not cut the glide short. A layout effect: the glide starts in
  // the same task as the key (PresentMode reports the slide the same way), not after the next paint.
  // The toolbar is gone as the show begins, and the stage starts that much higher: the first glide sets off from where the
  // board was seen, and the one back (`leave`) allows for the toolbar's return.
  useLayoutEffect(() => {
    const was = before.current;
    if (!presenting || !shown || !was) return;
    const first = was.up === null;
    was.up ??= was.top - stageTop();
    frameOn([shown], 24, Infinity, first && was.up ? { ...SLIDE_GLIDE, stageBy: -was.up } : SLIDE_GLIDE, presentClear(live.current.stage()));
  }, [presenting, shown, boxKey, stageSize, slideTick]);

  // Following ends when the presenter stops or leaves: their presence no longer carries a presentation.
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  useEffect(() => {
    if (!followed || leader || host.boardOffline) return;
    const stillHere = live.current.peers?.some(peer => peer.session === followed.session);
    leaveRef.current();
    // The slides vanish at once, so why is said where it is seen.
    if (stillHere) live.current.done(`${followed.name} stopped presenting.`); else live.current.toast(`Lost contact with ${followed.name}’s presentation.`);
  }, [followed, leader, host.boardOffline]);
  // A notice someone closed comes back the next time that person presents.
  const presentingNow = presenters.map((p) => p.session).join("\u0001");
  useEffect(() => {
    setDismissed((was) => { const still = was.filter((s) => presentingNow.split("\u0001").includes(s)); return still.length === was.length ? was : still; });
  }, [presentingNow]);
  const offered = presenting || host.boardOffline ? [] : presenters.filter((p) => !dismissed.includes(p.session));

  // A teammate can withdraw the offer currently under the keyboard. Recover focus, not the old action.
  const offers = useRef<HTMLUListElement>(null);
  const previousOffers = offers.current;
  const active = previousOffers?.ownerDocument.activeElement;
  const activeRow = active && previousOffers?.contains(active) ? active.closest("li") : null;
  const offerIndex = activeRow && previousOffers ? [...previousOffers.children].indexOf(activeRow) : -1;
  useLayoutEffect(() => {
    if (presenting || menuOpen || !active || active.isConnected || offerIndex < 0) return;
    const doc = active.ownerDocument;
    if (doc.activeElement && doc.activeElement !== doc.body && doc.activeElement !== active) return;
    const rows = offers.current?.querySelectorAll<HTMLLIElement>("li");
    const fallback = rows?.[Math.min(offerIndex, rows.length - 1)] ??
      live.current.stage()?.querySelector<HTMLCanvasElement>("canvas:not([hidden])");
    fallback?.focus({ preventScroll: true });
  });

  const hasSlides = order.length > 0;
  const startPresent = () => { const [one] = host.selection; present(one && host.selection.length === 1 && order.includes(one) ? one : null); };
  const presenterSkipped = slidesSkipped(doc, order);
  // A skip changes what followers see, not just the checkbox. Hold the last deck until the write settles.
  const presenterPending = new Set<ShapeId>();
  for (const [id, { previous, settled }] of pendingSkips.current) {
    if (settled && !host.skipStillPending(id)) continue;
    presenterPending.add(id);
    if (previous) presenterSkipped.add(id); else presenterSkipped.delete(id);
  }
  const overlay = (
    <>
      {editHoldingLink && <p class="chat-note" role="status">{editHoldingLink === "editing" ? "Finish editing to open this Canvas link."
        : editHoldingLink === "saving" ? "Waiting for Canvas to confirm your text before opening this link."
          : "Review or dismiss the unsaved text before opening this Canvas link."}</p>}
      {waitingForLink && <div class="chat-note">
        <p role="status">Waiting to check this Canvas link after reconnecting.</p>
        <Button size="sm" kind="ghost" onClick={() => {
          if (!pending || latestLink.current !== pending) return;
          latestLink.current = null;
          setPending(null);
        }}>Cancel opening link</Button>
      </div>}
      {show && (
        <PresentMode order={order} skipped={presenterSkipped} name={name} deckFrameName={host.frameName} from={show.from} onExit={leave} notes={host.speakerNotes} phone={host.phone}
          skipPending={presenterPending} onSkip={host.readOnly ? undefined : setSlideSkipped}
          onSlide={(s) => { if (before.current) { slide.current = s; setSlideTick((n) => n + 1); live.current.present?.(s); } }} />
      )}
      {followed && !show && (
        // Until the effect above has ended a show whose presenter is gone, the view holds where it stood.
        <PresentMode order={order} skipped={slidesSkipped(doc, order)} name={name} onExit={leave}
          follow={{ name: followed.name, offline: host.boardOffline === true,
            state: host.boardOffline ? slide.current : leader?.state ?? { slide: null, index: 0 } }}
          onSlide={(s) => { if (before.current) { slide.current = s; setSlideTick((n) => n + 1); } }} />
      )}
      {/* Who is presenting, one line each: beside the board, never over it, and nothing waits on an answer. */}
      {offered.length > 0 && (
        <ul ref={offers} class="canvas-follow" role="status" aria-label="Presentations">
          {offered.map((p) => (
            <li key={p.session} tabIndex={-1}>
              <span class="canvas-follow-who">{p.name} is presenting</span>
              <Button size="sm" kind="ghost" onClick={() => follow(p)}>Follow</Button>
              <IconButton icon="x" label={`Dismiss: ${p.name} is presenting`} onClick={() => setDismissed((was) => [...was, p.session])} />
            </li>
          ))}
        </ul>
      )}
      {menuOpen && <CommandMenu commands={available} recents={recents} about={about} onRun={run} onClose={() => { if (activeMenu.current === menu) setMenuOpen(false); }} />}
    </>
  );
  return { presenting, openParams, retirePresentation, openMenu: () => setMenuOpen(true), menuOpen, canPresent: hasSlides, startPresent, overlay, copyLink, goTo, recents, runCommand };
}
