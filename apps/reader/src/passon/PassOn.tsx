// Turn words into a task, event or card (Labs: the Reader's `labsPassOn`; README.md, "Labs tools"). Words selected in a
// workspace PDF rise to a pill: Task, Event, Card, for the apps that are here. One becomes a slip in the pill's place, and what
// it made is then shown by the page itself: a pen loop round the words and a note in the margin that says where it stands now.
// Nothing leaves the Reader before the person's press on the slip's one button, and never the file or where it is kept.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Icon, Kbd, mayWriteHere, MenuSep, Popover } from "@mini/kit";
import { mini } from "@mini/sdk";
import { isTeamWorkspace } from "@mini/types/workspace";
import { explain } from "../api";
import { line, useActionsHere } from "../neighbours/client";
import type { Target } from "../labs/useReaderLabs";
import type { DocState, ReaderSession } from "../session";
import { offerAction } from "../toastActions";
import { useBySelection, useExcerptKey, type SelectionEnd } from "../study/ExcerptChip";
import { ACTIONS, APP_NAME, boardHere, KIND_ICON, NEEDS, noteWords, openThere, readMade, WANTED, whenWords, type From, type Made } from "./apps";
import { inOrder, KIND_WORD, KINDS, LIMITS, markId, nextMark, pathOf, readMarks, withMark, withoutMark, workspacePrefix, type Kind, type Mark } from "./model";
import { Note, PagePens, ReadingPens, type OnPen, type Pen } from "./Pens";
import { blockFor, selectionEnd, takeSelection, type Taken } from "./place";
import { Slip, type Ask, type Hooks } from "./Slip";
import type { PassApi, Passage, PassPage, Rings } from "./switch";
import { oneClean } from "./text";
import { contextNow, keepForLater, useMarks, type Shelf } from "./useMarks";
import { usePlaced } from "./usePlaced";
import { pdfName } from "./words";
import "./passon.css";

/** How long a new mark counts as just made: the time its stroke takes. */
const FRESH_MS = 1200;
/** A selection settles before the pill comes, as the Excerpt button's does. */
const SETTLE_MS = 120;
const NOT_KEPT = "Reader has no mark for these words on this computer any more. Open the PDF to look for them.";
/** PDFs looked through for a mark named by another app. */
const MAX_PDFS = 500;

export interface PassOnProps {
  session: ReaderSession;
  s: DocState;
  view: "page" | "reflow";
  root: { current: HTMLElement | null };
  stage: { current: HTMLElement | null };
  /** Nothing is offered over a presentation. */
  quiet: boolean;
  /** Selected words rise to the pill (`labsPassOn`). Off, this is here for dates/: its rings, and the tasks made from duties. */
  words: boolean;
  rings: Rings | null;
  /** Goes up when what is kept for a PDF was moved in storage. */
  moves: number;
  /** Study's Excerpt button, for words Study can keep; it joins the pill, or stands alone when the pill has nothing else. */
  chip: ComponentChildren;
  onExcerpt?: () => void;
  /** A mark another app asked for by its id (`pass:<id>`), once each `n`. */
  asked: { id: string; n: number } | null;
  /** Bring a passage of the open PDF into view and light it. */
  light(at: Target): void;
  /** The same in a PDF that is being opened. */
  seek(quote: string, page: number, path: string, opening: Promise<DocState>): void;
  tell(text: string): void;
  say(text: string): void;
  problem(text: string): void;
  onApi(api: PassApi | null): void;
}

interface Open { id: string; kind: Kind; taken: Taken; from: From; end: NonNullable<ReturnType<SelectionEnd>>; shelf: Shelf; team: boolean; board: string;
  /** The control in a list it was opened from: the slip stays by it while the page moves, and the keyboard goes back there. */
  back?: HTMLElement }

/** Words are selected on the pages and the person has paused. */
function useWordsSelected(stage: { current: HTMLElement | null }, on: boolean): boolean {
  const [some, setSome] = useState(false);
  useEffect(() => {
    if (!on) { setSome(false); return; }
    let t: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const sel = stage.current?.ownerDocument.getSelection();
      setSome(!!sel && !sel.isCollapsed && !!stage.current?.contains(sel.anchorNode) && /[\p{L}\p{N}]/u.test(String(sel)));
    };
    const heard = () => { clearTimeout(t); t = setTimeout(look, SETTLE_MS); };
    look();
    document.addEventListener("selectionchange", heard);
    return () => { clearTimeout(t); document.removeEventListener("selectionchange", heard); };
  }, [on]);
  return some;
}

