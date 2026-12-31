import { useBrought, windowOpen } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { mini } from "@mini/sdk";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { onStartWith } from "@mini/sdk/startWith";
import { Button, Chip, ChipGroup, EmptyPanel, ErrorNote, SearchField, IconButton, MenuItem, Popover, RemindMeDialog, RollingFigures, RollingTally, Segmented, Select, SETTLE_SM, Sheet, Skeleton, type StackToast, ToastStack, useKeepFocus, useListMotion, useSettle } from "@mini/kit";
import { useBesidePlace } from "@mini/kit/src/besidePlace";
import { copyText } from "@mini/kit/src/copyText";
import { LeftForm } from "@mini/kit/src/keptForm";
import { useWide } from "@mini/kit/src/useWide";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { AddDialog, FirstTitle } from "./AddTitles";
import { bringIn, explain, watchread } from "./api";
import { localDay, yearOf } from "./days";
import { toSchedule } from "./toSchedule";
import { DeletedDialog, EditDialog, ExportDialog, ImportDialog, TitlePage, YearPage } from "./later";
import { GoalDialog } from "./GoalDialog";
import { goalNow, type YearGoals } from "./goals";
import type { Given } from "./listFile";
import { ListCard, RenameDialog } from "./OwnLists";
import { atText, bySoonest, compareRows, foundInNotes, listAsText, KIND_WORD, LENGTH_WORD, type Row, search, STATE_WORD, tellText, usedOf, VERDICT_WORD, yearsOf } from "./rows";
import { sentText } from "./sent";
import { fold, type Kind, KINDS, type Length, LENGTHS, type State, type Verdict, VERDICTS } from "./title";
import { Dots, Tile } from "./Tile";
import { finishedGroups, openGroups, TitleList } from "./TitleList";
import { mineId, mineKey } from "@mini/sdk/linked";
import { useTitles } from "./useTitles";
import type { Changed, Dates, Details, Undo } from "./worker";
import { reviewYears, yearReview, yearText } from "./year";

const TITLE = "Watch and read";
/** Long enough to read and to take back; the stack waits while it is pointed at or has the keyboard. */
const TOAST_MS = 8000;
const MORE_WIDTH = 200;
/** Below this the whole list is in sight, and a search box is one more thing to read. */
const SEARCH_FROM = 8;
/** The same for choosing by kind, place or person. */
const CHOOSE_FROM = 5;
/** As much of a search as stands on the button that adds it. */
const UNKNOWN_MAX = 60;

type Open = { kind: "add"; /** To begin with: what a search did not find, or another app sent. */ text?: string } | { kind: "export" | "deleted" } | { kind: "goals"; /** The year it was opened for: it stays when the day turns to another one meanwhile. */ year: number } | { kind: "rename"; list: string } | { kind: "import"; brought?: BroughtFile[] } | { kind: "edit" | "remind"; row: Row };
type Tab = "open" | "finished" | "year";

const titleOf = (params: unknown): string | null => { const id = (params as { title?: unknown } | null | undefined)?.title; return typeof id === "string" && id ? id : null; };
/** The widget of the goals opens the year. */
const tabOf = (params: unknown): Tab | null => ((params as { tab?: unknown } | null | undefined)?.tab === "year" ? "year" : null);
const focusRow = (id: string | undefined) => requestAnimationFrame(() => (id && document.querySelector<HTMLElement>(`li[data-id="${CSS.escape(id)}"] button`) || document.querySelector<HTMLElement>("[data-page-scroll] .btn.primary"))?.focus());
const focusFirst = () => requestAnimationFrame(() => document.querySelector<HTMLElement>(".wr-box textarea")?.focus());

/** What the second column holds. The column itself comes and goes beside the list; another title in it settles into its place. */
function BesideCard({ id, children }: { id: string; children: ComponentChildren }) {
  const card = useRef<HTMLDivElement>(null);
  useSettle(card, id, SETTLE_SM);
  return <div ref={card} class="wr-beside-card mini-home-card">{children}</div>;
}

