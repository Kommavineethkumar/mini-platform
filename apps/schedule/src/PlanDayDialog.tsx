// "Plan today" (Labs, planDay.ts): one screen that opens with the plan already made. On the left the things, in the order of the
// day; beside them (above them in a narrow pane) the day itself, with the meetings where they are and the plan between them.
// A tick, a length or a step earlier or later lays the day out again at once. Nothing is written until the one button is pressed.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, EmptyPanel, IconButton, LinkButton, Select, Spinner, useListMotion } from "@mini/kit";
import { shortLength, workDay } from "./lengths";
import { MINUTE, atMinute, clock, layoutDay, rangeLabel, startOfDay, type Occurrence } from "./model";
import { listWords, nowOnDay, riverWindow, stonesOf } from "./river";
import {
  LENGTHS, THINGS_SHOWN, blocks, blocksOf, dayName, freeIn, isLate, isWholeDay, layOut, shifted, suggest, things as thingsWord, whySaid, withLength, withThing, without,
  type Layout, type PlanBlock, type Room, type Thing,
} from "./planDay";

export interface PlanDayDialogProps {
  /** Start of the day being planned. */
  day: number;
  now: number;
  hour12: boolean;
  /** What there is to do, in the order it is offered. Null while the apps are being asked. */
  things: Thing[] | null;
  rooms: Room[];
  /** Everything on the day for this person, whole-day entries among it. */
  events: Occurrence[];
  /** The apps that did not answer, by name. */
  silent: string[];
  denied: boolean;
  /** Part of this day was planned before, and that is still on it. */
  planned: boolean;
  /** Others see when this person is busy, and nothing more: the button says so. */
  othersSeeBusy: boolean;
  /** Said above the plan: what happened to the last press, or why the day shown is another one now. */
  note: string | null;
  busy: boolean;
  onAdd: (plan: PlanBlock[]) => void;
  onRetry: () => void;
  /** Plan another day instead, when this one has no room. */
  other?: { name: string; go: () => void } | undefined;
  onClose: () => void;
}


