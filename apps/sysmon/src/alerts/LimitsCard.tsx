// "Limits": the person says how much is too much, and Mini tells them once when it goes on for a while. Off until they turn it on.
// At rest it answers "is something over?", with what helps; the choosing opens in its place. Everything here is about Mini only.
import { Button, Checkbox, Chip, EmptyPanel, Icon, LinkButton, MenuItem, Popover, Range } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { bytes, cpu as pct, duration, plural, share } from "../core/format";
import type { Metric } from "../timeline/read";
import { usualOf, when } from "../timeline/read";
import { DAY } from "../timeline/record";
import { PartLink } from "../part/PartLink";
import { type MoreRow, PageMore } from "../ui/PageMore";
import { type Alerts, nowOf } from "./feed";
import type { LimitsProps } from "./Limits";
import { type AlertState, type Episode, openOf, QUIET_HOUR, QUIET_WEEK, scaleOf, suggest, tomorrow, type What, WHATS } from "./model";
import { amountWords, helpFor, NAMES, overWords, pastSub, pastTitle, warnOf } from "./words";
import "./alerts.css";

/** Past alerts in sight before "more". */
const SHOWN = 3;
const short = (v: number, what: What) => (what === "cpu" ? pct(v) : bytes(v));

type Draft = Record<What, { on: boolean; at: number }>;