export function PassOn(p: PassOnProps) {
  const { session, s, view, root, stage, quiet, onApi } = p;
  const deps = useRef(p);
  deps.current = p;
  const here = useActionsHere(true, WANTED);
  const kept = useMarks({ session, s, here, moves: p.moves, problem: p.problem });
  const { shelf, marks, statuses, at, change, setStatus } = kept;
  const now = useRef({ kept, here });
  now.current = { kept, here };
  // No task for somebody whose access to the team's board is view only: it would be refused.
  const mayTask = here.has(NEEDS.task) && mayWriteHere(mini), kinds = useMemo(() => KINDS.filter((k) => (k === "task" ? mayTask : here.has(NEEDS[k]))), [here, mayTask]);

  // ---- the pill, and the slip it turns into ----------------------------------------------------------------------------
  const [slip, setSlip] = useState<Open | null>(null);
  const slipNow = useRef(slip);
  slipNow.current = slip;
  const can = !quiet && !!shelf && s.status === "ready", offered = p.words && can && kinds.length > 0;
  const selected = useWordsSelected(stage, offered && !slip);
  const place = contextNow(), placeKey = JSON.stringify([place?.account, place?.org, place?.workspace, place?.project]);
  // What the slip would send was for this PDF, in this place.
  useEffect(() => { setSlip(null); setCard(null); }, [s.generation, shelf?.key, placeKey, view, quiet]);
  const openSlip = (kind: Kind) => {
    const taken = takeSelection(stage.current, s.model ?? s.preview);
    if (taken) begin(kind, taken, selectionEnd(stage)()); else deps.current.tell("Select some words on the page first.");
  };
  const begin = (kind: Kind, taken: Taken, end: Open["end"] | null, back?: HTMLElement) => {
    const context = contextNow();
    if (!shelf) return;
    if (marks.length >= LIMITS.marks) { deps.current.tell(`This PDF keeps ${LIMITS.marks} marks at most. Take one off the page first.`); return; }
    setSlip({
      id: markId(), kind, taken, shelf, team: isTeamWorkspace(context), board: boardHere(context), end: end ?? { x: 0, y: 0, top: 0 }, ...(back ? { back } : {}),
      from: { pdf: pdfName(s.title, s.name), page: taken.page, passage: taken.passage },
    });
  };
  const closeSlip = useCallback(() => { const back = slipNow.current?.back; setSlip(null); (back?.isConnected ? back : stage.current)?.focus({ preventScroll: true }); }, []);

  const [fresh, setFresh] = useState<string | null>(null);
  const isHere = (shelf: Shelf) => now.current.kept.shelf?.key === shelf.key;
  const send = async (o: Open, ask: Ask, hooks: Hooks): Promise<string> => {
    let made: Made;
    try { made = readMade(o.kind, await mini.call<unknown>(NEEDS[o.kind], ask.input, { signal: hooks.signal, onPending: hooks.waiting }), Date.now()); }
    catch (e) { return refusal(e, o.kind); }
    if ("problem" in made) return made.problem;
    const mark: Mark = {
      id: o.id, kind: o.kind, page: o.taken.page, quote: o.taken.quote, nth: o.taken.nth, title: ask.title, item: made.item, at: Date.now(),
      ...(o.kind === "task" ? { board: o.board } : {}), ...(made.deck ? { deck: made.deck } : {}), ...(made.start && made.end ? { start: made.start, end: made.end } : {}),
    };
    let saved = true;
    try { await change(o.shelf, (m) => withMark(m, mark)); } catch { saved = false; }
    const inFront = isHere(o.shelf);
    if (slipNow.current?.id === o.id) closeSlip();
    // The person went to another workspace, whose storage this is not: the mark waits for them to come back.
    if (!saved && !inFront) keepForLater(o.shelf, mark);
    if (!inFront) return "";
    if (made.status) setStatus(mark.id, made.status);
    else if (made.start) setStatus(mark.id, { word: whenWords(made.start, Date.now()), start: made.start });
    if (!saved) { deps.current.tell(`${made.said}. Its mark could not be kept on this page.`); return ""; }
    setFresh(mark.id);
    setTimeout(() => setFresh((f) => (f === mark.id ? null : f)), FRESH_MS);
    const undo = made.undo && now.current.here.has(made.undo.action) ? made.undo : undefined;
    if (undo) offerAction(made.said, "Undo", () => void takeBack(mark, o.shelf, undo));
    else offerAction(made.said, "Open", () => { if (stillThere(o.shelf)) openItem(mark); });
    return "";
  };

  // ---- the button on a message -------------------------------------------------------------------------------------------
  const stillThere = (shelf: Shelf): boolean => {
    if (contextNow()?.workspace === shelf.workspace) return true;
    deps.current.tell("That was in another workspace, so it was left as it is.");
    return false;
  };
  /** Only an event is taken back: Schedule's own undo leaves one that was changed meanwhile as it is. */
  const takeBack = async (mark: Mark, shelf: Shelf, undo: NonNullable<Exclude<Made, { problem: string }>["undo"]>) => {
    if (!stillThere(shelf)) return;
    const { tell } = deps.current, failed = `Couldn’t undo that. Open it in ${APP_NAME[mark.kind]} to take it off there.`;
    try {
      const said = await mini.call<{ removed?: unknown; message?: unknown } | undefined>(undo.action, undo.input);
      if (said?.removed === false) { tell(line(said.message) || failed); return; }
      await change(shelf, (m) => withoutMark(m, mark.id));
      tell("Taken off your schedule");
    } catch { tell(failed); }
  };

  // ---- the card of one mark ------------------------------------------------------------------------------------------------
  const [card, setCard] = useState<{ id: string; x: number; y: number; from: HTMLElement | null } | null>(null);
  const ringed = useRef(p.rings);
  ringed.current = p.rings;
  const onPen = useCallback<OnPen>((id, to, from) => { const r = ringed.current; if (r?.list.some((x) => x.id === id)) r.open(); else setCard({ id, ...to, from }); }, []);
  const cardMark = card && marks.find((m) => m.id === card.id);
  const closeCard = () => { const from = card?.from; setCard(null); (from?.isConnected ? from : stage.current)?.focus({ preventScroll: true }); };
  const openItem = (m: Mark) => {
    setCard(null);
    try { mini.ui.openView(openThere(m, statuses.get(m.id), Date.now(), contextNow())); }
    catch { deps.current.tell(`${APP_NAME[m.kind]} could not be opened. Try again.`); }
  };
  const takeOff = (m: Mark) => {
    if (!shelf) return;
    const index = marks.indexOf(m), to = shelf;
    setCard(null);
    stage.current?.focus({ preventScroll: true });
    void change(to, (all) => withoutMark(all, m.id)).then(() => {
      offerAction(`Mark taken off the page. The ${KIND_WORD[m.kind].toLowerCase()} stays in ${APP_NAME[m.kind]}`, "Undo", () => {
        if (stillThere(to)) void change(to, (all) => withMark(all, m, index)).catch(() => { deps.current.tell("Couldn’t put that mark back. Try again."); });
      });
    }, () => { deps.current.tell("Couldn’t take that mark off. Try again."); });
  };

  // ---- on the pages ----------------------------------------------------------------------------------------------------------
  const rings = p.rings?.list ?? NO_RINGS, ringAt = usePlaced(session, s.generation, rings);
  const pens = useMemo(() => {
    const pages = new Map<number, Pen[]>(), put = (page: number, pen: Pen) => { pages.set(page, [...pages.get(page) ?? [], pen]); };
    for (const m of marks) {
      const to = at.get(m.id), known = at.has(m.id);
      put(to?.page ?? m.page, {
        id: m.id, kind: m.kind, title: statuses.get(m.id)?.title ?? m.title, status: statuses.get(m.id), ...(known ? {} : { pending: true }), ...(fresh === m.id ? { fresh: true } : {}),
        look: to ? { text: to.text, nth: to.page === m.page ? m.nth : 0 } : known ? null : { text: m.quote, nth: m.nth },
      });
    }
    for (const r of rings) {
      const to = ringAt.get(r.id);
      // Words that are gone have no ring: the list says so.
      if (to) put(to.page, { id: r.id, kind: "event", title: "", bare: true, look: { text: to.text, nth: to.page === r.page ? r.nth : 0, mark: r.mark }, ...(r.done ? { status: { word: "", done: true } } : {}), ...(r.fresh ? { fresh: true } : {}) });
    }
    if (slip && !marks.some((m) => m.id === slip.id)) put(slip.taken.page, { id: slip.id, kind: slip.kind, title: "", look: { text: slip.taken.quote, nth: slip.taken.nth }, draft: true });
    return pages;
  }, [marks, statuses, at, fresh, slip, rings, ringAt]);
  const model = view === "reflow" ? s.model ?? s.preview : null;
  // A page where nothing changed keeps its object, so the reading view does not draw it again.
  const drawn = useRef(new Map<number, { of: string; page: PassPage }>());
  const reading = useMemo(() => {
    const out = new Map<number, { of: string; page: PassPage }>();
    if (model) for (const [n, list] of pens) {
      const text = model.pages[n - 1];
      if (!text || text.pending) continue;
      const side = new Map<string, Pen[]>(), top: Pen[] = [];
      for (const pen of list) {
        const block = pen.look && blockFor(text.blocks, pen.look);
        if (pen.draft || pen.bare || (pen.pending && !block)) continue;
        if (block) side.set(block, [...side.get(block) ?? [], pen]); else top.push(pen);
      }
      const of = JSON.stringify([list, [...side.keys()]]), was = drawn.current.get(n);
      const notes = (some: readonly Pen[]) => <div class="pass-side">{some.map((pen) => <Note key={pen.id} pen={pen} onOpen={onPen} />)}</div>;
      out.set(n, was?.of === of ? was : { of, page: { top: top.length ? notes(top) : null, blocks: new Map([...side].map(([id, some]) => [id, notes(some)])), over: <ReadingPens key="pass-pens" pens={list} onOpen={onPen} /> } });
    }
    drawn.current = out;
    return out;
  }, [pens, model]);

  // ---- going from one to the next, and coming back from Schedule ---------------------------------------------------------------
  const lastStep = useRef<string | null>(null);
  useEffect(() => { lastStep.current = null; }, [s.generation]);
  const step = useCallback(() => {
    const { marks: all, at: where, statuses: said } = now.current.kept, ordered = inOrder(all, (m) => where.get(m.id)?.page ?? m.page), m = nextMark(ordered, lastStep.current);
    if (!m) return;
    lastStep.current = m.id;
    const to = where.get(m.id), page = to?.page ?? m.page, text = to?.text ?? m.quote, st = session.state;
    if (where.has(m.id) && !to) session.goto(page);
    else deps.current.light({ page, text, blockId: blockFor((st.model ?? st.preview)?.pages[page - 1]?.blocks ?? [], { text, nth: page === m.page ? m.nth : 0 }) ?? "", ...(to?.tail ? { tail: to.tail } : {}), brief: true });
    deps.current.say(`${ordered.indexOf(m) + 1} of ${ordered.length}, page ${page}. ${noteWords(m.kind, said.get(m.id))}: ${m.title}`);
  }, []);

  const { asked } = p;
  useEffect(() => {
    const workspace = contextNow()?.workspace;
    if (!asked) return;
    let on = true;
    const { generation } = session.state, { tell, seek, problem } = deps.current;
    void (async () => {
      const rows = workspace ? await (await mini.kv.getPrefix?.<unknown>(workspacePrefix(workspace), MAX_PDFS, workspace)) ?? [] : [];
      // Another PDF was opened meanwhile, or another workspace: the person is there now.
      if (!on || contextNow()?.workspace !== workspace || session.state.generation !== generation) return;
      for (const { key, value } of rows) {
        const m = readMarks(value).find((x) => x.id === asked.id), path = m && workspace ? pathOf(key, workspace) : null;
        if (!m || !path) continue;
        const opening = session.openPath(path, m.page);
        seek(m.quote, m.page, path, opening);
        await opening;
        return;
      }
      tell(NOT_KEPT);
    })().catch((e: unknown) => { if (on) problem(explain(e)); });
    return () => { on = false; };
  }, [asked]);

  // ---- what the App draws ---------------------------------------------------------------------------------------------------------
  const count = marks.length, rotation = s.rotation, open = !!slip || !!cardMark, canTask = can && mayTask;
  const making = useRef(begin);
  making.current = begin;
  const task = useMemo<PassApi["task"]>(() => (!canTask ? null : {
    of: (x: Passage) => {
      const m = marks.find((k) => k.kind === "task" && k.page === x.page && k.quote === x.quote && k.nth === x.nth);
      return m ? { id: m.id, words: noteWords("task", statuses.get(m.id)) } : null;
    },
    make: (x, from) => { const b = from.getBoundingClientRect(); making.current("task", x, { x: b.right, y: b.bottom, top: b.top }, from); },
    open: (id, from) => { const b = from.getBoundingClientRect(); onPen(id, { x: b.left, y: b.bottom + 4 }, from); },
  }), [canTask, marks, statuses]);
  const api = useMemo<PassApi>(() => ({
    over: (d) => { const list = pens.get(d.page); return list && <PagePens key={`pass-${d.page}`} drawn={d} pens={list} rotation={rotation} onOpen={onPen} />; },
    reading: (n) => reading.get(n)?.page,
    row: count ? { label: "Made from this PDF", run: step } : null, open, task,
  }), [pens, reading, count, rotation, open, task]);
  useLayoutEffect(() => { onApi(api); }, [api, onApi]);
  useEffect(() => () => onApi(null), [onApi]);

  const place0 = cardMark ? statuses.get(cardMark.id) : undefined;
  return (
    <>
      {offered ? selected && !slip && <Pill kinds={kinds} root={root} stage={stage} onExcerpt={p.onExcerpt} onPick={openSlip} /> : !slip && p.chip}
      {slip && <Slip key={slip.id} kind={slip.kind} id={slip.id} from={slip.from} team={slip.team} end={slip.end} still={!!slip.back} canAskTimes={here.has(ACTIONS.openTimes)} root={root} stage={stage} onSend={(ask, hooks) => send(slip, ask, hooks)} onClose={closeSlip} />}
      {card && cardMark && (
        <Popover x={Math.max(8, Math.min(card.x, window.innerWidth - CARD_W - 8))} y={card.y} width={CARD_W} role="dialog" label={`What came of these words: ${cardMark.title}`} onClose={closeCard}>
          <div class="pass-card">
            <p class="pass-card-title">{place0?.title ?? cardMark.title}</p>
            <p class="pass-card-state" data-kind={cardMark.kind}><Icon name={KIND_ICON[cardMark.kind]} size={12} />{noteWords(cardMark.kind, place0)}</p>
            {cardMark.kind === "task" && (cardMark.board ?? "") !== boardHere(place) && <p class="pass-card-more">It is on another project’s board, which is not asked from here.</p>}
            {at.get(cardMark.id) === null && <p class="pass-card-more">The words are not in this PDF any more.</p>}
          </div>
          <MenuSep />
          {!place0?.gone && WANTED.some((id) => here.has(id) && id.split(".")[0] === NEEDS[cardMark.kind].split(".")[0]) && <button type="button" class="mi" onClick={() => openItem(cardMark)}><Icon name={KIND_ICON[cardMark.kind]} size={14} /><span>Open {cardMark.kind === "card" ? "" : "in "}{APP_NAME[cardMark.kind]}</span></button>}
          <button type="button" class="mi" onClick={() => takeOff(cardMark)}><Icon name="x" size={14} /><span>Take this mark off the page</span></button>
          <p class="pass-card-more pass-card-foot">The {KIND_WORD[cardMark.kind].toLowerCase()} itself stays in {APP_NAME[cardMark.kind]}.</p>
        </Popover>
      )}
    </>
  );
}

