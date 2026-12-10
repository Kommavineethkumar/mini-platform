// Getting around a board: the command menu, presenting frames as slides, and links to a frame or a selection.
// App.tsx calls `useNavigation` once with what it already has and mounts what comes back; everything else is here
// and in commands.ts, boardCommands.ts, slides.ts, links.ts and fit.ts.
//
// Keys. The shell keeps Mod+K (and Mod+Shift+K) for its own palette and takes them even while an app has focus
// (sdk/types/shellKeys.ts, SHELL_KEYS), so the Canvas's menu opens on Mod+J, and on "/" while the board has focus.
// Links. A link is view params (links.ts): the shell hands them over as `mini.view.params` and `view.params`.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { IconButton, formatShortcut } from "@mini/kit";
import { mini, type Kv } from "@mini/sdk";
import { boardCommands, frameCommands, registerAll, type BoardActions, type PanelEntry } from "./boardCommands";
import { CommandMenu } from "./CommandMenu";
import { commands, pushRecent, readRecents, type Command, type CommandContext } from "./commands";
import { boundsOfAll, fitViewport, type BoundsSource } from "./fit";
import { LINK_GONE, encodeLink, linkOfParams, resolveLink, type LinkTarget } from "./links";
import type { Doc, DocOp, ShapeId, Tree } from "./model";
import { PresentMode } from "./PresentMode";
import { slideOrder, slidesSkipped, toggleSkip, type PresentState } from "./slides";
import type { Tool, Viewport } from "./tools";
import "./navigation.css";

/** The menu's own key, in the platform's spelling. */
export const MENU_SHORTCUT = "Mod+J";
/** Where the recently used commands are kept on this device. */
export const RECENTS_KEY = "canvas.commands.recent";

export interface NavigationHost {
  /** The board has loaded (a link waits for this). */
  ready: boolean;
  readOnly: boolean;
  selection: readonly ShapeId[];
  /** The layout as it is drawn now: read on every use, never kept. */
  layout: () => BoundsSource & { doc: Doc; tree: Tree };
  stage: () => HTMLElement | null;
  viewport: () => Viewport;
  setViewport: (v: Viewport, immediate?: boolean) => void;
  setSelection: (ids: ShapeId[]) => void;
  /** Change the board, as one undo step. False when nothing was written (a view-only board). */
  commit: (ops: DocOp[]) => boolean;
  zoom: { min: number; max: number };
  /** The copy board this view shows, or null for the shared board. */
  board: string | null;
  frameName: (id: ShapeId) => string;
  toast: (text: string) => void;
  say: (text: string) => void;
  kv?: Kv | undefined;
  tools: readonly { value: Tool; label: string; key: string }[];
  setTool: (tool: Tool) => void;
  travel: (dir: "undo" | "redo") => void;
  canUndo: boolean;
  canRedo: boolean;
  removeSelection: () => void;
  duplicateSelection: () => void;
  reorderSelection: (side: "front" | "back") => void;
  zoomBy: (factor: number) => void;
  fit: () => void;
  panels: readonly PanelEntry[];
}

export interface Navigation {
  /** A presentation is running: the host hides its editing chrome. */
  presenting: boolean;
  /** View params handed over while the Canvas is open: follows them when they are a link, ignores them otherwise. */
  openParams: (params: unknown) => void;
  /** The toolbar's buttons for the menu and for presenting. */
  toolbar: ComponentChildren;
  /** The menu and the presentation, when open. */
  overlay: ComponentChildren;
}

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* no clipboard grant here: the older way */ }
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

