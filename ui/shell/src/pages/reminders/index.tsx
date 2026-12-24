// Reminders: every reminder and timer Mini keeps, soonest first, with a field that takes a plain sentence. A row counts down in its
// last hour. Taking one off can be undone; changing one keeps its id, so its timer moves with it.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Empty, Icon, IconButton, PageHead, Select, wgAgo } from "@mini/kit";
import { formatRemaining } from "@mini/sdk/activities";
import { dayKept, readDays, repeatSaid, wallAt } from "@mini/types/reminderDays";
import { api, explain } from "../../api/client";
import { daySaid, timeSaid } from "../../frame/palette/quickAdd";
import { openAbout } from "../../state/reminderOpen";
import { eventTaps, toast } from "../../state/store";
import { dateOrder } from "../../state/quickAdd";
import { dateValue, parsePick, timeValue } from "../../state/snoozePick";
import { REMINDERS_APP, REMINDER_DONE, REMINDER_LIST, REMINDER_RESTORE, REMINDER_REMOVE, REMINDER_SET, remindersChanged, timerName } from "../../state/reminderTimersModel";
import { useApps } from "../common/data";
import { plural } from "../common/format";
import { useLoad, useNow, useRowMotion } from "../common/hooks";
import { STOPS_FROM, useRowStops } from "../common/rowStops";
import type { PageProps } from "../common/shell";
import { Body, ErrorState, Loading, Page } from "../common/ui";
import { EVERY, EXAMPLES, counting, groupOf, grouped, previewOf, readCame, readReminders, readTyped, setInput, type Reminder } from "./logic";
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
  const list = useLoad(() => call(REMINDER_LIST, {}).then((out) => ({ all: readReminders(out), came: readCame(out) })), [], { cacheKey: "reminders2" });
  const all = list.data?.all ?? [], came = list.data?.came ?? [];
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
  const [busy, setBusy] = useState(false);
  const order = useMemo(() => dateOrder(), []);
  const field = useRef<HTMLInputElement>(null);
  const read = readTyped(typed, now, order);
  const add = async () => {
    // Read again at the press, so a timer starts now.
    const made = readTyped(typed, Date.now(), order);
    if (!made || made.ask || busy) { field.current?.focus(); return; }
    setBusy(true);
    try { await call(REMINDER_SET, made.input); setTyped(""); await list.reload(); } catch (e) { failed(e); } finally { setBusy(false); field.current?.focus(); }
  };

  const [editing, setEditing] = useState<string | null>(null);
  const take = async (r: Reminder) => {
    try {
      const out = await call(REMINDER_REMOVE, { id: r.id });
      void list.reload();
      const kept = undone(out), back = setInput(r);
      if (kept) { toast("Reminder taken off", { icon: "check", action: "Undo", undo: true, private: true, onAction: kept }); return; }
      if (!back) { toast("Reminder taken off", { icon: "check" }); return; }
      toast("Reminder taken off", { icon: "check", action: "Undo", undo: true, private: true, onAction: () => {
        if (!r.repeat && r.at !== null && r.at <= Date.now()) toast("Its time has passed.", { icon: "info" });
        else void call(REMINDER_SET, back).then(() => list.reload(), failed);
      } });
    } catch (e) { failed(e); }
  };

  /** What an action answered to take it back, run as it is. */
  const undone = (out: unknown): (() => void) | null => {
    const back = (out as { undo?: { action?: unknown; input?: Record<string, unknown> } | null } | null)?.undo;
    return back?.action === REMINDER_RESTORE && back.input ? () => void call(REMINDER_RESTORE, back.input ?? {}).then(() => list.reload(), failed) : null;
  };
  const finish = async (r: Reminder) => {
    try {
      const back = undone(await call(REMINDER_DONE, { id: r.id }));
      void list.reload();
      toast("Marked as done", { icon: "check", private: true, ...(back ? { action: "Undo", undo: true, onAction: back } : {}) });
    } catch (e) { failed(e); }
  };

  const groups = grouped(all, now);
  const rows = useRef<HTMLDivElement>(null);
  useRowStops(() => rows.current, ".rem-row", all.length > STOPS_FROM);
  useRowMotion(rows, groups.flatMap((g) => g.rows.map((r) => r.id)));
  const found = !!at && all.some((r) => r.id === at);
  useEffect(() => {
    const row = found ? rows.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(at)}"]`) : null;
    row?.scrollIntoView?.({ block: "nearest" });
    row?.focus({ preventScroll: true });
  }, [found, at, asked]);

  return (
    <Page>
      <Body max={720}>
        <PageHead icon="bell" title="Reminders" sub="Mini shows each one at its time, while it is open." />
        <form class="rem-add" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <div class="rem-field">
            <input ref={field} class="inp" type="text" aria-label="New reminder" aria-describedby="rem-said" placeholder="Call mum at 5pm" autocomplete="off" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} />
            <Button kind="primary" type="submit" disabled={!read || read.ask || busy}>Add</Button>
          </div>
          <div id="rem-said" class="rem-said muted" role="status">{read ? previewOf(read) : typed.trim() ? "Say what it is and when." : "Write it as you would say it, with a time."}</div>
        </form>
        <TimerStarts />
        <StopwatchCard />

        {list.error && !list.data ? <ErrorState error={list.error} cause={list.cause} onRetry={list.reload} title="Mini cannot load your reminders" safe="Nothing was changed. They still come at their time." />
          : !list.data ? <Loading rows={3} />
          : all.length + came.length === 0 ? <Empty icon="bell" title="No reminders" sub="Try one of these, then change the words."
              action={<div class="rem-examples">{EXAMPLES.map((x) => <Button key={x} size="sm" onClick={() => { setTyped(x); field.current?.focus(); }}>{x}</Button>)}</div>} />
          : <div ref={rows} class="rem-groups">
              {came.length > 0 && (
                <section aria-label="Waiting for you">
                  <h2 class="cap">Waiting for you</h2>
                  <ul class="rem-list">
                    {came.map((r) => (
                      <li key={r.id} data-row={`came:${r.id}`} class="rem-row">
                        <span class="rem-icon"><Icon name="bell" size={15} /></span>
                        <span class="rem-text"><span class="rem-name">{timerName(r.text)}</span><span class="muted rem-when">{wgAgo(r.at ?? now, now)}</span></span>
                        <span class="rem-acts" data-stay="">
                          {r.about && <IconButton icon="right" label={`Open what ${timerName(r.text)} is about`} title="Open it" onClick={() => { if (r.about) openAbout(r.about); }} />}
                          <Button size="sm" label={`Done: ${timerName(r.text)}`} onClick={() => void finish(r)}>Done</Button>
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {groups.map((g) => (
                <section key={g.name} aria-label={g.name}>
                  <h2 class="cap">{g.name}</h2>
                  <ul class="rem-list">
                    {g.rows.map((r) => (
                      <li key={r.id} data-row={r.id} class="rem-row" tabIndex={r.id === at ? -1 : undefined} data-here={r.id === at ? "" : undefined} data-editing={editing === r.id ? "" : undefined}>
                        {editing === r.id
                          ? <EditRow r={r} onDone={(changed) => { setEditing(null); if (changed) void list.reload(); }} />
                          : <Row r={r} now={now} onEdit={() => setEditing(r.id)} onTake={() => void take(r)} />}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              <p class="muted rem-count">{plural(all.length, "reminder")}. One-time reminders also count down in the top bar in their last hour.</p>
              {/* What putting one off means: two settings of the app that keeps them, in the Library. */}
              <div><Button kind="ghost" size="sm" onClick={onTimes}>Evening and morning times</Button></div>
            </div>}
      </Body>
    </Page>
  );
}

/** When a repeating one comes next: "2:30 PM", "tomorrow, 9:00 AM" or the day. */
const nextSaid = (at: number, now: number): string => {
  const g = groupOf({ id: "", text: "", repeat: null, at }, now);
  return `${g === "Tomorrow" ? "tomorrow, " : g === "Later" ? `${daySaid(at, now)}, ` : ""}${timeSaid(at)}`;
};

function Row({ r, now, onEdit, onTake }: { r: Reminder; now: number; onEdit: () => void; onTake: () => void }) {
  const live = counting(r, now), name = timerName(r.text);
  // Daily in the host's words or the reminder's own; one on chosen days also says which comes next.
  const said = r.repeat && r.at ? repeatSaid({ ...r, daily: r.daily ?? /^Daily at (\d\S*)/.exec(r.repeat)?.[1] }, r.movedFrom ?? r.at, timeSaid) : null;
  const when = r.leftMs !== undefined ? `Paused, ${formatRemaining(r.leftMs)} left` : said && r.movedFrom && r.at ? `${said}, next ${nextSaid(r.at, now)}` : said && r.at ? `${said}${r.days ? `, next ${daySaid(r.at, now).split(",")[0]!.replace(/^T(?=oday|omorrow)/, "t")}` : ""}` : r.repeat ? [r.repeat, r.at ? `next ${nextSaid(r.at, now)}` : ""].filter(Boolean).join(", ")
    : r.at === null || r.at <= now ? "Any moment now" : groupOf(r, now) === "Later" ? `${daySaid(r.at, now)}, ${timeSaid(r.at)}` : timeSaid(r.at);
  return <>
    <span class="rem-icon" data-live={live ? "" : undefined}><Icon name={r.repeat ? "refresh" : live ? "clock" : "bell"} size={15} /></span>
    <span class="rem-text"><span class="rem-name">{name}</span><span class="muted rem-when">{when}</span></span>
    <span class="rem-acts">
      {r.about && <IconButton icon="right" label={`Open what ${name} is about`} title="Open it" onClick={() => openAbout(r.about!)} />}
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
  const [wrong, setWrong] = useState("");
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.select(); first.current?.focus(); first.current?.form?.scrollIntoView?.({ block: "nearest" }); }, []);
  const put = async (next: Reminder) => {
    try { await call(REMINDER_SET, setInput(next)!); onDone(true); } catch (e) { setWrong(explain(e)); }
  };
  const save = async () => {
    if (r.every || r.daily) {
      if (!text.trim()) { setWrong("Say what it is."); return; }
      if (r.every && !EVERY.test(`${many}${of}`)) { setWrong("Say how often as a whole number."); return; }
      if (r.daily && !daily) { setWrong("Choose a time."); return; }
      if (r.daily && !days.length) { setWrong("Choose at least one day."); return; }
      await put({ ...r, text: text.trim(), ...(r.every ? { every: `${many}${of}` } : { daily, days: readDays([...days]) }) });
      return;
    }
    // Left alone, the moment stays the very second it was, which a clock with minutes does not show.
    const same = r.at !== null && day === dateValue(r.at) && time === timeValue(r.at);
    const at = same ? r.at : parsePick(day, time);
    if (!text.trim()) { setWrong("Say what it is."); return; }
    if (at === null) { setWrong(again === "day" ? "Choose a time." : "Choose a day and a time."); return; }
    if (again === "day" || again === "week") {
      await put({ id: r.id, text: text.trim(), about: r.about, repeat: "Daily", at: null, daily: time, ...(again === "week" ? { days: [new Date(at).getDay()] } : {}) });
      return;
    }
    if (at <= Date.now()) { setWrong("That time has already passed. Pick a later one."); return; }
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    await put({ id: r.id, text: text.trim(), about: r.about, at, repeat: again === "once" ? null : again, ...(again === "once" ? {} : { repeats: again, day: dayKept(wallAt(at, zone), r.day) }) });
  };
  return (
    <form class="rem-edit" onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onDone(false); } }}>
      <input ref={first} class="inp" type="text" aria-label="What" maxLength={300} value={text} onInput={(e) => setText(e.currentTarget.value)} />
      <div class="rem-edit-when">
        {r.every ? <>
          <span class="muted">Every</span>
          <input class="inp rem-many" type="number" min={1} max={9999} aria-label="How many" value={many} onInput={(e) => setMany(e.currentTarget.value)} />
          <Select width={120} ariaLabel="Unit" value={of} onChange={setOf} options={[{ value: "m", label: "minutes" }, { value: "h", label: "hours" }, { value: "d", label: "days" }]} />
        </> : r.daily ? <>
          <div class="rem-days" role="group" aria-label="On these days">
            {DAY_ORDER.map((d) => <button key={d} type="button" aria-pressed={days.includes(d)} aria-label={dayName(d, "long")} title={dayName(d, "long")} onClick={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])}>{dayName(d, "narrow")}</button>)}
          </div>
          <span class="muted">at</span>
          <input class="inp" type="time" aria-label="Time" value={daily} onInput={(e) => setDaily(e.currentTarget.value)} />
        </> : <>
          {again !== "day" && <input class="inp" type="date" aria-label="Day" value={day} onInput={(e) => setDay(e.currentTarget.value)} />}
          <input class="inp" type="time" aria-label="Time" value={time} onInput={(e) => setTime(e.currentTarget.value)} />
          <Select width={136} ariaLabel="Repeats" value={again} onChange={setAgain} options={AGAIN} />
        </>}
        <span class="rem-edit-acts"><Button size="sm" onClick={() => onDone(false)}>Cancel</Button><Button size="sm" kind="primary" type="submit">Save</Button></span>
      </div>
      {wrong && <div class="rem-wrong" role="alert">{wrong}</div>}
    </form>
  );
}
