// Reminders: every reminder and timer Mini keeps, soonest first, with a field that takes a plain sentence. A row counts down in its
// last hour. Taking one off or putting it off can be undone; changing one keeps its id, so its timer moves with it.
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Button, Empty, Field, Icon, IconButton, MenuItem, PageHead, Popover, Select } from "@mini/kit";
import { formatRemaining } from "@mini/sdk/activities";
import { dayKept, readDays, repeatSaid, wallAt } from "@mini/types/reminderDays";
import { api, explain } from "../../api/client";
import { daySaid, timeSaid } from "../../frame/palette/quickAdd";
import { openAbout } from "../../state/reminderOpen";
import { eventTaps, toast } from "../../state/store";
import { dateOrder } from "../../state/quickAdd";
import { dateValue, parsePick, timeValue } from "../../state/snoozePick";
import { REMINDERS_APP, REMINDER_LIST, REMINDER_REMOVE, REMINDER_RESTORE, REMINDER_SET, remindersChanged, timerName } from "../../state/reminderTimersModel";
import { useApps } from "../common/data";
import { plural } from "../common/format";
import { useLoad, useNow, useRowMotion } from "../common/hooks";
import { SaidWhenSettled } from "../common/said";
import { STOPS_FROM, useRowStops } from "../common/rowStops";
import type { PageProps } from "../common/shell";
import { Body, ErrorState, Loading, Page } from "../common/ui";
import { EVERY, EXAMPLES, canSkip, counting, findIn, groupOf, grouped, previewOf, putOffTimes, readLater, readReminders, readTyped, setInput, type LaterTimes, type Reminder } from "./logic";
import { ShownEarlier } from "./Shown";
import { StopwatchCard, TimerStarts } from "./Timers";
import "./reminders.css";

const call = async (action: string, input: Record<string, unknown>): Promise<unknown> => {
  const r = await api.invoke({ action, input });
  if (r.status !== "ok") throw new Error(r.status === "pending" ? "It waits for your answer in Requests." : "Mini could not do that. Try again.");
  return r.output;
};
const failed = (e: unknown) => toast(explain(e), { icon: "warn" });

export function RemindersPage(props: PageProps) {
  const apps = useApps();
  const app = apps.data?.find((a) => a.id === REMINDERS_APP);
  if (app?.enabled) return <RemindersList at={typeof props.params?.sub === "string" ? props.params.sub : ""} asked={props.params?.at}
    onTimes={() => props.navigate("library", { appId: REMINDERS_APP, section: "settings", row: "reminderEvening", at: Date.now() })} />;
  return <Page><Body max={720}>
    <PageHead icon="bell" title="Reminders" />
    {!apps.data ? <Loading rows={3} />
      : <Empty icon="bell" title="Reminders need Platform tools" sub={app ? "It is turned off. Turn it on in the Library, and your reminders come back." : "Add it from the Library, then set reminders here or in search."}
          action={<Button kind="primary" onClick={() => props.navigate("library", { appId: REMINDERS_APP })}>Open in the Library</Button>} />}
  </Body></Page>;
}