/** Choosing the limits: one row for each, with what is usual drawn under the slider. */
function Form({ alerts, live, first, busy, onSave, onCancel }: { alerts: Alerts; live: LimitsProps["live"]; first: boolean; busy: boolean; /** Of limits that are on, only the ones that were changed. */ onSave: (at: Partial<Record<What, number | null>>) => void; onCancel: () => void }) {
  const record = alerts.feed.record, snap = live.snap, now = nowOf(live, alerts.feed) ?? { mem: 0, cpu: 0, disk: null };
  const computer = { memory: snap?.host.totalMemoryBytes ?? 8 * 1024 ** 3, cores: snap?.host.cores ?? 1 };
  // Where it starts, and how far each slider goes, are settled when the choosing opens: neither moves under a person's hand.
  const start = useMemo(() => {
    const s = suggest(record, computer, now), kept = alerts.state?.limits, own = WHATS.some((w) => kept?.[w]), draft = {} as Draft;
    for (const w of WHATS) draft[w] = { on: !own || (kept?.[w] ?? null) !== null, at: kept?.[w]?.at ?? s.at[w] };
    const scale = (w: What) => scaleOf(w, computer, [s.at[w], draft[w].at, now[w] ?? 0]);
    return { suggested: s, own, draft, scale: { mem: scale("mem"), cpu: scale("cpu"), disk: scale("disk") } };
  }, []);
  const usual = useMemo(() => ({ mem: usualOf(record?.slots ?? [], "mem"), cpu: usualOf(record?.slots ?? [], "cpu"), disk: null }), []);
  const [draft, setDraft] = useState(start.draft), form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => { form.current?.querySelector<HTMLElement>("input")?.focus({ preventScroll: true }); form.current?.closest("section")?.scrollIntoView?.({ block: "nearest" }); }, []);
  const set = (w: What, next: Partial<Draft[What]>) => setDraft((d) => ({ ...d, [w]: { ...d[w], ...next } }));
  const none = WHATS.every((w) => !draft[w].on), differs = WHATS.some((w) => draft[w].on && draft[w].at !== start.suggested.at[w]);
  const save = () => {
    const of = (d: Draft, w: What) => (d[w].on ? d[w].at : null);
    onSave(Object.fromEntries(WHATS.filter((w) => first || of(draft, w) !== of(start.draft, w)).map((w) => [w, of(draft, w)])));
  };
  const since = record?.slots[0]?.from, days = since ? Math.round((alerts.now() - since) / DAY) : 0;
  const about = (w: What): string => {
    const u = usual[w];
    if (w === "disk") return now.disk === null ? "Mini is still counting its folders." : `Mini's folders take ${bytes(now.disk)} now. They are measured every three hours.`;
    const often = u ? `Usually ${short(u.low, w)} to ${short(u.high, w)}. ` : "";
    return w === "mem" ? `${often}This limit is ${share(draft.mem.at, computer.memory)} of this computer's memory.` : `${often}100% is one processor core kept fully busy; this computer has ${plural(computer.cores, "core")}.`;
  };
  return (
    <form ref={form} class="lim-form" aria-label={first ? "Set limits" : "Change limits"} onSubmit={(e) => { e.preventDefault(); if (!none && !busy) save(); }}
      onKeyDown={(e) => { if (e.key === "Escape" && !busy) { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
      <p class="muted lim-small">{start.own ? (first ? "These are the limits you had." : "What you change counts from when you save it.")
        : start.suggested.learned ? `These start well above what is usual for Mini here, going by ${days > 1 ? `the last ${plural(Math.min(7, days), "day")}` : "the last hours"}.`
        : "Mini has not recorded enough yet to know what is usual here, so these are a careful guess. Look at them again in a day or two."}</p>
      {WHATS.map((w) => {
        const s = start.scale[w], row = draft[w], u = usual[w], at = (v: number) => `${Math.min(100, Math.max(0, ((v - s.min) / (s.max - s.min)) * 100))}%`, warn = row.on ? warnOf(w, row.at, now[w], u) : null;
        return (
          <div key={w} class="lim-row" data-off={row.on ? undefined : ""}>
            <div class="lim-row-h">
              <Checkbox checked={row.on} onChange={(on) => set(w, { on })} label={NAMES[w]} />
              <span class="num lim-v" aria-hidden="true">{row.on ? amountWords(row.at, w) : "No limit"}</span>
            </div>
            {row.on && <>
              <Range ariaLabel={`${NAMES[w]} limit`} value={row.at} min={s.min} max={s.max} step={s.step} showValue={false} format={(v) => amountWords(v, w)} onInput={(v) => set(w, { at: v })} />
              <div class="lim-scale" aria-hidden="true">
                {u && <span class="lim-usual" style={{ insetInlineStart: at(u.low), width: `max(3px, calc(${at(u.high)} - ${at(u.low)}))` }} />}
                {now[w] !== null && <span class="lim-now" style={{ insetInlineStart: at(now[w] ?? 0) }} />}
              </div>
              <p class="muted lim-small">{about(w)}</p>
              {warn && <p class="lim-small lim-warn"><Icon name="info" size={13} /><span>{warn}</span></p>}
            </>}
          </div>
        );
      })}
      <ul class="lim-legend muted" aria-hidden="true">{(usual.mem || usual.cpu) && <li><span class="lim-k lim-k-usual" />Usual</li>}<li><span class="lim-k lim-k-now" />Now</li></ul>
      <div class="row-gap">
        <Button kind="primary" type="submit" disabled={none || busy}>{busy ? "Saving…" : first ? "Turn on" : "Save"}</Button>
        <Button disabled={busy} onClick={onCancel}>Cancel</Button>
        {differs && <Button kind="ghost" disabled={busy} onClick={() => setDraft((d) => ({ mem: { ...d.mem, at: start.suggested.at.mem }, cpu: { ...d.cpu, at: start.suggested.at.cpu }, disk: { ...d.disk, at: start.suggested.at.disk } }))}>Use suggested values</Button>}
      </div>
      {none && <p class="muted lim-small">{first ? "Choose at least one." : "Choose at least one, or turn limits off under More."}</p>}
    </form>
  );
}

/** How close Mini is to each limit: the bar is full at the limit. */
function Meters({ state, now }: { state: AlertState; now: { mem: number; cpu: number; disk: number | null } | null }) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets.
    <ul class="lim-meters" role="list" aria-label="Your limits">
      {WHATS.map((w) => {
        const l = state.limits[w], v = now?.[w] ?? null;
        if (!l) return null;
        const over = v !== null && v > l.at;
        return (
          <li key={w} data-over={over ? "" : undefined}>
            <span class="lim-n">{NAMES[w]}</span>
            <span class="lim-bar" aria-hidden="true"><span style={{ width: `${v === null ? 0 : Math.max(1, Math.min(100, (v / l.at) * 100))}%` }} /></span>
            <span class="num lim-f"><b>{v === null ? "Not measured yet" : short(v, w)}</b> <span class="muted">limit {short(l.at, w)}</span></span>
          </li>
        );
      })}
    </ul>
  );
}

const QUIET: { label: string; until: (now: number) => number }[] = [
  { label: "For an hour", until: (n) => n + QUIET_HOUR },
  { label: "Until tomorrow morning", until: tomorrow },
  { label: "For a week", until: (n) => n + QUIET_WEEK },
];
function QuietButton({ onPick, now }: { onPick: (until: number) => void; now: () => number }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <Button size="sm" haspopup="menu" expanded={at !== null} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: r.left, y: r.bottom + 4 }); }}>Keep quiet…</Button>
      {at && <Popover x={at.x} y={at.y} width={220} label="Keep quiet" onClose={() => setAt(null)}>{QUIET.map((q) => <MenuItem key={q.label} onClick={() => { setAt(null); onPick(q.until(now())); }}>{q.label}</MenuItem>)}</Popover>}
    </>
  );
}

