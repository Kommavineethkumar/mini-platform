// Save to Files (Labs, `labsOutAndBack`), the board's side of it: the command, the dialog (SaveToFiles.tsx), drawing the picture or the
// slides, the calls to Files, and the book of what was kept where (copies.ts). It only reads the board, so it works on one that can
// only be viewed. While the switch is off nothing is offered, drawn, read or written.
//
// Files alone touches the disk (`files.made.keep.v1`, `files.made.look.v1`, apps/files/src/made/). The path and the revision it
// answers stay in Canvas's own storage on this device; the board other people have open never carries them.
import { mini, type Kv } from "@mini/sdk";
import type { TeamLook } from "@mini/types";
import type { VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { commands } from "./commands";
import { boardTitleOf, copiesOn, copyOf, keepCopy, type BoardCopy } from "./copies";
import { changeCopies, copiesIn } from "./copiesStore";
import { appAway } from "./copyWay";
import { exportPng, previewPng, slidesFile } from "./exportImage";
import type { ThingsNow } from "./thingDraw";
import type { ExportScope } from "./exportScope";
import { handoffId } from "./handoff";
import type { ShapeId } from "./model";
import type { Palette } from "./render";
import { slidesIn } from "./slides";
import type { Layout } from "./spatial";
import type { Looked, Saved, SaveToFilesProps } from "./SaveToFiles";
import { lateView } from "./late";
import { BOARD_GONE, drawnOf, drawnWith, fileCopy, fileScope, filesProblem, firstKind, isClear, MOST_BYTES, NOTHING_HERE, readKept, readLook, recordFrame, savedWords, standingOf, startName, tooLargeWords, type FileKind, type Standing } from "./saveFiles";
import { FILES_APP } from "./tableLink";

const SaveToFilesDialog = lateView("Save to Files", () => import("./SaveToFiles").then((m) => m.SaveToFilesDialog), (p: SaveToFilesProps) => p.onClose());

export interface SaveToFilesHost {
  /** The Labs switch. */
  on: boolean;
  kv: Kv | undefined;
  /** The board that is open and read, as one key, or null; the same as useCopies.tsx has. */
  board: string | null;
  workspace: () => string;
  /** What the whole board is called. */
  title: () => string;
  layout: () => Layout;
  selection: readonly ShapeId[];
  frameName: (id: ShapeId) => string;
  palette: () => Palette | null;
  team: () => TeamLook | null;
  /** How the things of other apps are now, so the picture is the board as it is seen (thingDraw.ts). */
  things?: () => ThingsNow | null;
  /** Whether the board that is open now is still this one, and still readable; null when there is none. */
  target: () => (() => boolean) | null | undefined;
  say: (text: string, ok: boolean) => void;
}
export interface SaveToFiles {
  /** The export menu's row; absent while the switch is off. */
  open: ((scope: ExportScope, clear: boolean) => void) | undefined;
  dialog: VNode | null;
}

type Answer = { status: "ok"; output: unknown } | { status: "pending"; request?: string } | { status: "denied"; error?: { code?: string; message?: string } };
/**
 * One call to Files, waiting for the person's OK when their own rules ask for one. It goes through the capability route, as
 * `mini.call` takes at most 2 MB and a board's picture may be more.
 */
async function files(action: string, input: unknown): Promise<unknown> {
  for (;;) {
    const r = await mini.cap<Answer>("actions.invoke", "invoke", { action, input, waitMs: 0 });
    if (r.status === "ok") return r.output;
    if (r.status === "denied" || !r.request) throw Object.assign(new Error(r.status === "denied" ? r.error?.message : ""), { code: r.status === "denied" ? r.error?.code : "timeout" });
    let state = "pending";
    while (state === "pending") state = (await mini.cap<{ status: string }>("actions.invoke", "wait", { request: r.request, timeoutMs: 25_000 })).status;
    if (state !== "allowed") throw Object.assign(new Error(""), { code: state === "denied" ? "request_denied" : "request_expired" });
  }
}
const base64Of = (blob: Blob): Promise<string> => new Promise((ok, no) => {
  const reader = new FileReader();
  reader.onload = () => { const url = String(reader.result); ok(url.slice(url.indexOf(",") + 1)); };
  reader.onerror = () => no(new Error("The file could not be made. Try again."));
  reader.readAsDataURL(blob);
});
/** Lets "Saving…" be drawn before the work that holds the window up. */
const breath = () => new Promise<void>((ok) => { setTimeout(ok, 30); });

export function useSaveToFiles(host: SaveToFilesHost): SaveToFiles {
  const live = useRef(host);
  live.current = host;
  const { on } = host;
  const [job, setJob] = useState<{ key: string; still: () => boolean; props: Omit<SaveToFilesProps, "onClose" | "show"> } | null>(null);
  const shown = useRef<string | null>(null);
  shown.current = job?.key ?? null;

  const start = async (asked: ExportScope, clear: boolean) => {
    const h = live.current, readable = h.target(), { board, kv } = h, workspace = h.workspace(), key = handoffId();
    const still = () => live.current.on && live.current.board === board && readable?.() === true, book = () => copiesIn(kv);
    if (!board || !still()) return;
    const scope = fileScope(h.layout().doc, asked), about = recordFrame(scope);
    if (drawnOf(h.layout(), scope, "picture") === null) { h.say(NOTHING_HERE, false); return; }
    const own = (copies: readonly BoardCopy[], kind: FileKind) => (about === undefined ? undefined : copyOf(copiesOn(copies, board, workspace), about, kind));
    const first = await book().catch(() => []);
    if (!still() || shown.current) return;
    const { doc, tree } = h.layout(), slides = slidesIn(doc, tree, scope);
    const name = startName(scope.kind === "frame" ? h.frameName(scope.id) : scope.kind === "board" ? h.title() : `${h.title()} selection`) || "Board";
    /** See-through when it was asked for now, or when the kept picture was. */
    const seeThrough = (copy: BoardCopy | undefined) => clear || isClear(copy?.drawn);
    const drawn = (kind: FileKind, copy: BoardCopy | undefined) => { const d = drawnOf(live.current.layout(), scope, kind); return d === null ? null : drawnWith(d, kind === "picture" && seeThrough(copy)); };
    const lookAt = async (copy: BoardCopy | undefined, kind: FileKind): Promise<Standing> => standingOf(copy, drawn(kind, copy), copy ? readLook(await files("files.made.look.v1", { path: copy.ref })) : null);

    const look = async (kind: FileKind): Promise<Looked> => {
      try {
        const away = await appAway(FILES_APP, "Files");
        if (away) return { is: "refused", why: away };
        return { is: "standing", standing: await lookAt(own(await book(), kind), kind) };
      } catch (e) { return { is: "refused", why: filesProblem(e).why }; }
    };
    const sheets = (kind: FileKind): string[] => {
      const pal = live.current.palette(), d = live.current.layout().doc;
      if (!pal) return [];
      return (kind === "slides" ? slides.slice(0, 3).map((id): ExportScope => ({ kind: "frame", id })) : [scope]).flatMap((s) => previewPng(d, s, pal, kind === "slides", live.current.things?.() ?? null) ?? []);
    };
    const make = async (kind: FileKind, called: string, over: BoardCopy | null): Promise<Saved> => {
      await breath();
      const now = live.current, pal = now.palette(), mark = drawn(kind, over ?? undefined);
      if (!still()) return { is: "refused", why: BOARD_GONE };
      if (!pal) return { is: "refused", why: "Could not draw the board here. Try again." };
      if (mark === null) return { is: "refused", why: NOTHING_HERE };
      const blob = await (kind === "slides" ? slidesFile(now.layout().doc, scope, pal, called, now.team()) : exportPng(now.layout().doc, scope, { palette: pal, background: !seeThrough(over ?? undefined), things: now.things?.() ?? null }));
      if (!blob) return { is: "refused", why: NOTHING_HERE };
      if (blob.size > MOST_BYTES) return { is: "refused", why: tooLargeWords(kind) };
      const data = await base64Of(blob);
      // Another board may have opened, or this one closed to the person, while it was drawn.
      if (!still()) return { is: "refused", why: BOARD_GONE };
      const kept = readKept(await files("files.made.keep.v1", { name: called, mediaType: kind === "slides" ? blob.type : "image/png", data, ...(over ? { replace: { path: over.ref, revision: over.stamp } } : {}) }));
      if (!kept) return { is: "refused", why: "Files answered something Canvas cannot read. Look in Files before you try again." };
      const made = { id: over?.id ?? handoffId(), board, workspace, scope, kind, kept, drawn: mark, at: Date.now() }, copy = fileCopy(made);
      // The file is there either way: without a record the next save makes a new one.
      if (copy) await changeCopies(kv, (all) => keepCopy(all, { ...copy, ...boardTitleOf(now.title()) }));
      const said = copy ?? { ...made, frame: null, ref: kept.path, title: kept.name, stamp: kept.revision, lines: [] };
      return { is: "kept", name: kept.name, standing: { is: "same", copy: said } };
    };
    const save = async (kind: FileKind, called: string, over: Standing | null): Promise<Saved> => {
      const copy = over && over.is !== "new" ? over.copy : null;
      let out: Saved;
      try { out = await make(kind, called, copy); } catch (e) {
        const p = filesProblem(e);
        out = { is: "refused", why: p.why };
        // Not the file it was a moment ago: say how it stands now, so a new one can be saved instead.
        if (p.changed && copy) try { const standing = await lookAt(copy, kind); if (standing.is === "theirs" || standing.is === "gone") out = { is: "stale", standing }; } catch { /* the reason stands */ }
      }
      // The dialog was closed meanwhile: the board says how it went.
      if (shown.current !== key) live.current.say(out.is === "kept" ? savedWords(out.name, !!copy) : out.is === "refused" ? out.why : "The file was not updated: it was changed, moved or deleted in Files.", out.is === "kept");
      return out;
    };
    const known: SaveToFilesProps["known"] = {};
    for (const kind of ["picture", "slides"] as const) { const copy = own(first, kind); if (copy) known[kind] = copy.title; }
    setJob({ key, still, props: { known, name, of: scope.kind, slides: slides.length, first: firstKind(copiesOn(first, board, workspace), scope, slides.length), sheets, look, save } });
  };
  const show = (s: Standing) => {
    if (s.is === "new") return;
    setJob(null);
    const failed = () => live.current.say("Could not show the file in Files. Try again.", false);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the host puts the workspace folder there
    void mini.intents.send({ intent: "show.file", data: { path: `${"${workspace}"}/${s.copy.ref}` } }).then((r) => { if (!r.ok) failed(); }, failed);
  };
  const act = useRef(start);
  act.current = start;

  useEffect(() => {
    if (!on) { setJob(null); return; }
    return commands.register({
      id: "handoff.files", label: "Save to Files", keywords: ["export", "file", "picture", "png", "slides", "powerpoint", "pptx", "update", "keep"], enabled: (c) => !c.presenting && c.doc.size > 0,
      run: () => { const ids = live.current.selection; void act.current(ids.length ? { kind: "selection", ids } : { kind: "board" }, false); },
    });
  }, [on]);
  // Another board opened, or this one closed: what the dialog shows is not on screen any more.
  useLayoutEffect(() => { if (job && !job.still()) setJob(null); });

  return {
    open: on ? (scope, clear) => void act.current(scope, clear) : undefined,
    dialog: on && job ? <SaveToFilesDialog key={job.key} {...job.props} show={show} onClose={() => setJob(null)} /> : null,
  };
}
