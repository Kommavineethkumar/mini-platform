// Drawings in the open note: begin one, open one that is there, and go on with one that was left. The page itself comes only when it
// is asked for (DrawEditor.tsx). A drawing goes into the note as a picture does; a changed one is a new file beside the old, so
// that Undo and History still lead to what the note showed before.
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Ref } from "../../ui/types";
import { PictureProblem, keepPicture } from "../host";
import { drawingFileName, pictureLink, swapPicture, type NotePicture } from "../model";
import type { PictureJob } from "../PictureViews";
import { drawingAt, seedPicture } from "../shown";
import type { DrawEditorProps } from "./DrawEditor";
import { draftKeeper, putBack, readDraft, removeDraft, unfinished, type Draft } from "./drafts";
import { newId, packed, unpacked, type Drawing } from "./model";

interface Open {
  id: string; start: Drawing | null; label: string;
  picture: string | null;
  visit: number; workspace: string | undefined;
  /** Which spot of the text it goes to (useNotePictures follows it as the text changes). */
  spot: number;
  /** The one this goes on from, as it was read. */
  from?: { key: string; at: number };
  keeper: ReturnType<typeof draftKeeper>;
  latest: { drawing: string; label: string } | null;
}

export interface DrawingsOptions {
  noteId: string | null; visit: number; draft: string; fixed: boolean; shared: boolean;
  taRef: Ref<HTMLTextAreaElement | null>;
  flush: () => Promise<boolean>; announce: (text: string) => void;
  mark: () => string;
  /** Remember where the caret is, for something that comes later; and forget it. */
  hold: (pos: number) => number;
  /** Put the picture's line at a held spot, or offer it when it is not this note's turn any more. */
  put: (link: string, spot: number, visit: number, said: string) => void;
  /** Make the note's text `next`, as typing does. */
  retext: (next: string) => void;
}
export interface Drawings {
  /** Begin a drawing where the caret is. Absent where the note cannot be changed. */
  start: (() => void) | undefined;
  /** Open the drawing `p` to change it. False: it is a picture like any other, or cannot be changed here. */
  open: (p: NotePicture) => boolean;
  waiting: PictureJob | null;
  page: ComponentChildren;
}

const here = (): string | undefined => mini.context?.workspace;

