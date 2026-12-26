// Export: the toolbar's control. One button opens a menu: what to export (the selection, one frame, the whole board),
// whether the background is painted, and what to do with it (PNG file, SVG file, the frames as a PowerPoint file, PNG on
// the clipboard, and the same shapes as a Mermaid flowchart on the clipboard).
// With the Labs switch "Boards as notes, tables and files" it is a shorter menu: what to keep the board as, the downloads
// people use most, and "More…" for the rest in place.
// It reads the board when an item is chosen and never changes it, so it is there for someone who can only look, too.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { IconButton, MenuItem, MenuSep, Popover, Spinner } from "@mini/kit";
import type { TeamLook } from "@mini/types";
import type { CanvasRoom } from "./collab";
import { copyPng, downloadPng, downloadSlides, downloadSvg, pngSizeWords, type ExportResult } from "./exportImage";
import { boardText } from "./copyText";
import { useRestInPlace } from "./boardMenus";
import { exportName, scopeIds, type ExportScope } from "./exportScope";
import { buildTree, textOf, type Doc, type ShapeId } from "./model";
import type { Palette } from "./render";
import { slidesIn } from "./slides";
import { notesOf } from "./speakerNotes";
import { FRAME_LABEL } from "./textLayout";
import { keepChoice, readChoice } from "./deviceChoices";
import type { ThingsNow } from "./thingDraw";
import { WRITE_UP_LABEL } from "./WriteUpDialog";

export interface ExportMenuProps {
  /** Distinguishes boards even when their copied shape IDs are identical. */
  boardKey?: string;
  /** A restore can replace the board while keeping its room handle and key. */
  room?: Pick<CanvasRoom, "subscribe"> | null;
  /** The board as it is now; read when the menu opens and again when an item is chosen. */
  doc: () => Doc;
  selection: readonly ShapeId[];
  /** The theme's colours as the canvas has them now; null when they cannot be read yet. */
  palette: () => Palette | null;
  /** How the things of other apps are now, so a picture is the board as it is seen (thingDraw.ts). */
  things?: () => ThingsNow | null;
  /** The team whose workspace this is, for the slides' colour and logo; none in a personal workspace. */
  team?: () => TeamLook | null;
  /** Tells the person how it went: `ok` is false when nothing was exported. */
  say: (message: string, ok: boolean) => void;
  /** Copy these shapes as a Mermaid flowchart (mermaid.tsx); none means the whole board. Absent: the item is not offered. */
  onCopyMermaid?: (ids: readonly ShapeId[]) => void;
  /** Save these shapes as a file Canvas opens again (bring/boardFile.ts). Absent: the item is not offered. */
  onSaveBoard?: ((scope: ExportScope) => void) | undefined;
  /** Write these shapes up as a note (WriteUpDialog.tsx). Absent: the item is not offered. */
  onSaveNotes?: (scope: ExportScope) => void;
  /** The rows for a frame, or with null the whole board, kept as a note or a table (Labs, useCopies.tsx); they stand in for Save to Notes there. */
  keepAs?: ((frame: ShapeId | null) => { icon: string; label: string; run(): void }[]) | null;
  /** Open the Save to Files dialog (useSaveToFiles.tsx) for these shapes; `clear`: a see-through ground. Absent: the item is not offered. */
  onSaveFiles?: (scope: ExportScope, clear: boolean) => void;
  /** Given: no button is drawn, and this opens the menu under another one (the toolbar's More, in the narrowest pane). */
  opener?: { current: ((under: HTMLElement) => void) | null };
}

type ScopeKind = ExportScope["kind"];
interface ReviewedScope { kind: ScopeKind; frame: ShapeId | null; ids: readonly ShapeId[] }
const sameSelection = (a: readonly ShapeId[], b: readonly ShapeId[]): boolean => {
  if (!a.length || a.length !== b.length) return false;
  const ids = new Set(b);
  return a.every(id => ids.has(id));
};

