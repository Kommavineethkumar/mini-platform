// Where your notes quote this PDF (Labs: the Reader's `labsEchoes`; README.md, "Labs tools"). Words saved from a PDF to Notes leave
// no sign on the PDF, so weeks later the page looks unread. With this on, each passage a note quotes has a pencil bracket beside
// it, and what the person wrote about it folds open from there. Nothing is changed, in the PDF or in Notes.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, sourceView } from "@mini/sdk";
import type { Target } from "../labs/useReaderLabs";
import { squashedText } from "../labs/passage";
import { blockWith } from "../passageSeek";
import type { DocState, ReaderSession } from "../session";
import { PageBrackets, ReadingBrackets, type BracketActs } from "./Brackets";
import { bracketWords, inOrder, rowLabel, type Mark } from "./model";
import { bracketFor, Slip, type Opened } from "./Slip";
import type { EchoesApi } from "./switch";
import { useQuotes } from "./useQuotes";
import "./echoes.css";

/** How long the pointer rests on a bracket before the slip comes, and how long the slip waits once it has left. */
const OPEN_MS = 280, CLOSE_MS = 280;

export interface EchoesProps {
  session: ReaderSession;
  s: DocState;
  view: "page" | "reflow";
  root: { current: HTMLElement | null };
  stage: { current: HTMLElement | null };
  /** Nothing of a note is drawn: over a presentation, which shows the PDF to other people, a form being filled in, or a review of excerpts. */
  quiet: boolean;
  /** Study is on: its marks stand in the same margin. */
  dots: boolean;
  /** Bring a passage of the open PDF into view and light it. */
  light(at: Target): void;
  tell(text: string): void;
  say(text: string): void;
  onApi(api: EchoesApi | null): void;
}

