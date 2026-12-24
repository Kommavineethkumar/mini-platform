// "Try it" in the sheet of a routine that starts when something happens: what would have started it (../whenTry.ts), and one
// of those seen through by the Preview (Practice.tsx) with that very file or event. It takes the form's place in the same
// sheet and gives it back as it was. Everything here only reads, as this app, from the person's press: nothing is kept, no
// history is written, and no action exists that an agent or another app could call for it.
import { Button, Icon, LinkButton, ListRow, Skeleton, Waiting } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { KEY, type Recipe, formatWhen } from "../core";
import { PAGE_EVENT, fillFor } from "../events";
import { tickedIn } from "../pageWords";
import { eventOf, waitWords } from "../when";
import { type Answering, eventAnswers } from "../whenFire";
import { NO_SCHEDULE } from "../whenHost";
import { TRY_FIRST, type TryDay, type TryLook, type TryStart, askAhead, lookAhead, lookAtFiles, lookAtPages, madeUp, oneOf } from "../whenTry";
import { explain } from "./api";
import { PracticePanel, usePractice } from "./Practice";
import { ReadableValue } from "./Readable";
import { watchedPages } from "./pageWatches";
import { folderProblem } from "./When";

/** The routine as it is in the form right now. */
export interface TryGiven {
  recipe: Recipe;
  routine: Answering;
  allow: string[];
  /** The routine's id, when it is saved already: an event it has started for is not to come again. */
  id?: string;
  tz: number;
  /** What follows each run: a bot it starts. */
  after?: string;
}

const notInstalled = (e: unknown) => /no installed app provides/i.test((e as { message?: string } | null)?.message ?? "");

async function look(g: TryGiven): Promise<TryLook> {
  const now = Date.now(), at = (ms: number) => formatWhen(ms, g.tz, now);
  const { when } = g.routine;
  if (when?.on === "file") {
    const answer = await mini.call("files.list.v1", { path: when.folder }).catch((e: unknown) => {
      throw new Error(notInstalled(e) ? "Files is not installed here, so there is no folder to look in." : folderProblem(e, when.folder).text);
    });
    const found = lookAtFiles(when, answer, g.routine.eventInputs, now, at);
    if (!found) throw new Error("Files could not read this folder.");
    return found;
  }
  if (when?.on === "meeting") {
    const [answer, told] = await Promise.all([
      mini.call("schedule.events.list.v1", askAhead(now)).catch((e: unknown) => { throw new Error(notInstalled(e) ? NO_SCHEDULE : explain(e)); }),
      g.id ? mini.kv.get<Record<string, number>>(KEY.told + g.id).catch(() => null) : null,
    ]);
    const found = lookAhead(when, answer, told ?? {}, now, at);
    if (!found) throw new Error("Schedule could not read your events just now.");
    return found;
  }
  if (g.routine.triggerOnEvent === PAGE_EVENT) {
    const found = lookAtPages(g.routine, await watchedPages(Object.keys(tickedIn(PAGE_EVENT, g.routine.eventInputs ?? {})).length > 0), now);
    if (found) return found;
  }
  return madeUp(g.routine, g.recipe, now);
}

/** The one page there is to try it on: seen through at once, with nothing to choose from. */
const only = (l: TryLook | null): TryStart | undefined => (l?.pages && l.starts.length === 1 ? l.starts[0] : undefined);

