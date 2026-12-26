// Colours in code, the Editor's half: puts the swatches in the buffer in front when its language holds colours, opens the picker
// by the one that was pressed, and has what the picker offers: the colours picked last and the ones the project uses.
import type { JSX, RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { loadedEditorCore } from "../editorCoreLazy";
import { fsx } from "../files";
import type { Lang } from "../langs/names";
import { lazyModule } from "../lazy";
import { coloursInCodeOn } from "../settings";
import { type Found, holdsColours } from "./find";
import { keepRecent, type Palette, PALETTE_FRESH_MS, readPalette, readRecent, recentKey } from "./project";

export const COLOUR_KEY = "Shift+Alt+P";
export type Field = typeof import("./field");
const LazyPicker = lazyModule(() => import("./Picker").then((m) => m.Picker));
/** About as tall and as wide as the picker gets. */
const TALL = 430, WIDE = 290;
const NOTHING: Palette = { used: [], names: new Map() };

export interface ColourParts {
  view: RefObject<EditorView>; active: RefObject<string | null>;
  /** The text file in front, and its language. */
  front: string | null; lang: Lang;
  /** The text is on screen. */
  shows: RefObject<boolean>;
  workspace(): string;
  /** The Editor's storage, or its folder, is taken back. */
  held(): boolean; folderHeld(): boolean;
  /** Every file of the workspace folder (Quick open's list), and what lists them. */
  index: { files: string[]; loading: boolean }; loadIndex(): Promise<void>;
}
/** What is offered under the field. */
export interface Offers { recent: readonly string[]; palette: Palette }
interface Open { path: string; x: number; y: number; up: boolean; found: Found; view: EditorView }

export function useColours(parts: ColourParts): { picker: JSX.Element | null; /** The language in front has colours to open. */ here: boolean; open(): void } {
  const now = useRef(parts); now.current = parts;
  const { front, lang, view, index } = parts, [on, setOn] = useState(() => coloursInCodeOn()), [open, setOpen] = useState<Open | null>(null), opened = useRef<Open | null>(null);
  const field = useRef<Field | null>(null), [offers, setOffers] = useState<Offers>({ recent: [], palette: NOTHING });
  const kept = useRef({ ws: "", at: 0, busy: false }), here = on && front !== null && holdsColours(lang);
  opened.current = open;
  useEffect(() => mini.on("settings", (next) => setOn(coloursInCodeOn(next))), []);

  const calls = useMemo(() => {
    const press = (v: EditorView, found: Found) => {
      const f = field.current, path = now.current.active.current;
      if (!f || path === null) return;
      f.leaveColour(v, true);
      if (!f.holdColour(v, found)) { mini.ui.toast("This text can't be changed here."); return; }
      const at = v.coordsAtPos(found.from, 1) ?? v.dom.getBoundingClientRect(), end = v.coordsAtPos(found.to, -1) ?? at, below = window.innerHeight - at.bottom, up = below < TALL && at.top >= TALL;
      // Under it or over it; with room for neither beside it, so the line stays in sight.
      const beside = below < TALL && !up && end.right + 24 + WIDE < window.innerWidth;
      setOpen({ path, view: v, found, x: beside ? end.right + 24 : at.left - 10, y: beside ? at.top - TALL / 2 : up ? at.top - 6 : at.bottom + 6, up });
      gather();
    };
    const gather = () => {
      const ws = now.current.workspace(), k = kept.current;
      if (k.ws !== ws) { kept.current = { ws, at: 0, busy: false }; setOffers({ recent: [], palette: NOTHING }); if (mini.kv && !now.current.held()) void mini.kv.get(recentKey(ws), ws).then((raw) => { if (now.current.workspace() === ws) setOffers((o) => ({ ...o, recent: [...new Set([...o.recent, ...readRecent(raw)])] })); }).catch(() => {}); }
      if (!now.current.folderHeld()) void now.current.loadIndex();
    };
    return {
      press, gather,
      byKey: () => {
        const v = now.current.view.current, f = field.current;
        if (!v || !f || !now.current.shows.current) return;
        const found = f.nearestColour(v.state);
        if (!found) { mini.ui.toast("No colour on this line or after it"); return; }
        if (!v.coordsAtPos(found.from) || v.state.doc.lineAt(v.state.selection.main.head).number !== v.state.doc.lineAt(found.from).number) v.dispatch({ selection: { anchor: found.from }, scrollIntoView: true });
        requestAnimationFrame(() => press(v, found));
      },
      /** `keep` false: the colour it had is put back. */
      close: (keep: boolean, hex: string | null) => {
        const o = opened.current, v = now.current.view.current;
        setOpen(null);
        if (!o || !v || v !== o.view || now.current.active.current !== o.path) return;
        field.current?.leaveColour(v, keep);
        v.focus();
        if (!keep || !hex) return;
        const ws = now.current.workspace();
        setOffers((c) => { void keepRecent(now.current.held() ? null : mini.kv ?? null, ws, hex, c.recent).then((recent) => { if (now.current.workspace() === ws) setOffers((x) => ({ ...x, recent })); }); return c; });
      },
    };
  }, []);

  // Looked at after every draw: a file read again from disk, or one with another name, comes as a buffer without it.
  useEffect(() => {
    const core = loadedEditorCore(), v = view.current;
    if (!core || !v || front === null) return;
    const slot = core.colourSlot.get(v.state), has = Array.isArray(slot) ? slot.length > 0 : !!slot, f = field.current;
    if (!here) { if (has) v.dispatch({ effects: core.colourSlot.reconfigure([]) }); return; }
    const put = (m: Field) => { if (view.current === v && now.current.active.current === front) v.dispatch({ effects: core.colourSlot.reconfigure(m.coloursExtension(lang, { onPress: calls.press })) }); };
    if (has && f && f.colourLang(v.state) === lang) {
      // Its picker went with another file coming to the front: what it had chosen is a step to undo now.
      if (!open && f.heldNow(v.state)) f.leaveColour(v, true);
      return;
    }
    if (f) put(f); else void import("./field").then((m) => { field.current = m; put(m); }, () => { /* the next file tries again */ });
  });
  useEffect(() => { setOpen((o) => (o && o.path !== front ? null : o)); }, [front]);

  // The project's colours, once its files are listed, and again after a while.
  useEffect(() => {
    const k = kept.current;
    if (!open || index.loading || !index.files.length || k.busy || Date.now() - k.at < PALETTE_FRESH_MS || now.current.folderHeld()) return;
    k.busy = true;
    void readPalette(index.files, (p) => fsx.read(p), () => kept.current !== k).then((palette) => { if (kept.current === k) { k.at = Date.now(); setOffers((o) => ({ ...o, palette })); } }).catch(() => {}).finally(() => { k.busy = false; });
  }, [open, index]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.repeat || e.ctrlKey || e.metaKey || !e.altKey || !e.shiftKey || !(e.code === "KeyP" || (!e.code && e.key.toLowerCase() === "p")) || document.querySelector('[aria-modal="true"]')) return;
      if (!field.current || !now.current.shows.current || !holdsColours(now.current.lang) || !coloursInCodeOn()) return;
      e.preventDefault(); // on a Mac it would type a sign
      calls.byKey();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [calls]);

  return {
    here, open: calls.byKey,
    picker: open && open.path === front && field.current ? <LazyPicker key={`${open.found.from}`} field={field.current} view={open.view} found={open.found} x={open.x} y={open.y} up={open.up} offers={offers} onClose={calls.close} /> : null,
  };
}
