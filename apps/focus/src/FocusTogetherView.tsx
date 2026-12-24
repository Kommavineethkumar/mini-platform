// "Focus together at a time" (focusTogether.ts), inside "Focus together" under the timer: the plans that are coming, "I'm in", the
// small form that proposes one or changes one that repeats, and the one line for a plan whose time has come. None of it shows while
// the person's block runs.
import { Button, Chip, ChipGroup, LinkButton, useListMotion, useMakesRoom } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { timeOfDay } from "./BarDryRun";
import { useMinute } from "./BlockPlanView";
import { cleanWords, dayInLine, draftTime, justNow, movedWords, newDraft, planKey, planLengths, PLANS_EACH, whenInLine, whenWords, WORDS_MAX, type PlanDraft, type PlanRow, type PlanSeries } from "./focusTogether";
import { people, peopleWords } from "./inFocus";
import { eventTitle, type FreeEvent } from "./keepFree";
import { KeepFreeLine, StillFree } from "./KeepFreeLine";
import { clashWords } from "./nextEvent";
import { timeInLine, useClash } from "./NextEventView";
import { awayFrom, fitWords, keptWords } from "./planTimes";
import { newsText, RepeatActs, RepeatNotes } from "./RepeatingPlanView";
import type { Say } from "./repeatPlans";
import { dayName, daysWords, EVERY_DAY, repeatFrom, WEEKDAYS, weekdayOf, wallAt, zoneHere, type Repeat } from "./repeating";
import { UNDO_MS, type Care, type FocusTogether } from "./useFocusTogether";
import { useComingAway } from "./useComingAway";
import { useKeepFree, type FreeDone } from "./useKeepFree";
import { usePlanTimes } from "./usePlanTimes";

/** How many plans show before "Show 2 more". */
const FEW = 3;
const FULL = { mine: `You have proposed ${PLANS_EACH} times, the most at once.`, all: "Enough plans are coming up here for now. Join one of them, or propose one later." };

const BEGUN = "That time has begun, so nothing was changed.", NOT_IN = "You are not in that plan any more, so nothing was changed.";

const hasSeries = (r: PlanRow): r is PlanRow & { series: PlanSeries } => r.series !== undefined;
const Names = ({ me, names }: { me: boolean; names: string[] }) => <>{people({ me, names }).map((p, i) => (p.name ? <bdi key={i}>{p.text}</bdi> : p.text))}</>;
const withWords = (r: PlanRow) => (r.names.length ? ` with ${peopleWords({ me: false, names: r.names })}` : "");

/** The plan whose time has come. One quiet line, one press, and it goes by itself. */
export function PlanDue({ row, mayWrite, onStart, onOut }: { row: PlanRow | undefined; mayWrite: boolean; onStart: (row: PlanRow) => void; onOut: (row: PlanRow) => void }) {
  const now = Date.now(), at = row && (justNow(row, now) ? "starts now" : `started at ${timeInLine(row.start)}`);
  // Said once for each plan, and once the empty line is there to say it, or a screen reader may miss it.
  const [say, setSay] = useState("");
  useEffect(() => { setSay(row ? `Your block${withWords(row)} ${at}.` : ""); }, [row?.key]);
  return <>
    <p class="sr-only" role="status">{say}</p>
    {row && <div class="coming-due" title={row.names.length > 3 ? row.names.join(", ") : undefined}>
      <span class="in-focus-line"><span class="in-focus-who">Your block{row.names.length > 0 && <> with <Names me={false} names={row.names} /></>} {at}</span>, and ends at {timeInLine(row.end)}</span>
      <span class="in-focus-acts">
        {mayWrite && <LinkButton tone="muted" label={`Not this time, take back that you are in for ${timeOfDay(row.start)}`} onClick={() => onOut(row)}>Not this time</LinkButton>}
        <Chip size="sm" icon="play" label={`Start your block${withWords(row)} until ${timeOfDay(row.end)}`} title={`Start your own block that ends at ${timeOfDay(row.end)}`} onClick={() => onStart(row)}>Start</Chip>
      </span>
    </div>}
  </>;
}

type Often = "once" | "weekdays" | "days";
/** `days`: the days of the week chosen for a plan that repeats, 1 to 7. `to`: who plans it from then on, when it is handed on. */
type Writing = PlanDraft & { often?: Often; days?: number[]; to?: string; problem?: string };
const daysOf = (d: Writing): readonly number[] | undefined => (d.often === "weekdays" ? WEEKDAYS : d.often === "days" ? d.days ?? [] : undefined);
/** When the draft would begin, once or for the first time. */
const firstOf = (d: Writing, now: number): { start: number; tomorrow?: boolean; passed?: boolean; repeat?: Repeat; same?: boolean } | null => {
  const days = daysOf(d);
  return days ? repeatFrom({ time: d.time, days, minutes: d.minutes, zone: zoneHere() }, now) : draftTime(d, now);
};