export function useWhenTry() {
  const [given, setGiven] = useState<TryGiven | null>(null);
  const [found, setFound] = useState<TryLook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<TryStart | null>(null);
  const asked = useRef(0);
  const read = (g: TryGiven) => {
    const mine = ++asked.current;
    setGiven(g); setFound(null); setError(null); setPicked(null);
    look(g).then((l) => { if (mine === asked.current) { setFound(l); setPicked(only(l) ?? null); } }, (e: unknown) => { if (mine === asked.current) setError((e as Error).message); });
  };
  useEffect(() => () => { asked.current++; }, []);

  // The form comes back where it was, with the keyboard on the button that led here.
  const scrolled = useRef(0);
  const body = () => document.querySelector<HTMLElement>(".mini-sheet > .db");
  const open = given !== null, was = useRef(false);
  useLayoutEffect(() => {
    if (was.current && !open) {
      document.querySelector<HTMLElement>(".mini-sheet .wt-open")?.focus({ preventScroll: true });
      const b = body();
      if (b) b.scrollTop = scrolled.current;
    }
    was.current = open;
  }, [open]);
  /** Back from one start to the list it was picked from, or to the form. */
  const last = useRef<string | null>(null);
  const back = () => {
    if (picked && !only(found)) { last.current = picked.key; setPicked(null); return; }
    asked.current++;
    setPicked(null);
    setGiven(null);
  };
  // The sheet keeps the first Escape handler it was given, so what Escape does now is asked here.
  const now = useRef<(() => void) | null>(null);
  now.current = open ? back : null;
  return {
    open,
    /** Go back, if this is what the sheet shows. False: it is the form, and closing it is the form's to do. */
    left: (): boolean => { const go = now.current; go?.(); return !!go; },
    start: (g: TryGiven) => { scrolled.current = body()?.scrollTop ?? 0; last.current = null; read(g); },
    back,
    title: picked ? `What it would do for ${picked.name}` : found?.title ?? "Try it",
    sub: given ? `When ${waitWords(given.routine)}` : "",
    body: given && (picked ? <Through key={picked.key} g={given} s={picked} madeUp={found?.madeUp === true} /> : <Look g={given} found={found} error={error} from={last.current} onPick={setPicked} onAgain={() => read(given)} />),
  };
}

/** The panel just drawn takes the keyboard, from its top. */
function useArrive() {
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const sheet = box.current?.closest<HTMLElement>(".db");
    if (sheet) sheet.scrollTop = 0;
    box.current?.focus({ preventScroll: true });
  }, []);
  return box;
}

const DOTS = 4;
/** The seven days in a row, a mark for each start and its number in figures under them. */
function Days({ days, tz }: { days: TryDay[]; tz: number }) {
  const now = Date.now();
  const name = (d: TryDay) => (formatWhen(d.at + 12 * 3_600_000, tz, now).startsWith("Today") ? "Today" : new Date(d.at).toLocaleDateString("en-US", { weekday: "short" }));
  return (
    <ol class="wt-days" aria-label="Starts on each day">
      {days.map((d) => (
        <li key={d.at} class="wt-col" data-none={d.count ? undefined : ""}>
          <span class="wt-marks" aria-hidden="true">{Array.from({ length: Math.min(d.count, DOTS) }, (_, i) => <i key={i} />)}</span>
          <span class="wt-n">{d.count}</span>
          <span class="wt-day">{name(d)}</span>
        </li>
      ))}
    </ol>
  );
}

const madeFor = (s: TryStart) => `${s.name}${s.more ? ` and ${s.more} more` : ""}`;

