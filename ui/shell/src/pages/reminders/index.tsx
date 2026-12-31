// Reminders: every reminder and timer Mini keeps, in three lists (Today, Upcoming and Done), with a field that takes a plain sentence
// and shows how it was understood before it is saved (understand.ts). A row counts down in its last hour. Taking one off or putting it off can be undone; changing one keeps its id, so its timer moves with it.
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, DateInput, Empty, Field, Icon, IconButton, MenuItem, PageHead, Popover, Select, Tabs } from "@mini/kit";
import { formatRemaining } from "@mini/sdk/activities";
import { dayKept, readDays, repeatSaid, wallAt } from "@mini/types/reminderDays";
import { api, explain } from "../../api/client";
import { daySaid, timeSaid } from "../../frame/palette/quickAdd";
import { openAbout } from "../../state/reminderOpen";
import { eventTaps, toast } from "../../state/store";
import { dateOrder } from "../../state/quickAdd";
import { dateValue, parsePick, timeValue } from "../../state/snoozePick";
import { REMINDERS_APP, REMINDER_DONE, REMINDER_LIST, REMINDER_REMOVE, REMINDER_RESTORE, REMINDER_SET, TIMER_CHANGE, remindersChanged, timerName } from "../../state/reminderTimersModel";
import { stillWaits, wentOff } from "../../state/reminderWent";
import { useApps } from "../common/data";
import { plural } from "../common/format";
import { useLoad, useNow, useRowMotion } from "../common/hooks";
import { SaidWhenSettled } from "../common/said";
import { STOPS_FROM, useRowStops } from "../common/rowStops";
import type { PageProps } from "../common/shell";
import { Body, ErrorState, Loading, Page } from "../common/ui";
import { EVERY, EXAMPLES, canSkip, counting, doneGroups, findIn, groupOf, grouped, putOffTimes, readDone, readLater, readReminders, saidAt, setInput, tabOf, type DoneRow, type LaterTimes, type Reminder, type Tab } from "./logic";
import { momentSaid, understand, type Understood } from "./understand";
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
  const list = useLoad(() => call(REMINDER_LIST, {}).then((out) => ({ all: readReminders(out), later: readLater(out), done: readDone(out) })), [], { cacheKey: "reminders3" });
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
  const read = understand(typed, now, order);
  /** Whether it is kept until done: what the words say, until the box under them is ticked or cleared. */
  const [keepSet, setKeepSet] = useState<boolean | null>(null);
  const keeps = (r: Understood) => !r.timer && !/[mh]$/.test(String(r.input.every ?? "")) && (keepSet ?? r.keep);
  /** The few fields that set one without the sentence, for words Mini could not read a time in. */
  const [byHand, setByHand] = useState(false);
  const [tab, setTab] = useState<Tab | null>(null);
  const add = async () => {
    // Read again at the press, so a timer starts now.
    const made = understand(typed, Date.now(), order);
    if (!made || "ask" in made || busy) { field.current?.focus(); return; }
    setBusy(true);
    const set: string[] = [], nexts: number[] = [];
    try {
      // Said for several times of the day, it is one reminder for each of them.
      for (const { keep: _k, ...input } of [made.input, ...(made.more ?? [])] as { keep?: boolean }[]) {
        const out = await call(REMINDER_SET, { ...input, ...(keeps(made) ? { keep: true } : {}) }) as { id?: unknown; nextAt?: unknown; already?: unknown } | null;
        if (typeof out?.id === "string" && !out.already) set.push(out.id);
        if (typeof out?.nextAt === "number") nexts.push(out.nextAt);
      }
      setTyped(""); setFind(""); setKeepSet(null);
      // It shows where it was put: a new one for next week is under Upcoming.
      if (nexts.length) setTab(tabOf({ id: "", text: "", repeat: null, at: Math.min(...nexts) }, Date.now()));
      await list.reload();
    } catch (e) {
      // All of them or none: the words stay in the field, and Add again must not set the first ones twice.
      for (const id of set) await call(REMINDER_REMOVE, { id }).catch(() => { /* it stays in the list, where it can be taken off */ });
      failed(e);
    } finally { setBusy(false); field.current?.focus(); }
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
  const finish = async (r: Reminder) => {
    try { const out = await call(REMINDER_DONE, { id: r.id }); void list.reload(); said("Done", "check", r, out); } catch (e) { failed(e); }
  };
  const putOff = async (r: Reminder, at: number) => {
    const next = setInput({ ...r, at });
    if (!next) return;
    try { const out = await call(REMINDER_SET, next); void list.reload(); said(`Put off until ${nextSaid(at, Date.now())}`, "clock", r, out); } catch (e) { failed(e); }
  };

  /** A timer stands still, or goes on with what was left. */
  const hold = async (r: Reminder) => {
    try { await call(TIMER_CHANGE, { id: r.id, do: r.leftMs === undefined ? "pause" : "resume" }); void list.reload(); } catch (e) { failed(e); }
  };
  /** The fields go, and the keyboard is on the button that opened them again. */
  const edited = (id: string, changed: boolean) => {
    setEditing(null);
    if (changed) void list.reload();
    requestAnimationFrame(() => rows.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"] [aria-label^="Change "]`)?.focus());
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
  // Today is in front while it holds something, or while nothing is set at all; with only later ones, those are.
  const waiting = wentOff.value.filter((w) => stillWaits(w, now)).length, today = all.filter((r) => tabOf(r, now) === "today").length, done = list.data?.done ?? [];
  const here: Tab = tab ?? (today || waiting || all.length === 0 ? "today" : "upcoming");
  const long = all.length > STOPS_FROM || !!find, shown = findIn(all, find, editing).filter((r) => !!find.trim() || tabOf(r, now) === here);
  const clear = () => { setFind(""); finder.current?.querySelector("input")?.focus(); };
  const groups = grouped(shown, now);
  const rows = useRef<HTMLDivElement>(null);
  useRowStops(() => rows.current, ".rem-row", shown.length > STOPS_FROM);
  useRowMotion(rows, groups.flatMap((g) => g.rows.map((r) => r.id)));
  // Asked for by name from the launcher: the list it is in comes to the front.
  const asked1 = all.find((r) => r.id === at);
  useEffect(() => { if (asked1) setTab(tabOf(asked1, Date.now())); }, [at, asked, !!asked1]);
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
  const readsAs = !read ? (typed.trim() ? "Say what it is and when." : "Write it as you would say it, with a time.")
    : "ask" in read ? read.cannot ? `${CANNOT_SAID}. ${CAN_SAID}` : `Mini found no time in “${read.what}”. Add one, like “at 5pm”, “in 20 minutes” or “every weekday at 9”.`
    : `${read.what} · ${read.when}${keeps(read) ? " · kept until done" : ""}`;
  const tabs: { value: Tab; label: string }[] = [{ value: "today", label: today + waiting ? `Today (${today + waiting})` : "Today" }, { value: "upcoming", label: all.length - today ? `Upcoming (${all.length - today})` : "Upcoming" }, { value: "done", label: "Done" }];

  return (
    <Page>
      <Body max={720}>
        <PageHead icon="bell" title="Reminders" sub="Mini shows each one at its time, while it is open." />
        <form class="rem-add" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <div class="rem-field">
            <input ref={field} class="inp" type="text" aria-label="New reminder" aria-describedby="rem-said" placeholder="Call mum at 5pm" autocomplete="off" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} />
            <Button kind="primary" type="submit" disabled={!read || "ask" in read || busy}>Add</Button>
          </div>
          {!read ? <div id="rem-said" class="rem-said muted">{readsAs}</div>
            : "ask" in read ? <div id="rem-said" class="rem-preview" data-ask="">
                <span class="rem-preview-icon"><Icon name="info" size={16} /></span>
                <div class="rem-preview-text"><span class="rem-pre-what">{read.cannot ? CANNOT_SAID : `Mini found no time in “${read.what}”`}</span><span class="muted rem-pre-when">{read.cannot ? CAN_SAID : <>Add one, like “at 5pm”, “in 20 minutes” or “every weekday at 9”. Or set the day and time yourself.</>}</span></div>
                {!byHand && <Button size="sm" onClick={() => setByHand(true)}>Set it by hand</Button>}
              </div>
            : <div id="rem-said" class="rem-preview">
                <span class="rem-preview-icon" data-ok=""><Icon name={read.timer ? "clock" : read.repeats ? "refresh" : "bell"} size={16} /></span>
                <div class="rem-preview-text">
                  <span class="rem-pre-what">{read.what}</span>
                  <span class="rem-pre-when">{read.when}</span>
                </div>
                {read.next.length > 0 && (read.repeats || !read.timer) && <div class="rem-preview-next">
                  <span class="cap">{read.repeats ? "Next times" : "Comes"}</span>
                  <ul>{read.next.map((t) => <li key={t} class="num">{momentSaid(t, now)}</li>)}</ul>
                </div>}
                {!read.timer && !/[mh]$/.test(String(read.input.every ?? "")) && <div class="rem-preview-keep">
                  <Checkbox size="sm" checked={keeps(read)} onChange={setKeepSet} label="Keep reminding until done" sub="Said again after 10 minutes, then less often, four times at most." />
                </div>}
              </div>}
          {byHand && read && "ask" in read && <div class="rem-hand">
            <EditRow r={{ id: "", text: read.what, repeat: null, at: nextHour(now), keep: keeps0(keepSet, read.keep) }} saveLabel="Add"
              onDone={(changed) => { setByHand(false); if (changed) { setTyped(""); setKeepSet(null); void list.reload(); } field.current?.focus(); }} />
          </div>}
          {/* Heard once the typing stops, not again for each letter. */}
          <SaidWhenSettled text={typed.trim() ? readsAs : ""} />
        </form>
        <TimerStarts />
        <StopwatchCard />

        {list.error && !list.data ? <ErrorState error={list.error} cause={list.cause} onRetry={list.reload} title="Mini cannot load your reminders" safe="Nothing was changed. They still come at their time." />
          : !list.data ? <Loading rows={3} />
          : <>
            <div class="rem-tabs"><Tabs label="Reminders" items={tabs} value={here} onChange={(v) => { setTab(v); setEditing(null); }} /></div>
            {/* What came and was not answered, also while Mini was closed, leads Today until each is answered. */}
            {!find.trim() && here === "today" && <ShownEarlier now={now} />}
            {here === "done" && !find.trim() ? <DoneList done={done} now={now} onAgain={(d) => { setTyped(d.text); field.current?.focus(); }} />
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
              {!shown.length && (find.trim() ? <Empty icon="search" title="No reminders match" sub="Try fewer or other words." action={<Button onClick={clear}>Show all reminders</Button>} />
                : here === "today" ? (!waiting && <Empty icon="check" title="Nothing more today" sub={`${plural(all.length, "reminder")} ${all.length === 1 ? "comes" : "come"} later.`} action={<Button onClick={() => setTab("upcoming")}>See upcoming</Button>} />)
                : <Empty icon="bell" title="Nothing upcoming" sub="What is set comes today." action={<Button onClick={() => setTab("today")}>See today</Button>} />)}
              {groups.map((g) => (
                <section key={g.name} aria-label={g.name}>
                  <h2 class="cap">{g.name}</h2>
                  <ul class="rem-list">
                    {g.rows.map((r) => (
                      <li key={r.id} data-row={r.id} class="rem-row" tabIndex={r.id === at ? -1 : undefined} data-here={r.id === at ? "" : undefined} data-editing={editing === r.id ? "" : undefined}>
                        {editing === r.id
                          ? <EditRow r={r} onDone={(changed) => edited(r.id, changed)} />
                          : <Row r={r} now={now} later={list.data?.later} onEdit={() => setEditing(r.id)} onTake={() => void take(r)} onDone={() => void finish(r)} onPutOff={(to) => void putOff(r, to)} onSkip={() => void skip(r)} onHold={() => void hold(r)} />}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              <p class="muted rem-count">{find.trim() ? `${shown.length} of ${plural(all.length, "reminder")}` : plural(all.length, "reminder")} set. One-time reminders also count down in the top bar in their last hour.</p>
              {/* What putting one off means: two settings of the app that keeps them, in the Library. */}
              <div><Button kind="ghost" size="sm" onClick={onTimes}>Evening and morning times</Button></div>
            </div>}
          </>}

      </Body>
    </Page>
  );
}

const CANNOT_SAID = "Mini cannot repeat a reminder that way", CAN_SAID = "It can repeat on days of the week, every few days or weeks, every month on a date, or every year.";
const nextHour = (now: number): number => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime(); };
const keeps0 = (set: boolean | null, said: boolean): boolean => set ?? said;

/** What was marked as done in the last month, newest first: a look back, and a way to set one again. */
function DoneList({ done, now, onAgain }: { done: readonly DoneRow[]; now: number; onAgain: (d: DoneRow) => void }) {
  if (!done.length) return <Empty icon="check" title="Nothing done yet" sub="Mark a reminder as done and it stays here for a month." />;
  return <div class="rem-groups">
    {doneGroups(done, now).map((g) => (
      <section key={g.name} aria-label={`Done ${g.name.toLowerCase()}`}>
        <h2 class="cap">{g.name}</h2>
        <ul class="rem-list">
          {g.rows.map((d) => { const name = timerName(d.text), about = d.about; return (
            <li key={`${d.id} ${d.at}`} class="rem-row" data-done="">
              <span class="rem-icon" data-done=""><Icon name="check" size={15} /></span>
              <span class="rem-text"><span class="rem-name">{name}</span><span class="muted rem-when">Done {g.name === "Earlier" ? `${daySaid(d.at, now)}, ` : ""}{timeSaid(d.at)}</span></span>
              <span class="rem-again">
                {about && <IconButton icon="right" label={`Open what ${name} is about`} title="Open it" onClick={() => openAbout(about)} />}
                <Button size="sm" label={`Set ${name} again`} onClick={() => onAgain(d)}>Set again</Button>
              </span>
            </li>); })}
        </ul>
      </section>
    ))}
    <p class="muted rem-count">{plural(done.length, "reminder")} done in the last month.</p>
  </div>;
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
      {times.map((t) => <MenuItem key={t.id} sub={t.id === "week" ? `${new Date(t.at).toLocaleDateString(undefined, { weekday: "short" })} ${timeSaid(t.at)}` : timeSaid(t.at)} onClick={() => { setAt(null); onPick(t.at); }}>{t.label}</MenuItem>)}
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

function Row({ r, now, later, onEdit, onTake, onDone, onPutOff, onSkip, onHold }: { r: Reminder; now: number; later?: LaterTimes; onEdit: () => void; onTake: () => void; onDone: () => void; onPutOff: (at: number) => void; onSkip: () => void; onHold: () => void }) {
  const live = counting(r, now), name = timerName(r.text);
  // Daily in the host's words or the reminder's own, with the day it comes next. A yearly one says its day already.
  const said = r.repeat && r.at ? repeatSaid({ ...r, daily: r.daily ?? /^Daily at (\d\S*)/.exec(r.repeat)?.[1] }, saidAt(r, r.movedFrom ?? r.at), timeSaid) : null;
  const when = r.leftMs !== undefined ? `Paused, ${formatRemaining(r.leftMs)} left` : said && r.movedFrom && r.at ? `${said}, next ${nextSaid(r.at, now)}` : said && r.at ? `${said}${r.repeats !== "year" ? `, next ${daySaid(r.at, now).split(",")[0].replace(/^T(?=oday|omorrow)/, "t")}` : ""}` : r.repeat ? [r.repeat, r.at ? `next ${nextSaid(r.at, now)}` : ""].filter(Boolean).join(", ")
    : r.at === null || r.at <= now ? "Any moment now" : groupOf(r, now) === "Later" ? `${daySaid(r.at, now)}, ${timeSaid(r.at)}` : timeSaid(r.at);
  return <>
    <span class="rem-icon" data-live={live ? "" : undefined}><Icon name={r.repeat ? "refresh" : live ? "clock" : "bell"} size={15} /></span>
    <span class="rem-text"><span class="rem-name">{name}</span><span class="muted rem-when">{when}{r.keep ? " · kept until done" : ""}</span></span>
    <span class="rem-acts">
      {!r.repeat && r.timer === undefined && r.leftMs === undefined && <IconButton icon="check" label={`Mark ${name} as done`} title="Done" onClick={onDone} />}
      {r.about && <IconButton icon="right" label={`Open what ${name} is about`} title="Open it" onClick={() => openAbout(r.about!)} />}
      {r.timer !== undefined ? <IconButton icon={r.leftMs === undefined ? "pause" : "play"} label={`${r.leftMs === undefined ? "Pause" : "Resume"} ${name}`} title={r.leftMs === undefined ? "Pause" : "Resume"} onClick={onHold} />
        : <PutOff r={r} now={now} later={later} name={name} onPick={onPutOff} />}
      <More r={r} now={now} name={name} onSkip={onSkip} />
      {setInput(r) && <IconButton icon="edit" label={`Change ${name}`} title="Change" onClick={onEdit} />}
      <IconButton icon="trash" label={`Take off ${name}`} title="Take off" onClick={onTake} />
    </span>
    {live && r.at !== null && <span class="rem-left num" role="timer" aria-label={`${Math.max(1, Math.ceil((r.at - now) / 60_000))} minutes left`}>{formatRemaining(r.at - now)}</span>}
  </>;
}

/** Monday first, so a weekend stays together. */
const DAY_ORDER: readonly number[] = [1, 2, 3, 4, 5, 6, 0];
/** 2023-01-01 was a Sunday. */
const dayName = (d: number, style: "long" | "narrow"): string => new Date(2023, 0, 1 + d).toLocaleDateString(undefined, { weekday: style });

/** How often one for a moment comes. The first two are kept as the reminders on days of the week are. */
type Again = "once" | "day" | "week" | "month" | "year";
const AGAIN: { value: Again; label: string }[] = [{ value: "once", label: "Once" }, { value: "day", label: "Every day" }, { value: "week", label: "Every week" }, { value: "month", label: "Every month" }, { value: "year", label: "Every year" }];

function EditRow({ r, onDone, saveLabel = "Save" }: { r: Reminder; onDone: (changed: boolean) => void; saveLabel?: string }) {
  const [keep, setKeep] = useState(!!r.keep);
  /** A timer rings once and a habit comes again by itself: only the others can be kept until done. */
  const canKeep = r.timer === undefined && r.leftMs === undefined && !/[mh]$/.test(r.every ?? "");
  const [text, setText] = useState(r.text);
  const [day, setDay] = useState(dateValue(r.at ?? Date.now()));
  const [time, setTime] = useState(timeValue(r.at ?? Date.now()));
  const [, count = "1", unit = "h"] = EVERY.exec(r.every ?? "") ?? [];
  const [many, setMany] = useState(count);
  const [of, setOf] = useState(unit);
  /** Days apart, it also has the day and time it comes next, and goes on from there. */
  const apart = !!r.every && of === "d";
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
    // A new one has no id yet: the app makes it.
    const { id, ...rest } = setInput({ ...next, keep: canKeep && keep })!;
    try { await call(REMINDER_SET, id ? { id, ...rest } : rest); onDone(true); } catch (e) { setWhere(undefined); setWrong(explain(e)); }
  };
  const save = async () => {
    if (r.every || r.daily) {
      if (!text.trim()) { stop("what", "Say what it is."); return; }
      if (r.every && !EVERY.test(`${many}${of}`)) { stop("many", "Say how often as a whole number."); return; }
      if (r.daily && !daily) { stop("time", "Choose a time."); return; }
      if (r.daily && !days.length) { stop("days", "Choose at least one day."); return; }
      // With the same times, one that is skipped stays skipped; other times start afresh.
      const next = apart && !(r.at !== null && day === dateValue(r.at) && time === timeValue(r.at) && `${many}${of}` === r.every) ? parsePick(day, time) : undefined;
      if (next === null) { stop(day ? "time" : "day", "Choose a day and a time."); return; }
      if (next !== undefined && next <= Date.now()) { stop("time", "That time has already passed. Pick a later one."); return; }
      const same = next === undefined && (r.every ? `${many}${of}` === r.every : daily === r.daily && String(readDays([...days])) === String(r.days));
      await put({ ...r, text: text.trim(), skipped: same && r.skipped, ...(next === undefined ? {} : { at: next, movedFrom: undefined }), ...(r.every ? { every: `${many}${of}` } : { daily, days: readDays([...days]) }) });
      return;
    }
    // Left alone, the moment stays the very second it was, which a clock with minutes does not show.
    const same = r.at !== null && day === dateValue(r.at) && time === timeValue(r.at);
    const at = same ? r.at : parsePick(day, time);
    if (!text.trim()) { stop("what", "Say what it is."); return; }
    if (at === null) { stop(again === "day" || day ? "time" : "day", again === "day" ? "Choose a time." : "Choose a day and a time."); return; }
    if (again === "day" || again === "week") {
      await put({ id: r.id, text: text.trim(), about: r.about, repeat: "Daily", at: null, daily: time, ...(again === "week" ? { days: [new Date(at).getDay()] } : {}) });
      return;
    }
    if (at <= Date.now()) { stop("time", "That time has already passed. Pick a later one."); return; }
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    // A timer that is only named, or ends at another time, is still a timer: it can be paused and made longer.
    await put({ id: r.id, text: text.trim(), about: r.about, at, ...(again === "once" && r.timer ? { timer: r.timer } : {}), repeat: again === "once" ? null : again, ...(again === "once" ? {} : { repeats: again, day: dayKept(wallAt(at, zone), r.day) }) });
  };
  return (
    <form class="rem-edit" onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onDone(false); } }}>
      <input ref={first} {...bad("what")} class="inp" type="text" aria-label="What" maxLength={300} value={text} onInput={(e) => setText(e.currentTarget.value)} />
      <div class="rem-edit-when">
        {r.every ? <>
          <span class="muted">Every</span>
          <input {...bad("many")} class="inp rem-many" type="number" min={1} max={9999} aria-label="How many" value={many} onInput={(e) => setMany(e.currentTarget.value)} />
          <Select width={120} ariaLabel="Unit" value={of} onChange={setOf} options={[{ value: "m", label: "minutes" }, { value: "h", label: "hours" }, { value: "d", label: "days" }]} />
          {apart && <>
            <span class="muted">next on</span>
            <DateInput {...bad("day")} class="inp" aria-label="Day" value={day} onInput={setDay} boxClass="rem-day" />
            <input {...bad("time")} class="inp" type="time" aria-label="Time" value={time} onInput={(e) => setTime(e.currentTarget.value)} />
          </>}
        </> : r.daily ? <>
          <div class="rem-days" role="group" aria-label="On these days" aria-describedby={wrong && where === "days" ? why : undefined}>
            {DAY_ORDER.map((d, i) => <button key={d} data-edit={i ? undefined : "days"} type="button" aria-pressed={days.includes(d)} aria-label={dayName(d, "long")} title={dayName(d, "long")} onClick={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])}>{dayName(d, "narrow")}</button>)}
          </div>
          <span class="muted">at</span>
          <input {...bad("time")} class="inp" type="time" aria-label="Time" value={daily} onInput={(e) => setDaily(e.currentTarget.value)} />
        </> : <>
          {again !== "day" && <DateInput {...bad("day")} class="inp" aria-label="Day" value={day} onInput={setDay} boxClass="rem-day" />}
          <input {...bad("time")} class="inp" type="time" aria-label="Time" value={time} onInput={(e) => setTime(e.currentTarget.value)} />
          <Select width={136} ariaLabel="Repeats" value={again} onChange={setAgain} options={AGAIN} />
        </>}
        <span class="rem-edit-acts"><Button size="sm" onClick={() => onDone(false)}>Cancel</Button><Button size="sm" kind="primary" type="submit">{saveLabel}</Button></span>
      </div>
      {canKeep && <Checkbox size="sm" checked={keep} onChange={setKeep} label="Keep reminding until done" />}
      {wrong && <div class="rem-wrong" id={why} role="alert">{wrong}</div>}
    </form>
  );
}