/** A plan as the form has it when it is about to be changed. */
const formOf = (r: PlanRow): Writing => {
  const days = r.series?.days, at = wallAt(r.start).at;
  return { time: [Math.floor(at / 60), at % 60].map((n) => String(n).padStart(2, "0")).join(":"), tomorrow: dayInLine(r.start, Date.now()) !== "today", minutes: r.minutes, words: r.words, ...(days ? { often: days.join() === WEEKDAYS.join() ? "weekdays" as const : "days" as const, days } : {}) };
};
/** What stands for a plan while this page is open: its entry, or for one time what it says. */
const planId = (r: PlanRow) => r.series?.id ?? r.key;
type Change = { row: PlanRow; look: (d: Writing) => ReturnType<typeof firstOf> };
/** The same for a plan for one time: when it would be, and whether that is what it is already. */
const movedTo = (r: PlanRow, d: Writing, now: number): ReturnType<typeof firstOf> => {
  const at = draftTime(d, now);
  return at && { ...at, same: planKey(r.tag, { start: at.start, minutes: d.minutes, words: cleanWords(d.words) }) === r.key };
};

function ProposeForm({ draft, opened, change, lengths, coming, place, onChange, onSend, onClose }: {
  /** The person's plan that it changes, one that repeats or one for one time; without it, the form proposes one. */ change?: Change;
  draft: Writing; /** Just now, by a press: the first field gets the keyboard. */ opened: boolean; lengths: number[]; coming: PlanRow[]; place: string;
  /** What changes, on top of what is written by then. Any problem said before goes with it. */ onChange: (patch: Partial<Writing>) => void; onSend: (start: number, d: Writing, repeat?: Repeat) => void; onClose: () => void;
}) {
  const id = useId(), now = useMinute(true);
  const time = useRef<HTMLInputElement>(null), words = useRef<HTMLInputElement>(null), composing = useRef(false), picks = useRef<HTMLDivElement>(null);
  useEffect(() => { if (opened) time.current?.focus(); }, []);
  const days = daysOf(draft), when: ReturnType<typeof firstOf> = change ? change.look(draft) : firstOf(draft, now), start = when?.start;
  const others = coming.filter((r) => !change || planId(r) !== planId(change.row)), same = others.find((r) => r.start === start && r.me) ?? others.find((r) => r.start === start);
  const people = change?.row.series?.people ?? [], moving = change && !change.row.series ? change.row : undefined, to = people.find((p) => p.id === draft.to);
  const clash = useClash(start, (start ?? 0) + draft.minutes * 60_000, moving && { title: eventTitle(moving.words), start: moving.start });
  // For one time only: of a plan that repeats, a free day says nothing of the others.
  const known = usePlanTimes(!days, draft.minutes, coming.filter((r) => r.me)), fit = change ? undefined : known?.fit;
  // Of a plan that repeats, for its first time.
  const first = useComingAway(!!days, days && start !== undefined ? [start] : []), away = start === undefined ? null : days ? first(start) : known?.away(start);
  const inKept = fit?.times.filter((t) => fit.kept?.includes(t)) ?? [];
  const timeChip = (t: number) => { const at = new Date(t), tomorrow = dayInLine(t, now) !== "today"; return <Chip key={t} size="sm" pressed={t === start} describedBy={inKept.includes(t) ? `${id}-f ${id}-k` : `${id}-f`} label={`Choose ${whenInLine(t, now, timeOfDay)}`}
    onClick={() => onChange({ time: [at.getHours(), at.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":"), tomorrow })}>{whenWords(t, now, timeOfDay).replace("Tomorrow at", "Tomorrow")}</Chip>; };
  const send = () => {
    if (composing.current) return;
    const { problem: _said, ...rest } = draft, d: Writing = { ...rest, time: time.current?.value ?? draft.time, words: words.current?.value ?? draft.words }, at: ReturnType<typeof firstOf> = change ? change.look(d) : firstOf(d, Date.now());
    if (days && !days.length) { onChange({ ...d, problem: "Choose at least one day." }); picks.current?.querySelector("button")?.focus(); return; }
    if (!at) { onChange({ ...d, problem: "Choose a time." }); time.current?.focus(); return; }
    if (draft.to && !to) { const { to: _gone, ...mine } = d; onChange({ ...mine, to: "", problem: "They are not in it any more, so you would still plan it. Choose somebody else, or save it as it is." }); return; }
    // The time can pass while the form is open: then it is tomorrow's, which the person has not seen yet.
    if (when && !days && at.tomorrow !== when.tomorrow) { onChange({ ...d, tomorrow: true, problem: `${timeOfDay(at.start)} has passed today, so this is for tomorrow now. Change it, or ${change ? "save" : "propose"} it as it is.` }); time.current?.focus(); return; }
    onSend(at.start, d, at.repeat);
  };
  const enter = (e: KeyboardEvent) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!e.repeat) send(); } };
  const spare = WORDS_MAX - draft.words.length;
  return <fieldset class="note-box" aria-label={change ? "Change your plan" : "Propose a time to focus together"}
    onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && !composing.current) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
    <div class="propose-row">
      <label>Time<input ref={time} class="inp" type="time" value={draft.time} aria-describedby={`${id}-d ${id}-c`} onInput={(e) => onChange({ time: e.currentTarget.value })} onKeyDown={enter} /></label>
      {!days && <label key="day">Day<select class="inp" value={when?.tomorrow ?? draft.tomorrow ? "1" : "0"} onChange={(e) => onChange({ tomorrow: e.currentTarget.value === "1" })}>
        <option value="0" disabled={when?.passed}>Today</option>
        <option value="1">Tomorrow</option>
      </select></label>}
      <label key="length">Length<select class="inp" value={String(draft.minutes)} onChange={(e) => onChange({ minutes: Number(e.currentTarget.value) })}>
        {lengths.map((n) => <option key={n} value={String(n)}>{n} min</option>)}
      </select></label>
      {!moving && <label key="often">How often<select class="inp" value={draft.often ?? "once"} onChange={(e) => {
        const often = e.currentTarget.value as Often;
        // The day it would have been is chosen already.
        onChange({ often, ...(often === "days" && !draft.days ? { days: [weekdayOf(wallAt(start ?? now).date)] } : {}) });
      }}>
        {!change && <option value="once">Once</option>}
        <option value="weekdays">Every weekday</option>
        <option value="days">Chosen days</option>
      </select></label>}
      {people.length > 0 && <label key="to">Planned by<select class="inp" value={to?.id ?? ""} onChange={(e) => onChange({ to: e.currentTarget.value })}>
        <option value="">You</option>
        {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>}
    </div>
    {draft.often === "days" && <div ref={picks}><ChipGroup label="Days">
      {EVERY_DAY.map((n) => { const on = !!days?.includes(n); return <Chip key={n} size="sm" pressed={on} label={dayName(n)} onClick={() => onChange({ days: on ? (days ?? []).filter((x) => x !== n) : [...(days ?? []), n].sort((a, b) => a - b) })}>{dayName(n, "short")}</Chip>; })}
    </ChipGroup></div>}
    {fit && <div class="propose-fit">
      <p id={`${id}-f`} class="note-line">{fitWords(fit.clear)}</p>
      {inKept.length > 0 && <div class="propose-kept">
        <ChipGroup label="Times your team keeps free of meetings">{inKept.map(timeChip)}</ChipGroup>
        <span id={`${id}-k`} class="note-line">{keptWords(inKept.length)}</span>
      </div>}
      {inKept.length < fit.times.length && <ChipGroup label={inKept.length ? "Other times that suit" : "Times that suit"}>{fit.times.filter((t) => !inKept.includes(t)).map(timeChip)}</ChipGroup>}
    </div>}
    <div class="intention note-field">
      <input ref={words} aria-label="What for (optional)" placeholder="What for (optional)" dir="auto" autocomplete="off" enterkeyhint="send" maxLength={WORDS_MAX} value={draft.words}
        onInput={(e) => onChange({ words: e.currentTarget.value })}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => { composing.current = false; onChange({ words: e.currentTarget.value }); }} onKeyDown={enter} />
      {spare <= 15 && <span class="note-spare">{spare} left</span>}
    </div>
    <p id={`${id}-c`} class="note-line propose-clash" role="status">{same ? <><Names me={same.me} names={same.names} /> {same.me || same.names.length > 1 ? "are" : "is"} in for {timeInLine(same.start)} already.</> : clash ? clashWords(clash, timeInLine) : ""}{away && start !== undefined && <>{same || clash ? " " : ""}<Names me={away.me} names={away.names} /> {away.me || away.names.length > 1 ? "are" : "is"} away {dayInLine(start, now)}.</>}</p>
    {moving ? <p id={`${id}-d`} class="note-line">{moving.names.length ? <>You are in for what you save here. <Names me={false} names={moving.names} /> {moving.names.length > 1 ? "stay" : "stays"} in for {whenInLine(moving.start, now, timeInLine)}, {moving.names.length > 1 ? "read" : "reads"} what you changed, and can change theirs with one press.</> : <>Everyone in <bdi>{place}</bdi> sees it as you save it.</>}</p>
      : change ? <p id={`${id}-d`} class="note-line">{start === undefined || when?.same ? "" : `From ${whenInLine(start, now, timeInLine)} on. `}Whoever is in every time stays in, and reads what you changed.{to && <> <bdi>{to.name}</bdi> can change it and stop it from now on, and you cannot.</>}</p>
      : <p id={`${id}-d`} class="note-line">Everyone in <bdi>{place}</bdi> sees this with your name, and you are in. Nothing starts by itself.{days && start !== undefined && ` The first time is ${whenInLine(start, now, timeInLine)}. People in another time zone see it in theirs.`}</p>}
    {draft.problem && <p role="alert" class="note-line note-problem">{draft.problem}</p>}
    <div class="note-acts">
      <Button size="sm" onClick={send}>{change ? "Save" : "Propose"}</Button>
      <LinkButton tone="muted" onClick={onClose}>Cancel</LinkButton>
    </div>
  </fieldset>;
}