function Look({ g, found, error, from, onPick, onAgain }: { g: TryGiven; found: TryLook | null; error: string | null; from: string | null; onPick: (s: TryStart) => void; onAgain: () => void }) {
  const box = useArrive();
  const at = found?.starts.findIndex((s) => s.key === from) ?? -1;
  const [all, setAll] = useState(at >= TRY_FIRST);
  // Back from one of them: the keyboard goes on from its row.
  useLayoutEffect(() => { if (from) (box.current?.querySelector<HTMLElement>(`[data-start="${CSS.escape(from)}"]`) ?? box.current)?.focus(); }, []);
  const row = (s: TryStart) => (
    <ListRow key={s.key} data-start={s.key} wrap onClick={() => onPick(s)} trail={<Icon name="right" size={12} />}
      title={found?.madeUp || found?.pages ? s.name : <><span class="wt-at">{formatWhen(s.at, g.tz, Date.now())},</span> for {madeFor(s)}</>}
      sub={found?.madeUp ? "Made up. See what it would do" : found?.pages ? "See what it would do" : s.runs > 1 ? `${s.runs} runs, one for each file` : undefined} />
  );
  return (
    <section ref={box} tabIndex={-1} class="wt" aria-label="What would start it">
      <div class="sr-only" role="status">{error ? "" : found ? `${found.title}. ${found.warn ?? found.none?.text ?? ""}` : "Looking…"}</div>
      {error && <div class="rc-group"><div class="rc-err" role="alert">{error}</div><div><Button size="sm" icon="refresh" onClick={onAgain}>Try again</Button></div></div>}
      {!found && !error && <Waiting class="wt-wait" aria-busy="true"><Skeleton height={40} /><Skeleton height={14} /><Skeleton width="70%" height={14} /></Waiting>}
      {found?.warn && <div class="wt-warn"><span class="wt-warn-i"><Icon name="warn" size={14} /></span><span>{found.warn}</span></div>}
      {found?.days && <Days days={found.days} tz={g.tz} />}
      {found?.none && (
        <div class="rc-group">
          <div>{found.none.text}</div>
          {!!found.none.names?.length && <div class="rc-sub rv-text">What is there: {found.none.names.join(", ")}</div>}
        </div>
      )}
      {!!found?.starts.length && (
        <div class="wt-list">
          {!found.madeUp && <div class="rc-sub">Choose one to see what the recipe would do with it.</div>}
          {(all ? found.starts : found.starts.slice(0, TRY_FIRST)).map(row)}
          {found.starts.length > TRY_FIRST && <LinkButton expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${found.starts.length}`}</LinkButton>}
        </div>
      )}
      {found?.older && (
        <div class="wt-list">
          <div class="rc-sub">The latest one that fits, last changed on {new Date(found.older.at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}. Choose it to see what the recipe would do.</div>
          <ListRow data-start={found.older.key} wrap onClick={() => found.older && onPick(found.older)} trail={<Icon name="right" size={12} />} title={madeFor(found.older)} />
        </div>
      )}
      {found?.how && <div class="rc-sub">{found.how}</div>}
    </section>
  );
}

/** One start, gone through step by step without changing anything. */
function Through({ g, s, madeUp }: { g: TryGiven; s: TryStart; madeUp: boolean }) {
  const box = useArrive();
  const inputs = g.routine.inputs;
  const p = usePractice(g.recipe, inputs, () => inputs, () => false, { allow: g.allow, routine: g.routine, event: s.event });
  const start = useRef(p.start);
  useEffect(() => start.current(), []);
  /** The inputs that take their value from it, as this run would get them. */
  const filled = useMemo(() => {
    try {
      const { values } = eventAnswers(g.recipe, g.routine, s.event), fill = fillFor(eventOf(g.routine), g.recipe.inputs, g.routine.eventInputs);
      return Object.fromEntries(g.recipe.inputs.filter((i) => fill[i.name] !== undefined).map((i) => [i.label || i.name, values[i.name]]));
    } catch { return {}; } // the preview says what is wrong
  }, []);
  const which = oneOf(s);
  return (
    <section ref={box} tabIndex={-1} class="wt" aria-label="What it would do">
      {madeUp && <div class="rc-sub">This example is made up, so a step that looks for it finds nothing.</div>}
      {which && <div class="rc-sub">{which}</div>}
      {s.said && <div class="rc-sub">{s.said}</div>}
      {Object.keys(filled).length > 0 && <div class="rc-group"><div class="cap">It would be given</div><ReadableValue value={filled} options={{ exact: true }} /></div>}
      <PracticePanel p={p} stays />
      {p.practice?.result?.agent?.reached && <div class="rc-sub">Mini’s agent asks you before it changes anything in a run like this.</div>}
      {g.after && p.practice?.result && <div class="rc-sub">{g.after}</div>}
      {p.running ? <div><Button size="sm" icon="stop" onClick={p.stop}>Stop</Button></div>
        : p.practice === null || p.practice.error || p.practice.result?.stopped ? <div><Button size="sm" icon="refresh" onClick={p.start}>Try again</Button></div> : null}
    </section>
  );
}
