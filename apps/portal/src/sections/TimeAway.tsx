// People, "Time away": what the person entered and whom they cover for, and under it who of the team is away in the coming weeks, as a
// strip of days by person or, in a narrow pane, as a list. Everybody enters only their own. The form is AwayForm.tsx, the words and
// the rows of the strip are ../timeAway.ts. In the strip the name is the one stop for the keyboard and says it all; a bar is for the pointer.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, IconButton, LinkButton, Pill, Section, Select } from "@mini/kit";
import { useNarrow } from "../fitTable";
import { toPortalError } from "../host";
import { Async, Avatar, EmptyState, Note, toast, type Resource } from "../kitx";
import { addDays, isoDay } from "../projects";
import { useSession } from "../session";
import { awayTodayWords, awayWords, cap, current, draftOf, endedNow, groups, inWords, isNow, isOver, lengthWords, longDay, spanWords, stripDays, stripRows, weekStart, type Away, type AwayRead } from "../timeAway";
import { addAway, answerCover, cancelAway, changeAway } from "../timeAwayApi";
import type { Person } from "../types";
import { tellAway } from "../useTimeAway";
import { bare, plural } from "../util";
import { AwayForm } from "./AwayForm";
import { Leaf } from "./AwayNote";

/** Weeks that fit side by side, so that a day keeps room for its number. */
const weeksIn = (width: number) => (width > 0 && width < 760 ? 2 : width > 0 && width < 980 ? 3 : 4);
const WEEKS_AHEAD = 52;
/** The column of names (--ta-name in timeAway.css). */
const NAME_PX = 190;
/** Rows before "Show all". */
const ROWS = 12;

/** One change at a time, then every place that shows it reads it again. */
function useAct() {
  const running = useRef(false), [busy, setBusy] = useState("");
  const act = async (key: string, run: () => Promise<unknown>, done?: () => void) => {
    if (running.current) return;
    running.current = true; setBusy(key);
    try { await run(); done?.(); }
    catch (e) { toast(toPortalError(e).message || "That did not go through. Try again.", "error"); }
    finally { running.current = false; setBusy(""); tellAway(); }
  };
  return { busy, act };
}

export function TimeAway({ res, now, people, teams, onPerson, asked }: {
  res: Resource<AwayRead | null>; now: Date; people: readonly Person[]; teams: readonly { value: string; label: string }[];
  onPerson: (userId: string) => void;
  /** A link that opens the form ("Say when you are away" on the reader's own sheet). */ asked?: unknown;
}) {
  const s = useSession(), me = bare(s.me.user.id);
  const [form, setForm] = useState<{ entry?: Away } | null>(null);
  const away = useMemo(() => res.data?.away ?? [], [res.data]), may = !!res.data?.mayEnter;
  useEffect(() => { if (asked && may) setForm({}); }, [asked, may]);
  const live = current(away, now), mine = live.filter((a) => bare(a.userId) === me), covering = live.filter((a) => a.cover && bare(a.cover.userId) === me);
  const over = [...away.filter((a) => bare(a.userId) === me && isOver(a, now)), ...(res.data?.earlier ?? [])];
  return (
    <Async res={res} rows={6}>
      {() => (<>
        {may && <Section title="Your time away" right={<Button kind="primary" icon="plus" haspopup="dialog" onClick={() => setForm({})}>Add time away</Button>}>
          {mine.length ? <ul class="ta-rows" aria-label="Your time away">{mine.map((a) => <Mine key={a.id} a={a} now={now} onChange={() => setForm({ entry: a })} />)}</ul>
            : <div class="ta-none">Nothing ahead. Say when you are away, so nobody waits for you.</div>}
          <Earlier rows={over} now={now} />
        </Section>}
        {covering.length > 0 && <Section title="You cover for" sub={`${covering.length}`}><Covering rows={covering} now={now} /></Section>}
        <Team away={away} now={now} people={people} teams={teams} onPerson={onPerson} more={!!res.data?.more} />
        {form && <AwayForm key={form.entry?.id ?? "new"} entry={form.entry} away={away} people={people} now={now} onClose={() => setForm(null)} />}
      </>)}
    </Async>
  );
}