export function LimitsCard({ alerts, live, openPage, openLibrary, openPart, weekly }: LimitsProps & { alerts: Alerts }) {
  const [, bump] = useState(0), feed = alerts.feed;
  useEffect(() => { const again = () => bump((n) => n + 1), a = alerts.subscribe(again), f = feed.subscribe(again); return () => { a(); f(); }; }, [alerts]);
  const [choosing, setChoosing] = useState(false), [busy, setBusy] = useState(false), [all, setAll] = useState(false);
  const [said, setSaid] = useState<{ text: string; ok: boolean } | null>(null), card = useRef<HTMLElement>(null);
  useEffect(() => { if (!said?.ok) return; const t = setTimeout(() => setSaid(null), 8000); return () => clearTimeout(t); }, [said]);
  const state = alerts.state, now = alerts.now(), using = nowOf(live, feed);
  /** The keyboard goes on from the button that opened the choosing, or from the first one there is. */
  const back = () => setTimeout(() => (card.current?.querySelector<HTMLElement>("[data-main] button") ?? card.current?.querySelector<HTMLElement>("button"))?.focus(), 0);
  const attempt = async (f: () => Promise<unknown>, done: string, after?: () => void) => {
    setBusy(true); setSaid(null);
    try { await f(); setSaid({ text: done, ok: true }); after?.(); } catch (e) { setSaid({ text: (e as Error).message || "That did not work. Try again.", ok: false }); }
    setBusy(false);
  };

  const rows: MoreRow[] = [], on = state?.on === true;
  if (on) rows.push({ label: "Turn off limits", icon: "bell", disabled: busy, onSelect: () => void attempt(() => alerts.turnOff(), "Limits are off.", () => { setChoosing(false); back(); }) });
  const past = [...(state?.episodes ?? [])].reverse();
  if (past.some((e) => e.to !== null)) rows.push({ label: "Clear past alerts", icon: "trash", disabled: busy, onSelect: () => void attempt(() => alerts.forget(), "Cleared the past alerts.") });
  // Another thing altogether, so it is named by what sets it apart and stays out of sight here (core/watch.ts).
  if (weekly) rows.push({ label: "Get a weekly check instead…", icon: "clock", onSelect: weekly });

  const live_ = on && state ? WHATS.flatMap((w) => { const e = openOf(state, w); return e ? [e] : []; }) : [], quiet = on && state !== null && state.quietUntil > now;
  const sub = on ? "Mini tells you when it goes over one of these for ten minutes, and when it is back to normal." : "Mini can tell you when it uses too much memory, processor or disk for a while.";
  const shell = (children: preact.ComponentChildren) => (
    <section ref={card} class="card lim" aria-label="Limits">
      <header class="card-h"><div><h2>Limits</h2><p class="muted">{sub}</p></div>{rows.length > 0 && <PageMore rows={rows} label="More for Limits" />}</header>
      {children}
      <div role="status" class={said?.ok ? undefined : "sr-only"}>{said?.ok && <p class="sm-said">{said.text}</p>}</div>
      {said && !said.ok && <p class="sm-said" role="alert" data-fail="">{said.text}</p>}
    </section>
  );
  if (alerts.failed && !state) return shell(<EmptyPanel size="compact" kind="error" title="Your limits could not be read." body="Try again in a moment." action={{ label: "Try again", onClick: () => void alerts.read() }} />);
  if (!state || !feed.record) return shell(<div class="lim-wait" aria-busy="true" />);

  const library = openLibrary && <> <LinkButton onClick={openLibrary}>Open in Library</LinkButton></>;
  // What limits cannot work without, one at a time, with the way to it.
  const stopped = live.taken ? <p class="lim-stop">Limits wait while System Monitor may not see how much Mini uses.{library}</p>
    : !feed.on ? <p class="lim-stop">Recording is off, and limits go by the record, so Mini cannot {on ? "check them" : "watch a limit"} now. <LinkButton onClick={() => void attempt(() => feed.setOn(true), "Recording. Limits work again in about ten minutes.", back)}>Start recording</LinkButton></p>
    : !feed.background ? <p class="lim-stop">System Monitor may not look by itself, so Mini cannot watch a limit. Allow its schedule to use limits.{library}</p>
    : !alerts.allowed ? <p class="lim-stop">System Monitor may not show notices, so what passes a limit is only listed here.{library}</p> : null;

  if (choosing) return shell(<Form alerts={alerts} live={live} first={!on} busy={busy} onCancel={() => { setChoosing(false); back(); }}
    onSave={(at) => void attempt(() => alerts.setLimits(at), on ? "Saved. Mini goes by the new limits from now." : "Limits are on.", () => { setChoosing(false); back(); })} />);
  const pastList = past.length > 0 && <Past list={all ? past : past.slice(0, SHOWN)} now={now} more={past.length - SHOWN} all={all} onAll={() => setAll(!all)} onOpen={(e) => feed.open({ what: e.what as Metric, at: e.topAt })} />;
  if (!on) return shell(<>
    {stopped}
    {(feed.on && feed.background && !live.taken) && <div data-main=""><Button onClick={() => { setSaid(null); setChoosing(true); }}>Set limits…</Button></div>}
    {pastList}
  </>);

  // Passed a moment ago: true, and not yet something to be told about.
  const just = WHATS.filter((w) => { const l = state.limits[w], v = using?.[w] ?? null; return l && v !== null && v > l.at && !openOf(state, w); });
  const calm = just.length ? `${just.map((w, i) => (i ? NAMES[w].toLowerCase() : NAMES[w])).join(" and ")} ${just.length > 1 ? "are" : "is"} over your limit right now.` : "Mini is within your limits.";
  const worst = live_[0], help = worst ? helpFor(worst) : null, go = help?.go;
  return shell(<>
    {stopped}
    {!stopped || !alerts.allowed ? <div class="lim-say" data-over={worst ? "" : undefined} data-just={!worst && just.length ? "" : undefined}>
      <span class="lim-ic" aria-hidden="true"><Icon name={worst ? "warn" : just.length ? "clock" : "check"} size={16} /></span>
      <div>
        <p><b>{worst ? overWords(worst, now) : calm}</b></p>
        {!worst && just.length > 0 && <p class="muted">{quiet || alerts.dnd ? "If that goes on, it is listed here." : just.every((w) => w === "disk") ? "Mini tells you at its next look." : "Mini tells you if that goes on for ten minutes."}</p>}
        {live_.slice(1).map((e) => <p key={e.id}>{overWords(e, now)}</p>)}
        {help && <p class="muted">{help.help}{worst?.part && worst.what !== "disk" && openPart && <> <PartLink part={worst.part} open={openPart}>See {worst.part} over time</PartLink></>}</p>}
      </div>
      {go && openPage && <Button size="sm" onClick={() => openPage(go.page)}>{go.label}</Button>}
    </div> : null}
    <Meters state={state} now={live.taken ? null : using} />
    <div class="row-gap">
      <span data-main=""><Button size="sm" onClick={() => { setSaid(null); setChoosing(true); }}>Change limits…</Button></span>
      {!quiet && <QuietButton now={() => alerts.now()} onPick={(until) => void attempt(() => alerts.quiet(until), `Quiet until ${when2(until, now)}.`, back)} />}
      {quiet && <p class="lim-small">Quiet until {when2(state.quietUntil, now)}. What passes a limit is still listed here. <LinkButton onClick={() => void attempt(() => alerts.quiet(0), "Mini tells you again.", back)}>End quiet</LinkButton></p>}
    </div>
    {pastList}
    <p class="muted lim-small">
      {alerts.dnd && !quiet ? "Do Not Disturb is on, so notices wait until it is off. " : ""}
      {alerts.outside === true ? "The notice shows in Mini, or as a notification of your computer when you are not in Mini." : <>The notice shows in Mini's window{alerts.outside === false ? " only" : ""}.{alerts.outside === false && openPage && <> <LinkButton onClick={() => openPage({ view: "settings", params: { section: "notifications" } })}>Show it outside Mini too</LinkButton>.</>}</>}
      {" "}Mini has to be running. It checks every five minutes{state.limits.disk ? ", and measures disk every three hours" : ""}.
    </p>
  </>);
}

/** A time to come, as short as it can be: `5:30 PM`, `Sunday, 8:00 AM`. */
function when2(t: number, now: number): string {
  const same = new Date(t).toDateString() === new Date(now).toDateString(), time = when(t, t);
  return same ? time : t - now < 2 * DAY && new Date(now + DAY).toDateString() === new Date(t).toDateString() ? `tomorrow, ${time}` : `${new Date(t).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}, ${time}`;
}

/** Also on the page of one part (part/PartPage.tsx), with that part's own. */
export function Past({ list, now, more, all, onAll, onOpen }: { list: readonly Episode[]; now: number; more: number; all: boolean; onAll: () => void; onOpen: (e: Episode) => void }) {
  return (
    <div class="lim-past">
      <h3>Last seven days</h3>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      <ul role="list" aria-label="Past alerts">
        {list.map((e) => (
          <li key={e.id}>
            <button type="button" onClick={() => onOpen(e)} title="Show this moment in Over time">
              <span class="lim-dot" data-live={e.to === null ? "" : undefined} aria-hidden="true" />
              <span class="lim-past-t"><span>{pastTitle(e)}</span><span class="muted">{pastSub(e, now)}</span></span>
              <span class="num muted lim-past-d">{e.to === null ? "Now" : duration(Math.max(60_000, e.to - e.from))}</span>
              <Icon name="right" size={14} />
            </button>
          </li>
        ))}
      </ul>
      {more > 0 && <div><Chip pressed={all} onClick={onAll}>{all ? "Show fewer" : `${more} more`}</Chip></div>}
    </div>
  );
}
