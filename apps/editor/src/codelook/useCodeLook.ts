// How code looks, in the Editor: put on as soon as it is chosen, kept on this device, and focus reading, which also puts the file
// list away while it is on. The colours are style variables that cm.ts reads, so no buffer is made again for them.
import type { RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { type CodeLook, readLook, varsOf } from "./model";

export const READING_KEY = "Shift+Alt+R";
const KEY = "mini.editor.codelook.v1";
const store = () => { try { return mini.kv; } catch { return undefined; } };
/** The copy that is there at once, so the text does not change its look a moment after it shows. */
const near = { get: (): unknown => { try { return JSON.parse(localStorage.getItem(KEY) ?? "null"); } catch { return null; } }, set: (look: CodeLook) => { try { localStorage.setItem(KEY, JSON.stringify(look)); } catch { /* the host's copy is the one that counts */ } } };
export const isDark = (): boolean => document.documentElement.classList.contains("dark");

export interface CodeLookDesk {
  look: CodeLook;
  change(next: Partial<CodeLook>): void;
  open: boolean;
  setOpen(open: boolean): void;
  /** Focus reading is on. */
  reading: boolean;
  read(on: boolean): void;
}
export interface LookParts {
  root: RefObject<HTMLElement>;
  view: RefObject<EditorView>;
  /** The file whose text is on screen, or null. */
  front: string | null;
  /** The file list is open, and how it is shown or put away for now. */
  files: boolean;
  showFiles(on: boolean): void;
}

export function useCodeLook(parts: LookParts): CodeLookDesk {
  const now = useRef(parts); now.current = parts;
  const [look, setLook] = useState<CodeLook>(() => readLook(near.get())), [open, setOpen] = useState(false), [reading, setReading] = useState(false);
  const chosen = useRef(look), touched = useRef(false), had = useRef(false), on = useRef(false);
  const field = useRef<typeof import("./reading") | null>(null), [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let gone = false;
    void store()?.get(KEY).then((v) => { if (gone || touched.current || !v) return; chosen.current = readLook(v); near.set(chosen.current); setLook(chosen.current); }).catch(() => {});
    return () => { gone = true; };
  }, []);
  const change = useCallback((next: Partial<CodeLook>) => {
    touched.current = true;
    chosen.current = readLook({ ...chosen.current, ...next });
    setLook(chosen.current);
    near.set(chosen.current);
    void store()?.set(KEY, chosen.current).catch(() => {});
  }, []);

  useLayoutEffect(() => {
    const el = now.current.root.current;
    if (!el) return;
    let put: string[] = [];
    const wear = () => {
      const vars = varsOf(look, isDark());
      for (const k of put) if (!(k in vars)) el.style.removeProperty(k);
      put = Object.keys(vars);
      for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
      // The text has another height now: CodeMirror is told, or its lines and the caret part ways.
      requestAnimationFrame(() => now.current.view.current?.requestMeasure());
    };
    wear();
    const mo = new MutationObserver(wear);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => { mo.disconnect(); for (const k of put) el.style.removeProperty(k); };
  }, [look]);

  // Focus reading is a thing of the text on screen: each file that comes to the front gets it while it is on.
  const { front } = parts;
  useEffect(() => { if (!reading || field.current) return; void import("./reading").then((m) => { field.current = m; setLoaded(true); }, () => {}); }, [reading]);
  useLayoutEffect(() => {
    const v = now.current.view.current, f = field.current;
    if (!v || !f || front === null || (v.state.field(f.readingField, false) ?? reading) === reading) return;
    v.dispatch({ effects: f.setReading.of(reading) });
  });
  const read = useCallback((next: boolean) => {
    if (next === on.current) return;
    on.current = next;
    if (next) { had.current = now.current.files; if (had.current) now.current.showFiles(false); }
    else if (had.current && !now.current.files) now.current.showFiles(true);
    setReading(next);
    now.current.view.current?.focus();
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.ctrlKey || e.metaKey || !e.altKey || !e.shiftKey || !(e.code === "KeyR" || (!e.code && e.key.toLowerCase() === "r")) || document.querySelector('[aria-modal="true"]')) return;
      if (!on.current && now.current.front === null) return;
      e.preventDefault(); // on a Mac the letter would type a sign
      if (!e.repeat) read(!on.current);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  return useMemo(() => ({ look, change, open, setOpen, reading, read }), [look, open, reading, loaded]);
}