// ---------------------------------------------------------------- the person's own

function Mine({ a, now, onChange }: { a: Away; now: Date; onChange: () => void }) {
  const s = useSession(), org = bare(s.org.id), { busy, act } = useAct(), here = isNow(a, now), ends = here ? endedNow(a, now) : undefined;
  const undo = (run: () => Promise<unknown>) => ({ label: "Undo", run: () => run().then(tellAway, (e: unknown) => { toast(toPortalError(e).message, "error"); }) });
  const cancel = () => act("cancel", () => cancelAway(org, a.id), () => toast("Your time away is cancelled", "ok", undo(() => addAway(org, draftOf(a)))));
  // Back sooner than they said: it ends yesterday, and one that began today goes.
  const back = () => (ends ? act("back", () => changeAway(org, a.id, { until: ends, untilNoon: false }), () => toast("Your team sees that you are here", "ok", undo(() => changeAway(org, a.id, { until: a.until, untilNoon: a.untilNoon })))) : cancel());
  return (
    <li class="ta-row"><Leaf day={a.from} now={here} />
      <div class="ta-row-main">
        <span class="ta-row-top">{spanWords(a, now)} <Pill kind={here ? "progress" : "neutral"}>{here ? "Away now" : inWords(a.from, now)}</Pill></span>
        <span class="ta-row-sub"><Facts of={[lengthWords(a), a.cover ? `${a.cover.name} covers` : !a.coverDeclined && !a.coverLeft && "Nobody covers"]} /></span>
        {a.note && <p class="ta-notewords">{a.note}</p>}
      </div>
      <div class="ta-row-acts">
        {here && <Button size="sm" busy={busy === "back"} disabled={!!busy} onClick={() => void back()}>I am back</Button>}
        <Button size="sm" disabled={!!busy} haspopup="dialog" label={`Change ${spanWords(a, now)}`} onClick={onChange}>Change</Button>
        <Button size="sm" kind="ghost" busy={busy === "cancel"} disabled={!!busy} label={`Cancel time away ${spanWords(a, now)}`} onClick={() => void cancel()}>Cancel it</Button>
      </div>
      {(a.coverDeclined || a.coverLeft) && <div class="ta-row-warn"><span>{a.coverDeclined ? `${a.coverDeclined.name} cannot cover these days.` : "Whoever covered can no longer do it."}</span><LinkButton haspopup="dialog" onClick={onChange}>Choose someone else</LinkButton></div>}
    </li>
  );
}

function Facts({ of }: { of: readonly (ComponentChildren | false)[] }) {
  return <>{of.filter(Boolean).map((x, i) => <span key={i}>{i > 0 && "· "}{x}</span>)}</>;
}

/** What is over, for the person alone, and for 90 days. */
function Earlier({ rows, now }: { rows: readonly Away[]; now: Date }) {
  const s = useSession(), org = bare(s.org.id), [open, setOpen] = useState(false), { busy, act } = useAct();
  if (!rows.length) return null;
  return (<>
    <div><LinkButton tone="muted" expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide earlier" : `Earlier (${rows.length})`}</LinkButton></div>
    {open && <>
      <ul class="portal-list" aria-label="Earlier time away">{rows.map((a) => <li key={a.id} class="portal-row">
        <span class="ell" style={{ flex: 1 }}>{spanWords(a, now)} <span class="muted">· {lengthWords(a)}</span></span>
        <IconButton icon="x" label={`Remove ${spanWords(a, now)}`} disabled={!!busy} onClick={() => void act(a.id, () => cancelAway(org, a.id))} />
      </li>)}</ul>
      <p class="hint" style={{ margin: 0 }}>Only you see these. They are deleted after 90 days.</p>
    </>}
  </>);
}

// ---------------------------------------------------------------- whom they cover for

