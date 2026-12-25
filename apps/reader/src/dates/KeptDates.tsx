// "Keep a PDF's dates" (Labs, `labsKeepDates`), the part that is fetched with the switch on. A date in the list is circled once and
// stays: in the list, on the page, on the start screen in its last week, and in Schedule where the person picked the Reader
// (worker.ts `reader.dates.list.v1`). Nothing here sends anything to another app: Schedule asks. A duty can become a task, with
// the slip and the marks of passon/.
import { isUnread, UNREAD } from "../stored";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { explain } from "../api";
import type { Fact, Place } from "../labs/facts";
import { nthOnPage } from "../labs/passage";
import { actionsHere, SCHEDULE_APP } from "../neighbours/client";
import { ACTIONS } from "../passon/apps";
import { LIMITS as PASS_LIMITS } from "../passon/model";
import type { Passage, PassTask, Rings } from "../passon/switch";
import { oneClean } from "../passon/text";
import { passageOf, pdfName } from "../passon/words";
import type { ReadingModel } from "../reading/model";
import type { DocState, ReaderSession } from "../session";
import { offerAction } from "../toastActions";
import { DayLeaf, DayRing } from "./DayLeaf";
import { comingLine, labelOf } from "./label";
import { dateId, dayOf, dayText, LIMITS, NONE, patched, todayDay, WEEK, withDate, withoutDate, type DatePatch, type Kept, type KeptDate } from "./model";
import { changeDates, loadDates, workspaceNow } from "./store";
import type { DatesApi } from "./switch";
import "../passon/passon.css";
import "./dates.css";

/** How long a new ring counts as just drawn: the time its stroke takes. */
const FRESH_MS = 1200;
const NOT_KEPT = "Reader does not keep that date on this computer any more. Open the PDF to look for it.";
const today = (): number => todayDay(new Date());

export interface KeptDatesProps {
  session: ReaderSession;
  s: DocState;
  /** Goes up when what is kept for a PDF was moved in storage (home/). */
  moves: number;
  /** A date Schedule asked for by its id (`date:<id>`), once each `n`. */
  asked: { id: string; n: number } | null;
  /** passon's slip and marks, for duties; null where Board is not here. */
  task: PassTask | null;
  /** Shows the list of dates. */
  openList(): void;
  /** Bring words into view, and light them, in a PDF that is being opened. */
  seek(quote: string, page: number, path: string, opening: Promise<DocState>): void;
  tell(text: string): void;
  say(text: string): void;
  problem(text: string): void;
  onApi(api: DatesApi | null): void;
}

const blocksOf = (model: ReadingModel | null, page: number) => model?.pages[page - 1]?.blocks ?? [];

/** What is kept of a date in the list: its sentence and its own words there. Null when they can't be told apart. */
export function dateFrom(f: Fact, at: { path: string; pdf: string; model: ReadingModel | null }): KeptDate | null {
  const p = f.places[0];
  if (!p || f.day === undefined) return null;
  const words = oneClean(p.text.slice(...p.mark)), all = oneClean(p.text), ahead = oneClean(p.text.slice(0, p.mark[0])).length;
  let quote = all, i = all.indexOf(words, ahead);
  if (!words || i < 0 || words.length > LIMITS.quote) return null;
  // Of a very long sentence, the part round the date.
  if (i + words.length > LIMITS.quote) { const from = all.indexOf(" ", Math.max(0, i - LIMITS.quote / 2)) + 1; quote = all.slice(from); i -= from; }
  return {
    id: dateId(), path: at.path, pdf: at.pdf, page: p.page, quote: quote.slice(0, LIMITS.quote), mark: [i, i + words.length], nth: nthOnPage(blocksOf(at.model, p.page), p.blockId, p.text),
    day: dayText(f.day), label: labelOf(p.text, p.mark), at: Date.now(),
  };
}
/** A duty's sentence, as passon marks a passage. */
function passageFrom(f: Fact, p: Place, model: ReadingModel | null): Passage {
  const here = passageOf(p.text);
  // A sentence that runs over the page is longer than its part here, and one cut for the list shorter.
  return { passage: f.sentence.length > here.length ? passageOf(f.sentence) : here, page: p.page, quote: here.slice(0, PASS_LIMITS.quote), nth: nthOnPage(blocksOf(model, p.page), p.blockId, p.text) };
}

