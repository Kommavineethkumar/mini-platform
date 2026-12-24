// "Your sources" beside the note (gather/), from the note's More menu, "/" and a shortcut: a column at the side of the text
// where there is room, a sheet over it where there is not. A row goes in at the caret through the text box, as typing does, so
// saving, History and Undo see nothing unusual. The caret stays where it is while the list has the keyboard; Escape goes back
// to it. Nothing is asked of any app until it is opened.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini, type SourceRef } from "@mini/sdk";
import { Button, IconButton, Portal, Sheet } from "@mini/kit";
import type { NoteView } from "../core";
import { reveal } from "../insert/QuickInsert";
import { applyEdit } from "../insert/textEdit";
import { lineStart, showSpot } from "../placeView";
import { booksOf, citesOf } from "../sources/parse";
import type { Mode, Ref, Sel } from "../ui/types";
import { gathersEdit } from "./edit";
import { GatherList } from "./GatherList";
import { flat, ownView, usedIn, type Gathered } from "./model";

/** The column stands beside the text from this width of the editor on; two texts side by side need more. */
export const GATHER_FROM = { one: 600, split: 960 };
export const GATHER_KEYS = "Mod+Shift+9";
const TITLE = "Your sources";

export interface GatherPanelProps {
  sel: Sel; notes: readonly NoteView[] | null;
  /** The note's text, and the same a moment later: what is in the note already is looked for in the later one. */
  draft: string; text: string;
  mode: Mode; setMode: (mode: Mode) => void;
  editor: Ref<HTMLElement | null>; taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLElement | null>;
  composition: Ref<HTMLTextAreaElement | null>;
  /** The text is not the person's to change now (view only, being deleted, two versions to choose from, an earlier version). */
  fixed: boolean;
  /** Other people can open the note. */
  shared: boolean;
  onOpen: (source: SourceRef) => void;
  /** Ask the Agent about these rows (askset/ask.ts). Answers whether it opened. */
  onAsk: (rows: readonly Gathered[]) => Promise<boolean>;
}
export interface GatherPanel { /** Absent where nothing can be added. */ start?: () => void; column: ComponentChildren; sheet: ComponentChildren }