/** For whom the reader covers and when. On Home only the ones they have not seen yet (HomeAway.tsx). */
export function Covering({ rows, now }: { rows: readonly Away[]; now: Date }) {
  const s = useSession(), org = bare(s.org.id), { busy, act } = useAct();
  return (
    <ul class="ta-rows" aria-label="People you cover for">{rows.map((a) => {
      const say = (answer: "seen" | "cannot") => act(`${a.id} ${answer}`, () => answerCover(org, a.id, answer), () => { if (answer === "cannot") toast(`${a.name} is told that you cannot cover`); });
      const fresh = a.coverSeen === false;
      return (
        <li key={a.id} class="ta-row"><Avatar name={a.name} size={36} />
          <div class="ta-row-main">
            <span class="ta-row-top">{fresh ? `${a.name} asks you to cover` : a.name} <Pill kind={isNow(a, now) ? "progress" : "neutral"}>{isNow(a, now) ? "Away now" : inWords(a.from, now)}</Pill></span>
            <span class="ta-row-sub"><Facts of={[cap(awayWords(a, now)), lengthWords(a)]} /></span>
            {a.note && <p class="ta-notewords">{a.note}</p>}
          </div>
          <div class="ta-row-acts">
            {fresh && <Button size="sm" busy={busy === `${a.id} seen`} disabled={!!busy} label={`I can cover for ${a.name}`} onClick={() => void say("seen")}>I can cover</Button>}
            <Button size="sm" kind="ghost" busy={busy === `${a.id} cannot`} disabled={!!busy} label={`I cannot cover for ${a.name}`} onClick={() => void say("cannot")}>I cannot</Button>
          </div>
        </li>
      );
    })}</ul>
  );
}

// ---------------------------------------------------------------- the team

