// The Reader's Labs tools as the view holds them: which one's panel is open beside the page (one at a time, and never with
// Study or a review), and the passage it lit. The panels, and the rules they run on, are fetched when one first opens; with
// every switch off this holds a few empty values and nothing else happens.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { DocState, ReaderSession } from "../session";
import type { PageScrollerHandle, ScrollerFind } from "../view/PageScroller";
import type { CompareMemory } from "./ComparePanel";
import type { RenderQueue } from "../view/renderQueue";
import type { LearnApi } from "../learn/known";
import { useBeside, type BesideApi } from "./useBeside";
import { useBlanks, type BlanksApi } from "./useBlanks";
import { nthOnPage } from "./passage";
import { useTables, type TablesApi } from "./useTables";
import type { TermIndex } from "./terms";
import { useCardIndex, useReferences } from "./useReferences";
import { useTerms, type TermsState } from "./useTerms";
import { useLabSwitches, type LabKind, type LabSwitches } from "./settings";

/** A passage to go to: its page and block, its words as they stand in the block, and the parts of them that matter most. */
export interface Target { page: number; blockId: string; text: string; marks?: readonly (readonly [number, number])[];
  /** The words of it that run on to the next page. */
  tail?: { page: number; text: string };
  /** Lit for someone who came to see these words (useArrival.ts): their next press on the page, or Escape, puts it out. */
  brief?: boolean }

export interface LabDeps {
  session: ReaderSession;
  pages: { current: PageScrollerHandle | null };
  /** The app's one line of canvas work. */
  queue: RenderQueue;
  /** The block the reading view's next jump lands on. */
  block: { current: string | null };
  view(): "page" | "reflow";
  /** Report the page a jump landed on, as Find does. */
  observe(page: number): void;
  tell(text: string): void;
  say(text: string): void;
  problem(text: string): void;
  /** Find and a lit passage both mark the page, so going to one puts the other away. */
  closeFind(): void;
  /** Leave the reading view for the pages. */
  showPages(): void;
  /** Put focus on the page, where a panel that closes hands it back to. */
  focusPage(): void;
}

export interface LabsApi {
  on: LabSwitches;
  deps: LabDeps;
  /** The panel that shows now. */
  panel: LabKind | null;
  open(kind: LabKind): void;
  /** Put the panel away on the person's press, and hand focus back to the page. */
  close(): void;
  /** Bring a passage of the open PDF into view and light it until something else is lit or the panel closes. */
  go(at: Target): void;
  unlight(): void;
  /** What the page view lights. */
  find: ScrollerFind | null;
  /** The block the reading view lights. */
  lit: string | null;
  /** What is lit goes with the person's next press (`Target.brief`). */
  brief: boolean;
  /** The terms this PDF defines, while that tool is on. */
  terms: TermsState;
  /** What rests, focus and presses explain on the page: those terms, what references point to, or both. */
  cards: TermIndex | null;
  /** `go` for a term or what a reference points to, keeping the way back to where the person is now. */
  visit(at: Target, of: CardTool, fromBlock?: string): void;
  back: { label: string } | null;
  goBack(): void;
  forgetBack(): void;
  /** Keep a page beside: the page held there, and what moves it. */
  beside: BesideApi;
  /** Copy a table as cells: the one being looked over. */
  tables: TablesApi;
  /** Blanks in a form: the field that was gone to. */
  blanks: BlanksApi;
  /** The last comparison, kept in memory while this PDF is open so that closing the panel does not lose it. */
  compared: { current: CompareMemory | null };
  /** Learn a PDF's words (learn/): what it adds to the terms' list, their card and the pages, once it is loaded. */
  learn: LearnApi | null;
  setLearn(learn: LearnApi | null): void;
}

/** The two tools that share the card and the way back: turning one off puts out what it lit, and nothing of the other's. */
export type CardTool = "terms" | "references";

const NO_OPTIONS = { matchCase: false, wholeWord: false };