const CARD_W = 260;
const NO_RINGS: Rings["list"] = [];

/** Icon and word for each thing the words can become. A press keeps the words selected until they are read. */
function Pill({ kinds, root, stage, onExcerpt, onPick }: { kinds: readonly Kind[]; root: PassOnProps["root"]; stage: PassOnProps["stage"]; onExcerpt?: () => void; onPick(kind: Kind): void }) {
  const el = useRef<HTMLFieldSetElement>(null), where = useMemo(() => selectionEnd(stage), []);
  // Before it is drawn its width is not known: about the width of its words, then its own.
  const at = useBySelection(where, root, stage, () => ({ w: el.current?.offsetWidth || 76 * kinds.length + (onExcerpt ? 96 : 0), h: 32 }));
  useExcerptKey(stage, onExcerpt);
  if (!at) return null;
  return (
    <fieldset ref={el} class="pass-pill" aria-label="Turn the selected words into" style={{ left: `${at.x}px`, top: `${at.y}px` }}
      onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
      {onExcerpt && <button type="button" title="Keep these words as a card in Study (E)" onClick={onExcerpt}><Icon name="bookmark" size={13} />Excerpt<Kbd>E</Kbd></button>}
      {kinds.map((k) => <button key={k} type="button" aria-haspopup="dialog" onClick={() => onPick(k)}><Icon name={KIND_ICON[k]} size={13} />{KIND_WORD[k]}</button>)}
    </fieldset>
  );
}

/** Why nothing was made, for the person. Another app's own sentence is shown as it is, cut and as text. */
function refusal(e: unknown, kind: Kind): string {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown }, app = APP_NAME[kind];
  if (code === "denied" || code === "capability_not_granted" || code === "capability_not_declared") return `Reader was not allowed to add this to ${app}. Nothing was added.`;
  if (code === "timeout") return `${app} has not answered yet. Look there before you add it again.`;
  const said = oneClean(message).slice(0, 200);
  return said && /\s/.test(said) ? `${app} did not add it. ${said}` : `${app} did not add it. Try again.`;
}