function Team({ away, now, people, teams, onPerson, more }: { away: readonly Away[]; now: Date; people: readonly Person[]; teams: readonly { value: string; label: string }[]; onPerson: (userId: string) => void; more: boolean }) {
  const [team, setTeam] = useState(""), [weeks, setWeeks] = useState(0), [all, setAll] = useState(false);
  const [box, narrow, width] = useNarrow(560);
  const inTeam = useMemo(() => new Set(people.filter((p) => p.teams?.some((t) => t.workspaceId === team)).map((p) => bare(p.userId))), [people, team]);
  const shown = team ? away.filter((a) => inTeam.has(bare(a.userId))) : away;
  const today = current(shown, now).filter((a) => isNow(a, now));
  const span = weeksIn(width), first = weekStart(now, weeks), { days, months } = stripDays(first, span * 7, now), last = addDays(first, days.length - 1);
  const rows = stripRows(shown.filter((a) => !isOver(a, now) || a.until >= isoDay(now)), first, days.length), cut = all ? rows : rows.slice(0, ROWS);
  const next = current(shown, now).find((a) => a.from > last);
  /** How wide a bar is drawn, in pixels, so that it holds words only where they fit. */
  const wide = (b: { start: number; end: number }) => (((width || 900) - NAME_PX) / (days.length * 2)) * (b.end - b.start);
  return (
    <Section title="Your team">
      <div ref={box} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", minWidth: 0 }}>
        <div class="ta-tools">
          <div class="ta-today" role="status">
            {today.length > 0 && <span class="ta-faces" aria-hidden="true">{today.slice(0, 4).map((a) => <span key={a.id}><Avatar name={a.name} size={24} /></span>)}</span>}
            <span>{awayTodayWords(today.map((a) => a.name))}</span>
          </div>
          {!narrow && <div class="ta-range">
            {weeks > 0 && <Button size="sm" kind="ghost" onClick={() => setWeeks(0)}>Back to today</Button>}
            <IconButton icon="left" label="Earlier weeks" disabled={weeks === 0} onClick={() => setWeeks(Math.max(0, weeks - span))} />
            <b aria-live="polite">{spanWords({ from: first, until: last, fromNoon: false, untilNoon: false }, now)}</b>
            <IconButton icon="right" label="Later weeks" disabled={weeks + span >= WEEKS_AHEAD} onClick={() => setWeeks(weeks + span)} />
          </div>}
          {teams.length > 1 && <Select ariaLabel="Workspace" width={180} value={team} options={[{ value: "", label: "All workspaces" }, ...teams]} onChange={setTeam} />}
        </div>
        {narrow ? <TeamList away={shown} now={now} onPerson={onPerson} filtered={!!team} />
          : <div class="ta-strip" style={{ "--ta-days": days.length }}>
            <div class="ta-halves ta-ground" aria-hidden="true">{days.map((d) => <i key={d.day} data-off={d.off ? "" : undefined} data-today={d.today ? "" : undefined} data-week={d.weekStart ? "" : undefined} />)}</div>
            <div class="ta-head" aria-hidden="true"><span>{rows.length ? plural(rows.length, "person", "people") : ""}</span>
              <div class="ta-halves">
                {months.map((m) => <span key={m.key} class="ta-month" style={{ gridColumn: `span ${m.days * 2}` }}>{m.label}</span>)}
                {days.map((d) => <span key={d.day} class="ta-day" title={longDay(d.day)} data-off={d.off ? "" : undefined} data-today={d.today ? "" : undefined}><small>{d.letter}</small><b>{d.num}</b></span>)}
              </div>
            </div>
            {rows.length ? <ul class="ta-people" aria-label="Who is away in these weeks">{cut.map((r) => (
              <li key={r.userId} class="ta-person">
                <button type="button" class="ta-who" aria-label={`${r.name}, away ${r.bars.map((b) => [spanWords(b.away, now), b.away.cover && `${b.away.cover.name} covers`].filter(Boolean).join(", ")).join("; ")}`} onClick={() => onPerson(r.userId)}><Avatar name={r.name} size={24} /><span class="ell">{r.name}</span></button>
                <div class="ta-halves">{r.bars.map((b) => {
                  const words = spanWords(b.away, now), size = wide(b), cover = b.away.cover;
                  return (
                    <button key={b.away.id} type="button" tabIndex={-1} class="ta-bar" style={{ gridColumn: `${b.start} / ${b.end}` }} data-now={isNow(b.away, now) ? "" : undefined} data-before={b.before ? "" : undefined} data-after={b.after ? "" : undefined}
                      title={[words, cover && `${cover.name} covers`].filter(Boolean).join(". ")} aria-label={[`${r.name}, away ${words}`, cover && `${cover.name} covers`].filter(Boolean).join(". ")} onClick={() => onPerson(r.userId)}>
                      {size >= 132 && <span class="ell">{size >= 230 && cover ? `${words} · ${cover.name} covers` : words}</span>}
                      {cover && size >= 44 && <Avatar name={cover.name} size={18} />}
                    </button>
                  );
                })}</div>
              </li>))}</ul>
              : <div class="ta-strip-none">Nobody{team ? " in this workspace" : ""} is away in these weeks.{next && <> {next.name} is {awayWords(next, now)}.</>}</div>}
          </div>}
        {!narrow && rows.length > ROWS && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${rows.length})`}</LinkButton></div>}
        {more && <Note>This organisation has more time away than fits here. The days that come first are shown.</Note>}
      </div>
    </Section>
  );
}

function TeamList({ away, now, onPerson, filtered }: { away: readonly Away[]; now: Date; onPerson: (userId: string) => void; filtered: boolean }) {
  const list = groups(away, now);
  if (!list.length) return <EmptyState icon="cal" title="Nobody is away" sub={filtered ? "Nobody in this workspace has time away ahead." : "Time away that your team adds shows here."} />;
  return (
    <div class="ta-groups">{list.map((g) => (
      <div key={g.key} class="ta-group"><h4>{g.label}</h4>
        <ul class="ta-rows" aria-label={g.label}>{g.rows.map((a) => (
          <li key={a.id}><button type="button" class="portal-rowbtn" onClick={() => onPerson(bare(a.userId))}>
            <Avatar name={a.name} size={32} />
            <span class="ta-row-main"><b style={{ fontWeight: "var(--fw-semibold)" }}>{a.name}</b>
              <span class="ta-row-sub"><Facts of={[g.key === "now" ? cap(awayWords(a, now)) : spanWords(a, now), a.cover && `${a.cover.name} covers`]} /></span></span>
          </button></li>))}</ul>
      </div>))}
    </div>
  );
}