export function useReaderLabs(deps: LabDeps, s: DocState, others: { open: boolean; close(): void }): LabsApi {
  const on = useLabSwitches();
  const [opened, setOpened] = useState<{ kind: LabKind; generation: number } | null>(null);
  const [lit, setLit] = useState<{ generation: number; page: number; block: string; brief: boolean; of?: CardTool; passage: NonNullable<ScrollerFind["passage"]> } | null>(null);
  const compared = useRef<CompareMemory | null>(null);
  const [learn, setLearn] = useState<LearnApi | null>(null);
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const generation = s.generation, ready = s.status === "ready";
  const shown = opened && opened.generation === generation && on[opened.kind] ? opened.kind : null;
  const panel = ready && !others.open ? shown : null;
  const othersRef = useRef(others);
  othersRef.current = others;

  const beside = useBeside(depsRef);
  const { keep } = beside;
  const tables = useTables(depsRef, on.tables && ready, generation);
  const blanks = useBlanks(depsRef, panel === "blanks", generation, () => setLit(null));
  const unlight = useCallback(() => { setLit(null); blanks.clear(); }, []);
  const putAway = useCallback(() => { setOpened(null); setLit(null); }, []);
  const close = useCallback(() => { putAway(); depsRef.current.focusPage(); }, []);
  const open = useCallback((kind: LabKind) => {
    othersRef.current.close();
    setLit(null);
    if (kind === "beside") keep();
    setOpened({ kind, generation: depsRef.current.session.state.generation });
  }, [keep]);
  // Opening Study or a review, turning the switch off, or another PDF puts the panel and its light away for good.
  const gone = opened !== null && (others.open || shown === null);
  // A definition or a reference gone to from the page while a panel stood open is not the panel's to put out.
  useEffect(() => { if (gone) { setOpened(null); setLit((l) => (l?.of && l.of !== opened?.kind && on[l.of] && !others.open ? l : null)); } }, [gone]);
  useEffect(() => { compared.current = null; setLit(null); }, [generation, on.compare]);

  const go = useCallback((at: Target, of?: CardTool) => {
    const { state } = depsRef.current.session;
    if (state.status !== "ready") return;
    depsRef.current.closeFind();
    blanks.clear();
    const blocks = state.model?.pages[at.page - 1]?.blocks ?? [];
    setLit({ generation: state.generation, page: at.page, block: at.blockId, brief: at.brief === true, of, passage: { page: at.page, text: at.text, marks: at.marks, nth: at.blockId ? nthOnPage(blocks, at.blockId, at.text) : 0, ...(at.tail ? { tail: at.tail } : {}) } });
  }, []);
  // After the light is drawn, so the page view can bring the lit words themselves to the middle.
  useEffect(() => {
    const d = depsRef.current;
    if (!lit || lit.generation !== d.session.state.generation) return;
    if (d.view() === "page" && d.pages.current) {
      if (d.pages.current.showMark) d.pages.current.showMark(lit.page); else d.pages.current.scrollToPage(lit.page);
      d.observe(lit.page);
    } else { d.block.current = lit.block; d.session.goto(lit.page); }
  }, [lit]);

  // Terms explained, and what references point to: the way back after going to a definition. Going on from one definition to another keeps the first place.
  const terms = useTerms(on.terms, ready ? s.model : null);
  const cards = useCardIndex(terms, useReferences(on.references, ready ? s.model : null));
  const [back, setBack] = useState<{ generation: number; of: CardTool; label: string; page: number; block?: string; at?: { x?: number; y: number } } | null>(null);
  useEffect(() => { setBack(null); }, [generation]);
  const visit = useCallback((at: Target, of: CardTool, fromBlock?: string) => {
    const d = depsRef.current, st = d.session.state;
    if (st.status !== "ready") return;
    const spot = d.view() === "page" ? d.pages.current?.where?.() : null, page = spot?.page ?? st.page;
    setBack((b) => (b ? { ...b, of } : { generation: st.generation, of, page, label: st.model?.pages[page - 1]?.label ?? String(page), ...(fromBlock ? { block: fromBlock } : {}), ...(spot ? { at: { x: spot.x, y: spot.y } } : {}) }));
    go(at, of);
  }, [go]);
  const backRef = useRef(back);
  backRef.current = back;
  // Turned off after going to a definition, or to what a reference points to, nothing is left that could put its light out.
  const dark = (of: CardTool) => { setBack((b) => (b?.of === of ? null : b)); setLit((l) => (l?.of === of ? null : l)); };
  useEffect(() => { if (!on.terms) dark("terms"); }, [on.terms]);
  useEffect(() => { if (!on.references) dark("references"); }, [on.references]);
  const forgetBack = useCallback(() => { setBack(null); setLit(null); }, []);
  const goBack = useCallback(() => {
    const b = backRef.current, d = depsRef.current;
    setBack(null);
    setLit(null);
    if (!b || b.generation !== d.session.state.generation) return;
    if (d.view() === "page" && d.pages.current) { d.pages.current.scrollToPage(b.page, b.at); d.observe(b.page); }
    else { d.block.current = b.block ?? null; d.session.goto(b.page); }
  }, []);

  const showing = lit && lit.generation === generation ? lit : null;
  const find = useMemo<ScrollerFind | null>(() => (showing ? { query: "", opts: NO_OPTIONS, hit: null, passage: showing.passage } : null), [showing]);
  return { on, deps, panel, open, close, go, unlight, find, lit: showing?.block || null, brief: !!showing?.brief, terms, cards, visit, back: back?.generation === generation ? back : null, goBack, forgetBack, beside, tables, blanks, compared, learn, setLearn };
}