export function useNavigation(host: NavigationHost): Navigation {
  const [menuOpen, setMenuOpen] = useState(false);
  const [show, setShow] = useState<{ from: ShapeId | null } | null>(null);
  const [recents, setRecents] = useState<string[]>([]);
  const [registered, setRegistered] = useState(0);
  const [pending, setPending] = useState<LinkTarget | null>(() => {
    try { return linkOfParams(mini.view.params); } catch { return null; /* not hosted yet */ }
  });
  const live = useRef(host);
  live.current = host;
  const presenting = show !== null;
  const before = useRef<{ viewport: Viewport; selection: ShapeId[] } | null>(null);
  const slide = useRef<PresentState>({ slide: null, index: 0 });

  const { doc, tree } = host.layout();
  const order = slideOrder(doc, tree);
  const name = (id: ShapeId): string => doc.get(id)?.text?.trim() || host.frameName(id);

  /** Pan and zoom so these shapes fill the stage. False when none of them has a box. */
  const frameOn = (ids: readonly ShapeId[], pad: number, cap = Infinity): boolean => {
    const h = live.current, st = h.stage();
    const b = boundsOfAll(h.layout(), ids);
    if (!b) return false;
    const w = st?.clientWidth ?? 0, ht = st?.clientHeight ?? 0;
    if (w && ht) h.setViewport(fitViewport(b, { width: w, height: ht, pad, zoomMin: h.zoom.min, zoomMax: Math.min(h.zoom.max, cap) }), true);
    return true;
  };
  const goTo = (ids: readonly ShapeId[]) => {
    const h = live.current, there = ids.filter((id) => h.layout().doc.has(id));
    if (!there.length) return;
    frameOn(there, 40, 1);
    h.setSelection(there);
  };
  const copyLink = (ids: readonly ShapeId[], what: "frame" | "selection") => {
    const h = live.current, link = encodeLink(ids, h.board);
    if (!link) return;
    void copyText(link).then((ok) => {
      const said = ok ? (what === "frame" ? "Link to this frame copied." : "Link to the selection copied.") : "Couldn't copy the link.";
      if (ok) live.current.say(said); else live.current.toast(said);
    });
  };
  const present = (from: ShapeId | null) => {
    const h = live.current;
    if (before.current === null) before.current = { viewport: { ...h.viewport() }, selection: [...h.selection] };
    // Selection outlines are editing chrome too. Presence only: nothing is written to the board.
    if (h.selection.length) h.setSelection([]);
    setMenuOpen(false);
    setShow({ from });
  };
  const leave = () => {
    const was = before.current, h = live.current;
    before.current = null;
    setShow(null);
    if (!was) return;
    h.setViewport(was.viewport, true);
    const still = was.selection.filter((id) => h.layout().doc.has(id));
    if (still.length) h.setSelection(still);
  };

  const actions = (): BoardActions => {
    const h = live.current;
    return {
      tools: h.tools, setTool: h.setTool, travel: h.travel, canUndo: h.canUndo, canRedo: h.canRedo,
      removeSelection: h.removeSelection, duplicateSelection: h.duplicateSelection, reorderSelection: h.reorderSelection,
      selectAll: () => h.setSelection([...h.layout().tree.order]),
      zoomBy: h.zoomBy, fit: h.fit, panels: h.panels,
      present, hasSlides: slideOrder(h.layout().doc, h.layout().tree).length > 0, copyLink, goTo,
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
  const available = useMemo(() => (menuOpen ? commands.available(ctx) : []), [menuOpen, registered, host.selection, host.readOnly, doc, presenting, host.canUndo, host.canRedo, host.panels]);

  const run = (command: Command) => {
    setMenuOpen(false);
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
      const chord = mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "j";
      const slash = !mod && !e.altKey && e.key === "/" && !isTyping(t) && !t?.closest?.('[role="dialog"], [role="alertdialog"]');
      if (!chord && !slash) return;
      e.preventDefault(); e.stopPropagation();
      setMenuOpen((open) => !open);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // A link that arrives while the Canvas is open: the shell hands new view params to the view that is already there.
  // App.tsx has the one `view.params` listener (a host may keep one handler per event) and passes them here.
  const openParams = useCallback((params: unknown) => {
    const target = linkOfParams(params);
    if (target) setPending(target);
  }, []);
  // Followed once the board has loaded: there, or gone with a notice and the board as it opens anyway.
  useEffect(() => {
    if (!pending || !host.ready) return;
    setPending(null);
    const found = resolveLink(pending, live.current.layout().doc);
    if (found.kind === "gone") { live.current.toast(LINK_GONE); return; }
    goTo(found.ids);
    if (found.missing) live.current.say(found.missing === 1 ? "One linked shape was deleted." : `${found.missing} linked shapes were deleted.`);
  }, [pending, host.ready]);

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
  useEffect(() => { if (presenting && shown) frameOn([shown], 24); }, [presenting, shown, boxKey, stageSize, slideTick]);

  const hasSlides = order.length > 0;
  const toolbar = (
    <span class="group">
      <IconButton icon="search" label="Command menu" title={`Command menu (${formatShortcut(MENU_SHORTCUT)})`} haspopup="dialog" expanded={menuOpen} onClick={() => setMenuOpen(true)} />
      <IconButton icon="play" label="Present frames as slides" disabled={!hasSlides} onClick={() => { const [one] = host.selection; present(one && host.selection.length === 1 && order.includes(one) ? one : null); }} />
    </span>
  );
  const overlay = (
    <>
      {show && (
        <PresentMode order={order} skipped={slidesSkipped(doc, order)} name={name} from={show.from} onExit={leave}
          onSkip={host.readOnly ? undefined : (id) => { live.current.commit(toggleSkip(live.current.layout().doc, id)); }}
          onSlide={(s) => { slide.current = s; setSlideTick((n) => n + 1); }} />
      )}
      {menuOpen && <CommandMenu commands={available} recents={recents} onRun={run} onClose={() => setMenuOpen(false)} />}
    </>
  );
  return { presenting, openParams, toolbar, overlay };
}