/** The frame an export of "one frame" means: the selected frame, else the frame that holds the first selected shape. */
export function frameInFocus(doc: Doc, selection: readonly ShapeId[]): ShapeId | null {
  const picked = selection.find((id) => doc.get(id)?.kind === "frame");
  if (picked) return picked;
  const first = selection.find((id) => doc.has(id));
  const parent = first ? buildTree(doc).parents.get(first) : undefined;
  return parent && parent !== "root" && doc.get(parent)?.kind === "frame" ? parent : null;
}

type Format = "png" | "svg" | "pptx" | "copy";

/** How long the "Saved as …" notice stays before it leaves by itself (the same as the note after a delete). */
export const EXPORT_NOTICE_MS = 5000;
/** Where the see-through background is kept on this device (deviceChoices.ts). */
export const EXPORT_CLEAR_KEY = "canvas.exportClear";

/** What the Canvas says after an export: `name` is the file a download was offered under. */
export function exportSaid(what: Format, result: ExportResult, name = ""): string {
  if (result === "empty") return what === "copy" ? "Nothing to copy. Choose what to copy and try again." : "Nothing to export. Choose what to export and try again.";
  if (what === "copy") return result === "ok" ? "Copied as PNG." : "Could not copy the picture here. Download the PNG instead.";
  return result === "ok" ? `Saved as ${name}` : "Could not export. Try again.";
}

const ACTIONS = { png: ["download", "Download PNG"], svg: ["download", "Download SVG"], copy: ["copy", "Copy as PNG"] } as const;
// The menu is drawn outside the app's stylesheet, so the busy row is laid out here with tokens. The row keeps its height
// and the menu its fixed width, so nothing moves while it works; the kit's spinner stands still under reduced motion.
const BUSY_STYLE = { display: "inline-flex", alignItems: "center", gap: "var(--sp-1)", color: "var(--muted)" };
const SPIN_STYLE = { display: "inline-flex" };

export function ExportMenu(props: ExportMenuProps) {
  return <BoardExportMenu key={props.boardKey ?? ""} {...props} />;
}