export function KeptDates(p: KeptDatesProps) {
  const { session, s, moves, asked, task, onApi } = p;
  const deps = useRef(p);
  deps.current = p;
  const workspace = workspaceNow(), day = today();
  const [held, setHeld] = useState<{ workspace: string; kept: Kept } | null>(null);
  const kept = held && held.workspace === workspace ? held.kept : null;
  /** The open PDF, when it is one of this workspace. */
  const path = s.status === "ready" && s.path && workspace && session.inThisWorkspace() ? s.path : "";

  // ---- kept on this device: read again when the Reader comes back into sight, as Schedule may have ticked one off ---------------
  const [seen, setSeen] = useState(0);
  useEffect(() => mini.on("visibility", (visible) => { if (visible) setSeen((n) => n + 1); }), []);
  useEffect(() => {
    if (!workspace) return;
    let on = true;
    loadDates(workspace).then((k) => { if (on && workspaceNow() === workspace) setHeld({ workspace, kept: k }); }, () => { if (on) setHeld((h) => (h?.workspace === workspace ? h : { workspace, kept: NONE })); });
    return () => { on = false; };
  }, [workspace, s.generation, seen, moves]);
  /** False when it was not kept, which has been said then. */
  const change = async (at: string, fn: (k: Kept) => Kept | null): Promise<Kept | null> => {
    try {
      const next = await changeDates(at, fn);
      if (next && workspaceNow() === at) setHeld({ workspace: at, kept: next });
      if (!next) deps.current.tell(`Reader keeps ${LIMITS.dates} dates at most. Let one go first.`);
      return next;
    } catch (e) {
      if (workspaceNow() === at) deps.current.problem(isUnread(e) ? UNREAD : "Couldn’t save that on this computer. Try again.");
      return null;
    }
  };

  // ---- circling one, and letting it go --------------------------------------------------------------------------------------------
  const [fresh, setFresh] = useState<string | null>(null);
  const keep = async (d: KeptDate) => {
    let first = false;
    const next = await change(workspace, (k) => { first = !k.told; const with1 = withDate(k, d, today()); return with1 && { ...with1, told: true }; });
    if (!next || workspaceNow() !== workspace) return;
    setFresh(d.id);
    setTimeout(() => setFresh((f) => (f === d.id ? null : f)), FRESH_MS);
    deps.current.say(`Kept: ${d.label}`);
    if (!first) return;
    // Once, and never again: where it can show, and that Schedule leaves that to the person.
    if ((await actionsHere([ACTIONS.events])).size && workspaceNow() === workspace) offerAction("Kept. Schedule can show this: More › Dates from your apps (Labs)", "Open Schedule", () => {
      try { mini.ui.openView({ app: SCHEDULE_APP, view: "main" }); } catch { deps.current.tell("Schedule could not be opened. Try again."); }
    });
    else deps.current.tell("Kept. In its last week it shows on Reader’s start screen.");
  };
  const letGo = async (d: KeptDate) => {
    let index = 0;
    const at = workspace, next = await change(at, (k) => { index = Math.max(0, k.items.findIndex((x) => x.id === d.id)); return withoutDate(k, d.id); });
    if (next) offerAction(`Not kept any more: ${d.label}`, "Undo", () => {
      if (workspaceNow() === at) void change(at, (k) => withDate(k, d, today(), index)); else deps.current.tell("That was in another workspace, so it was left as it is.");
    });
  };
  const patch = async (id: string, to: DatePatch): Promise<boolean> => !!(await change(workspace, (k) => patched(k, id, to)));

  // ---- going to one ---------------------------------------------------------------------------------------------------------------
  const goTo = (d: KeptDate): Promise<unknown> => {
    const opening = session.openPath(d.path, d.page);
    deps.current.seek(d.quote, d.page, d.path, opening);
    return opening.catch((e: unknown) => { deps.current.problem(explain(e)); });
  };
  useEffect(() => {
    const at = workspaceNow();
    if (!asked) return;
    let on = true;
    const { generation } = session.state;
    (at ? loadDates(at) : Promise.resolve(NONE)).then((k) => {
      // Another PDF was opened meanwhile, or another workspace: the person is there now.
      if (!on || workspaceNow() !== at || session.state.generation !== generation) return;
      const d = k.items.find((x) => x.id === asked.id);
      if (d) void goTo(d); else deps.current.tell(NOT_KEPT);
    }, (e: unknown) => { if (on) deps.current.problem(explain(e)); });
    return () => { on = false; };
  }, [asked]);

  // ---- what the App shows -------------------------------------------------------------------------------------------------------------
  const acts = useRef({ keep, letGo, patch, goTo });
  acts.current = { keep, letGo, patch, goTo };
  const openList = useCallback(() => deps.current.openList(), []);
  const here = useMemo(() => (path && kept ? kept.items.filter((d) => d.path === path) : []), [path, kept]);
  const rings = useMemo<Rings>(() => ({ open: openList, list: here.map((d) => ({ id: d.id, page: d.page, quote: d.quote, nth: d.nth, mark: d.mark, done: !!d.done, fresh: d.id === fresh })) }), [here, fresh]);
  const { model } = s, pdf = pdfName(s.title, s.name).slice(0, LIMITS.pdf), loaded = !!kept;
  const coming = useMemo(() => {
    const next = kept && comingLine(kept, day);
    return next && (
      <button type="button" class="date-coming" onClick={() => void acts.current.goTo(next.date)}>
        <span class="date-coming-n" aria-hidden="true">{Number(next.date.day.slice(8))}<DayRing id={next.date.id} n={Number(next.date.day.slice(8))} small /></span><span>{next.words}</span>
      </button>
    );
  }, [kept, day]);
  const api = useMemo<DatesApi>(() => {
    const leaf = (d: KeptDate, name: string, at: number) => <DayLeaf key={d.id} day={at} name={name} past={at < day} ring={{ id: d.id, done: !!d.done, fresh: fresh === d.id }} onPress={() => void acts.current.letGo(d)} />;
    const words = (d: KeptDate, name: string, at: number) => <Words key={d.id} d={d} name={name} at={at} today={day} onPatch={(to) => acts.current.patch(d.id, to)} />;
    const missing = (dates: readonly Fact[]) => here.filter((d) => !dates.some((f) => f.day !== undefined && dayText(f.day) === d.day));
    return {
      rings, coming,
      row(f, go) {
        if (f.kind === "duties") return task && path ? { after: <Duty f={f} task={task} model={model} go={go} /> } : {};
        const at = f.day;
        if (f.kind !== "dates" || at === undefined || !path || !loaded) return {};
        const d = here.find((x) => x.day === dayText(at));
        if (d) return { before: leaf(d, f.value, at), after: words(d, f.value, at) };
        return at < day ? {} : { before: <DayLeaf day={at} name={f.value} past={false} ring={null} onPress={() => {
          const made = dateFrom(f, { path, pdf, model });
          if (made) void acts.current.keep(made); else deps.current.tell("The words of this date could not be marked, so it was not kept.");
        }} /> };
      },
      hint: (dates) => (here.length || !dates.some((f) => f.day !== undefined && f.day >= day) ? null
        : <p class="labs-note">{path ? "Circle a day to keep it." : "Dates can be kept from PDFs in your workspace. This one was opened from your computer."}</p>),
      gone: (dates) => missing(dates).map((d) => {
        const at = dayOf(d.day) as number;
        return <li key={d.id} class="fact" data-leaf="">{leaf(d, d.day, at)}<span class="labs-row date-missing"><span class="fact-value">{d.day}</span><span class="fact-sentence">This date is not in this PDF any more.</span></span>{words(d, d.day, at)}</li>;
      }),
    };
  }, [rings, coming, here, fresh, day, task, path, pdf, model, loaded]);
  useLayoutEffect(() => { onApi(api); }, [api, onApi]);
  useEffect(() => () => onApi(null), [onApi]);
  return null;
}