export function useGatherPanel({ sel, notes, draft, text, mode, setMode, editor, taRef, previewRef, composition, fixed, shared, onOpen, onAsk }: GatherPanelProps): GatherPanel {
  const key = sel.kind === "note" ? sel.id : sel.kind;
  const offered = (sel.kind === "note" || sel.kind === "new") && !fixed;
  const [open, setOpen] = useState<{ key: string; basis: string; times: number } | null>(null);
  const [width, setWidth] = useState(0);
  const [said, setSaid] = useState("");
  const field = useRef<HTMLDivElement>(null);
  const added = useRef(false), busy = useRef(false);
  // A new note gets its id on its first save: it is the same note.
  const was = useRef(key);
  const same = open?.key === key || (open?.key === "new" && was.current === "new" && sel.kind === "note");
  useEffect(() => {
    if (open && open.key !== key) setOpen(same ? { ...open, key } : null);
    was.current = key;
  }, [key]);
  // Reading, there is nothing to write into: it is back with the text.
  const shown = !!open && same && offered && mode !== "preview";
  const live = useRef({ key, shown }); live.current = { key, shown };

  // The text box the person has been in: until then its caret says nothing, and a source goes to the end of the note.
  const placed = useRef<{ ta: HTMLTextAreaElement; key: string } | null>(null);
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    const here = () => { placed.current = { ta, key }; };
    if (document.activeElement === ta || (placed.current?.ta === ta && placed.current.key === "new")) here();
    ta.addEventListener("focus", here);
    return () => ta.removeEventListener("focus", here);
  }, [key, mode, taRef]);

  useLayoutEffect(() => {
    const el = editor.current;
    if (!shown || !el) return;
    setWidth(el.clientWidth);
    const seen = new ResizeObserver(() => setWidth(el.clientWidth));
    seen.observe(el);
    return () => seen.disconnect();
  }, [shown, editor]);
  const column = shown && width >= (mode === "split" ? GATHER_FROM.split : GATHER_FROM.one);

  const start = () => {
    // It is written into, so the text has to be there.
    if (mode === "preview") setMode("write");
    setSaid(""); added.current = false;
    setOpen((o) => (o && o.key === live.current.key ? { ...o, times: o.times + 1 } : { key, basis: draft, times: 0 }));
  };
  // Asked for again while it is open: the keyboard goes back to the search, ready to type.
  const times = shown ? open?.times : undefined;
  useEffect(() => {
    if (times === undefined || !width) return;
    const t = setTimeout(() => { const i = field.current?.querySelector("input"); i?.focus({ preventScroll: true }); i?.select(); }, 0);
    return () => clearTimeout(t);
  }, [times, width > 0]);
  const begin = useRef(start); begin.current = start;
  useEffect(() => {
    if (!offered) return;
    const onKey = (e: KeyboardEvent) => {
      // By the key's place: with Shift, "9" is another character on most keyboards.
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey || e.code !== "Digit9" || e.defaultPrevented || e.isComposing) return;
      e.preventDefault();
      begin.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [offered]);

  const toText = () => taRef.current?.focus({ preventScroll: true });
  const close = () => { setOpen(null); setTimeout(toText, 0); };

  /** Where the note holds it already. */
  const showIt = (now: string, g: Gathered) => {
    const cites = citesOf(now), words = flat(g.words).toLowerCase();
    const q = words ? [...cites, ...booksOf(now)].flatMap((c) => c.quotes).find((x) => flat(x.text).toLowerCase().includes(words)) : undefined;
    const line = q?.from ?? cites.find((c) => c.place.kind === g.place?.kind && ("url" in c.place && g.place && "url" in g.place ? c.place.url === g.place.url : "path" in c.place && g.place && "path" in g.place && c.place.path === g.place.path))?.line;
    if (line === undefined) return;
    if (!column) setOpen(null);
    setTimeout(() => {
      const text = taRef.current?.value ?? now, at = lineStart(text, line), last = lineStart(text, q?.to ?? line), end = text.indexOf("\n", last);
      showSpot(text, at, end < 0 ? text.length : end, taRef.current, previewRef.current);
    }, 0);
  };
  const add = async (rows: readonly Gathered[], whole: (g: Gathered) => Promise<Gathered>): Promise<boolean> => {
    const ta = taRef.current;
    if (!ta || busy.current) return false;
    if (composition.current) { setSaid("Finish the word you are typing, then add it."); return false; }
    const used = usedIn(ta.value), fresh = rows.filter((g) => !used(g));
    if (!fresh.length) { if (rows[0]) showIt(ta.value, rows[0]); return true; }
    busy.current = true;
    try {
      const mine = live.current.key, full = await Promise.all(fresh.map(whole));
      // The app took a moment: only the same note, still open for writing, is written into.
      if (taRef.current !== ta || !live.current.shown || live.current.key !== mine || composition.current) return false;
      const at = placed.current?.ta === ta ? ta.selectionEnd : ta.value.length;
      const edit = gathersEdit(ta.value, at, full, shared);
      if (!edit) { setSaid(full.length > 1 ? "The note is too long to add these." : "The note is too long to add this."); return false; }
      const back = document.activeElement as HTMLElement | null;
      applyEdit(ta, edit);
      reveal(ta);
      if (back?.isConnected && back !== ta) back.focus({ preventScroll: true });
      added.current = true;
      const cut = full.filter((g) => g.cut).length;
      setSaid(full.length === 1 ? (cut ? "Added the start of it. Open it for the rest." : "Added to the note.") : `Added ${full.length} to the note.${cut ? ` Of ${cut}, only the start.` : ""}`);
      return true;
    } finally { busy.current = false; }
  };
  const ask = async (rows: readonly Gathered[], whole: (g: Gathered) => Promise<Gathered>): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true;
    try {
      const opened = await onAsk(await Promise.all(rows.map(whole)));
      // Over the text, the sheet would cover the note the answer comes back to.
      if (opened && !column) setOpen(null);
      return opened;
    } finally { busy.current = false; }
  };
  const openIt = (g: Gathered) => {
    const own = ownView(g);
    if (own) mini.ui.openView({ app: own.app, view: own.view, ...(own.params ? { params: own.params } : {}) });
    else if (g.place) onOpen(g.words ? { ...g.place, quote: g.place.quote ?? g.words } : g.place);
  };
  const onKeys = (e: KeyboardEvent) => {
    // Undo takes back what was just added though the keyboard is on the list; in a search with words in it, it is the search's.
    const input = e.target instanceof HTMLInputElement && e.target.value !== "";
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && added.current && !input && taRef.current) {
      e.preventDefault(); e.stopPropagation();
      const back = document.activeElement as HTMLElement | null;
      toText();
      try { document.execCommand?.("undo"); } catch { /* the text box's own undo is still there */ }
      if (back?.isConnected) back.focus({ preventScroll: true });
      setSaid("Taken back.");
    } else if (e.key === "Escape" && column && !e.isComposing) { e.preventDefault(); e.stopPropagation(); toText(); }
  };

  const list = shown && open && (
    <GatherList key={open.key === "new" ? "new" : key} notes={notes} openId={sel.kind === "note" ? sel.id : null} basis={open.basis} text={text} shared={shared} onAdd={add} onOpen={openIt} onAsk={ask} field={field} />
  );
  return {
    start: offered ? start : undefined,
    column: column && (
      <aside class="gather" aria-label={TITLE} data-mini-region="editor/sources" data-mini-region-label={TITLE} onKeyDown={onKeys}>
        <div class="gather-head"><h2>{TITLE}</h2><IconButton icon="x" label="Close your sources" onClick={close} /></div>
        {list}
        <p class="gather-said" role="status">{said}</p>
      </aside>
    ),
    sheet: shown && width > 0 && !column && (
      <Portal>
        <Sheet title={TITLE} width={420} scrim onClose={close} footer={<><span class="gather-said" role="status">{said}</span><Button kind="primary" onClick={close}>Done</Button></>}>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: Undo from any control in it */}
          <div onKeyDown={onKeys}>{list}</div>
        </Sheet>
      </Portal>
    ),
  };
}