/** `at`: the reminder this page was opened at, from the launcher; `asked`: when, so the same one can be asked for again. */
function RemindersList({ at = "", asked, onTimes }: { at?: string; asked?: unknown; onTimes: () => void }) {
  const list = useLoad(() => call(REMINDER_LIST, {}).then((out) => ({ all: readReminders(out), later: readLater(out) })), [], { cacheKey: "reminders2" });
  const all = list.data?.all ?? [];
  const ticking = all.some((r) => counting(r, Date.now()));
  // Only what draws the page again: the clock itself is read each time, so a reminder that just came near starts on the right second.
  useNow(ticking ? 1_000 : 30_000);
  const now = Date.now();

  // One set, taken off or shown anywhere in Mini changes the list; two can land together.
  const soon = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    const tap = (ev: Parameters<typeof remindersChanged>[0]) => { if (remindersChanged(ev)) { clearTimeout(soon.current); soon.current = setTimeout(() => void list.reload(), 150); } };
    eventTaps.add(tap);
    return () => { eventTaps.delete(tap); clearTimeout(soon.current); };
  }, [list.reload]);

  const [typed, setTyped] = useState("");
  const [find, setFind] = useState("");
  const finder = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const order = useMemo(() => dateOrder(), []);
  const field = useRef<HTMLInputElement>(null);
  const read = readTyped(typed, now, order);
  const add = async () => {
    // Read again at the press, so a timer starts now.
    const made = readTyped(typed, Date.now(), order);
    if (!made || made.ask || busy) { field.current?.focus(); return; }
    setBusy(true);
    try { await call(REMINDER_SET, made.input); setTyped(""); setFind(""); await list.reload(); } catch (e) { failed(e); } finally { setBusy(false); field.current?.focus(); }
  };

  const [editing, setEditing] = useState<string | null>(null);
  /** Says what was done to `r`, with Undo where Mini knows how it was set. */
  const said = (text: string, icon: "check" | "clock", r: Reminder, out?: unknown) => {
    // The app's own way back is the whole record: also a time it was moved from, and a skip.
    const kept = (out as { undo?: { action?: unknown; input?: Record<string, unknown> } | null } | null | undefined)?.undo;
    if (kept?.action === REMINDER_RESTORE && kept.input) {
      const input = kept.input;
      toast(text, { icon, action: "Undo", undo: true, private: true, onAction: () => void call(REMINDER_RESTORE, input).then(() => list.reload(), failed) });
      return;
    }
    const back = setInput(r);
    if (!back) { toast(text, { icon }); return; }
    toast(text, { icon, action: "Undo", undo: true, private: true, onAction: () => {
      if ((!r.repeat || r.repeats) && r.at !== null && r.at <= Date.now()) toast("Its time has passed.", { icon: "info" });
      else void call(REMINDER_SET, back).then(() => list.reload(), failed);
    } });
  };
  const take = async (r: Reminder) => {
    try { const out = await call(REMINDER_REMOVE, { id: r.id }); void list.reload(); said("Reminder taken off", "check", r, out); } catch (e) { failed(e); }
  };
  const putOff = async (r: Reminder, at: number) => {
    const next = setInput({ ...r, at });
    if (!next) return;
    try { const out = await call(REMINDER_SET, next); void list.reload(); said(`Put off until ${nextSaid(at, Date.now())}`, "clock", r, out); } catch (e) { failed(e); }
  };

  /** Leaves out only the next time of one that repeats, or takes that back. How it repeats stays. */
  const skip = async (r: Reminder) => {
    const next = setInput({ ...r, skipped: !r.skipped });
    if (!next) return;
    try {
      const out = await call(REMINDER_SET, next), to = (out as { nextAt?: unknown } | null)?.nextAt;
      void list.reload();
      said(`${r.skipped ? "Not skipped" : "Skipped once"}${typeof to === "number" ? `. Next: ${nextSaid(to, Date.now())}` : ""}`, r.skipped ? "check" : "clock", r, out);
    } catch (e) { failed(e); }
  };

  // A list that got short again while it is looked through keeps the field until it is cleared.
  const long = all.length > STOPS_FROM || !!find, shown = findIn(all, find, editing);
  const clear = () => { setFind(""); finder.current?.querySelector("input")?.focus(); };
  const groups = grouped(shown, now);
  const rows = useRef<HTMLDivElement>(null);
  useRowStops(() => rows.current, ".rem-row", shown.length > STOPS_FROM);
  useRowMotion(rows, groups.flatMap((g) => g.rows.map((r) => r.id)));
  const found = !!at && shown.some((r) => r.id === at);
  /** Which asking has had its row: one that comes back as a search is cleared does not take the keyboard again. */
  const went = useRef("");
  // Asked for by name from the launcher: it shows, whatever was being looked for here.
  useEffect(() => { if (at) setFind(""); }, [at, asked]);
  useEffect(() => {
    const asking = `${at} ${String(asked)}`;
    const row = found && went.current !== asking ? rows.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(at)}"]`) : null;
    if (!row) return;
    went.current = asking;
    row.scrollIntoView?.({ block: "nearest" });
    row.focus({ preventScroll: true });
  }, [found, at, asked]);
  const readsAs = read ? previewOf(read) : typed.trim() ? "Say what it is and when." : "Write it as you would say it, with a time.";

  return (
    <Page>
      <Body max={720}>
        <PageHead icon="bell" title="Reminders" sub="Mini shows each one at its time, while it is open." />
        <form class="rem-add" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <div class="rem-field">
            <input ref={field} class="inp" type="text" aria-label="New reminder" aria-describedby="rem-said" placeholder="Call mum at 5pm" autocomplete="off" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} />
            <Button kind="primary" type="submit" disabled={!read || read.ask || busy}>Add</Button>
          </div>
          <div id="rem-said" class="rem-said muted">{readsAs}</div>
          {/* Heard once the typing stops, not again for each letter. */}
          <SaidWhenSettled text={typed.trim() ? readsAs : ""} />
        </form>
        <TimerStarts />
        <StopwatchCard />

        {list.error && !list.data ? <ErrorState error={list.error} cause={list.cause} onRetry={list.reload} title="Mini cannot load your reminders" safe="Nothing was changed. They still come at their time." />
          : !list.data ? <Loading rows={3} />
          : all.length === 0 ? <Empty icon="bell" title="No reminders" sub="Try one of these, then change the words."
              action={<div class="rem-examples">{EXAMPLES.map((x) => <Button key={x} size="sm" onClick={() => { setTyped(x); field.current?.focus(); }}>{x}</Button>)}</div>} />
          : <div ref={rows} class="rem-groups">
              {long && <div ref={finder} class="rem-find">
                {/* biome-ignore lint/a11y/noStaticElementInteractions: Escape in the field inside clears it, as in Settings search; the box itself is not a control */}
                <div onKeyDown={(e) => { if (e.key === "Escape" && find) { e.preventDefault(); e.stopPropagation(); setFind(""); } }}>
                  <Field ariaLabel="Find a reminder" placeholder="Find a reminder" icon="search" type="search" value={find} onInput={setFind} />
                </div>
                <span class="sr-only" role="status">{find.trim() ? (shown.length ? `${plural(shown.length, "reminder")} shown` : "No reminders match") : ""}</span>
              </div>}
              {!shown.length && <Empty icon="search" title="No reminders match" sub="Try fewer or other words." action={<Button onClick={clear}>Show all reminders</Button>} />}
              {groups.map((g) => (
                <section key={g.name} aria-label={g.name}>
                  <h2 class="cap">{g.name}</h2>
                  <ul class="rem-list">
                    {g.rows.map((r) => (
                      <li key={r.id} data-row={r.id} class="rem-row" tabIndex={r.id === at ? -1 : undefined} data-here={r.id === at ? "" : undefined} data-editing={editing === r.id ? "" : undefined}>
                        {editing === r.id
                          ? <EditRow r={r} onDone={(changed) => { setEditing(null); if (changed) void list.reload(); }} />
                          : <Row r={r} now={now} later={list.data?.later} onEdit={() => setEditing(r.id)} onTake={() => void take(r)} onPutOff={(to) => void putOff(r, to)} onSkip={() => void skip(r)} />}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              <p class="muted rem-count">{find.trim() ? `${shown.length} of ${plural(all.length, "reminder")}` : plural(all.length, "reminder")}. One-time reminders also count down in the top bar in their last hour.</p>
              {/* What putting one off means: two settings of the app that keeps them, in the Library. */}
              <div><Button kind="ghost" size="sm" onClick={onTimes}>Evening and morning times</Button></div>
            </div>}
        {list.data && !find.trim() && <ShownEarlier now={now} />}
      </Body>
    </Page>
  );
}

/** When a repeating one comes next: "2:30 PM", "tomorrow, 9:00 AM" or the day. */
const nextSaid = (at: number, now: number): string => {
  const g = groupOf({ id: "", text: "", repeat: null, at }, now);
  return `${g === "Tomorrow" ? "tomorrow, " : g === "Later" ? `${daySaid(at, now)}, ` : ""}${timeSaid(at)}`;
};

/** "Put off" on a row: a few later times, each with its clock time beside it. */
function PutOff({ r, now, later, name, onPick }: { r: Reminder; now: number; later?: LaterTimes; name: string; onPick: (at: number) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const times = putOffTimes(r, now, later), width = 240;
  if (!times.length) return null;
  return <>
    <IconButton icon="clock" label={`Put off ${name}`} title="Put off" haspopup="menu" expanded={!!at}
      onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: Math.max(8, b.right - width), y: b.bottom + 4 }); }} />
    {at && <Popover x={at.x} y={at.y} width={width} label={`Put off ${name}`} onClose={() => setAt(null)}>
      {times.map((t) => <MenuItem key={t.id} sub={timeSaid(t.at)} onClick={() => { setAt(null); onPick(t.at); }}>{t.label}</MenuItem>)}
    </Popover>}
  </>;
}

/** "More" on a row that repeats: leave out its next time, said beside it, or bring that one back. */
function More({ r, now, name, onSkip }: { r: Reminder; now: number; name: string; onSkip: () => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const width = 260;
  if (!canSkip(r) || r.at === null) return null;
  return <>
    <IconButton icon="more" label={`More for ${name}`} title="More" haspopup="menu" expanded={!!at}
      onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: Math.max(8, b.right - width), y: b.bottom + 4 }); }} />
    {at && <Popover x={at.x} y={at.y} width={width} label={`More for ${name}`} onClose={() => setAt(null)}>
      {r.skipped ? <MenuItem icon="undo" onClick={() => { setAt(null); onSkip(); }}>Bring back the skipped one</MenuItem>
        : <MenuItem icon="clock" sub={nextSaid(r.at, now)} onClick={() => { setAt(null); onSkip(); }}>Skip the next one</MenuItem>}
    </Popover>}
  </>;
}