export function useDrawings(o: DrawingsOptions): Drawings {
  const { noteId, visit, fixed } = o;
  const live = useRef(o);
  live.current = o;
  const [open, setOpen] = useState<Open | null>(null);
  const now = useRef(open);
  now.current = open;
  const [Page, setPage] = useState<((p: DrawEditorProps) => ComponentChildren) | null>(null);
  const [unkept, setUnkept] = useState(false);
  const [left, setLeft] = useState<{ keys: string[]; gone?: { key: string; draft: Draft }; problem?: string }>({ keys: [] });
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  // ---- drawings that were left
  const workspace = here(), offered = !fixed;
  const asked = useRef(0);
  const look = async () => {
    const mine = ++asked.current;
    let keys: string[] = [];
    if (!live.current.fixed) try { keys = await unfinished(live.current.noteId, here()); } catch { /* what is kept stays; it is offered when it can be read */ }
    if (alive.current && mine === asked.current) setLeft((l) => (l.keys.join() === keys.join() ? l : { ...l, keys }));
  };
  useEffect(() => { setLeft({ keys: [] }); void look(); }, [visit, noteId, workspace, offered]);
  // Another note is open now, or the note went: what was drawn is kept, and is offered where it belongs.
  useEffect(() => { if (now.current && now.current.visit !== visit) setOpen(null); }, [visit]);
  // The note got its name while the drawing was made: the drawing is kept under it.
  useEffect(() => { const at = now.current; if (at?.latest && at.visit === visit) keep(at, at.latest.drawing, at.latest.label); }, [noteId]);

  const keep = (at: Open, drawing: string, label: string) => {
    at.latest = { drawing, label };
    void at.keeper.save(live.current.noteId, { picture: at.picture, label, drawing, at: Date.now() });
  };
  const begin = async (from: Pick<Open, "start" | "label" | "picture"> & { from?: Open["from"] }, pos: number) => {
    const spot = live.current.hold(pos), id = newId(), ws = here(), was = live.current.visit;
    const { DrawEditor } = await import("./DrawEditor");
    if (!alive.current || live.current.visit !== was || ws !== here()) return;
    setUnkept(false);
    setPage(() => DrawEditor);
    setOpen({ ...from, id, visit: was, workspace: ws, spot, latest: null, keeper: draftKeeper(id, ws, (kept) => { if (alive.current) setUnkept(!kept); }) });
  };
  const caret = () => { const ta = live.current.taRef.current; return ta ? ta.selectionEnd : live.current.draft.length; };
  const goOn = async (key: string) => {
    let draft: Awaited<ReturnType<typeof readDraft>>;
    try { draft = await readDraft(key, here()); } catch { setLeft((l) => ({ ...l, problem: "The drawing could not be read just now. Try again." })); return; }
    if (draft === null) { setLeft((l) => ({ ...l, problem: "That drawing was finished or removed in another window." })); void look(); return; }
    const start = draft === "unreadable" ? null : unpacked(draft.drawing);
    if (draft === "unreadable" || !start) { setLeft((l) => ({ ...l, problem: "This version of Notes cannot read that drawing, so it was left as it is." })); return; }
    await begin({ start, label: draft.label, picture: draft.picture, from: { key, at: draft.at } }, caret());
  };
  const drop = async (key: string) => {
    try {
      const draft = await readDraft(key, here());
      await removeDraft(key, here());
      setLeft((l) => ({ keys: l.keys.filter((k) => k !== key), ...(draft && draft !== "unreadable" ? { gone: { key, draft } } : {}) }));
    } catch { setLeft((l) => ({ ...l, problem: "The drawing could not be removed. Try again." })); }
  };

  /** The one it went on from goes too, unless another window has drawn on it since. */
  const settleFrom = async (at: Open) => {
    if (!at.from) return;
    const was = await readDraft(at.from.key, at.workspace).catch(() => null);
    if (was && was !== "unreadable" && was.at === at.from.at) await removeDraft(at.from.key, at.workspace).catch(() => {});
  };
  const save = async (at: Open, d: Drawing, label: string): Promise<string | null> => {
    const { shared, mark } = live.current;
    try {
      if (here() !== at.workspace) throw new PictureProblem("The workspace changed. Go back to it to add this drawing.");
      const { keptPicture } = await import("./paint"), made = await keptPicture(d);
      if (!made) throw new PictureProblem("The picture of this drawing could not be made. Try again.");
      const { path, blob } = await keepPicture(made, drawingFileName(label, shared ? mark() : ""));
      await seedPicture(at.workspace ?? "", path, blob);
      const said = label || "Drawing", link = pictureLink(said, path);
      // The page goes first: the keyboard is in it, and the note's text box needs it to keep its own Undo.
      setOpen(null);
      setTimeout(() => {
        const { draft, taRef, visit: seen, fixed: shut } = live.current;
        const next = at.picture && seen === at.visit && !shut ? swapPicture(taRef.current?.value ?? draft, at.picture, said, path) : null;
        if (next !== null) { live.current.retext(next); live.current.announce("Drawing saved."); }
        else live.current.put(link, at.spot, at.visit, "Drawing added.");
        // Only once the note itself is kept is the copy on this device let go.
        void (async () => { if (await live.current.flush().catch(() => false)) { await at.keeper.done(); await settleFrom(at); } if (alive.current) void look(); })();
      }, 0);
      return null;
    } catch (e) { return e instanceof PictureProblem ? e.message : "The drawing was not added. Try again."; }
  };
  const close = async (at: Open, changed: boolean) => {
    setOpen(null);
    if (changed && at.latest) {
      await at.keeper.save(live.current.noteId, { picture: at.picture, label: at.latest.label, drawing: at.latest.drawing, at: Date.now() });
      await settleFrom(at);
      live.current.announce("The drawing is kept. Go on with it from under the note.");
    } else if (!changed) await at.keeper.done();
    void look();
  };

  const key = left.keys[left.keys.length - 1];
  const clear = () => setLeft((l) => ({ keys: l.keys }));
  const waiting: PictureJob | null = open || fixed ? null
    : left.problem ? { id: "drawing", failed: true, words: left.problem, close: clear }
    : left.gone ? { id: "drawing", failed: false, waits: true, words: "The drawing was removed.", action: { label: "Put it back", run: () => { const { gone } = left; if (gone) void putBack(gone.key, gone.draft, here()).then(() => { clear(); void look(); }, () => setLeft((l) => ({ ...l, problem: "The drawing could not be put back. Try again." }))); } }, close: clear }
    : key ? { id: "drawing", failed: false, waits: true, words: "A drawing here is not finished.", action: { label: "Go on", run: () => void goOn(key) }, second: { label: "Remove", run: () => void drop(key) } } : null;

  return {
    start: fixed ? undefined : () => void begin({ start: null, label: "", picture: null }, caret()),
    open: (p) => {
      const text = fixed ? null : drawingAt(p.path), start = text ? unpacked(text) : null;
      if (!start) return false;
      void begin({ start, label: p.label === "Drawing" ? "" : p.label, picture: p.path }, caret());
      return true;
    },
    waiting,
    page: open && Page && (
      <Page key={open.id} start={open.start} label={open.label} changes={!!open.picture} begun={!!open.from} unkept={unkept}
        onKeep={(d, label) => (d.items.length || open.picture ? keep(open, packed(d), label) : void open.keeper.save(live.current.noteId, null))}
        onSave={(d, label) => save(open, d, label)} onClose={(changed) => void close(open, changed)} />
    ),
  };
}