export function Echoes(p: EchoesProps) {
  const { session, s, view, root, stage, quiet, dots, onApi } = p, { rotation, generation } = s;
  const deps = useRef(p);
  deps.current = p;
  const marks = useQuotes(session, s);
  const pages = useMemo(() => {
    const out = new Map<number, Mark[]>();
    for (const m of marks) out.set(m.page, [...out.get(m.page) ?? [], m]);
    return out;
  }, [marks]);

  // ---- the slip ------------------------------------------------------------------------------------------------------------
  const [open, setOpen] = useState<Opened | null>(null);
  const openNow = useRef(open);
  openNow.current = open;
  const timer = useRef<ReturnType<typeof setTimeout>>(), follow = useRef<(() => void) | null>(null), visits = useRef(0);
  const later = (fn: () => void, ms: number) => { clearTimeout(timer.current); timer.current = setTimeout(fn, ms); };
  const show = useCallback((list: readonly Mark[], how: Opened["how"], focus: boolean, at = 0) => { clearTimeout(timer.current); setOpen({ marks: list, at, how, focus, n: ++visits.current }); }, []);
  const close = useCallback((refocus: boolean) => {
    clearTimeout(timer.current);
    const was = openNow.current;
    if (refocus && was?.focus) (bracketFor(root.current, (was.marks[was.at] ?? was.marks[0])?.echo.key ?? "") ?? stage.current)?.focus({ preventScroll: true });
    setOpen(null);
  }, []);
  useEffect(() => { close(false); }, [generation, view, quiet, rotation]);
  // More passages were found, or Notes was asked again: an open slip stays, with what the note says now, while its passage does.
  useEffect(() => setOpen((o) => {
    if (!o) return o;
    const now = new Map(marks.map((m) => [m.echo.key, m])), list = o.marks.flatMap((m) => now.get(m.echo.key) ?? []);
    return !list.length ? null : list.length === o.marks.length && list.every((m, i) => m === o.marks[i]) ? o : { ...o, marks: list, at: Math.min(o.at, list.length - 1) };
  }), [marks]);
  useEffect(() => {
    const off = mini.on("visibility", (visible) => { if (!visible) close(false); });
    return () => { clearTimeout(timer.current); off(); };
  }, []);
  const acts = useMemo<BracketActs>(() => ({
    rest: (el, list) => {
      const was = openNow.current;
      if (was && was.how !== "rest") return;
      if (!el) { if (was) later(() => close(false), CLOSE_MS); else clearTimeout(timer.current); return; }
      if (was?.marks[0]?.echo.key === list[0]?.echo.key) { clearTimeout(timer.current); return; }
      later(() => show(list, "rest", false), OPEN_MS);
    },
    press: (el, list, byKey) => {
      const was = openNow.current;
      if (was && was.how !== "rest" && el.getAttribute("aria-expanded") === "true") { close(true); return; }
      show(list, "press", byKey, was?.marks[0]?.echo.key === list[0]?.echo.key ? was?.at : 0);
    },
    placed: () => { follow.current?.(); },
  }), []);

  const openNote = (m: Mark) => {
    close(false);
    try { mini.ui.openView(sourceView({ kind: "note", id: m.echo.noteId })); } catch { deps.current.tell("Notes could not be opened. Try again."); }
  };

  // ---- going from one to the next --------------------------------------------------------------------------------------------
  const last = useRef<string | null>(null);
  useEffect(() => { last.current = null; }, [generation]);
  const marksNow = useRef(marks);
  marksNow.current = marks;
  const step = useCallback(() => {
    const letters = (n: number) => { const items = session.itemsOf(n); return items ? squashedText(items.strs.join(" ")) : ""; };
    // Notes on the same words are one stop, and the slip turns from one to the next there.
    const stops = new Map<string, Mark[]>();
    for (const m of inOrder(marksNow.current, letters)) { const id = JSON.stringify([m.page, m.text && squashedText(m.text)]); stops.set(id, [...stops.get(id) ?? [], m]); }
    const ids = [...stops.keys()], i = ids.length ? (ids.indexOf(last.current ?? "") + 1) % ids.length : -1, id = ids[i], stop = id === undefined ? undefined : stops.get(id), m = stop?.[0];
    if (!m || !stop || id === undefined) return;
    last.current = id;
    const st = session.state;
    if (m.text === null) session.goto(m.page);
    else deps.current.light({ page: m.page, text: m.text, blockId: blockWith((st.model ?? st.preview)?.pages[m.page - 1]?.blocks ?? [], m.text) ?? "", brief: true });
    show(stop, "step", true);
    deps.current.say(`${i + 1} of ${ids.length}, page ${m.page}. ${bracketWords(stop)}`);
  }, []);

  // ---- what the App draws ------------------------------------------------------------------------------------------------------
  const turned = rotation === 90 || rotation === 270, label = marks.length ? rowLabel(marks) : "";
  const reading = useCallback((n: number): ComponentChildren => { const list = quiet ? undefined : pages.get(n); return list && <ReadingBrackets key={`echo-${n}`} marks={list} acts={acts} />; }, [pages, quiet]);
  const api = useMemo<EchoesApi>(() => ({
    over: (d) => { const list = quiet ? undefined : pages.get(d.page); return list && <PageBrackets key={`echo-${d.page}`} drawn={d} marks={list} turned={turned} dots={dots} acts={acts} />; },
    reading, row: label && !quiet ? { label, run: step } : null,
  }), [pages, quiet, turned, dots, reading, label]);
  useLayoutEffect(() => { onApi(api); }, [api, onApi]);
  useEffect(() => () => onApi(null), [onApi]);

  return open && !quiet ? (
    <Slip open={open} root={root} stage={stage} follow={follow} onNote={openNote} onClose={close}
      onTurn={(at) => setOpen((o) => o && { ...o, at, how: "press", n: ++visits.current })}
      onPointer={(inside) => { if (inside) clearTimeout(timer.current); else if (openNow.current?.how === "rest") later(() => close(false), CLOSE_MS); }} />
  ) : null;
}