export function PlanDayDialog(p: PlanDayDialogProps) {
  const { day, now, hour12, things, rooms } = p;
  const name = dayName(day, now);
  // Untouched, the plan is the suggestion for this very moment. The first change turns it into the person's own.
  const [mine, setMine] = useState<Layout | null>(null);
  const [told, setTold] = useState<{ text: string } | null>(null);
  const [all, setAll] = useState(false);
  const [hot, setHot] = useState<string | null>(null);
  const have = things ?? [];
  const layout = mine ?? suggest(have, rooms);
  const laid = layOut(have, layout, rooms);
  const on = new Set(laid.placed.map((x) => x.thing.key));
  const over = new Set(laid.over.map((t) => t.key));
  const rest = have.filter((t) => !on.has(t.key));
  // Those the person chose and the day has no room for stay in sight, whatever else is folded away.
  const few = Math.max(4, THINGS_SHOWN - on.size);
  const seen = all ? rest : [...rest].sort((a, b) => Number(over.has(b.key)) - Number(over.has(a.key))).slice(0, few);
  const more = rest.length - seen.length;
  const plan = blocksOf(laid.placed);
  const spent = laid.placed.reduce((sum, x) => sum + x.end - x.start, 0);
  const left = freeIn(rooms) - spent;

  const list = useRef<HTMLDivElement>(null);
  useListMotion(list, [...laid.placed.map((x) => x.thing.key), ...seen.map((t) => t.key)], { layout: laid.placed.map((x) => x.minutes).join() });
  // A press can move its row, or turn off the button it was made with: focus stays with the thing, on that control or the one beside it.
  const back = useRef<{ key: string; act: string } | null>(null);
  useLayoutEffect(() => {
    const b = back.current;
    if (!b) return;
    back.current = null;
    const row = [...(list.current?.querySelectorAll<HTMLElement>("[data-key]") ?? [])].find((r) => r.dataset.key === b.key);
    const at = row?.querySelector<HTMLElement>(`[data-act="${b.act}"] :is(button, input, select):not(:disabled)`) ?? row?.querySelector<HTMLElement>(":is(.plan-move button, input):not(:disabled)");
    if (at && document.activeElement !== at) at.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: "nearest" });
  });
  // The dialog opens before the plan is there, with focus on what it has: once it is, focus goes to the first thing.
  const loaded = things !== null;
  const waited = useRef(!loaded);
  useLayoutEffect(() => {
    if (!loaded || !waited.current) return;
    waited.current = false;
    if (document.activeElement?.closest(".plan-dialog")) list.current?.querySelector<HTMLElement>("input")?.focus({ preventScroll: true });
  }, [loaded]);
  // Ticked again at once, a thing goes back to where it was.
  const off = useRef<{ key: string; was: Layout } | null>(null);
  const change = (next: Layout, key: string, act: string) => { setTold(null); off.current = null; back.current = { key, act }; setMine(next); };
  const tick = (t: Thing, yes: boolean) => {
    if (!yes) { change(without(layout, t.key), t.key, "tick"); off.current = { key: t.key, was: layout }; return; }
    const next = off.current?.key === t.key ? off.current.was : withThing(have, layout, rooms, t.key);
    if (next) {
      const [was, is] = [layout.minutes[t.key] ?? t.minutes, next.minutes[t.key] ?? t.minutes];
      change(next, t.key, "tick");
      if (is < was) setTold({ text: `“${t.title}” is in for ${shortLength(is * MINUTE)}, the longest that fits.` });
    } else { back.current = { key: t.key, act: "tick" }; setTold({ text: `There is no room left for “${t.title}”. Leave something out, then tick it again.` }); }
  };

  const full = rooms.length === 0;
  const late = startOfDay(now) === day && now >= workDay(day).to;
  const body = (): ComponentChildren => {
    if (things === null) return <p class="plan-wait" role="status"><Spinner /> Looking at your day…</p>;
    if (things.length === 0) {
      const failed = p.denied || p.silent.length > 0;
      return <EmptyPanel size="compact" icon={failed ? "cloudoff" : "sun"}
        title={p.denied ? "Schedule isn’t allowed to read other apps." : failed ? `${listWords(p.silent)} did not answer.` : p.planned ? `What is open for ${name} is on your calendar.` : `Nothing is waiting for ${name}.`}
        body={p.denied ? "Your tasks and to-dos come from Board and Notes. You can allow it in Settings, under Apps." : failed ? "Your tasks and to-dos could not be read, so there is nothing to plan from yet."
          : p.planned ? undefined : "Board tasks that are due or under way, and to-dos in your notes with a date, show up here."}
        actions={failed && !p.denied ? <Button size="sm" onClick={p.onRetry}>Try again</Button> : undefined} />;
    }
    return <>
      <div class="plan-things" ref={list}>
        {full && <p class="plan-full">{late ? "The working day is over." : name === "today" ? "Your day is full." : `Your day is full ${name === "tomorrow" ? name : `on ${name}`}.`} {p.other ? `These can go into ${p.other.name}.` : ""}</p>}
        {laid.placed.length > 0 && (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets.
          <ol class="plan-list" role="list" aria-label={`Planned for ${name}`}>
            {laid.placed.map((x) => {
              const t = x.thing;
              const [up, down] = [shifted(have, layout, rooms, t.key, "earlier"), shifted(have, layout, rooms, t.key, "later")];
              return (
                <li key={t.key} data-key={t.key} data-flip-key={t.key} class="plan-row" onMouseEnter={() => setHot(t.key)} onMouseLeave={() => setHot(null)} onFocusIn={() => setHot(t.key)} onFocusOut={() => setHot(null)}>
                  <span class="plan-tick" data-act="tick">
                    <Checkbox checked onChange={() => tick(t, false)} label={<span class="plan-t" title={t.title}>{t.title}</span>}
                      sub={<span class="plan-sub"><span><span class="plan-when">{rangeLabel(x.start, x.end, hour12)}</span><span class="plan-dot"> · </span>
                        <span class={isLate(x) ? "plan-late" : undefined}>{whySaid(t, now, hour12)}{isLate(x) ? ", before this" : ""}</span></span></span>} />
                  </span>
                  <span class="plan-long" data-act="length"><Select ariaLabel={`How long “${t.title}” takes`} value={String(x.minutes)} onChange={(v) => change(withLength(have, layout, rooms, t.key, Number(v)), t.key, "length")}
                    options={LENGTHS.map((m) => ({ value: String(m), label: m === 90 ? "90 min" : shortLength(m * MINUTE) }))} /></span>
                  <span class="plan-move">
                    <span data-act="earlier"><IconButton icon="up" size={14} label={`Earlier: ${t.title}`} title="Earlier" disabled={!up} onClick={() => up && change(up, t.key, "earlier")} /></span>
                    <span data-act="later"><IconButton icon="down" size={14} label={`Later: ${t.title}`} title="Later" disabled={!down} onClick={() => down && change(down, t.key, "later")} /></span>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
        {rest.length > 0 && <>
          {!full && <h3 class="plan-h">Not {name}</h3>}
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
          <ul class="plan-list rest" role="list" aria-label={full ? "Waiting" : `Not ${name}`}>
            {seen.map((t) => {
              const why = over.has(t.key) ? `No room left ${name}` : whySaid(t, now, hour12);
              return <li key={t.key} data-key={t.key} data-flip-key={t.key} class="plan-row">
                {full ? <span class="plan-plain"><span class="plan-t" title={t.title}>{t.title}</span><span class="plan-sub">{why}</span></span>
                  : <span class="plan-tick" data-act="tick"><Checkbox checked={false} onChange={() => tick(t, true)} label={<span class="plan-t" title={t.title}>{t.title}</span>} sub={why} /></span>}
              </li>;
            })}
          </ul>
          {more > 0 && <LinkButton tone="muted" onClick={() => setAll(true)}>{`Show ${more} more`}</LinkButton>}
        </>}
        {(p.silent.length > 0 || p.denied) && <p class="plan-silent">{listWords(p.silent)} did not answer, so {p.silent.length === 1 ? "its" : "their"} things are not here. <LinkButton size="inline" onClick={p.onRetry}>Try again</LinkButton></p>}
      </div>
      <DayPicture {...p} plan={plan} hot={hot} />
    </>;
  };

  const said = things && !full && things.length > 0
    ? laid.placed.length === 0 ? `Tick something to put it on your day.`
      : left < 15 * MINUTE ? `This fills all your free time ${name}.` : `Leaves ${shortLength(left)} open for what comes up.` : "";
  const goOther = things !== null && full && !!p.other;
  return (
    <Dialog class="plan-dialog" width={things && things.length > 0 ? 740 : 460} title={`Plan ${name}`} onClose={p.onClose}
      sub={`${new Date(day).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}${full ? "" : ` · ${shortLength(freeIn(rooms))} free`}`}
      footer={<>
        <span class={`grow plan-said${told ? " told" : ""}`} role="status">{told?.text ?? said}</span>
        <Button onClick={p.onClose}>{things?.length === 0 ? "Close" : "Cancel"}</Button>
        {goOther ? <Button kind="primary" onClick={p.other?.go}>{`Plan ${p.other?.name ?? ""}`}</Button>
          : things?.length !== 0 && !full && <Button kind="primary" busy={p.busy} disabled={p.busy || plan.length === 0} title={`Adds them as Only me events. ${p.othersSeeBusy ? "Others here see only that you are busy then." : "Nobody is told."}`} onClick={() => p.onAdd(plan)}>
            {p.busy ? "Adding…" : plan.length === 0 ? `Add to ${name}` : `Add ${blocks(plan.length)} to ${name}`}
          </Button>}
      </>}>
      {p.note && <p class="plan-note" role="alert">{p.note}</p>}
      <div class="plan-body">{body()}</div>
      <p class="sr-only" role="status">{things && laid.placed.length > 0 ? `${thingsWord(laid.placed.length)} planned.` : ""}</p>
    </Dialog>
  );
}

const HOUR = 60;
/** Under half an hour a block has no room for words, and under an hour for one line of them. */
const sizeOf = (minutes: number): string => (minutes < 30 ? " slim" : minutes < HOUR ? " one" : "");
/** The picture never shows more of the night than this, whatever runs into it. */
const EARLIEST = 6 * HOUR, LATEST = 22 * HOUR;

/** The day, drawn to scale: meetings as the calendar draws them, the plan solid between them. The list says the same in words. */
function DayPicture({ day, now, hour12, events, plan, hot }: Pick<PlanDayDialogProps, "day" | "now" | "hour12" | "events"> & { plan: PlanBlock[]; hot: string | null }) {
  const track = useRef<HTMLDivElement>(null);
  const timed = events.filter((o) => !isWholeDay(o.value)), whole = events.filter((o) => isWholeDay(o.value));
  const at = nowOnDay(day, now);
  const all = riverWindow(stonesOf(timed, day), null);
  const win = { from: Math.max(all.from, EARLIEST), to: Math.min(all.to, LATEST) };
  const part = (minute: number) => (100 * (Math.min(win.to, Math.max(win.from, minute)) - win.from)) / (win.to - win.from);
  const place = (from: number, to: number, lane = 0, lanes = 1) => ({ "--a": part(from), "--b": part(to), "--lane": lane, "--lanes": lanes });
  const minuteOf = (ts: number) => { const d = new Date(ts); return d.getHours() * HOUR + d.getMinutes(); };
  useListMotion(track, plan.map((b) => b.parts[0].thing.key), { layout: plan.map((b) => `${b.start}/${b.end}`).join() });
  const hours = Array.from({ length: (win.to - win.from) / HOUR + 1 }, (_, i) => win.from + i * HOUR);
  return (
    <div class="plan-side" aria-hidden="true">
      {whole.length > 0 && <p class="plan-whole" title={listWords(whole.map((o) => o.value.title))}>All day: {listWords(whole.map((o) => o.value.title))}</p>}
      <div class="plan-pic" style={{ "--hours": hours.length - 1 }}>
        {hours.map((h, i) => <span key={h} class={`plan-hour${i % 2 ? " odd" : ""}${i % 4 ? " few" : ""}`} style={{ "--a": part(h) }}><i />{i % 2 === 0 && <b>{clock(atMinute(day, h), hour12)}</b>}</span>)}
        <div class="plan-track" ref={track}>
          {at !== null && at > win.from && <span class="plan-gone" style={place(win.from, at)} />}
          {layoutDay(timed.map((o) => ({ id: o.id, value: o.value })), day).filter((b) => b.to > win.from && b.from < win.to).map((b) => (
            <span key={b.id} class={`plan-ev ${b.value.kind}${sizeOf(b.to - b.from)}`} style={place(b.from, b.to, b.column, b.columns)}><b>{b.value.title}</b></span>
          ))}
          {plan.map((b) => (
            <span key={b.parts[0].thing.key} data-flip-key={b.parts[0].thing.key} style={place(minuteOf(b.start), minuteOf(b.end))}
              class={`plan-ev new${sizeOf((b.end - b.start) / MINUTE)}${b.parts.some((x) => x.thing.key === hot) ? " hot" : ""}`}><b>{b.title}</b></span>
          ))}
          {at !== null && at >= win.from && at < win.to && <span class="plan-now" style={place(at, at)} />}
        </div>
      </div>
    </div>
  );
}