function WhoIsIn({ row, offline, place }: { row: PlanRow; offline: boolean; place: string }): ComponentChildren {
  if (row.waiting && offline) return <>You are in. The others see it when Mini can reach <bdi>{place}</bdi> again.</>;
  if (!row.names.length && !row.me) return row.series?.alone && row.series.my === "none" ? "Nobody is in, so only you see this" : "Nobody is in this time";
  if (!row.names.length) return "Only you are in";
  return <><Names me={row.me} names={row.names} /> {row.me || row.names.length > 1 ? "are" : "is"} in</>;
}

/** Those in a plan who said in Schedule that they are away then. When that is half of them or more, whoever plans it can skip the day from here. */
function WhoIsAway({ row, away, onSkip }: { row: PlanRow; away: ReturnType<typeof awayFrom>; onSkip?: () => void }) {
  if (!away) return null;
  const day = dayInLine(row.start, Date.now());
  return <span class="coming-news"><Names me={away.me} names={away.names} /> {away.me || away.names.length > 1 ? "are" : "is"} away {day}{onSkip && away.most && away.names.length > 0 && <>. <LinkButton size="inline" onClick={onSkip}>Skip {day} for everyone</LinkButton></>}</span>;
}

export function ComingUp({ together, show, place, usual, lengths }: {
  together: FocusTogether;
  /** False while the person's block runs, and until that is known. What was being written is kept. */
  show: boolean;
  place: string;
  /** The length Start would use, and the person's saved ones. */
  usual: number;
  lengths: readonly number[];
}) {
  const { coming, mayWrite, full, offline } = together;
  const id = useId();
  /** The plan the person is changing. `turn`: the change it had when they opened it; without it, the one on its line when they save. */
  const [editing, setEditing] = useState<{ id: string; turn?: number; once?: PlanRow; draft: Writing }>(), edited = editing && coming.find((r) => planId(r) === editing.id && r.first && (r.series || r.me));
  const [all, setAll] = useState(false), few = coming.slice(0, FEW), shown = all || (edited && !few.includes(edited)) ? coming : few;
  const [draft, setDraft] = useState<Writing>(), written = useRef(draft);
  written.current = draft;
  const [said, setSaid] = useState(""), [lost, setLost] = useState("");
  /** What Schedule did not do, and the day to look at there. */
  const [stuck, setStuck] = useState<{ text: string; open?: number }>();
  const free = useKeepFree(together.rows.filter((r) => !r.series), !!together.here, show);
  const away = useComingAway(show, coming.filter((r) => r.me || r.names.length).map((r) => r.start));
  const box = useRef<HTMLDivElement>(null), back = useRef<number | "propose" | "undo" | { plan: string; menu?: true }>();
  /** What the person just did to a plan that repeats, on its line. */
  const [told, setTold] = useState<{ id: string; text: string }>();
  /** A plan that was stopped, by the person (then it can come back for a while) or by whoever planned it. */
  const [stopped, setStopped] = useState<{ row: PlanRow; by?: string; undo?: () => Promise<boolean> }>();
  useEffect(() => {
    if (!stopped?.undo) return;
    const timer = setTimeout(() => setStopped(undefined), UNDO_MS);
    return () => clearTimeout(timer);
  }, [stopped]);
  const now = Date.now(), when = (r: PlanRow) => whenInLine(r.start, now, timeOfDay);

  // The form, or a plan taken back, goes with the keyboard on it: the button that opened it, or the plan in its place, gets it.
  useLayoutEffect(() => {
    const to = back.current;
    if (to === undefined) return;
    if (to !== "propose") {
      const on = document.activeElement, undo = to === "undo" ? box.current?.querySelector<HTMLElement>(".coming-stopped button") : undefined;
      // The menu that stopped it went with its line, so whatever took over in between gives way to Undo.
      if (on && on !== document.body && !(undo && box.current?.contains(on))) { if (!box.current?.contains(on)) back.current = undefined; return; }
      const rows = [...box.current?.querySelectorAll<HTMLElement>("li") ?? []];
      const line = typeof to === "number" ? rows[Math.min(to, rows.length - 1)] : typeof to === "object" ? rows.find((l) => l.dataset.plan === to.plan) : undefined;
      const next = undo ?? (typeof to === "object" && to.menu ? line?.querySelector<HTMLElement>("[aria-haspopup=menu]") : undefined) ?? line?.querySelector<HTMLElement>("button");
      back.current = undefined;
      if (next) { next.focus(); return; }
    }
    if (draft) return;
    back.current = undefined;
    box.current?.querySelector<HTMLElement>(".propose-open button")?.focus();
  });

  // Who comes and goes in the person's own plans is said, politely; in others it only shows.
  const before = useRef<Map<string, PlanRow["others"]>>();
  useEffect(() => {
    const was = before.current, mine = coming.filter((r) => r.me);
    before.current = new Map(mine.map((r) => [r.key, r.others]));
    if (!was || !show) return;
    const words = mine.flatMap((r) => {
      const old = was.get(r.key);
      if (!old) return [];
      const { moved } = r;
      if (moved && old.some((o) => o.id === moved.by) && !r.others.some((o) => o.id === moved.by)) return [`${moved.name} ${movedWords(r, moved, now, timeOfDay)}.`];
      return [...r.others.filter((o) => !old.some((x) => x.id === o.id)).map((o) => `${o.name} is in for ${when(r)}.`),
        ...old.filter((o) => !r.others.some((x) => x.id === o.id)).map((o) => `${o.name} is not in for ${when(r)} any more.`)];
    });
    if (words.length) setSaid(words.slice(0, 2).join(" "));
  });
  // So is a day that whoever plans it leaves out, or puts back. One they stop is said in sight, also after a block of one's own.
  const { here } = together, followed = useRef(new Map<string, PlanRow>());
  useEffect(() => {
    if (!here || !show) return;
    const was = followed.current, mine = coming.filter((r) => r.series && r.series.my !== "none" && !r.first);
    followed.current = new Map(mine.flatMap((r) => (r.series ? [[r.series.id, r] as const] : [])));
    for (const [id, r] of was) if (!here.has(id) && r.series) { setStopped({ row: r, by: r.series.planner }); setSaid(`${r.series.planner} stopped the plan for ${timeOfDay(r.start)}, ${daysWords(r.series.days)}.`); }
    for (const r of mine.filter(hasSeries)) {
      const old = was.get(r.series.id)?.series?.skipped, more = old && r.series.skipped.filter((t) => !old.some((o) => o.date === t.date)).at(-1);
      if (more) setSaid(`${r.series.planner} skips ${whenInLine(more.start, now, timeOfDay)} for everyone.`);
    }
  });

  // And what whoever plans it changes, or who plans it from now on.
  const turns = useRef(new Map<string, number>());
  useEffect(() => {
    const was = turns.current, all = coming.filter(hasSeries);
    turns.current = new Map(all.map((r) => [r.series.id, r.series.turn]));
    const news = show ? all.find((r) => r.series.news && r.series.turn > (was.get(r.series.id) ?? r.series.turn)) : undefined;
    if (news) setSaid(newsText(news, timeOfDay).map((p) => p.text).join(""));
  });

  const opened = useRef(false);
  useEffect(() => { opened.current = false; }, [show]);
  const close = () => { back.current = "propose"; setDraft(undefined); };
  const send = async (start: number, d: Writing, repeat?: Repeat) => {
    if (full) { setDraft({ ...d, problem: FULL[full] }); return; }
    close(); begin();
    if (await together.propose({ start, minutes: d.minutes, words: d.words, ...(repeat ? { repeat } : {}) })) { setSaid(`Proposed for ${whenInLine(start, Date.now(), timeOfDay)}${repeat ? `, ${daysWords(repeat.days)}` : ""}. You are in.`); return; }
    if (written.current) setLost("Your plan was not shared. Try again.");
    else setDraft({ ...d, problem: "Your plan was not shared. Try again." });
  };
  const press = async (r: PlanRow, i: number) => {
    begin();
    if (r.start <= Date.now()) { together.look(); return; }
    const alone = r.me && !r.names.length, others = r.names.length === 1 ? `${r.names[0]} still is.` : "The others still are.";
    const inSchedule = r.me && free.of(r)?.is === "kept" ? " Your Schedule still keeps it free." : "";
    if (alone) back.current = i;
    if (await (r.me ? together.leave(r) : together.join(r))) setSaid(alone ? `Your plan for ${when(r)} is taken back.${inSchedule}` : r.me ? `You are not in for ${when(r)} any more. ${others}${inSchedule}` : "");
    else unsaved();
  };
  const unsaved = () => { back.current = undefined; setLost("That was not saved. Try again."); };
  const begin = () => { setLost(""); setStuck(undefined); setSaid(""); setStopped(undefined); setTold(undefined); };
  /** Says what came of something in the person's own Schedule. */
  const inSchedule = async (does: () => Promise<FreeDone | undefined>, words: string) => {
    begin();
    const came = await does();
    if (came?.ok) setSaid(words);
    else if (came?.problem) setStuck({ text: came.problem, ...(came.open === undefined ? {} : { open: came.open }) });
  };
  const takeOut = (e: FreeEvent) => inSchedule(() => free.takeOut(e), `${whenInLine(e.start, Date.now(), timeOfDay).replace(/^t/, "T")} is out of your Schedule.`);
  /** Says in sight why something for everyone was not done. Nothing is said of what was. */
  const refused = (r: PlanRow, c: Care): boolean => {
    if (c.did === "done") return false;
    // What was pressed may go with the plan.
    back.current = c.did === "theirs" && r.series ? { plan: r.series.id } : undefined;
    setLost(c.did === "theirs" ? `${c.name} has this plan now, so nothing was changed.`
      : c.did === "gone" ? "That plan has already stopped."
      : c.did === "offline" ? "Mini cannot reach the workspace right now, so nothing was changed. Try again later."
      : "That was not saved. Try again.");
    return true;
  };
  const tell = (r: PlanRow & { series: PlanSeries }, text: string) => { setTold({ id: r.series.id, text }); setSaid(text); };
  const say = async (r: PlanRow, what: Say, i: number) => {
    begin();
    // The last one out takes the line away, but not from whoever planned it.
    if (what === "out" && r.series?.alone && !r.first) back.current = i;
    if (!await together.say(r, what)) unsaved();
    else setSaid(what === "skip" ? `You are not in for ${when(r)}, and in every other time.` : what === "once" ? `You are in for ${when(r)} only.` : what === "out" ? "You are not in any more." : "You are in every time.");
  };
  const takeBack = async (r: PlanRow, i: number) => {
    begin(); back.current = i;
    if (!refused(r, await together.stop(r))) setSaid(`Your plan for ${when(r)} is taken back.`);
  };
  const stop = async (r: PlanRow) => {
    begin();
    const { undo, ...came } = await together.stop(r);
    if (refused(r, came) || !undo) return;
    back.current = "undo";
    setStopped({ row: r, undo }); setSaid("Stopped for everyone.");
  };
  const undoStop = async (r: PlanRow, undo: () => Promise<boolean>) => {
    setLost(""); setSaid("");
    if (!await undo()) { setLost("The plan could not be brought back. Try again."); return; }
    if (r.series) back.current = { plan: r.series.id };
    setStopped(undefined); setSaid("The plan is back for everyone.");
  };
  const skip = async (r: PlanRow, date: string, day: string, out: boolean) => {
    begin();
    if (out && r.start <= Date.now()) { setLost("That time has begun, so it was not skipped."); together.look(); return; }
    if (!out && r.series) back.current = { plan: r.series.id };
    if (!refused(r, await together.skip(r, date, out))) setSaid(out ? `Skipped for everyone: ${day}.` : `${day.replace(/^t/, "T")} is back for everyone.`);
  };
  const take = async (r: PlanRow & { series: PlanSeries }) => {
    begin();
    if (!refused(r, await together.take(r))) tell(r, "You have this plan now. You can change it, skip a day or stop it.");
  };
  const ok = async (r: PlanRow & { series: PlanSeries }, i: number) => {
    begin();
    back.current = r.series.people.length || r.first ? { plan: r.series.id } : i;
    if (!await together.ok(r)) unsaved();
  };
  const formFrom = (d: Writing) => ({ time: d.time, days: daysOf(d) ?? [], minutes: d.minutes, words: d.words });
  const saving = useRef(false);
  const endEdit = (id: string) => { back.current = { plan: id, menu: true }; setEditing(undefined); };
  const change = async (r: PlanRow & { series: PlanSeries }, d: Writing) => {
    if (saving.current) return;
    saving.current = true;
    begin();
    const to = r.series.people.find((p) => p.id === d.to), came = await together.change(r, editing?.turn ?? r.series.turn, formFrom(d), to);
    saving.current = false;
    const problem = came.did === "changed" ? "This plan was changed after you opened it. Look at its line again, then save if you still want to." : came.did === "offline" ? "Mini cannot reach the workspace right now, so nothing was changed. Try again later." : came.did === "failed" ? "That was not saved. Try again." : undefined;
    // What was written is kept, and the next press is made on the plan as it is now.
    if (problem) { setEditing((e) => e && { id: e.id, ...(came.did === "changed" || e.turn === undefined ? {} : { turn: e.turn }), draft: { ...d, problem } }); return; }
    endEdit(r.series.id);
    if (!refused(r, came) && to) tell(r, `${to.name} has this plan now.`);
    else if (came.did === "done") setSaid("Your plan is saved.");
  };
  /** The same for a plan for one time. It is another line from then on, and the keyboard goes there. */
  const move = async (r: PlanRow, start: number, d: Writing) => {
    if (saving.current) return;
    saving.current = true;
    begin();
    const to = { start, minutes: d.minutes, words: cleanWords(d.words) }, came = await together.move(r, to);
    saving.current = false;
    if (came === "failed") { setEditing((e) => e && { ...e, draft: { ...d, problem: "That was not saved. Try again." } }); return; }
    if (came === "done") { endEdit(planKey(r.tag, to)); setSaid("Your plan is saved."); }
    else { endEdit(planId(r)); setLost(came === "begun" ? BEGUN : NOT_IN); }
  };
  const goAlong = async (r: PlanRow) => {
    begin();
    const to = coming.find((x) => x.key === r.moved?.key);
    if (!r.moved || r.moved.start <= Date.now()) { together.look(); return; }
    back.current = { plan: r.moved.key };
    if (await together.join(to ?? { ...r, ...r.moved })) setSaid(`You are in for ${whenInLine(r.moved.start, Date.now(), timeOfDay)}.`);
    else unsaved();
  };
  // Somebody else has it, or it has stopped, while the form was open: the form cannot do anything any more, and says so by going.
  const lostEdit = editing && !edited && (together.here || (editing.once && editing.once.start <= now)) && show && !saving.current ? editing : undefined;
  useEffect(() => {
    if (!lostEdit) return;
    const now = coming.filter(hasSeries).find((r) => r.series.id === lostEdit.id);
    endEdit(lostEdit.id);
    if (lostEdit.once) { setLost(lostEdit.once.start <= Date.now() ? BEGUN : NOT_IN); return; }
    setLost(now ? `${now.series.planner} has this plan now, so nothing was changed.` : "The plan you were changing has stopped.");
  }, [lostEdit]);

  // A plan proposed or taken back goes to its place, and the form and the button that opens it take each other's.
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, shown.map((r) => r.series?.id ?? r.key));
  useMakesRoom(box, draft ? "form" : "button", ":scope > .note-box, :scope > .propose-open");
  if (!show) return null;
  return <div ref={box} class="coming">
    <p class="sr-only" role="status">{said}</p>
    {coming.length > 0 && <>
      <h2 id={`${id}-h`}>Coming up</h2>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      <ul ref={list} role="list" aria-labelledby={`${id}-h`}>
        {shown.map((r, i) => <li key={r.series?.id ?? r.key} data-flip-key={r.series?.id ?? r.key} data-plan={planId(r)} title={r.names.length > 2 ? r.names.join(", ") : undefined}>
          <span class="in-focus-line coming-line">
            <span><span class="in-focus-who">{whenWords(r.start, now, timeInLine)}{r.series && `, ${daysWords(r.series.days)}`}</span>, <span class="in-focus-until">{r.minutes} min</span></span>
            {r.words && <bdi class="coming-words">{r.words}</bdi>}
            <span><WhoIsIn row={r} offline={offline} place={place} /></span>
            <WhoIsAway row={r} away={awayFrom(r, away(r.start))} {...(mayWrite && r.first && r.series && !r.series.full ? { onSkip: () => void skip(r, r.series?.date ?? "", dayInLine(r.start, Date.now()), true) } : {})} />
            {r.moved && r.me && <span class="coming-news"><bdi>{r.moved.name}</bdi> {movedWords(r, r.moved, now, timeInLine)}.{mayWrite && <> <LinkButton size="inline" label={`Change mine too, and be in for ${whenInLine(r.moved.start, now, timeOfDay)}, ${r.moved.minutes} minutes`} onClick={() => void goAlong(r)}>Change mine too</LinkButton></>}</span>}
            {hasSeries(r) && <RepeatNotes row={r} told={told?.id === r.series.id ? told.text : undefined} mayWrite={mayWrite} onOk={() => void ok(r, i)} onPutBack={(date, day) => void skip(r, date, day, false)} />}
            <KeepFreeLine row={r} free={free} onKeep={() => void inSchedule(() => free.keep(r), `Kept free in your Schedule: ${when(r)}.`)} onMove={(from) => void inSchedule(() => free.move(r, from), `Your Schedule has it for ${when(r)} now.`)} onTakeOut={(e) => void takeOut(e)} />
          </span>
          {/* One button all along, so the keyboard stays on it when somebody else comes or goes. */}
          {mayWrite && (editing && edited?.key === r.key
            ? <ProposeForm draft={editing.draft} opened={opened.current} change={{ row: r, look: (d) => (hasSeries(r) ? together.changing(r, formFrom(d)) : movedTo(r, d, Date.now())) }} lengths={planLengths([...lengths, r.minutes, editing.draft.minutes])} coming={coming} place={place}
              onChange={(patch) => setEditing((e) => { if (!e) return e; const { problem: _said, ...rest } = e.draft; return { ...e, draft: { ...rest, ...patch } }; })} onSend={(start, d) => void (hasSeries(r) ? change(r, d) : move(r, start, d))} onClose={() => endEdit(planId(r))} />
            : hasSeries(r)
            ? <RepeatActs row={r} when={when(r)} describedBy={`${id}-d`} onSay={(what) => void say(r, what, i)} onTakeBack={() => void takeBack(r, i)} onSkip={() => void skip(r, r.series.date, dayInLine(r.start, Date.now()), true)} onChange={() => { opened.current = true; begin(); setEditing({ id: r.series.id, turn: r.series.turn, draft: formOf(r) }); }} onTake={() => void take(r)} onStop={() => void stop(r)} />
            : <span class="in-focus-acts">
              {r.me && r.first && !r.moved && <LinkButton tone="muted" label={`Change your plan for ${when(r)}`} onClick={() => { opened.current = true; begin(); setEditing({ id: r.key, once: r, draft: formOf(r) }); }}>Change</LinkButton>}
              {r.me && !r.names.length
              ? <Chip size="sm" label={`Take back your plan for ${when(r)}`} title="Nobody else is in, so the plan goes" onClick={() => void press(r, i)}>Take it back</Chip>
              : <Chip size="sm" {...(r.me ? { tone: "ok" } : {})} pressed={r.me} label={`I’m in for ${when(r)}, ${r.minutes} minutes, with ${peopleWords({ me: false, names: r.names })}`} title={r.me ? "You are in. Press to take it back" : "Say that you are in"} describedBy={r.me ? undefined : `${id}-d`} onClick={() => void press(r, i)}>I’m in</Chip>}
            </span>)}
        </li>)}
      </ul>
      {coming.length > FEW && <LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${coming.length - FEW} more`}</LinkButton>}
      {mayWrite && shown.some((r) => !r.me) && <p id={`${id}-d`} class="note-line coming-who">Being in shows everyone in <bdi>{place}</bdi> your name on that plan, and nothing about your timer.{shown.some((r) => r.series?.my === "none") && " On a plan that repeats, it is for every time."}</p>}
    </>}
    {stopped && <p class="note-line coming-stopped">{stopped.by === undefined ? "Stopped for everyone: " : <><bdi>{stopped.by}</bdi> stopped </>}{stopped.row.words && <>“<bdi>{stopped.row.words}</bdi>”, </>}{timeInLine(stopped.row.start)}, {daysWords(stopped.row.series?.days ?? [])}. {stopped.undo
      ? <LinkButton size="inline" label="Undo, and bring the plan back for everyone" onClick={() => { if (stopped.undo) void undoStop(stopped.row, stopped.undo); }}>Undo</LinkButton>
      : <LinkButton size="inline" tone="muted" label="Clear this message" onClick={() => { back.current = "propose"; setStopped(undefined); }}>Clear</LinkButton>}</p>}
    <StillFree free={free} onTakeOut={(e) => { back.current = 0; void takeOut(e); }} onLeave={(e) => { begin(); back.current = 0; free.forget(e); }} />
    {lost && <p role="alert" class="in-focus-note">{lost}</p>}
    {stuck && <p role="alert" class="in-focus-note">{stuck.text}{stuck.open !== undefined && <> <LinkButton size="inline" onClick={() => { if (stuck.open !== undefined) free.open(stuck.open); }}>Open Schedule</LinkButton></>}</p>}
    {mayWrite && (draft
      ? <ProposeForm draft={draft} opened={opened.current} lengths={planLengths([...lengths, draft.minutes])} coming={coming} place={place} onChange={(patch) => setDraft((d) => { if (!d) return d; const { problem: _said, ...rest } = d; return { ...rest, ...patch }; })} onSend={(start, d, repeat) => void send(start, d, repeat)} onClose={close} />
      : full ? <p class="note-line coming-who">{FULL[full]}</p>
      : <p class="propose-open"><LinkButton tone="muted" icon="clock" onClick={() => { opened.current = true; begin(); setDraft(newDraft(Date.now(), usual)); }}>Propose a time to focus together</LinkButton></p>)}
  </div>;
}