function BoardExportMenu({ room, doc, selection, palette, things, team, say, onCopyMermaid, onSaveBoard, onSaveNotes, keepAs, onSaveFiles, opener }: ExportMenuProps) {
  const [at, setAt] = useState<{ x: number; y: number; id: symbol; /** See-through when the menu opened. */ clear: boolean } | null>(null);
  const openReview = useRef<symbol>();
  const present = useRef(true);
  const generation = useRef(0);
  const latestAnnouncement = useRef(0);
  useLayoutEffect(() => () => { openReview.current = undefined; present.current = false; }, []);
  useLayoutEffect(() => {
    const stop = room?.subscribe("replaced", () => {
      generation.current++;
      openReview.current = undefined;
      setAt(null);
      setBusy(null);
    });
    return () => { generation.current++; stop?.(); };
  }, [room]);
  // The export under way: its row says so and every export row waits, so one press makes one file. The menu closes when it is done.
  const [busy, setBusy] = useState<{ what: Format; id: symbol } | null>(null);
  const [picked, showPicked] = useState<ReviewedScope>({ kind: "board", frame: null, ids: [] });
  const latestPick = useRef(picked);
  const setPicked = (kind: ScopeKind, frame: ShapeId | null = null, ids: readonly ShapeId[] = []) => {
    const next = { kind, frame, ids };
    latestPick.current = next;
    showPicked(next);
  };
  // Whether the background is left out is kept on this device: who exports one see-through picture mostly wants the next one so too.
  const [transparent, setTransparent] = useState(() => readChoice(EXPORT_CLEAR_KEY) === "on");
  const latestBackground = useRef(transparent);
  const rest = useRestInPlace();

  const now = at ? doc() : null;
  const selected = now ? selection.filter((id) => now.has(id)) : [];
  const frame = now ? frameInFocus(now, selected) : null;
  const frameName = (frame && textOf(now?.get(frame))) || FRAME_LABEL.fallback;
  const can: Record<ScopeKind, boolean> = { selection: selected.length > 0, frame: frame !== null, board: (now?.size ?? 0) > 0 };
  const kind = picked.kind;
  const frameReviewed = kind === "frame" && frame !== null && frame === picked.frame;
  const selectionReviewed = kind === "selection" && sameSelection(selected, picked.ids);
  const canExport = kind === "frame" ? frameReviewed : kind === "selection" ? selectionReviewed : can.board;
  // Only the scopes that apply are offered. A scope picked earlier stays listed after it lapses, so Whole board is still
  // there to pick instead; with neither scope, the whole board is implied and the scope rows are not shown.
  const offer = { selection: can.selection || kind === "selection", frame: can.frame || kind === "frame" };
  const offerScopes = offer.selection || offer.frame;
  const working = busy && at && busy.id === at.id ? busy.what : null;
  // Frames are what slides are made of, so the row is there only when what is being exported holds one.
  const deckIds = now && canExport ? slidesIn(now, buildTree(now), kind === "frame" && frame ? { kind, id: frame } : kind === "selection" ? { kind, ids: selected } : { kind: "board" }) : [];
  const slides = deckIds.length, notes = now !== null && deckIds.some((id) => notesOf(now, id).trim() !== "");

  // How large the picture will be, said before it is saved: worked out again only when the board or the choice changes.
  const pngWords = useMemo(() => {
    const font = now && canExport ? palette()?.font : undefined;
    return now && font ? pngSizeWords(now, kind === "frame" && frame ? { kind, id: frame } : kind === "selection" ? { kind, ids: selected } : { kind: "board" }, font) : null;
  }, [now, canExport, kind, frame, selected.join(" ")]);
  // One frame selected and nothing else is that frame, whichever of the two scopes is picked.
  const about = kind === "board" ? null : kind === "frame" ? frame : selected.length === 1 && now?.get(selected[0] as ShapeId)?.kind === "frame" ? selected[0] ?? undefined : undefined;
  const kept = now && canExport && about !== undefined ? keepAs?.(about) : undefined;

  const close = (id: symbol | undefined): boolean => {
    if (!id || openReview.current !== id) return false;
    openReview.current = undefined;
    setAt(null);
    return true;
  };
  const open = (under: HTMLElement) => {
    if (close(openReview.current)) return;
    const r = under.getBoundingClientRect();
    const opened = doc();
    const ids = selection.filter(id => opened.has(id));
    setPicked(ids.length ? "selection" : "board", null, ids);
    // Read again: what was kept may have come in, or been changed on another board, since this was first drawn.
    latestBackground.current = readChoice(EXPORT_CLEAR_KEY) === "on";
    setTransparent(latestBackground.current);
    const id = Symbol();
    openReview.current = id;
    rest.fold();
    setAt({ x: r.left, y: r.bottom + 4, id, clear: latestBackground.current });
  };
  useLayoutEffect(() => {
    if (!opener) return;
    opener.current = open;
    return () => { opener.current = null; };
  });

  const scopeNow = (d: Doc): ExportScope | null => {
    const ids = selection.filter(id => d.has(id));
    const choice = latestPick.current;
    if (choice.kind === "selection") return sameSelection(ids, choice.ids) ? { kind: "selection", ids } : null;
    if (choice.kind === "frame") {
      const id = frameInFocus(d, ids);
      return id && id === choice.frame ? { kind: "frame", id } : null;
    }
    return d.size ? { kind: "board" } : null;
  };

  const run = (what: Format) => {
    const id = at?.id;
    if (!id || openReview.current !== id || busy?.id === id) return;
    const announcement = ++latestAnnouncement.current;
    const d = doc(), pal = palette();
    if (!pal) { close(id); say(exportSaid(what, "failed"), false); return; }
    const scope = scopeNow(d);
    if (!scope) { close(id); say(exportSaid(what, "empty"), false); return; }
    const named = scope.kind === "frame" ? textOf(d.get(scope.id)) || FRAME_LABEL.fallback : scope.kind;
    const name = what === "copy" ? "" : exportName(named, what);
    const opts = { palette: pal, background: !latestBackground.current, things: things?.() ?? null };
    const reviewed = generation.current;
    const current = () => present.current && reviewed === generation.current;
    const finish = (result: ExportResult) => {
      // The earlier export may finish normally; only its announcement is superseded.
      if (announcement === latestAnnouncement.current && current()) say(exportSaid(what, result, name), result === "ok");
    };
    const done = what === "pptx" ? downloadSlides(d, scope, pal, scope.kind === "frame" ? named : "Canvas", name, team?.(), current)
      : what === "png" ? downloadPng(d, scope, opts, name, current)
      : what === "svg" ? downloadSvg(d, scope, opts, name, current) : copyPng(d, scope, opts, current);
    // Written at once: there is nothing to wait for, so the menu simply closes.
    if (typeof done === "string") { close(id); finish(done); return; }
    setBusy({ what, id });
    void done.then((result) => {
      if (present.current) setBusy(b => (b?.id === id ? null : b));
      close(id);
      finish(result);
    });
  };

  const copyText = () => {
    if (!at || busy?.id === at.id || !close(at.id)) return;
    const announcement = ++latestAnnouncement.current, reviewed = generation.current;
    const report = (message: string, ok: boolean) => {
      // The clipboard call is deliberate and already handed off; only its notice can become stale.
      if (present.current && reviewed === generation.current && announcement === latestAnnouncement.current) say(message, ok);
    };
    const d = doc(), scope = scopeNow(d), tree = buildTree(d);
    const text = scope ? boardText(d, tree, scopeIds(d, tree, scope)) : "";
    if (!text) { report("Nothing to copy: no shape here has words.", false); return; }
    const lines = text.split("\n").length;
    const failed = () => report("Couldn't copy the text. Try again.", false);
    if (!navigator.clipboard) { failed(); return; }
    void navigator.clipboard.writeText(text).then(() => report(`Copied ${lines} ${lines === 1 ? "line" : "lines"} of text.`, true), failed);
  };

  const saveNotes = () => {
    if (!at || busy?.id === at.id || !close(at.id)) return;
    const scope = scopeNow(doc());
    if (scope) onSaveNotes?.(scope); else say("Nothing to write up. Choose what to write up and try again.", false);
  };

  const saveFiles = () => {
    if (!at || busy?.id === at.id || !close(at.id)) return;
    const scope = scopeNow(doc());
    if (scope) onSaveFiles?.(scope, latestBackground.current); else say("Nothing to save. Choose what to save and try again.", false);
  };

  const saveBoard = () => {
    if (!at || busy?.id === at.id || !close(at.id)) return;
    const scope = scopeNow(doc());
    if (scope) onSaveBoard?.(scope); else say("Nothing to save. Choose what to save and try again.", false);
  };

  const copyMermaid = () => {
    if (!at || busy?.id === at.id || !close(at.id)) return;
    const scope = scopeNow(doc());
    if (!scope) { say(exportSaid("copy", "empty"), false); return; }
    onCopyMermaid?.(scope.kind === "frame" ? [scope.id] : scope.kind === "selection" ? scope.ids : []);
  };

  const background = at && <MenuItem key="background" check={transparent} selected={transparent} onClick={() => {
    if (openReview.current !== at.id) return;
    latestBackground.current = !latestBackground.current;
    setTransparent(latestBackground.current);
    keepChoice(EXPORT_CLEAR_KEY, latestBackground.current ? "on" : null);
  }}>Transparent background</MenuItem>;
  const row = (what: keyof typeof ACTIONS) => {
    const [icon, label] = ACTIONS[what];
    return (
      <MenuItem key={what} icon={working === what ? undefined : icon} disabled={!canExport || working !== null} onClick={() => run(what)} sub={what === "png" && working !== what && pngWords ? pngWords : undefined}>
        {working === what ? <span class="export-busy" style={BUSY_STYLE}><span aria-hidden="true" style={SPIN_STYLE}><Spinner size={12} color="var(--muted)" /></span>Exporting…</span> : label}
      </MenuItem>
    );
  };
  // Named by its format like the rows above; the count beside it stays short, because the menu's width cuts a longer one.
  const deck = slides > 0 && <MenuItem icon="present" disabled={working !== null} onClick={() => run("pptx")} sub={`${slides} ${slides === 1 ? "slide" : "slides"}${notes ? ", notes" : ""}`}>{working === "pptx" ? "Exporting…" : "Download PowerPoint"}</MenuItem>;
  const toNotes = onSaveNotes && <MenuItem icon="note" disabled={!canExport || working !== null} onClick={saveNotes}>{WRITE_UP_LABEL}</MenuItem>;
  const words = <>
    {onSaveBoard && <MenuItem icon="download" disabled={!canExport || working !== null} onClick={saveBoard}>Save as a board file</MenuItem>}
    <MenuItem icon="copy" disabled={!canExport || working !== null} onClick={copyText}>Copy as text<span class="canvas-new" aria-hidden="true">New</span></MenuItem>
    {onCopyMermaid && <MenuItem icon="code" disabled={!canExport || working !== null} onClick={copyMermaid}>Copy as Mermaid</MenuItem>}
  </>;

  return (
    <>
      {!opener && <IconButton icon="download" label="Export" title="Export as a picture or slides" expanded={at !== null} haspopup="menu" onClick={(e) => open(e.currentTarget as HTMLElement)} />}
      {at && (
        <Popover x={at.x} y={at.y} width={250} onClose={() => close(at.id)} label="Export">
          {offer.selection && <MenuItem check={selectionReviewed} selected={selectionReviewed} disabled={!can.selection} onClick={() => { if (openReview.current === at.id) setPicked("selection", null, selected); }}
            sub={can.selection ? `${selected.length} ${selected.length === 1 ? "shape" : "shapes"}` : "Nothing selected"}>Selection</MenuItem>}
          {offer.frame && <MenuItem check={frameReviewed} selected={frameReviewed} disabled={!can.frame} onClick={() => { if (openReview.current === at.id) setPicked("frame", frame); }}
            sub={can.frame ? frameName : "Select a frame, or a shape in one"}>Frame</MenuItem>}
          {offerScopes && <>
            <MenuItem check={kind === "board"} selected={kind === "board"} disabled={!can.board} onClick={() => { if (openReview.current === at.id) setPicked("board"); }}>Whole board</MenuItem>
            <MenuSep />
          </>}
          {keepAs || onSaveFiles ? <>
            {kept ? kept.map((k) => <MenuItem key={k.label} icon={k.icon} disabled={working !== null} onClick={() => { if (close(at.id)) k.run(); }}>{k.label}</MenuItem>) : toNotes}
            {onSaveFiles && <MenuItem icon="folder" disabled={!canExport || working !== null} onClick={saveFiles}>Save to Files…</MenuItem>}
            <MenuSep />
            {/* It changes what the files below hold, so it is in sight for as long as it is on. It does not move while the menu is open. */}
            {at.clear && background}
            {row("png")}
            {deck}
            <span ref={rest.mark} hidden />
            {rest.all ? <>{!at.clear && background}{row("svg")}{row("copy")}{words}</> : <MenuItem icon="more" onClick={rest.show}>More…</MenuItem>}
          </> : <>
            {background}
            <MenuSep />
            {row("png")}{row("svg")}{row("copy")}
            {deck}
            {toNotes}
            {words}
          </>}
        </Popover>
      )}
    </>
  );
}