function Row({ r, now, later, onEdit, onTake, onPutOff, onSkip }: { r: Reminder; now: number; later?: LaterTimes; onEdit: () => void; onTake: () => void; onPutOff: (at: number) => void; onSkip: () => void }) {
  const live = counting(r, now), name = timerName(r.text);
  // Daily in the host's words or the reminder's own, with the day it comes next. A yearly one says its day already.
  const said = r.repeat && r.at ? repeatSaid({ ...r, daily: r.daily ?? /^Daily at (\d\S*)/.exec(r.repeat)?.[1] }, r.movedFrom ?? r.at, timeSaid) : null;
  const when = r.leftMs !== undefined ? `Paused, ${formatRemaining(r.leftMs)} left` : said && r.movedFrom && r.at ? `${said}, next ${nextSaid(r.at, now)}` : said && r.at ? `${said}${r.repeats !== "year" ? `, next ${daySaid(r.at, now).split(",")[0].replace(/^T(?=oday|omorrow)/, "t")}` : ""}` : r.repeat ? [r.repeat, r.at ? `next ${nextSaid(r.at, now)}` : ""].filter(Boolean).join(", ")
    : r.at === null || r.at <= now ? "Any moment now" : groupOf(r, now) === "Later" ? `${daySaid(r.at, now)}, ${timeSaid(r.at)}` : timeSaid(r.at);
  return <>
    <span class="rem-icon" data-live={live ? "" : undefined}><Icon name={r.repeat ? "refresh" : live ? "clock" : "bell"} size={15} /></span>
    <span class="rem-text"><span class="rem-name">{name}</span><span class="muted rem-when">{when}</span></span>
    <span class="rem-acts">
      {r.about && <IconButton icon="right" label={`Open what ${name} is about`} title="Open it" onClick={() => openAbout(r.about!)} />}
      <PutOff r={r} now={now} later={later} name={name} onPick={onPutOff} />
      <More r={r} now={now} name={name} onSkip={onSkip} />
      {setInput(r) && <IconButton icon="edit" label={`Change ${name}`} title="Change" onClick={onEdit} />}
      <IconButton icon="trash" label={`Take off ${name}`} title="Take off" onClick={onTake} />
    </span>
    {live && r.at !== null && <span class="rem-left num" aria-label={`${Math.max(1, Math.ceil((r.at - now) / 60_000))} minutes left`}>{formatRemaining(r.at - now)}</span>}
  </>;
}

