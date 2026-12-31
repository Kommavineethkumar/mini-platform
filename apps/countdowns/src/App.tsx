import { sayDate } from "@mini/sdk/days";
import { mini } from "@mini/sdk";
import { mineKey } from "@mini/sdk/linked";
import { Button, Chip, ChipGroup, Disclosure, EmptyPanel, ErrorNote, IconButton, MenuItem, Popover, SearchField, RollingFigures, RollingTally, Segmented, Skeleton, ToastStack, useKeepFocus, useListMotion, type StackToast } from "@mini/kit";
import { HistoryDialog, StepButtons, useSteps } from "@mini/past";
import { copyText } from "@mini/kit/src/copyText";
import { BY_KEY, moveRows, useRowStops } from "@mini/kit/src/rowStops";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { allFields, farText, search, summary, TONES, type Fields, type Row } from "./core";
import { daysIn, saveCalendar } from "./calendarFile";
import type { Brought } from "./CalendarForm";
import { CalendarForm, calendarRead, CountdownForm, CountdownPage, YearView } from "./later";
import { DeletedDialog } from "./DeletedDialog";
import { localDay, plural } from "./days";
import { PastedForm } from "./PastedForm";
import type { Line } from "./pasted";
import { standingOf } from "./runs";
import { type Given, sentCountdown, sentLine } from "./sent";
import { toSchedule } from "./toSchedule";
import { counts, explain, useCountdowns } from "./useCountdowns";
import { alongOf, nextStep } from "./way";

const TITLE = "Countdowns", TOAST_MS = 8000;
const STARTERS = [
  { name: "New Year", line: `New Year ${sayDate(1, "January")} every year` }, { name: "Exam", line: `Exam ${sayDate(14, "March")}` }, { name: "Stopped smoking", line: `Stopped smoking ${sayDate(1, "January")}` },
];
/** With fewer there is nothing to see in a year that the list does not show. */
const YEAR_FROM = 2;
/** From this many on a person looks for one instead of reading them all. */
const SEARCH_FROM = 8;
const MORE_WIDTH = 230;
const BUSY = "Finish or close what is open in Countdowns first.";
/** `turn`: goes up with every line another app hands over, so that the form starts again with it. */
type Open = { row?: Row; line?: string; /** A name and a day from another app. */ given?: Given; /** The day that was pressed in the year. */ day?: string; turn?: number; pasted?: Line[] };

const asked = (params: unknown): string => { const id = (params as { countdown?: unknown } | null | undefined)?.countdown; return typeof id === "string" ? id : ""; };

/** `folded`: the row is under Passed and not on screen, so nothing travels to it. */
function CountRow({ row, folded, onOpen, onDelete }: { row: Row; folded?: boolean; onOpen: (row: Row) => void; onDelete: (row: Row) => void }) {
  const today = localDay(Date.now()), far = farText(row, today), along = row.group === "coming" ? alongOf(row, today, Date.now()) : null, next = nextStep(row, today) || (row.group === "since" ? standingOf(row, today)?.line : undefined);
  // The key in a Mac's corner says "delete" and is Backspace.
  const key = (e: KeyboardEvent) => { if ((e.key === "Delete" || e.key === "Backspace") && !e.repeat && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); onDelete(row); } };
  return (
    <li data-id={row.id} data-group={row.group} data-flip-key={folded ? undefined : row.id}>
      <button type="button" class="cd-row" data-col="row" aria-keyshortcuts="Delete" onClick={() => onOpen(row)} onKeyDown={key}>
        <span class="cd-num" data-peer-hue={TONES.find((t) => t.id === row.tone)?.hue} data-small={row.count.length > 4 ? "" : undefined}><b><RollingTally value={row.count} /></b>{row.unit && <span> {row.unit}</span>}</span>
        <span class="sr-only">, </span>
        <span class="cd-what"><span class="cd-name">{row.name}</span><span class="sr-only">, </span><span class="cd-when">{far && `${far} · `}{row.when}</span>{row.note && <><span class="sr-only">, </span><span class="cd-note">{row.note}</span></>}{next && <><span class="sr-only">, </span><span class="cd-next">{next}</span></>}
          {along && <span class="cd-thin" aria-hidden="true" data-peer-hue={TONES.find((t) => t.id === row.tone)?.hue}><span style={{ width: `${Math.round(along.part * 100)}%` }} /></span>}</span>
      </button>
    </li>
  );
}