/** One title out of those that are shown, for whoever cannot choose. */
function Picked({ row, of, onStart, onAnother, onOpen, onClose }: { row: Row; of: number; onStart: () => void; onAnother: () => void; onOpen: () => void; onClose: () => void }) {
  const card = useRef<HTMLDivElement>(null), box = useRef<HTMLElement>(null);
  useSettle(card, row.id, SETTLE_SM);
  // The button that asked for a pick is gone: the keyboard stands on the one for another.
  useEffect(() => box.current?.querySelector<HTMLElement>(".wr-acts > button:nth-of-type(2)")?.focus(), []);
  return (
    <section ref={box} class="wr-picked mini-home-card" aria-label="Picked for you">
      <div ref={card} class="wr-top"><Tile row={row} large />
        <div><p class="wr-state">{row.name}</p><p class="muted"><Dots text={row.line} /></p>{row.notes && <p class="wr-excerpt">{row.notes}</p>}</div>
        <IconButton icon="x" label="Put the pick away" onClick={onClose} />
      </div>
      <p class="sr-only" role="status">{`Picked: ${row.name}`}</p>
      <div class="wr-acts"><Button kind="primary" onClick={onStart}>Start</Button>{of > 1 ? <Button icon="refresh" onClick={onAnother}>Another</Button> : <span class="muted">Nothing else fits.</span>}<Button kind="ghost" onClick={onOpen}>Details</Button></div>
    </section>
  );
}

