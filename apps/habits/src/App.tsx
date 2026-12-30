import { saveCsv } from "@mini/bring/save";
import { useBrought, windowOpen } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { mini } from "@mini/sdk";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { crossing, tellFirstDone } from "@mini/sdk/firstDone";
import { mineId, mineKey } from "@mini/sdk/linked";
import { onStartWith } from "@mini/sdk/startWith";
import { Button, EmptyPanel, ErrorNote, IconButton, KindTile, type StackToast, ToastStack, UNDO_WINDOW_MS, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { AmountDialog } from "./AmountDialog";
import { putInSchedule, useCalendar } from "./calendar";
import { type DayView, type HabitView, isLongRun, num, pressed, stepOf, tally } from "./core";
import { dateText, localDay, longDate, mondayOf, parseDate } from "./days";
import type { OnDay } from "./DayMarks";
import { DayDialog } from "./DayDialog";
import { DaysOffDialog, HabitForm, HabitPage, InsightsPage, ImportHabits, MeetDialog, AwayDialog, EndDialog, GoalDialog, KeepDialog, SayDialog } from "./later";
import type { Planning } from "./DaysOffDialog";
import { soonText } from "./daysOff";
import { DeletedDialog } from "./DeletedDialog";
import { type Details, editedIn, type Undo } from "./edits";
import { focusStart } from "./FirstHabits";
import { habitPicture } from "./habitPicture";
import type { Command, OnCommand } from "./HabitMenu";
import type { Range } from "./insights";
import { MendCard, type OnMend } from "./MendCard";
import { PauseDialog } from "./PauseDialog";
import { useDayDone, useFolding } from "./motion";
import { useRowStops } from "@mini/kit/src/rowStops";
import type { OnTick } from "./Tick";
import { clock } from "./remind";
import { RemindDialog, useReminder } from "./RemindDialog";
import { restShows, TodayPage } from "./TodayPage";
import { capital, type Meet, type Suggested, whenWords } from "./meet";
import { useNow } from "./MeetView";
import { type Change, detailsOf } from "./changed";
import { goalNow, type Group, isOver, type Link, meetsNow, names, newsOf, type Person, sameName, startsOn, timesIn, weekDays } from "./together";
import { TogetherPart } from "./TogetherView";
import { type Followed, followedText } from "./follow";
import { useFollow } from "./useFollow";
import { type Together, useTogether } from "./useTogether";
import { explain, letGo, useHabits } from "./useHabits";

type Page = { at: "today" } | { at: "stopped" } | { at: "insights" } | { at: "habit"; id: string; back: "today" | "stopped" | "insights" };
/** Where the keyboard goes once the screen has been drawn again. */
type Focus = "title" | { together: string } | { id: string; on: ".habit-open" | ".tick" | ".mini-ib[aria-haspopup]" };

export function App() {
  const { lists, version, error, clearError, load, send, run, change } = useHabits(), together = useTogether(lists);
  const [page, setPage] = useState<Page>({ at: "today" }), [form, setForm] = useState<"new" | HabitView | null>(null), [filled, setFilled] = useState<Details>();
  const [importing, setImporting] = useState<{ brought?: BroughtFile[] } | null>(null);
  // A file chosen in Mini's "Bring something in" opens the import with it; something half written stays.
  useBrought((take) => onBroughtFiles(mini, take), (brought) => (windowOpen() ? "Finish or close what is open in Habits first." : setImporting({ brought })));
  /** What is about to be kept together: a habit of the person's own, or one others keep here. */
  const [keeping, setKeeping] = useState<{ habit?: HabitView; group?: Group } | null>(null), [asked, setAsked] = useState("");
  /** The habit kept together whose goal for the week is being set. */
  const [aiming, setAiming] = useState<string | null>(null), aim = aiming ? together?.groups.find((g) => g.id === aiming) : undefined;
  /** The habit kept together whose last day is being set. */
  const [ending, setEnding] = useState<string | null>(null), end = ending ? together?.groups.find((g) => g.id === ending) : undefined;
  /** The habit kept together whose day is being written about. */
  const [saying, setSaying] = useState<string | null>(null), about = saying ? together?.groups.find((g) => g.id === saying) : undefined;
  /** The times that were put in the person's Schedule from here. */
  const [planned, setPlanned] = useState<ReadonlySet<string>>(new Set()), calendar = useCalendar();
  /** The habit kept together that a time is being suggested for. */
  const [meeting, setMeeting] = useState<string | null>(null), meet = meeting ? together?.groups.find((g) => g.id === meeting) : undefined;
  const now = useNow(together?.groups.flatMap((g) => g.meets.map((m) => m.at)) ?? []);
  /** Whether Mini has a discussion of what is on screen. */
  const [canTell, setCanTell] = useState(false);
  useEffect(() => mini.shared?.onInfo?.((info) => setCanTell(info.available)), []);
  /** Asking when the person is back. */
  const [leaving, setLeaving] = useState(false);
  const [toasts, setToasts] = useState<StackToast[]>([]), [said, setSaid] = useState("");
  const [reminder, setReminder] = useReminder(), [reminding, setReminding] = useState(false);
  const [deleted, setDeleted] = useState(false), [counting, setCounting] = useState<{ habit: HabitView; date: string; was: number } | null>(null);
  /** What is being paused up to a day: one habit, or all that are on. */
  const [pausing, setPausing] = useState<{ habits: HabitView[]; all?: boolean } | null>(null);
  /** How far back the insights look, the day that is open from them, and the days off: their list, or the form for some. */
  const [range, setRange] = useState<Range>("quarter"), [dayOpen, setDayOpen] = useState<string | null>(null), [resting, setResting] = useState<{ plan?: Planning } | null>(null);
  const [restOpen, setRestOpen] = useState(false), [starting, setStarting] = useState(false);
  const root = useRef<HTMLDivElement>(null), focus = useRef<Focus | null>(null), nextToast = useRef(0), /** The message of the last import. */ imported = useRef(0);
  useKeepFocus(root);
  useRowStops(root);

  const today = parseDate(lists?.date) ?? localDay(), all = lists ? [...lists.habits, ...lists.stopped] : [];
  const open = page.at === "habit" ? all.find((h) => h.id === page.id) : undefined;
  const kept = open && together?.of.get(open.id);
  /** A goal and a last day are for more than one person, and can always be taken away again. */
  const aims = together?.mayKeep && kept?.group && (kept.group.people.length > 1 || kept.group.goal || kept.group.end) ? { goal: !!kept.group.goal, end: !!kept.group.end && !isOver(kept.group, today) } : undefined;
  const day = tally(lists?.habits ?? []), state = day.text;

  // Rows come, go and change place inside the column, which is always there. Another page, and the first habit of all, settles it.
  const inFold = lists?.habits.filter((h) => !h.today.due) ?? [], inDay = lists?.habits.filter((h) => h.today.due) ?? [];
  const seen = page.at === "habit" || page.at === "insights" ? [] : page.at === "stopped" ? lists?.stopped ?? [] : restShows(restOpen, inDay) ? [...inDay, ...inFold] : inDay;
  useListMotion(root, seen.map((h) => h.id), { view: page.at === "habit" ? page.id : page.at === "today" && !lists?.habits.length ? "none" : page.at, layout: String(inDay.length), ready: !!lists, still: useFolding(restOpen) });
  useDayDone(root, day.done, day.total);

  useEffect(() => { if (lists) mini.ui.setTitle("Habits", lists.habits.length ? state : undefined); }, [state, !lists, lists?.habits.length]);
  useEffect(() => { if (lists && !lists.habits.length) setStarting(true); }, [lists?.habits.length]);
  // The first habit, made since Habits was opened: Mini may offer to tick it from the sidebar.
  const begun = useRef(crossing()).current(mini.context?.workspace, !!lists, all.length > 0);
  useEffect(() => tellFirstDone(begun ? { what: "habit.made" } : null), [begun]);
  // "Start something" elsewhere in Mini: the first habits to tick are ready for the keyboard. With habits here there is nothing to start.
  const [startAsked, setStartAsked] = useState(false);
  useEffect(() => onStartWith(mini, "first", () => setStartAsked(true)), []);
  useEffect(() => { if (startAsked && lists) { setStartAsked(false); if (!lists.habits.length && page.at === "today" && !form) focusStart(root.current); } }, [startAsked, lists]);
  // The habit on screen was deleted, here or elsewhere.
  useEffect(() => { if (lists && page.at === "habit" && !open) go({ at: page.back }); if (lists && page.at === "stopped" && !lists.stopped.length) go({ at: "today" }); }, [lists, page]);
  // A widget, the launcher or a link asks for one habit.
  useEffect(() => mini.on("params", (params) => { if (typeof params.habit === "string") setPage({ at: "habit", id: params.habit, back: "today" }); else if (params.page === "insights") setPage({ at: "insights" }); }), []);
  // A teammate's link to a habit kept together: the person's own page of it, or its line in the list when they do not keep it.
  useEffect(() => mini.shared?.onOpen((key) => { const id = mineId(key); if (id) setLinked(id); else setAsked(key); }), []);
  /** One of the person's own, from what it is linked to in another app. */
  const [linked, setLinked] = useState("");
  useEffect(() => {
    if (!linked || !lists) return;
    setLinked("");
    if (all.some((h) => h.id === linked)) setPage({ at: "habit", id: linked, back: "today" }); else toast("That habit is not there any more.");
  }, [linked, lists]);
  useEffect(() => { mini.shared?.linkable?.(open ? { key: mineKey(open.id), title: open.name } : null); }, [open?.id, open?.name]);
  useEffect(() => {
    if (!asked || !lists || !together?.ready) return;
    setAsked("");
    const own = together.habitOf(asked);
    if (own && all.some((h) => h.id === own)) { setPage({ at: "habit", id: own, back: "today" }); return; }
    setPage({ at: "today" });
    if (together.groups.some((g) => g.id === asked)) focus.current = { together: asked };
    else toast("Nobody keeps that habit together any more.");
  }, [asked, lists, together?.ready]);
  // Only a habit kept together has a page others may hear of, by the name they already see.
  useEffect(() => { mini.shared?.show(kept?.group ? { key: kept.group.id, title: kept.group.habit.name } : null); }, [kept?.group?.id, kept?.group?.habit.name]);
  // The tick that reaches the week's goal, whoever made it, is told to everyone who has Habits open: once, and not when it was already so.
  const goals = useRef(new Map<string, "on the way" | "reached">());
  useEffect(() => {
    for (const g of together?.groups ?? []) {
      const goal = goalNow(g, today);
      if (!goal || !together?.habitOf(g.id)) continue;
      const key = `${g.id} ${goal} ${mondayOf(today)}`, was = goals.current.get(key), met = timesIn(weekDays(g, today)) >= goal;
      if (was === "reached") continue;
      goals.current.set(key, met ? "reached" : "on the way");
      if (met && was) toast(`${g.habit.name}: you reached ${goal} this week, between you.`);
    }
  }, [together?.groups, today]);
  const line = (id: string) => { const at = root.current?.querySelector<HTMLElement>(`[data-together="${CSS.escape(id)}"]`); return at?.querySelector<HTMLElement>("button") ?? at; };
  useEffect(() => {
    const to = focus.current;
    if (!to) return;
    const row = to === "title" ? null : "together" in to ? line(to.together) : root.current?.querySelector<HTMLElement>(`[data-habit="${CSS.escape(to.id)}"] ${to.on}`);
    const el = row ?? root.current?.querySelector<HTMLElement>("h1");
    if (el) { focus.current = null; el.focus({ preventScroll: el.tagName === "H1" }); }
  });

  function go(to: Page) {
    clearError();
    focus.current = to.at === "today" && page.at === "habit" && page.back === "today" ? { id: page.id, on: ".habit-open" } : "title";
    setPage(to);
    root.current?.parentElement?.scrollTo?.({ top: 0 });
  }
  // Escape goes back from a habit or from the stopped ones. A menu or dialog that is open takes the key first.
  const leave = useRef<(() => void) | null>(null);
  leave.current = page.at === "today" ? null : () => go({ at: page.at === "habit" ? page.back : "today" });
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented && !document.querySelector("[role=dialog], .mini-menu")) leave.current?.(); };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  /** `action`: something to do next, in place of Undo. Gives back the message's id. */
  function toast(text: string, undo?: () => Promise<unknown>, action?: { label: string; run: () => void }): number {
    const id = ++nextToast.current, act = action && { label: action.label, run: () => { setToasts((x) => x.filter((t) => t.id !== id)); action.run(); } };
    setToasts((l) => [...l, { id, text, icon: "check", duration: UNDO_WINDOW_MS, ...(act ? { actions: [act] } : undo ? { actions: [{ label: "Undo", run: async () => { setToasts((x) => x.filter((t) => t.id !== id)); await undo(); await load(); } }] } : {}) }]);
    return id;
  }

  const look = async () => { const { ticked } = await send("habits.follow.v1", {}); if (ticked.length) await load(); return ticked; };
  // Taken off again by as much as it added, so what the person ticked since stays.
  const onFollowed = (ticked: Followed[]) => toast(followedText(ticked, dateText(today), (date) => longDate(parseDate(date) ?? today, today)), () => Promise.all(ticked.map((t) => run("habits.tick.v1", { id: t.id, date: t.date, add: t.was - t.amount, ...(t.skipped ? { skip: true } : {}) }))));
  useFollow(all.some((h) => h.ticksWith && h.status !== "stopped"), look, onFollowed);

  const onTick: OnTick = (h, input, amount) => {
    const now = pressed(h, amount), others = lists?.habits.map((x) => (x.id === h.id ? now : x)) ?? [];
    setSaid(`${h.name}: ${now.today.state === "done" ? "done" : h.amount > 1 ? `${num(now.today.amount)} of ${num(h.amount)}` : "not done"}. ${tally(others).text}.`);
    void change("habits.tick.v1", { id: h.id, date: lists?.date, ...input }, now).then((out) => { if (out && out.run.count > h.run.count && isLongRun(out.run)) toast(`${h.name}: ${out.run.text}.`); });
  };
  const onDay: OnDay = async (h, day: DayView, to) => {
    if (to === "enter") { setCounting({ habit: h, date: day.date, was: day.amount }); return; }
    const at = { id: h.id, date: day.date }, by = stepOf(h.amount);
    const now = to === "skipped" ? await change("habits.skip.v1", at)
      : await change("habits.tick.v1", { ...at, ...(to === "more" ? { add: by } : to === "less" ? { add: -by } : { done: to === "done" }) });
    const amount = to === "more" ? day.amount + by : Math.max(0, day.amount - by), what = to === "more" || to === "less" ? `${num(amount)} of ${num(h.amount)}${h.unit ? ` ${h.unit}` : ""}` : to === "notdone" ? "not done" : to;
    if (now) setSaid(`${longDate(parseDate(day.date) ?? today, today)}: ${what}.${now.run.text ? ` ${now.run.text}.` : ""}`);
  };

  /** A day that has been, put right from the insights. */
  async function mark(id: string, date: string, to: "done" | "notdone" | "skipped") {
    if (to === "skipped") await send("habits.skip.v1", { id, date }); else await send("habits.tick.v1", { id, date, done: to === "done" });
    await load();
  }
  const onMend: OnMend = async (m, how) => {
    if (how === "letgo") {
      try { await letGo(m, true); await load(); toast(`${m.name} starts a new run.`, () => letGo(m, false)); } catch (e) { failed(e); }
      return;
    }
    const at = { id: m.id, date: m.date }, out = how === "done" ? await run("habits.tick.v1", { ...at, done: true }) : await run("habits.skip.v1", at);
    if (!out) return;
    await load();
    const { undo } = out;
    toast(`${m.name} is back at ${out.habit.run.text}.`, undo ? () => run(undo.action as "habits.tick.v1", undo.input as { id: string }) : undefined);
  };
  const takeBack = (undo: Undo | null) => (undo ? () => run(undo.action as "habits.daysoff.set.v1", undo.input) : undefined);

  /** `more`: only that is added, so what was counted while the dialog was open stays. */
  async function count(amount: number, more?: number) {
    if (!counting) return;
    const { habit: h, date } = counting;
    const { habit: now } = await send("habits.tick.v1", { id: h.id, date, ...(more === undefined ? { amount } : { add: more }) });
    await load();
    setCounting(null);
    setSaid(`${h.name}: ${num(more === undefined ? amount : now.recent.find((d) => d.date === date)?.amount ?? amount)} of ${num(h.amount)} on ${longDate(parseDate(date) ?? today, today)}.`);
  }

  const update = (h: HabitView, details: { paused?: boolean; pausedFrom?: string; pausedUntil?: string; stopped?: boolean }) => run("habits.update.v1", { id: h.id, ...details });
  /** Takes a pause back. One that was planned for later made way for it, and is planned again. */
  async function backOn(h: HabitView) {
    await update(h, { paused: false });
    if (h.nextPause) await update(h, { pausedFrom: h.nextPause.from, ...(h.nextPause.until ? { pausedUntil: h.nextPause.until } : {}) });
  }
  /** Moves a row past others of its own list. The keyboard stays on the button of the row it was on. */
  async function move(h: HabitView, where: (at: number, last: number) => number) {
    if (!lists) return;
    const beside = lists.habits.filter((x) => x.today.due === h.today.due), at = beside.findIndex((x) => x.id === h.id), to = where(at, beside.length - 1);
    if (at < 0 || to === at || !beside[to]) return;
    const next = beside.filter((x) => x.id !== h.id);
    next.splice(to, 0, h);
    const ids = all.map((x) => (beside.includes(x) ? next.shift() ?? x : x).id);
    const from = document.activeElement?.closest("[data-habit]") ? document.activeElement : null, on = from?.matches(".habit-open") ? ".habit-open" : from?.matches(".tick") ? ".tick" : ".mini-ib[aria-haspopup]";
    focus.current = null;
    if (await run("habits.order.v1", { ids })) { await load(); focus.current = { id: h.id, on }; setSaid(`${h.name} moved ${to < at ? "up" : "down"}, now ${to + 1} of ${beside.length}.`); }
  }
  /** Changes several, and gives back the way back. Each goes back to what it was, a pause planned for later included. */
  async function updateAll(some: readonly HabitView[], change: { paused?: boolean; pausedUntil?: string }): Promise<() => Promise<unknown>> {
    const undos: Undo[] = [];
    try { for (const h of some) { const { undo } = await send("habits.update.v1", { id: h.id, ...change }); if (undo) undos.push(undo); } } finally { await load(); }
    return async () => { for (const u of undos) await run("habits.update.v1", u.input); };
  }
  async function pauseUntil(until: number) {
    if (!pausing) return;
    const { habits, all: every } = pausing, [one] = habits, back = await updateAll(habits, { pausedUntil: dateText(until) });
    setPausing(null);
    toast(`${every || !one ? `${habits.length} habits are` : `${one.name} is`} paused until ${longDate(until, today)}.`, back);
  }
  async function resumeAll(paused: HabitView[]) {
    try { toast(`${paused.length} habits started again.`, await updateAll(paused, { paused: false })); } catch (e) { failed(e); }
  }
  const toJoin = (name: string) => together?.groups.find((g) => !together.habitOf(g.id) && g.habit.name.toLowerCase() === name.toLowerCase());
  const commands: Record<Command, (h: HabitView) => unknown> = {
    amount: (h) => setCounting({ habit: h, date: lists?.date ?? "", was: h.today.amount }),
    edit: (h) => setForm(h),
    up: (h) => move(h, (at) => at - 1),
    down: (h) => move(h, (at) => at + 1),
    top: (h) => move(h, () => 0),
    bottom: (h) => move(h, (_at, last) => last),
    until: (h) => setPausing({ habits: [h] }),
    skip: async (h) => { if (await change("habits.skip.v1", { id: h.id, date: lists?.date })) setSaid(`${h.name} skipped today. Its run stays as it is.`); },
    unskip: async (h) => { if (await change("habits.skip.v1", { id: h.id, date: lists?.date, skip: false })) setSaid(`${h.name} is back on today's list.`); },
    pause: async (h) => { if (await update(h, { paused: true })) { await load(); toast(`${h.name} paused. Its run stays as it is.`, () => backOn(h)); } },
    resume: async (h) => { if (await update(h, { paused: false })) { await load(); setSaid(h.status === "active" ? `The pause of ${h.name} is called off.` : `${h.name} started again.`); } },
    stop: async (h) => { if (await update(h, { stopped: true })) { if (page.at === "habit") go({ at: "today" }); await load(); toast(`Stopped tracking ${h.name}. Its history is kept.`, () => update(h, { stopped: false })); } },
    restart: async (h) => {
      const out = await update(h, { stopped: false });
      if (!out) return;
      // It leaves the list of stopped habits: the message says where it went, and leads there while others keep that list open.
      const elsewhere = page.at === "stopped" && (lists?.stopped.length ?? 0) > 1;
      await load();
      toast(`${h.name} is tracked again.`, undefined, elsewhere ? { label: "Show it", run: () => { go({ at: "today" }); if (!out.habit.today.due) setRestOpen(true); focus.current = { id: h.id, on: ".habit-open" }; } } : undefined);
    },
    delete: async (h) => { if (await run("habits.delete.v1", { id: h.id })) { if (page.at === "habit") go({ at: page.back }); await load(); toast(`Deleted: ${h.name}`, () => run("habits.restore.v1", { id: h.id })); } },
    // One that others keep here by the same name is joined, not shared a second time.
    keep: (h) => setKeeping({ habit: h, group: toJoin(h.name) }),
    away: () => setLeaving(true),
    goal: (h) => setAiming(together?.of.get(h.id)?.group?.id ?? null),
    end: (h) => setEnding(together?.of.get(h.id)?.group?.id ?? null),
    leave: async (h) => {
      const { link, group } = together?.of.get(h.id) ?? {};
      if (!together || !link) return;
      const { behind, mayKeep, place } = together;
      await together.leave(link);
      // Others who keep it still have it by its name. With nobody else it is no longer the team's.
      const alone = mayKeep && !group?.people.some((p) => !p.me);
      if (alone) mini.shared?.gone?.(link.id);
      // What others have of it goes with a write, which waits for the workspace, and for someone who may only look never comes.
      toast(!mayKeep ? `${h.name} is not kept together any more. You may only look in ${place}, so what you did until now stays there.` : behind ? `${h.name} is only yours once ${place} can be reached again.` : `${h.name} is only yours again.`, async () => { await together.relink(link); if (alone) tellTeam(link.id, "shared it again"); });
    },
  };
  /** For the team's "What changed": what was agreed about a habit kept together. Never who did it or did not, nor who is away. Its name
   *  is said once somebody else keeps it too: that list stays when the habit is taken back. */
  const tellTeam = (id: string, words: string, group?: Group) => mini.shared?.did(words, { key: id, title: group?.people.some((p) => !p.me) ? group.habit.name : "A habit to keep together" });
  /** After the dialog said what others will see. A shared habit is added first, unless the person has one of that name. */
  async function keep() {
    if (!together || !keeping) return;
    const { group } = keeping;
    let habit = keeping.habit, added = false;
    if (group && !habit) {
      const { name, every, days, times, amount, unit } = group.habit, start = startsOn(group, today);
      habit = (await send("habits.add.v1", { name, every, amount, ...(unit ? { unit } : {}), ...(every === "days" ? { days } : {}), ...(every === "week" ? { times } : {}), ...(start ? { from: dateText(start) } : {}) })).habit;
      added = true;
    } else if (habit?.status === "stopped") await send("habits.update.v1", { id: habit.id, stopped: false });
    if (!habit) return;
    await share(together, habit, group, added);
    setKeeping(null);
    if (group) focus.current = { id: habit.id, on: ".habit-open" };
  }
  /** `added`: it is a new one, which Undo takes away too. */
  async function share(t: Together, own: HabitView, group: Group | undefined, added: boolean) {
    const link = await t.keep(own, group?.id);
    const start = group ? startsOn(group, today) : own.status === "later" ? parseDate(own.from) ?? undefined : undefined, day = start && longDate(start, today);
    // One that starts later is under "Not today", which opens so that it is there to see.
    if (day && !own.today.due) setRestOpen(true);
    tellTeam(link.id, group ? "joined in" : day ? `shared it, to start on ${day}` : "shared it", group);
    await load();
    toast(`${group ? `You keep ${own.name} too` : `${own.name} is kept together in ${t.place}`}${day ? `, from ${day}` : ""}.`, async () => { await t.leave(link); if (!group) mini.shared?.gone?.(link.id); if (added) await run("habits.delete.v1", { id: own.id }); });
  }
  const onKeep = (group: Group) => setKeeping({ group, habit: sameName(all, group.habit.name) });
  async function cheer(group: Group, person: Person) {
    const on = group.cheers.some((c) => c.to === person.id && c.day === newsOf(person, today)?.day && group.people.some((p) => p.me && p.id === c.from));
    if (await together?.cheer(group, person)) setSaid(on ? `Cheer for ${person.name} taken back.` : `You cheered ${person.name} on.`);
    else toast("Your cheer was not sent. Try again.");
  }
  async function setGoal(group: Group, times: number | null) {
    if (!(await together?.setGoal(group, times))) return false;
    setAiming(null);
    if (times !== null) tellTeam(group.id, "set a goal for the week", group);
    setSaid(times === null ? "The goal is removed." : `Your goal is ${times} times a week, between you.`);
    return true;
  }
  async function setEnd(group: Group, until: number | null) {
    if (!(await together?.setEnd(group, until === null ? null : { from: group.end?.from ?? startsOn(group, today) ?? today, until }))) return false;
    setEnding(null);
    if (until !== null) tellTeam(group.id, "set a last day", group);
    setSaid(until === null ? "The last day is removed." : `You keep ${group.habit.name} together until ${longDate(until, today)}.`);
    return true;
  }
  async function goOn(group: Group) {
    const was = group.end;
    if (was && (await together?.setEnd(group, null))) toast(`You go on with ${group.habit.name} together.`, async () => { if (!(await together?.setEnd({ ...group, end: undefined }, was))) toast("The last day was not put back. Somebody may have set another one."); });
    else toast("It was not saved. Try again.");
  }
  async function suggest(group: Group, suggested: Suggested | null) {
    if (!(await together?.meet(group, suggested))) return false;
    setMeeting(null);
    if (suggested) tellTeam(group.id, "suggested a time to do it together", group);
    const rest = names(group.people.filter((p) => !p.me).map((p) => p.name));
    if (!suggested) setSaid("Called off.");
    // Nobody gets a message by themselves. The discussion is one press away, where naming somebody tells them.
    else toast(`${capital(whenWords(suggested.at, Date.now()))}. ${rest} can see it in Habits.`, undefined, canTell && mini.shared ? { label: "Tell them now", run: () => mini.shared?.discuss() } : undefined);
    return true;
  }
  async function join(group: Group, m: Meet, on: boolean) {
    if (await together?.join(group, m, on)) setSaid(on ? `You are in, ${whenWords(m.at, Date.now())}.` : `The others see that you cannot come.${inSchedule(group, m) ? " It is still in your Schedule." : ""}`);
    else toast("It was not saved. Try again.");
  }
  const inSchedule = (group: Group, m: Meet) => planned.has(`${group.id}:${m.at}`);
  async function schedule(group: Group, m: Meet): Promise<boolean> {
    try { await putInSchedule(group.habit.name, m); } catch (e) { toast(explain(e)); return false; }
    setPlanned((was) => new Set(was).add(`${group.id}:${m.at}`));
    setSaid("It is in your Schedule.");
    return true;
  }
  /** What somebody changed about it: the person's own follows, or stays as it is. */
  async function settleChange(link: Link, group: Group, change: Change, take: boolean) {
    if (!together) return;
    const { own } = change, was = link.seen, t = together;
    if (take && !(await run("habits.update.v1", { id: own.id, ...detailsOf(change, group.habit) }))) return;
    await t.saw(link, group.habit);
    await load();
    toast(take ? "Yours is changed too." : "Yours stays as it is.", async () => { if (take) await run("habits.update.v1", { id: own.id, ...detailsOf(change, own) }); await t.saw(link, was); });
  }
  async function say(group: Group, text: string) {
    if (!(await together?.say(group, text))) return false;
    setSaying(null);
    setSaid(text ? "Your line is there for the others." : "Your line is removed.");
    return true;
  }
  /** The person's habits kept here that a pause can still be put on, or was, up to the day they said they are back. */
  const shared = all.filter((h) => together?.of.has(h.id)), restUntil = (back?: number) => shared.filter((h) => back !== undefined && h.pausedUntil === dateText(back));
  /** Sets the day they are back, or null for now. Habits paused up to the day they gave before move with it. */
  async function setAway(back: number | null, pause: boolean): Promise<boolean> {
    if (!together) return false;
    const was = together.away, moving = restUntil(was), pausing = back !== null && pause ? [...moving, ...shared.filter((h) => h.status === "active")] : [];
    if (!(await together.setAway(back))) return false;
    for (const h of moving) if (!pausing.includes(h)) await send("habits.update.v1", { id: h.id, paused: false });
    for (const h of pausing) await send("habits.update.v1", { id: h.id, pausedUntil: dateText(back ?? today) });
    await load();
    return true;
  }
  async function leaveUntil(back: number, pause: boolean) {
    const was = together?.away, paused = restUntil(was).length > 0;
    if (!(await setAway(back, pause))) return false;
    setLeaving(false);
    toast(`You are away, back on ${longDate(back, today)}.`, () => undo.current(was ?? null, paused));
    return true;
  }
  // Undo acts on the habits as they are when it is pressed.
  const undo = useRef(setAway);
  undo.current = setAway;
  const comeBack = async () => { if (await setAway(null, false)) toast("Welcome back."); else toast("It was not saved. Try again."); };
  const onCommand: OnCommand = (h, command) => { void commands[command](h); };

  const failed = (e: unknown) => { setToasts((l) => [...l, { id: ++nextToast.current, text: explain(e), kind: "warn", duration: UNDO_WINDOW_MS }]); };
  async function exportAll() {
    try {
      const f = await send("habits.export.v1", {});
      if (!saveCsv(f.name, f.csv)) throw new Error("The file could not be saved from this window.");
      toast(`Exported ${f.name}`);
    } catch (e) { failed(e); }
  }
  async function skipRest(left: HabitView[]) {
    const skipped = (await Promise.all(left.map((h) => change("habits.skip.v1", { id: h.id, date: lists?.date })))).filter((h) => h !== null);
    if (skipped.length) toast(`Skipped ${skipped.length} for today. Your runs stay as they are.`, () => Promise.all(skipped.map((h) => run("habits.skip.v1", { id: h.id, date: lists?.date, skip: false }))));
  }
  async function save(details: Details, withOthers: boolean): Promise<string> {
    const at = form === "new" ? null : form, joining = !at && withOthers ? toJoin(details.name ?? "") : undefined, start = joining && startsOn(joining, today);
    try {
      const { habit } = at ? await send("habits.update.v1", { id: at.id, ...editedIn(details, at) }) : await send("habits.add.v1", start ? { ...details, from: dateText(start) } : details);
      await load();
      setForm(null);
      // One that is not due today is under "Not today", which opens so that it is there to see.
      if (!at) { if (!habit.today.due) setRestOpen(true); focus.current = { id: habit.id, on: ".habit-open" }; }
      setSaid(at ? `${habit.name} saved.` : `${habit.name} added.`);
      const one = at && together?.of.get(at.id);
      if (one?.link.made && one.group && at?.howOften !== habit.howOften) tellTeam(one.link.id, "changed how often it is", one.group);
      else if (one?.link.made && one.group && at && at.from !== habit.from && habit.status === "later") tellTeam(one.link.id, "changed the day it starts", one.group);
      if (withOthers && together) await share(together, habit, joining, true).catch(() => toast(`${habit.name} is added, and only yours for now. “Keep it together” in its menu tries again.`));
      // What was done earlier today counts too.
      if (habit.ticksWith) void look().then((ticked) => { if (ticked.length) onFollowed(ticked); }, () => {});
      return "";
    } catch (e) { return explain(e); }
  }
  /** "Ben and Cy keep one of that name", for a habit that others keep here and the person does not. */
  const whose = (name: string) => {
    const group = toJoin(name), who = group?.people.map((p) => p.name) ?? [], start = group && startsOn(group, today);
    return { who: who.length ? `${names(who)} ${who.length === 1 ? "keeps" : "keep"} one of that name` : "", starts: start ? longDate(start, today) : "" };
  };
  /** The person's own starts on the day the others start, when that was moved after they joined. */
  async function startThen(own: HabitView, start: number) {
    if (!(await run("habits.update.v1", { id: own.id, from: dateText(start) }))) return;
    await load();
    toast(`Yours starts on ${longDate(start, today)} too.`, () => run("habits.update.v1", { id: own.id, from: own.from }));
  }
  /** One of the first habits, already done today or not. */
  async function start(details: Details & { name: string }, done: boolean): Promise<boolean> {
    const out = await run("habits.add.v1", details);
    if (!out) return false;
    const { habit } = (done && await run("habits.tick.v1", { id: out.habit.id, done: true })) || out;
    // The keyboard follows the habit that was picked; someone typing goes on typing.
    if (!document.activeElement?.matches("input")) focus.current = { id: habit.id, on: ".tick" };
    await load();
    setSaid(`${habit.name} added, ${habit.howOften.toLowerCase()}${done ? ", and done today" : ""}.`);
    return true;
  }

  return (
    <>
      <main class="habits" data-page-scroll="">
        <div ref={root} class="column">
          {!lists && error ? <EmptyPanel fill kind="error" title="Your habits could not be read" body={error} action={{ label: "Try again", onClick: () => void load() }} /> : <ErrorNote error={error} />}
          {page.at === "habit" && open ? <HabitPage key={open.id} habit={open} version={version} today={today} onBack={() => go({ at: page.back })} onTick={onTick} onDay={onDay} onCommand={onCommand} together={kept ? "is" : together?.mayKeep ? "can" : undefined} away={together?.mayKeep ? !!together.away : undefined} aims={aims}>
              {together && kept?.group && <TogetherPart together={together} group={kept.group} changed={kept.changed} ownStart={open.status === "later" ? parseDate(open.from) ?? undefined : undefined} onStart={(day) => void startThen(open, day)} onChanged={(g, c, take) => void settleChange(kept.link, g, c, take)} today={today} onCheer={(g, p) => void cheer(g, p)} now={now} onMeet={(g) => setMeeting(g.id)} onJoin={(g, m, on) => void join(g, m, on)} inSchedule={inSchedule} {...(calendar ? { onSchedule: schedule } : {})} onEnd={(g) => setEnding(g.id)} onOn={(g) => void goOn(g)} onSay={(g) => setSaying(g.id)} onBack={() => void comeBack()} />}
            </HabitPage>
            : page.at === "insights" && lists ? <InsightsPage range={range} onRange={setRange} version={version} today={today} daysOff={lists.daysOff} onBack={() => go({ at: "today" })} onHabit={(id) => go({ at: "habit", id, back: "insights" })} onDay={setDayOpen} onDaysOff={(add) => setResting(add ? { plan: {} } : {})} />
            : page.at === "stopped" && lists ? (
              <>
                <header class="head"><IconButton icon="left" label="Back" onClick={() => go({ at: "today" })} /><div class="head-text"><h1 class="mini-home-figure" tabIndex={-1}>Stopped habits</h1><p class="muted">Their history is kept.</p></div></header>
                {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
                <ul class="rows mini-home-list" role="list">
                  {lists.stopped.map((h) => (
                    <li key={h.id} class="habit" data-habit={h.id} data-flip-key={h.id}>
                      <KindTile glyph={habitPicture(h.name).glyph} />
                      <button type="button" class="habit-open" onClick={() => go({ at: "habit", id: h.id, back: "stopped" })}><span class="habit-name">{h.name}</span><span class="sr-only">, </span><span class="habit-note">{h.note}</span></button>
                      <Button label={`Start ${h.name} again`} onClick={() => onCommand(h, "restart")}>Start again</Button>
                    </li>
                  ))}
                </ul>
              </>
            ) : !lists && error ? null : <TodayPage lists={lists} soon={soonText(lists?.daysOff ?? [], today)} notice={lists && <MendCard mends={lists.mends} today={today} onMend={onMend} />} onInsights={() => go({ at: "insights" })} onDaysOff={() => setResting({})} starting={starting} restOpen={restOpen} onRest={setRestOpen} onAdd={(from) => { setFilled(from); setForm("new"); }} onStart={start} onSkipRest={(left) => void skipRest(left)} onStopped={() => go({ at: "stopped" })} onImport={() => setImporting({})} onExport={() => void exportAll()} onDeleted={() => setDeleted(true)} reminding={reminder.on} onRemind={() => setReminding(true)}
              together={together} now={now} onKeep={onKeep} onAway={() => setLeaving(true)} onPauseAll={(on) => setPausing({ habits: on, all: true })} onResumeAll={(paused) => void resumeAll(paused)} onTick={onTick} onDay={onDay} onCommand={onCommand} onOpen={(h) => go({ at: "habit", id: h.id, back: "today" })} />}
        </div>
        <p class="sr-only" role="status">{said}</p>
      </main>
      {form && <HabitForm key={form === "new" ? "new" : form.id} habit={form === "new" ? undefined : form} start={filled} today={lists?.date ?? ""} save={save} team={form === "new" && together?.mayKeep ? { place: together.place, whose } : undefined} onClose={() => { clearError(); setForm(null); }} />}
      {importing && <ImportHabits brought={importing.brought} send={send} onClose={() => setImporting(null)} onFail={failed} onDone={async (message, undo) => {
        await load();
        // One import at a time can be taken back: the message of the one before offers nothing any more.
        setToasts((x) => x.filter((t) => t.id !== imported.current));
        // What stayed because it was changed since is said after an undo too.
        imported.current = toast(message, undo && (async () => { const r = await run("habits.import.undo.v1", { id: String(undo.input.id) }); if (r) toast(r.message); }));
      }} />}
      {counting && <AmountDialog habit={counting.habit} was={counting.was} day={parseDate(counting.date) ?? today} today={today} onSave={count} onClose={() => setCounting(null)} />}
      {pausing && <PauseDialog habits={pausing.habits} all={pausing.all} today={today} onSave={pauseUntil} onClose={() => setPausing(null)} />}
      {dayOpen && <DayDialog date={dayOpen} version={version} today={today} onMark={mark} onGo={setDayOpen} onDayOff={(date) => { setDayOpen(null); setResting({ plan: { from: date } }); }} onClose={() => setDayOpen(null)} />}
      {resting && <DaysOffDialog habits={lists?.habits ?? []} today={today} plan={resting.plan} onClose={() => setResting(null)}
        onSet={async (d, undo, isNew) => { setResting(null); await load(); toast(`${isNew ? "Planned" : "Changed"}: ${d.text}.`, takeBack(undo)); }} onRemove={async (text, undo) => { await load(); toast(`Removed the days off: ${text}.`, takeBack(undo)); }} />}
      {deleted && <DeletedDialog onRestore={async (id) => { const { habit } = await send("habits.restore.v1", { id }); await load(); setSaid(`${habit.name} is back.`); }} onClose={() => setDeleted(false)} />}
      {reminding && <RemindDialog was={reminder} onClose={() => setReminding(false)} onSave={async (next) => { await setReminder(next); setReminding(false); toast(next.on ? `Reminder on, at ${clock(next.at)}` : "Reminder off"); }} />}
      {keeping && together && <KeepDialog today={today} place={together.place} habit={keeping.habit} group={keeping.group} onKeep={keep} onClose={() => { clearError(); setKeeping(null); }} />}
      {aim && <GoalDialog key={aim.id} group={aim} onSave={(times) => setGoal(aim, times)} onClose={() => setAiming(null)} />}
      {meet && together && <MeetDialog key={meet.id} group={meet} place={together.place} was={meetsNow(meet, now).find((m) => m.mine)} onSave={(suggested) => suggest(meet, suggested)} onClose={() => setMeeting(null)} />}
      {end && <EndDialog key={end.id} group={end} today={today} onSave={(until) => setEnd(end, until)} onClose={() => setEnding(null)} />}
      {about && together && <SayDialog key={about.id} group={about} place={together.place} today={today} onSave={(text) => say(about, text)} onClose={() => setSaying(null)} />}
      {leaving && together && <AwayDialog place={together.place} was={together.away} kept={shared.filter((h) => h.status === "active" || h.pausedUntil).map((h) => h.name)} paused={restUntil(together.away).length > 0} today={today} onSave={leaveUntil} onClose={() => { clearError(); setLeaving(false); }} />}
      <ToastStack items={toasts} label="Habits" center pauseOnHover pauseWhenHidden onDismiss={(id) => setToasts((l) => l.filter((t) => t.id !== id))} />
    </>
  );
}