/** Monday first, so a weekend stays together. */
const DAY_ORDER: readonly number[] = [1, 2, 3, 4, 5, 6, 0];
/** 2023-01-01 was a Sunday. */
const dayName = (d: number, style: "long" | "narrow"): string => new Date(2023, 0, 1 + d).toLocaleDateString(undefined, { weekday: style });

/** How often one for a moment comes. The first two are kept as the reminders on days of the week are. */
type Again = "once" | "day" | "week" | "month" | "year";
const AGAIN: { value: Again; label: string }[] = [{ value: "once", label: "Once" }, { value: "day", label: "Every day" }, { value: "week", label: "Every week" }, { value: "month", label: "Every month" }, { value: "year", label: "Every year" }];

function EditRow({ r, onDone }: { r: Reminder; onDone: (changed: boolean) => void }) {
  const [text, setText] = useState(r.text);
  const [day, setDay] = useState(dateValue(r.at ?? Date.now()));
  const [time, setTime] = useState(timeValue(r.at ?? Date.now()));
  const [, count = "1", unit = "h"] = EVERY.exec(r.every ?? "") ?? [];
  const [many, setMany] = useState(count);
  const [of, setOf] = useState(unit);
  const [daily, setDaily] = useState(r.daily ?? "");
  const [days, setDays] = useState<readonly number[]>(r.days ?? DAY_ORDER);
  const [again, setAgain] = useState<Again>(r.repeats ?? "once");
  const [wrong, setWrong] = useState(""), [where, setWhere] = useState<"what" | "many" | "time" | "day" | "days">();
  const first = useRef<HTMLInputElement>(null), why = useId();
  /** What is wrong, said with the field that has it, and the keyboard goes there. */
  const stop = (at: NonNullable<typeof where>, said: string) => { setWrong(said); setWhere(at); first.current?.form?.querySelector<HTMLElement>(`[data-edit="${at}"]`)?.focus(); };
  const bad = (at: typeof where) => ({ "data-edit": at, ...(wrong && where === at ? { "aria-invalid": true, "aria-describedby": why } : {}) });
  useEffect(() => { first.current?.select(); first.current?.focus(); first.current?.form?.scrollIntoView?.({ block: "nearest" }); }, []);
  const put = async (next: Reminder) => {
    try { await call(REMINDER_SET, setInput(next)!); onDone(true); } catch (e) { setWhere(undefined); setWrong(explain(e)); }
  };
  const save = async () => {
    if (r.every || r.daily) {
      if (!text.trim()) { stop("what", "Say what it is."); return; }
      if (r.every && !EVERY.test(`${many}${of}`)) { stop("many", "Say how often as a whole number."); return; }
      if (r.daily && !daily) { stop("time", "Choose a time."); return; }
      if (r.daily && !days.length) { stop("days", "Choose at least one day."); return; }
      // With the same times, one that is skipped stays skipped; other times start afresh.
      const same = r.every ? `${many}${of}` === r.every : daily === r.daily && String(readDays([...days])) === String(r.days);
      await put({ ...r, text: text.trim(), skipped: same && r.skipped, ...(r.every ? { every: `${many}${of}` } : { daily, days: readDays([...days]) }) });
      return;
    }
    // Left alone, the moment stays the very second it was, which a clock with minutes does not show.
    const same = r.at !== null && day === dateValue(r.at) && time === timeValue(r.at);
    const at = same ? r.at : parsePick(day, time);
    if (!text.trim()) { setWrong("Say what it is."); return; }
    if (at === null) { stop(again === "day" || day ? "time" : "day", again === "day" ? "Choose a time." : "Choose a day and a time."); return; }
    if (again === "day" || again === "week") {
      await put({ id: r.id, text: text.trim(), about: r.about, repeat: "Daily", at: null, daily: time, ...(again === "week" ? { days: [new Date(at).getDay()] } : {}) });
      return;
    }
    if (at <= Date.now()) { stop("time", "That time has already passed. Pick a later one."); return; }
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    await put({ id: r.id, text: text.trim(), about: r.about, at, repeat: again === "once" ? null : again, ...(again === "once" ? {} : { repeats: again, day: dayKept(wallAt(at, zone), r.day) }) });
  };
  return (
    <form class="rem-edit" onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onDone(false); } }}>
      <input ref={first} {...bad("what")} class="inp" type="text" aria-label="What" maxLength={300} value={text} onInput={(e) => setText(e.currentTarget.value)} />
      <div class="rem-edit-when">
        {r.every ? <>
          <span class="muted">Every</span>
          <input {...bad("many")} class="inp rem-many" type="number" min={1} max={9999} aria-label="How many" value={many} onInput={(e) => setMany(e.currentTarget.value)} />
          <Select width={120} ariaLabel="Unit" value={of} onChange={setOf} options={[{ value: "m", label: "minutes" }, { value: "h", label: "hours" }, { value: "d", label: "days" }]} />
        </> : r.daily ? <>
          <div class="rem-days" role="group" aria-label="On these days" aria-describedby={wrong && where === "days" ? why : undefined}>
            {DAY_ORDER.map((d, i) => <button key={d} data-edit={i ? undefined : "days"} type="button" aria-pressed={days.includes(d)} aria-label={dayName(d, "long")} title={dayName(d, "long")} onClick={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])}>{dayName(d, "narrow")}</button>)}
          </div>
          <span class="muted">at</span>
          <input {...bad("time")} class="inp" type="time" aria-label="Time" value={daily} onInput={(e) => setDaily(e.currentTarget.value)} />
        </> : <>
          {again !== "day" && <input {...bad("day")} class="inp" type="date" aria-label="Day" value={day} onInput={(e) => setDay(e.currentTarget.value)} />}
          <input {...bad("time")} class="inp" type="time" aria-label="Time" value={time} onInput={(e) => setTime(e.currentTarget.value)} />
          <Select width={136} ariaLabel="Repeats" value={again} onChange={setAgain} options={AGAIN} />
        </>}
        <span class="rem-edit-acts"><Button size="sm" onClick={() => onDone(false)}>Cancel</Button><Button size="sm" kind="primary" type="submit">Save</Button></span>
      </div>
      {wrong && <div class="rem-wrong" id={why} role="alert">{wrong}</div>}
    </form>
  );
}