export function App() {
  const { list, error, reload } = useTitles(), wide = useWide();
  const [openId, setOpenId] = useState<string | null>(() => titleOf(mini.view?.params)), [dialog, setDialog] = useState<Open | null>(null), [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const [toasts, setToasts] = useState<StackToast[]>([]), toastId = useRef(0);
  const [tab, setTab] = useState<Tab>(() => tabOf(mini.view?.params) ?? "open"), [yearSaid, setYear] = useState<number>(), [query, setQuery] = useState(""), [kindSaid, setKind] = useState<Kind>(), [lengthSaid, setLength] = useState<Length | "">(""), [whereSaid, setWhere] = useState(""), [fromSaid, setFrom] = useState(""), [listSaid, setList] = useState(""), [verdictSaid, setVerdict] = useState<Verdict | "">("");
  const [picked, setPicked] = useState<{ id: string; of: number; seen: string[] } | null>(null);
  const beside = useRef<HTMLElement>(null), goAlong = useRef(false), all = useRef<HTMLElement>(null);
  const close = () => setDialog(null);

  const rows = list?.titles ?? [], today = list?.today ?? localDay(Date.now());
  const finished = tab === "finished", looking = tab === "year", goals = list?.goals ?? {}, here = useMemo(() => rows.filter((r) => (r.state === "finished") === finished || (!finished && r.back)), [rows, finished]);
  const usual = useMemo(() => ({ people: usedOf(rows, "from"), places: usedOf(rows, "where"), lists: list?.lists.map((l) => l.name) ?? [] }), [rows]);
  // A list stays chosen where none of its titles stands: they may all be finished.
  const own = list?.lists ?? [], chosen = own.find((l) => fold(l.name) === fold(listSaid));
  // A choice counts only while something here still has it: the last one from Ravi may just have been finished.
  const places = usedOf(here, "where"), people = usedOf(here, "from"), lengths = LENGTHS.filter((l) => here.some((r) => r.length === l));
  const where = places.find((p) => fold(p) === fold(whereSaid)) ?? "", from = people.find((p) => fold(p) === fold(fromSaid)) ?? "", length = lengths.find((l) => l === lengthSaid) ?? "", verdicts = VERDICTS.filter((v) => here.some((r) => r.verdict === v)), verdict = finished ? verdicts.find((v) => v === verdictSaid) ?? "" : "";
  const kinds = KINDS.map((k) => ({ kind: k, count: here.filter((r) => r.kind === k).length })).filter((k) => k.count), kind = kinds.length > 1 ? kinds.find((k) => k.kind === kindSaid)?.kind : undefined;
  const wanted = { query, list: chosen?.name, kind, length: length || undefined, where, from, verdict: verdict || undefined }, key = JSON.stringify([tab, wanted]), narrowed = !!(query.trim() || chosen || kind || length || where || from || verdict);
  const shown = useMemo(() => search(here, wanted), [here, key]), elsewhere = narrowed && !shown.length ? search(rows.filter((r) => (r.state === "finished") !== finished), wanted).length : 0;
  const waiting = shown.filter((r) => r.state === "waiting" && !r.soon), pick = picked && waiting.find((r) => r.id === picked.id);
  const open = rows.find((r) => r.id === openId);
  const years = useMemo(() => yearsOf(shown), [shown]), thisYear = yearsOf(here).find((y) => y.year === yearOf(today));
  const year = yearSaid ?? yearOf(today), pastYears = useMemo(() => reviewYears(rows, goals, today), [list]), review = useMemo(() => (looking ? yearReview(rows, year, goals[year], today) : null), [list, looking, year]);
  const count = (s: "open" | "finished") => rows.filter((r) => (r.state === "finished") === (s === "finished")).length;

  const none = !!list && !rows.length;
  useEffect(() => { if (none) focusFirst(); }, [none]);
  useEffect(() => onStartWith(mini, "first", () => { focusFirst(); }), []);
  useBrought((take) => onBroughtFiles(mini, take), (files) => {
    if (!list) return false;
    if (dialog?.kind !== "import" && (dialog || windowOpen())) return "Finish what is open in Watch and read first.";
    setDialog({ kind: "import", brought: files });
    return undefined;
  });
  // From "Add to Watch and read" in another app: the form opens with it, once what is being written here is done. A pane that is drawn
  // again is told once more what it was opened with, and that is not a new one.
  const [sent, setSent] = useState<string | null>(null), busy = useRef(false);
  busy.current = !!dialog;
  useEffect(() => mini.onViewParams((p, handoff) => {
    const text = handoff?.resume ? null : sentText(p, new Date().getFullYear());
    if (!text) return;
    setSent(text);
    if (busy.current) say("Finish this one first. What you sent comes next.");
  }), []);
  useEffect(() => {
    if (sent === null || !list || dialog) return;
    setSent(null); setMore(null); if (!wide) setOpenId(null);
    setDialog({ kind: "add", text: sent });
  }, [sent, list, dialog]);
  // The title on show can be linked to items of other apps; a link from there opens it here, once the list is read.
  useEffect(() => { mini.shared.linkable(open ? { key: mineKey(open.id), title: open.name } : null); }, [open?.id, open?.name]);
  const [asked, setAsked] = useState<string | null>(null);
  useEffect(() => mini.shared.onOpen((key) => { const id = mineId(key); if (id) setAsked(id); }), []);
  useEffect(() => {
    if (asked === null || !list) return;
    setAsked(null);
    if (rows.some((r) => r.id === asked)) setOpenId(asked); else say("That title is gone, or you can’t open it.");
  }, [asked, list]);
  useEffect(() => mini.on("params", (p) => { const id = titleOf(p), to = tabOf(p); if (id) setOpenId(id); if (to) setTab(to); }), []);
  useEffect(() => { if (list) mini.ui.setTitle(TITLE, rows.length ? list.summary : undefined); }, [list]);
  useEffect(() => setPicked(null), [key]);
  useKeepFocus(all);
  useBesidePlace(all, ".wr-main", wide ? open?.id : null);
  useListMotion(all, wide && open ? ["list", "beside"] : ["list"], { selector: ":scope > :is(.wr-main, .wr-beside)", aside: true, ready: !!list });

  /** In a wide pane the page opens after the whole list, so a title opened with the keyboard takes it along; Escape brings it back. */
  const openTitle = (id: string, keyboard: boolean) => { goAlong.current = keyboard; setOpenId(id); if (keyboard && id === openId) beside.current?.focus(); };
  useEffect(() => { if (goAlong.current && openId) beside.current?.focus(); goAlong.current = false; }, [openId]);
  const closePage = () => { const id = openId; setOpenId(null); if (id) focusRow(id); };

  const drop = (id: StackToast["id"]) => setToasts((now) => now.filter((t) => t.id !== id));
  const failed = (e: unknown) => setToasts((now) => [...now, { id: ++toastId.current, text: explain(e), kind: "warn", duration: TOAST_MS }]);
  function say(text: string, undo?: Undo | readonly Undo[] | null, also?: { label: string; run: () => void }) {
    const id = ++toastId.current;
    const ways = undo ? [undo].flat() : [], back = async () => {
      drop(id);
      const said: string[] = [];
      for (const u of ways) try { const r = await mini.call<{ message?: string } | undefined>(u.action, u.input); if (r?.message) said.push(r.message); } catch (e) { failed(e); }
      await reload();
      if (said.length) say(said.join(" "));
    };
    const actions = [...(also ? [{ label: also.label, run: () => { drop(id); also.run(); } }] : []), ...(ways.length ? [{ label: "Undo", run: () => void back() }] : [])];
    setToasts((now) => [...now, { id, text, duration: TOAST_MS, ...(actions.length ? { actions } : {}) }]);
  }
  /** Runs a change made outside a dialog, where a problem has no form to show in. */
  const attempt = async (work: () => Promise<void>) => { try { await work(); } catch (e) { failed(e); await reload(); } };
  /** How the goal it counts for goes now, when a title was finished. */
  const towards = (r: Row): string => {
    if (r.state !== "finished" || r.stopped || !r.ended) return "";
    const y = yearOf(r.ended), said = goalNow(goals[y], rows.map((x) => (x.id === r.id ? r : x)), r.kind, y);
    return said ? `. ${said}` : "";
  };
  const moved = (row: Row, work: () => Promise<Changed>, words: (r: Row) => string, also?: { label: string; run: () => void }) => attempt(async () => {
    const { title, undo } = await work();
    await reload();
    say(`${words(title)}: ${row.name}${towards(title)}`, undo, also);
  });

  const move = (row: Row, to: State, stopped = false) => void moved(row, () => watchread.call("watchread.move.v1", { id: row.id, to, ...(stopped ? { stopped } : {}) }),
    () => (to === "finished" ? (stopped ? "Stopped halfway" : "Finished") : to === "underway" ? "Under way" : `Back to “${STATE_WORD.waiting}”`),
    // Finished from its row: how it was is asked on its page, for whoever wants to say.
    to === "finished" && openId !== row.id ? { label: "How was it?", run: () => openTitle(row.id, true) } : undefined);
  const next = (row: Row, season = false) => void moved(row, () => watchread.call("watchread.next.v1", { id: row.id, season }), (r) => atText(r) ?? "Under way");
  const keep = (row: Row, fields: Details & Dates) => attempt(async () => { await watchread.call("watchread.update.v1", { id: row.id, ...fields }); await reload(); });
  const putNext = (row: Row, to: "first" | "last" | "off") => void moved(row, () => watchread.call("watchread.upnext.v1", { id: row.id, to }), () => (to === "off" ? "Not up next any more" : to === "first" ? "First in “Up next”" : "Up next"));
  /** A thing in the hand has no last day once it is back where it came from. */
  const givenBack = (row: Row) => void moved(row, () => watchread.call("watchread.update.v1", { id: row.id, until: "" }) as Promise<Changed>, () => "Given back");
  const remove = (row: Row) => void attempt(async () => {
    const at = shown.findIndex((r) => r.id === row.id), beside = (shown[at + 1] ?? shown[at - 1])?.id;
    const { undo } = await watchread.call("watchread.delete.v1", { id: row.id });
    setOpenId(null);
    await reload();
    say(`Deleted: ${row.name}`, undo);
    focusRow(beside);
  });

  const schedule = (row: Row) => void toSchedule(row).catch(failed);
  const copy = (row: Row) => void copyText(tellText(row)).then((ok) => (ok ? say(`Copied: ${tellText(row)}`) : failed(new Error("This window cannot copy."))));

  // Each of these closes its dialog once the change is kept; a problem stays in the dialog, beside what was typed.
  async function add(fields: Details) {
    const { titles: [title], undo } = await watchread.call("watchread.add.v1", fields);
    close();
    await reload();
    // Searched for before it was here: the whole list again, with the new title in it.
    if (dialog?.kind === "add" && dialog.text) { clear(); setTab("open"); }
    if (title) say(`Added: ${title.name}`, undo, { label: "Open", run: () => openTitle(title.id, true) });
  }
  async function addMany(titles: Given[]) {
    const { added, undo } = await bringIn("a pasted list", titles);
    close();
    await reload();
    say(`Added ${added === 1 ? "1 title" : `${added} titles`}`, undo);
  }
  async function edit(row: Row, fields: Details & Dates) {
    const { title, undo } = await watchread.call("watchread.update.v1", { id: row.id, ...fields });
    close();
    await reload();
    if (undo) say(`Saved: ${title.name}`, undo);
  }
  async function setGoals(of: number, given: YearGoals) {
    const { undo } = Object.keys(given).length ? await watchread.call("watchread.goal.set.v1", { year: of, ...given }) : { undo: null };
    close();
    setTab("year"); setYear(of === yearOf(localDay(Date.now())) ? undefined : of);
    await reload();
    if (undo) say("Saved your goals", undo);
  }
  async function changeList(name: string, to: string) {
    const { undo } = await watchread.call("watchread.lists.change.v1", { list: name, to });
    close();
    await reload();
    setList(to);
    say(to ? `Renamed to: ${to}` : `Removed the list: ${name}`, undo);
  }
  const copyList = (name: string) => { const on = search(rows, { list: name }).sort(compareRows), text = listAsText(name, [...on.filter((r) => !r.soon), ...bySoonest(on.filter((r) => r.soon))]); void copyText(text).then((ok) => (ok ? say(`Copied the list: ${name}`) : failed(new Error("This window cannot copy.")))); };
  const copyYear = () => { if (review) void copyText(yearText(review)).then((ok) => (ok ? say(`Copied your ${review.year}`) : failed(new Error("This window cannot copy.")))); };
  async function pickOne(seen: string[]) {
    await attempt(async () => {
      const choice = { query, ...(chosen ? { list: chosen.name } : {}), ...(kind ? { kind } : {}), ...(length ? { length } : {}), where, from };
      let r = await watchread.call("watchread.pick.v1", { ...choice, not: seen });
      // All were shown once: from the beginning, though not the same one twice in a row.
      if (!r.title && seen.length) { seen = seen.slice(-1); r = await watchread.call("watchread.pick.v1", { ...choice, not: seen }); }
      if (r.title) setPicked({ id: r.title.id, of: r.of, seen: [...seen, r.title.id] });
    });
  }

  const adding = { rows, usual, today, kind, list: chosen?.name, onAdd: add, onAddMany: addMany };
  const page = open && <TitlePage key={open.id} row={open} today={today} lists={own} onMove={move} onNext={next} onEdit={(row) => setDialog({ kind: "edit", row })} onDelete={remove} onCopy={copy} onSchedule={schedule} onRemind={(row) => setDialog({ kind: "remind", row })} onUpNext={putNext} onBack={givenBack} onLinked={() => mini.shared.showLinked()} onKeep={keep} say={say} />;
  const searching = here.length >= SEARCH_FROM || !!query, choosing = here.length >= CHOOSE_FROM || narrowed || own.length > 0;
  const choose = <T extends string>(label: string, none: string, value: T | "", options: { value: T; label: string }[], set: (v: T | "") => void) =>
    options.length > 0 && <Select ariaLabel={label} value={value} onChange={set} options={[{ value: "" as T | "", label: none }, ...options]} />;
  const named = (names: string[]) => names.map((n) => ({ value: n, label: n }));
  const filters = [choose("Your lists", "List", chosen?.name ?? "", named(usual.lists), setList), finished && choose("How it was", "How it was", verdict, verdicts.map((v) => ({ value: v, label: VERDICT_WORD[v] })), setVerdict), choose("How long it takes", "Length", length, lengths.map((l) => ({ value: l, label: LENGTH_WORD[l] })), setLength), choose("Where to find it", "Where", where, named(places), setWhere), choose("Who told you", "Told by", from, named(people), setFrom)].filter(Boolean);
  /** What was typed and is nowhere here, also not behind what else was chosen. */
  const unknown = !shown.length && !elsewhere && !search(rows, { query }).length ? query.trim().slice(0, UNKNOWN_MAX) : "";
  const clear = () => { setQuery(""); setKind(undefined); setLength(""); setWhere(""); setFrom(""); setVerdict(""); setList(""); };
  const openFirst = () => { const first = (finished ? finishedGroups(shown, years) : openGroups([...shown].sort(compareRows), today))[0]?.rows[0]; if (query.trim() && first) openTitle(first.id, true); };
  /** Down goes from the search box into the list, and Up from its first row comes back. */
  const box = () => all.current?.querySelector<HTMLElement>(".wr-filters input[type=search]");
  const intoList = (e: KeyboardEvent) => { const row = e.key === "ArrowDown" && e.target === box() ? all.current?.querySelector<HTMLElement>("li[data-id] button") : null; if (row) { e.preventDefault(); row.focus(); } };
  const outOfList = () => { const to = box(); to?.focus(); return !!to; };

  return (
    <main ref={all} class="mini-root watchread" data-beside={wide && page ? "" : undefined} data-page-scroll>
      <h1 class="sr-only">{TITLE}</h1>
      {!list ? (error ? <ErrorNote error={error} /> : <div class="wr-main" aria-hidden="true"><Skeleton height={34} /><Skeleton height={48} /><Skeleton height={48} /></div>)
        : <div class="wr-main">
          {error && <ErrorNote error={error} />}
          {!none && <LeftForm key={mini.context?.workspace} host={mini} what="a title" busy={!!dialog} nameOf={(id) => rows.find((r) => r.id === id)?.name}
            onGoOn={(id) => { const row = rows.find((r) => r.id === id); setDialog(row ? { kind: "edit", row } : { kind: "add" }); }} />}
          {none ? (
            <EmptyPanel fill level={2} icon="book" title="What should you watch or read next?" body="Write down what people tell you about, and find it again on a free evening.">
              {/* One form at a time: what was typed here is kept, and offered in the other. */}
              {dialog?.kind !== "add" && <FirstTitle {...adding} onImport={() => setDialog({ kind: "import" })} />}
              {list.deleted > 0 && <Button size="sm" kind="ghost" haspopup="dialog" onClick={() => setDialog({ kind: "deleted" })}>Deleted titles</Button>}
            </EmptyPanel>
          ) : <>
            <header class="wr-head">
              <p class="wr-sum mini-home-figure"><RollingFigures text={review ? (review.count ? `${review.count} finished in ${review.year}` : `Your ${review.year}`) : finished ? (thisYear ? `${thisYear.text} in ${thisYear.year}` : `${count("finished")} finished`) : count("open") ? list.summary : "Nothing on your list"} /></p>
              <Button kind="primary" icon="plus" haspopup="dialog" onClick={() => setDialog({ kind: "add" })}>Add title</Button>
              <IconButton icon="more" label="More" haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMore({ x: Math.max(8, r.right - MORE_WIDTH), y: r.bottom + 4 }); }} />
            </header>
            {(tab !== "open" || count("finished") > 0 || goals[yearOf(today)]) && <Segmented label="Which titles" value={tab} onChange={setTab} items={[...([["open", "Your list"], ["finished", STATE_WORD.finished]] as const).map(([value, label]) => ({ value: value as Tab, label: <>{label}<RollingTally class="wr-count num" value={count(value)} /></> })), { value: "year" as Tab, label: "Your year" }]} />}
            {review ? <YearPage review={review} years={pastYears} today={today} openId={wide ? openId : null} onYear={setYear} onOpen={(r, keyboard) => openTitle(r.id, keyboard)} onGoal={(of) => setDialog({ kind: "goals", year: of })} onCopy={copyYear} /> : <>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: Down only moves from the search box into the list */}
            {(searching || (choosing && (kinds.length > 1 || filters.length > 0))) && <div class="wr-filters" onKeyDown={intoList}>
              {searching && <SearchField label="Search your titles" placeholder="Search" value={query} onInput={setQuery} onEnter={openFirst} />}
              {choosing && filters}
              {choosing && kinds.length > 1 && <ChipGroup label="Show only">{kinds.map((k) => <Chip key={k.kind} pressed={kind === k.kind} count={k.count} onClick={() => setKind(kind === k.kind ? undefined : k.kind)}>{KIND_WORD[k.kind].many}</Chip>)}</ChipGroup>}
            </div>}
            {chosen && <ListCard list={chosen} onCopy={() => copyList(chosen.name)} onRename={() => setDialog({ kind: "rename", list: chosen.name })} onRemove={() => void changeList(chosen.name, "").catch(failed)} onClose={() => setList("")} />}
            {/* Nothing found is said by the panel below. */}
            <p class="sr-only" role="status">{narrowed && shown.length > 0 ? `${shown.length} ${shown.length === 1 ? "title" : "titles"} found` : ""}</p>
            {shown.length > 0 ? (
              <TitleList view={key} searched={narrowed} quoteOf={query.trim() ? (r) => foundInNotes(r, query) : undefined} onAbove={outOfList} openId={wide ? openId : null} onOpen={(r, keyboard) => openTitle(r.id, keyboard)} onStart={(r) => move(r, "underway")} onNext={next} onFinish={(r) => move(r, "finished")} onBack={givenBack}
                groups={finished ? finishedGroups(shown, years) : openGroups([...shown].sort(compareRows), today)}
                beside={waiting.length > 1 && !pick && <Button size="sm" icon="wand" onClick={() => void pickOne([])}>Pick one for me</Button>}>
                {pick && <Picked row={pick} of={picked.of} onStart={() => { setPicked(null); move(pick, "underway"); }} onAnother={() => void pickOne(picked.seen)} onOpen={() => openTitle(pick.id, true)} onClose={() => setPicked(null)} />}
              </TitleList>
            ) : narrowed ? <EmptyPanel size="compact" icon="search" announce title="Nothing here fits" body={elsewhere ? `${elsewhere === 1 ? "1 title fits" : `${elsewhere} titles fit`} under “${finished ? "Your list" : STATE_WORD.finished}”.` : undefined}
              action={elsewhere ? { label: elsewhere === 1 ? "Show it" : "Show them", onClick: () => setTab(finished ? "open" : "finished") } : unknown ? { label: `Add “${unknown}”`, onClick: () => setDialog({ kind: "add", text: unknown }), haspopup: "dialog" as const } : { label: "Show everything", onClick: clear }} {...(elsewhere || unknown ? { secondary: { label: "Show everything", onClick: clear } } : {})} />
              : <EmptyPanel size="compact" icon="book" title={finished ? "Nothing finished yet" : "Nothing left to watch or read"} body={finished ? "What you finish is kept here, with the day." : "Add the next thing somebody tells you about."} />}
            </>}
          </>}
        </div>}
      {wide && page && (
        // Escape puts the title away, as it does the sheet a narrow pane shows it in.
        <aside ref={beside} tabIndex={-1} class="wr-beside" aria-label={open.name} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) closePage(); }}>
          <BesideCard id={open.id}><header class="wr-beside-head"><h2>{open.name}</h2><IconButton icon="x" label="Close" onClick={closePage} /></header>{page}</BesideCard>
        </aside>
      )}
      {!wide && page && <Sheet title={open.name} width={420} scrim onClose={closePage}>{page}</Sheet>}
      {more && <Popover x={more.x} y={more.y} width={MORE_WIDTH} label="More" onClose={() => setMore(null)}>
        <MenuItem icon="upload" onClick={() => { setMore(null); setDialog({ kind: "import" }); }}>Import a list</MenuItem>
        <MenuItem icon="download" onClick={() => { setMore(null); setDialog({ kind: "export" }); }}>Export your list</MenuItem>
        {!none && !looking && <MenuItem icon="flag" onClick={() => { setMore(null); setDialog({ kind: "goals", year: yearOf(today) }); }}>{goals[yearOf(today)] ? "Change your goals" : "Set a goal for the year"}</MenuItem>}
        {(list?.deleted ?? 0) > 0 && <MenuItem icon="trash" onClick={() => { setMore(null); setDialog({ kind: "deleted" }); }}>Deleted titles</MenuItem>}
      </Popover>}
      {dialog && (
        dialog.kind === "add" ? <AddDialog {...adding} start={dialog.text} onClose={close} />
        : dialog.kind === "remind" ? <RemindMeDialog what={{ text: dialog.row.name, about: { app: mini.app.id, params: { title: dialog.row.id }, ...(mini.context.workspace ? { workspace: mini.context.workspace } : {}) } }}
            invoke={mini.invoke} onClose={close} onSet={(said) => say(said)} />
        : dialog.kind === "edit" ? <EditDialog row={dialog.row} usual={usual} today={today} onSave={(f) => edit(dialog.row, f)} onClose={close} />
        // An import that was taken back takes the older line that offers its Undo along.
        : dialog.kind === "import" ? <ImportDialog rows={rows} today={today} brought={dialog.brought} onSay={(words, undo) => { if (!undo) setToasts([]); say(words, undo); }} reload={reload} onClose={close} />
        : dialog.kind === "export" ? <ExportDialog rows={rows} today={today} onSay={say} onClose={close} />
        : dialog.kind === "rename" ? <RenameDialog list={dialog.list} onRename={(to) => changeList(dialog.list, to)} onClose={close} />
        : dialog.kind === "goals" ? <GoalDialog year={dialog.year} today={today} goals={goals[dialog.year] ?? {}} rows={rows} onSave={(given) => setGoals(dialog.year, given)} onClose={close} />
        : <DeletedDialog onRestore={async (id) => { await watchread.call("watchread.restore.v1", { ids: [id] }); setToasts([]); await reload(); }} onClose={close} />
      )}
      <ToastStack items={toasts} label="Messages" center pauseOnHover pauseWhenHidden onDismiss={drop} />
    </main>
  );
}