/** Under a date that is kept: the person's words for it, changed in place, and the two things that can be said of it. */
function Words({ d, name, at, today: now, onPatch }: { d: KeptDate; name: string; at: number; today: number; onPatch(to: DatePatch): Promise<boolean> }) {
  const [text, setText] = useState(d.label);
  useEffect(() => { setText(d.label); }, [d.label]);
  const commit = () => {
    const next = oneClean(text);
    if (!next || next === d.label) { setText(d.label); return; }
    void onPatch({ label: next }).then((ok) => { if (!ok) setText(d.label); });
  };
  const chip = (label: string, on: boolean, to: DatePatch) => <button type="button" class="chip" aria-pressed={on} data-on={on ? "1" : undefined} onClick={() => void onPatch(to)}>{on && <Icon name="check" size={12} />}{label}</button>;
  return (
    <div class="date-words">
      <input class="date-label" type="text" aria-label={`Your words for ${name}`} value={text} maxLength={LIMITS.label} autocomplete="off" onInput={(e) => setText(e.currentTarget.value)} onBlur={commit}
        onKeyDown={(e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") { e.preventDefault(); commit(); }
          // The first Escape leaves the words as they were; the panel has the next one.
          else if (e.key === "Escape" && text !== d.label) { e.preventDefault(); e.stopPropagation(); setText(d.label); }
        }} />
      {at >= now && <span class="date-more">
        {(at - WEEK >= now || d.week) && !d.done && chip("Also a week before", !!d.week, { week: !d.week })}
        {chip("Done", !!d.done, { done: !d.done })}
      </span>}
    </div>
  );
}

/** Under a duty: the way to make it a task, and then where that task stands. */
function Duty({ f, task, model, go }: { f: Fact; task: PassTask; model: ReadingModel | null; go(p: Place): void }) {
  const [place] = f.places, passage = useMemo(() => place && passageFrom(f, place, model), [f, model]);
  if (!place || !passage?.quote) return null;
  const made = task.of(passage);
  return (
    <div class="fact-also">
      {made ? <button type="button" class="fact-page" aria-haspopup="dialog" onClick={(e) => task.open(made.id, e.currentTarget)}><Icon name="kanban" size={12} />{made.words}</button>
        // The slip first, by this control: going to the words may fold the list away in a narrow pane.
        : <button type="button" class="fact-page" aria-haspopup="dialog" onClick={(e) => { task.make(passage, e.currentTarget); go(place); }}><Icon name="kanban" size={12} />Make it a task</button>}
    </div>
  );
}