/** Whether a fold was opened or closed in this render: the fold moves its own rows (the kit's unfold.ts). */
function useFolding(open: boolean): boolean {
  const last = useRef(open), now = last.current !== open;
  useLayoutEffect(() => { last.current = open; });
  return now;
}

export function App() {
  const { rows, deleted, error, reload } = useCountdowns();
  /** The countdown whose page is on screen. */
  const [place, setPlace] = useState<string | null>(null), shown = place ? rows?.find((r) => r.id === place) : undefined, down = useRef(0), left = useRef<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null), [toasts, setToasts] = useState<StackToast[]>([]), [want, setWant] = useState("");
  const [past, setPast] = useState<Row | null>(null);
  /** What another app handed over for the form: its words as a line, or a name and a day. It waits for the list, and for what is half written. */
  const [sent, setSent] = useState<Pick<Open, "line" | "given"> | null>(null);
  /** A calendar file that was chosen, to choose from. */
  const [brought, setBrought] = useState<Brought | null>(null), picker = useRef<HTMLInputElement>(null);
  const [year, setYear] = useState(false), [query, setQuery] = useState(""), [more, setMore] = useState<{ x: number; y: number } | null>(null), [bin, setBin] = useState(false);
  const main = useRef<HTMLElement>(null), column = useRef<HTMLDivElement>(null), toastId = useRef(0), [old, setOld] = useState(false);
  /** The key of one that is linked to something in another app, until the list is here. */
  const [linked, setLinked] = useState<string | null>(null), typed = useRef(false);
  useKeepFocus(main);
  useRowStops(column);
  useEffect(() => mini.onViewParams((params, handoff) => {
    const today = localDay(Date.now()), given = sentCountdown(params, today), line = sentLine(params, today);
    if (!given && line === null) setWant(asked(params));
    // A view that was drawn again is told what it was opened with once more: those words have been here already.
    else if (!handoff?.resume) setSent(given ? { given } : { line: line ?? "" });
  }), []);
  useEffect(() => {
    if (sent === null || !rows) return;
    setSent(null);
    if (typed.current) failed(new Error(BUSY)); else setOpen({ ...sent, turn: ++toastId.current });
  }, [sent, rows]);
  useEffect(() => { if (!want || !rows) return; const row = rows.find((r) => r.id === want); setWant(""); if (row && !open) show(row); }, [want, rows]);
  useEffect(() => mini.shared?.onOpen(setLinked), []);
  useEffect(() => {
    if (linked === null || !rows) return;
    const row = rows.find((r) => mineKey(r.id) === linked);
    setLinked(null);
    if (!row) failed(new Error("That countdown is not there any more."));
    else if (typed.current) failed(new Error(BUSY));
    else { setOpen(null); show(row); }
  }, [linked, rows]);
  // One that was deleted somewhere else leaves its page.
  useEffect(() => { if (place && rows && !shown) setPlace(null); }, [place, rows]);
  // A page starts at its top, and the list is found again where it was left, with the keyboard on the row that was open.
  useLayoutEffect(() => {
    if (main.current) main.current.scrollTop = shown ? 0 : down.current;
    const id = left.current;
    if (!shown && id && rows) { left.current = null; (column.current?.querySelector<HTMLElement>(`li[data-id="${id}"] .cd-row`) ?? column.current?.querySelector<HTMLElement>(".cd-day[tabindex='0']"))?.focus(); }
    if (shown) left.current = shown.id;
  }, [shown?.id]);
  useEffect(() => { mini.shared?.linkable?.(shown ? { key: mineKey(shown.id), title: shown.name } : null); }, [shown?.id, shown?.name]);
  // The title can be seen by others, so it holds no name.
  useEffect(() => { if (rows) mini.ui.setTitle(TITLE, rows.length ? summary(rows) : undefined); }, [rows]);

  function show(row: Row) { if (!place) down.current = main.current?.scrollTop ?? 0; setPlace(row.id); }
  const drop = (id: StackToast["id"]) => setToasts((all) => all.filter((t) => t.id !== id));
  const steps = useSteps({ ns: "countdowns", place: mini.context.workspace, onDone: async (said) => { setToasts((all) => all.filter((t) => !t.actions)); await reload(); say(said); }, onError: (e) => { failed(e); void reload(); } });
  const failed = (e: unknown) => setToasts((all) => [...all, { id: ++toastId.current, text: explain(e), kind: "warn", duration: TOAST_MS }]);
  /** `versions`: what was done, one step of Undo however many countdowns it changed. */
  function say(text: string, versions: readonly (string | undefined)[] = []) {
    const id = ++toastId.current, step = versions.filter(Boolean);
    const back = () => { drop(id); void steps.takeBack(step); };
    steps.did(step);
    setToasts((all) => [...all, { id, text, duration: TOAST_MS, ...(step.length ? { actions: [{ label: "Undo", run: back }] } : {}) }]);
  }
  async function done(text: string, version: string | undefined) { setOpen(null); await reload(); say(text, [version]); }
  /** One after another, with one line and one Undo for all of them. What was done before one of them failed stays done, and is said. */
  async function each<T>(all: readonly T[], work: (x: T) => Promise<{ version?: string }>, told: (n: number) => string) {
    const versions: (string | undefined)[] = [];
    let n = 0, wrong: unknown;
    try { for (const x of all) { const r = await work(x); n++; versions.push(r.version); } } catch (e) { if (!n) throw e; wrong = e; }
    setOpen(null); await reload(); say(told(n), versions);
    if (wrong) failed(wrong);
  }
  const addAll = (all: readonly Fields[]) => each(all, (f) => counts.call("countdowns.add.v1", f), (n) => (n < all.length ? `Added ${n} of ${all.length} countdowns` : `Added ${plural(n, "countdown")}`));
  async function bring(file: File | undefined) {
    if (!file) return;
    try {
      const { FILE_MAX, readCalendar } = await calendarRead();
      if (file.size > FILE_MAX) throw new Error("This file is larger than 10 MB. Export one calendar, or a shorter time of it.");
      setBrought({ ...readCalendar(await file.text(), Date.now()), name: file.name });
    } catch (e) { failed(e); }
  }
  async function addBrought(all: Fields[]) {
    const { added, already, versions } = await counts.call("countdowns.add.many.v1", { countdowns: all });
    setBrought(null); setQuery(""); await reload();
    const had = already.length ? `${plural(already.length, "countdown")} ${already.length === 1 ? "was" : "were"} there already` : "";
    say(added.length ? `Added ${plural(added.length, "countdown")}${had && `. ${had}`}` : had, versions);
  }
  async function save(f: Fields, row?: Row) {
    // Only what was changed in the form: the rest may have been changed somewhere else while it was open.
    const had = row && allFields({ ...row, v: 1 });
    const r = row && had ? await counts.call("countdowns.update.v1", { id: row.id, ...Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== had[k as keyof Fields])) }) : await counts.call("countdowns.add.v1", f);
    // Looked for before it was here: the whole list again, with it in there.
    if (!row) setQuery("");
    await done(`${row ? "Saved" : "Added"}: ${r.countdown.name}`, r.version);
  }
  /** One step, by itself: the others may be on their way to the store too. */
  async function tick(row: Row, step: string, on: boolean) {
    try { steps.did((await counts.call("countdowns.step.tick.v1", { id: row.id, step, done: on })).version); } catch (e) { failed(e); }
    await reload();
  }
  /** Some of a countdown, from its page. */
  async function some(row: Row, f: Fields, told?: string) {
    try { const r = await counts.call("countdowns.update.v1", { id: row.id, ...f }); await reload(); if (told) say(told, [r.version]); else steps.did(r.version); }
    catch (e) { if (told) throw e; failed(e); await reload(); }
  }
  async function again(row: Row, on: string, note: string) {
    const r = await counts.call("countdowns.restart.v1", { id: row.id, on, ...(note ? { note } : {}) });
    await reload();
    say(`Started again: ${row.name}`, [r.version]);
  }
  async function schedule(row: Row) { try { await toSchedule(row.id, allFields({ ...row, v: 1 })); } catch (e) { failed(e); } }
  async function copy(row: Row) { if (await copyText(row.text)) say("Copied"); else failed(new Error("This window cannot copy.")); }
  async function remove(row: Row) { const r = await counts.call("countdowns.delete.v1", { id: row.id }); await done(`Deleted: ${row.name}`, r.version); }
  /** With the key, from the list: the row that takes its place gets the keyboard, so that several can go one after another. */
  async function removeHere(row: Row) {
    const at = (id?: string) => (id ? column.current?.querySelector<HTMLElement>(`li[data-id="${id}"] .cd-row`) : null);
    const here = at(row.id)?.closest("li"), next = [here?.nextElementSibling, here?.previousElementSibling].map((li) => (li as HTMLElement | null | undefined)?.dataset.id).find(Boolean);
    try { await remove(row); at(next)?.focus(BY_KEY); } catch (e) { failed(e); }
  }

  async function bringBack(id: string) { const r = await counts.call("countdowns.restore.v1", { id }); if (r.version) steps.did(r.version); setToasts([]); await reload(); }
  async function copyAll() { if (await copyText((rows ?? []).map((r) => r.text).join("\n"))) say(`Copied ${plural((rows ?? []).length, "countdown")}`); else failed(new Error("This window cannot copy.")); }
  const looking = !!query.trim(), found = useMemo(() => search(rows ?? [], query), [rows, query]);
  /** Down goes from the search box into the list. */
  const intoList = (e: KeyboardEvent) => { const row = e.key === "ArrowDown" && (e.target as HTMLElement).matches("input") ? column.current?.querySelector<HTMLElement>(".cd-row, .cd-day[tabindex='0']") : null; if (row) { e.preventDefault(); e.stopPropagation(); row.focus(); } };
  const of = (g: Row["group"]) => found.filter((r) => r.group === g), coming = of("coming"), since = of("since"), passed = of("passed");
  // A countdown that is added, deleted or given another day: it comes, goes or travels to where it stands now, between the groups too.
  useListMotion(column, [...coming, ...since, ...(old || looking ? passed : [])].map((r) => r.id), { view: shown ? "page" : year ? "year" : rows?.length ? "list" : "none", ready: !!rows, still: useFolding(old || looking) });
  const list = (all: Row[], folded = false) => <ul class="cd-card mini-home-list">{all.map((r) => <CountRow key={r.id} row={r} folded={folded} onOpen={show} onDelete={(row) => void removeHere(row)} />)}</ul>;
  return (
    <main ref={main} class="mini-root countdowns" data-page-scroll>
      <h1 class="sr-only">{TITLE}</h1>
      <div ref={column} class="cd-main" onKeyDown={moveRows}>
        {!rows ? (error ? <EmptyPanel fill kind="error" level={2} title="Your countdowns could not be opened" body={error} action={{ label: "Try again", onClick: () => void reload() }} /> : <div class="cd-wait" aria-hidden="true"><Skeleton height={28} width="55%" />{[0, 1, 2].map((n) => <Skeleton key={n} height={64} />)}</div>)
          : shown ? <CountdownPage key={shown.id} row={shown} onBack={() => setPlace(null)} onEdit={() => setOpen({ row: shown })} onHistory={() => setPast(shown)} steps={<StepButtons steps={steps} />} onDelete={() => void remove(shown).catch(failed)} onCopy={() => void copy(shown)} onTick={(step, on) => tick(shown, step, on)} onSave={(f, told) => some(shown, f, told)} onAgain={(on, note) => again(shown, on, note)} onSay={say} {...(shown.group === "coming" ? { onSchedule: () => void schedule(shown) } : {})} />
          : rows.length === 0 ? (
            <EmptyPanel fill level={2} icon="clock" title="What are you counting to?" body="Write a day in one line and see how long until it comes, or how long it has been." action={{ label: "Add countdown", onClick: () => setOpen({}) }}>
              <ChipGroup label="Start with one of these" class="cd-starters">{STARTERS.map((s) => <Chip key={s.name} icon="plus" haspopup="dialog" onClick={() => setOpen({ line: s.line })}>{s.name}</Chip>)}</ChipGroup>
              <Button size="sm" kind="ghost" haspopup="dialog" onClick={() => picker.current?.click()}>Add from a calendar file…</Button>
              {deleted > 0 && <Button size="sm" kind="ghost" haspopup="dialog" onClick={() => setBin(true)}>Deleted countdowns</Button>}
            </EmptyPanel>
          ) : <>
            <header class="cd-head"><p class="cd-sum mini-home-figure"><RollingFigures text={summary(rows)} /></p><span class="cd-acts"><StepButtons steps={steps} /><Button kind="primary" icon="plus" haspopup="dialog" onClick={() => setOpen({})}>Add countdown</Button>
              <IconButton icon="more" label="More" haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMore({ x: Math.max(8, r.right - MORE_WIDTH), y: r.bottom + 4 }); }} /></span></header>
            <ErrorNote error={error} />
            {/* biome-ignore lint/a11y/noStaticElementInteractions: Down only moves from the search box into the list */}
            <div class="cd-find" onKeyDown={intoList}>{(year || rows.length >= YEAR_FROM) && <Segmented label="How to see them" value={year ? "year" : "list"} onChange={(v) => setYear(v === "year")} items={[{ value: "list", label: "List" }, { value: "year", label: "Year ahead" }]} />}{(rows.length >= SEARCH_FROM || query) && <SearchField label="Search your countdowns" placeholder="Search" value={query} onInput={setQuery} onEnter={() => { const first = [...coming, ...since, ...passed][0]; if (looking && first) show(first); }} />}</div>
            <p class="sr-only" role="status">{looking && found.length > 0 ? `${plural(found.length, "countdown")} found` : ""}</p>
            {looking && !found.length ? <EmptyPanel size="compact" icon="search" announce title="Nothing here fits" action={{ label: `Add “${query.trim().slice(0, 60)}”`, onClick: () => setOpen({ line: query.trim() }), haspopup: "dialog" }} secondary={{ label: "Show everything", onClick: () => setQuery("") }} />
            : year ? <YearView rows={found} today={localDay(Date.now())} onOpen={show} onAdd={(day) => setOpen({ day })} /> : <>
            {coming.length > 0 && <section aria-label="Coming up">{since.length > 0 && <h2 class="cd-group mini-home-label">Coming up</h2>}{list(coming)}</section>}
            {since.length > 0 && <section aria-label="Counting up"><h2 class="cd-group mini-home-label">Counting up</h2>{list(since)}</section>}
            {passed.length > 0 && <Disclosure title={`Passed (${passed.length})`} open={old || looking} onToggle={setOld}>{list(passed, !old && !looking)}
              {passed.length > 1 && !looking && <div class="cd-clear"><Button size="sm" onClick={() => void each(passed, (r) => counts.call("countdowns.delete.v1", { id: r.id }), (n) => `Deleted ${plural(n, "countdown")} that passed`).catch(failed)}>{`Delete all ${passed.length}`}</Button></div>}
            </Disclosure>}
            </>}
          </>}
      </div>
      {past && <HistoryDialog ns="countdowns" item={`count:${past.id}`} title={past.name} onClose={() => setPast(null)} onChanged={(r) => { steps.did(r.undo.input.undo); return reload(); }} />}
      {open?.pasted ? <PastedForm lines={open.pasted} onSave={addAll} onClose={() => setOpen(null)} /> : open && <CountdownForm key={open.row?.id ?? open.turn} row={open.row} line={open.line} given={open.given} day={open.day} onTyped={(on) => { typed.current = on; }} onSave={(f) => save(f, open.row)} onPasted={(pasted) => setOpen({ pasted })} {...(open.row ? { onDelete: () => remove(open.row as Row), onSchedule: async (f: Fields) => { if (await toSchedule((open.row as Row).id, f)) { if (!typed.current) setOpen(null); } } } : {})} onClose={() => setOpen(null)} />}
      {more && rows && <Popover x={more.x} y={more.y} width={MORE_WIDTH} label="More" onClose={() => setMore(null)}>
        <MenuItem icon="copy" onClick={() => { setMore(null); void copyAll(); }}>Copy all as text</MenuItem>
        <MenuItem icon="cal" onClick={() => { setMore(null); picker.current?.click(); }}>Add from a calendar file…</MenuItem>
        {daysIn(rows) > 0 && <MenuItem icon="download" onClick={() => { const name = `Countdowns ${localDay(Date.now())}.ics`; setMore(null); saveCalendar(rows, name); say(`Saving “${name}” to your downloads.`); }}>Save as a calendar file</MenuItem>}
        {deleted > 0 && <MenuItem icon="trash" onClick={() => { setMore(null); setBin(true); }}>Deleted countdowns</MenuItem>}
      </Popover>}
      <input ref={picker} type="file" hidden tabIndex={-1} aria-label="Calendar file" accept=".ics,.ical,text/calendar" onChange={(e) => { const from = e.currentTarget; void bring(from.files?.[0]); from.value = ""; }} />
      {brought && rows && <CalendarForm file={brought} rows={rows} onSave={addBrought} onClose={() => setBrought(null)} />}
      {bin && <DeletedDialog onRestore={bringBack} onClose={() => setBin(false)} />}
      <ToastStack items={toasts} label="Messages" center pauseOnHover pauseWhenHidden onDismiss={drop} />
    </main>
  );
}
