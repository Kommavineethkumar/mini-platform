// Duties on Team today: one line each for whose turn it is and who comes then, the person's own first. A turn is handed over from the
// line's menu, in one press with Undo. Under them, one quiet line for who says in Schedule that they are away today. Who has which
// turn is in core/duties.ts, the days somebody is away and who covers them in core/dutyAway.ts, the room in dutiesState.ts, writing a duty in DutyDialog.tsx.
import { Fragment } from "preact";
import { useRef, useState } from "preact/hooks";
import { Button, MenuItem, useKeepFocus, useListMotion } from "@mini/kit";
import { awayFor, awayWords, changeWords, dayIn, dayText, thenWords, untilWords, type AwayNow, type AwaySpan, type Covered, type Duty, type Person, type Turn } from "../core/duties";
import { canHelp, coveredAhead, coveredWords, daysWords, gapIn, gapWords, helperFor, type Gap } from "../core/dutyAway";
import type { Handed } from "../core/handedOver";
import type { Duties } from "../dutiesState";
import { modal } from "./ctx";
import { useWanted } from "./goto";
import { MoreMenu } from "./MoreMenu";

/** Duties before "Show all". */
const SHOWN = 3;
const NOBODY: readonly AwaySpan[] = [];

export function DutyLines({ team, list, away, now }: { team: Duties; list: readonly Duty[]; away: readonly AwaySpan[]; now: number }) {
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null), lines = useRef<HTMLUListElement>(null);
  const me = team.me(), writes = team.canWrite.value;
  const mine = (d: Duty) => d.on && d.has.who.id === me;
  const sorted = [...list.filter(mine), ...list.filter((d) => !mine(d))], shown = all ? sorted : sorted.slice(0, SHOWN);
  useListMotion(lines, shown.map((d) => d.key));
  useWanted("duties", (key) => { if (!shown.some((d) => d.key === key)) setAll(true); });
  useKeepFocus(box); // a duty can go under the keyboard: removed here, or by somebody else
  // Without the Portal nobody can tell whether somebody is still away: then the lines claim nothing of it.
  const known = team.offline.value || team.failed.value ? NOBODY : away;
  const note = team.offline.value ? "Offline. Duties are as you last saw them." : team.failed.value ? "Duties are as you last saw them." : "";
  return (
    <div ref={box} class="tt-next">
      <h3 class="wu-h" id="du-title">Duties</h3>
      <ul ref={lines} class="tt-lines du-lines" id="du-lines" aria-labelledby="du-title">
        {shown.map((d) => <Line key={d.key} team={team} d={d} away={known} now={now} me={me} writes={writes} mine={mine(d)} />)}
      </ul>
      {list.length > SHOWN && <span class="tt-all"><Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer duties" : `Show all ${list.length} duties`}</Button></span>}
      {note && <p class="cu-note" role="status">{note}</p>}
    </div>
  );
}

function Line({ team, d, away, now, me, writes, mine }: { team: Duties; d: Duty; away: readonly AwaySpan[]; now: number; me: string | undefined; writes: boolean; mine: boolean }) {
  const { turn, has } = d, until = untilWords(d, now), then = thenWords(d, me, now), refused = team.refused.value[d.key];
  const known = [...d.people, turn.who, ...team.list(now).flatMap((x) => x.people)], gone = team.left(turn.who);
  const isAway = (p: Person) => awayFor(p, away, me, team.team.value, known), help = { away: isAway, left: (p: Person) => team.left(p), team: team.team.value, known };
  // The days nobody has: of this turn, unless its person has left altogether, and of the next one.
  const gaps = [gone ? null : gapIn(d, turn, isAway, now), team.left(d.next.who) ? null : gapIn(d, d.next, isAway, now)].filter((g) => g !== null);
  const heir = gone ? helperFor(d, { turn, next: false, who: turn.who, days: [dayText(dayIn(d.zone, now))], whole: true, until: "", cover: "" }, help) : null;
  return (
    <li class="du-line line-in" data-duty={d.key} data-flip-key={d.key} tabIndex={-1}>
      <span class="du-what">
        <span class="du-say">
          {mine ? <b class="du-name">Your turn: <bdi>{d.title}</bdi></b> : <><b class="du-name"><bdi>{d.title}</bdi>:</b> <bdi>{has.who.id === me ? "you" : has.who.name}</bdi></>}
          {has.handed && <>{mine ? " " : ", "}for <bdi>{has.by.id === me ? "you" : has.by.name}</bdi>{until && !mine ? "," : ""}</>}
          {until && ` ${until}`}{then && <span class="du-then">, {then}</span>}
        </span>
        {gone && (
          <span class="du-note">
            <span>{`${turn.who.name} is no longer in ${team.place()}.`}</span>
            {writes && heir && <Give of="this turn" d={d} p={heir} me={me} onClick={() => void team.pressed(d, () => team.hand(d, turn, heir))} />}
          </span>
        )}
        {gaps.map((g) => <Away key={g.turn.start} team={team} d={d} g={g} me={me} now={now} by={writes ? helperFor(d, g, help) : null} self={writes ? selfFor(team, g, help) : null} />)}
        {coveredAhead(d, now).map((c) => <span key={`${c.start} ${c.who.id}`} class="du-note"><span>{coveredWords(d, c, me, now)}</span></span>)}
        {refused && <span class="du-note du-why" role="alert">{refused}</span>}
      </span>
      {writes && <span class="cu-more"><LineMenu team={team} d={d} me={me} now={now} gone={d.people.filter((p) => team.left(p))} gaps={gaps} can={(p, g) => canHelp(p, g, help)} /></span>}
    </li>
  );
}

type Help = Parameters<typeof canHelp>[2];
const selfFor = (team: Duties, g: Gap, o: Help): Person | null => { const p = team.self(); return p && canHelp(p, g, o) ? p : null; };
/** Give what nobody has to somebody: the turn when all that is left of it is missing, otherwise only those days. */
const give = (team: Duties, d: Duty, g: Gap, p: Person) => void team.pressed(d, () => (g.whole ? team.hand(d, g.turn, p) : team.cover(d, g.turn, g.days, p)));

/** One press that gives something to somebody. `of`: what, as the button's full name says it. */
function Give({ of, days = 0, d, p, me, quiet, onClick }: { of: string; /** How many single days it is; none when it is a turn. */ days?: number; d: Duty; p: Person; me: string | undefined; quiet?: boolean; onClick: () => void }) {
  return (
    <Button size="sm" {...(quiet ? { kind: "ghost" as const } : {})} label={p.id === me ? `Take ${of} of ${d.title}` : `Hand ${of} of ${d.title} to ${p.name}`} onClick={onClick}>
      {p.id === me ? `Take ${days ? days > 1 ? "those days" : "that day" : of}` : <span class="du-cut">Hand {days > 1 ? "them" : "it"} to <bdi>{p.name}</bdi></span>}
    </Button>
  );
}
/** Days nobody has, and the obvious help: whom they named in Schedule, or whoever comes next and this person themselves. */
function Away({ team, d, g, me, now, by, self }: { team: Duties; d: Duty; g: Gap; me: string | undefined; now: number; by: Person | null; self: Person | null }) {
  const days = g.whole ? 0 : g.days.length, of = days ? daysWords(g.days, now) : g.next ? "the next turn" : "this turn";
  return (
    <span class="du-note">
      <span>{gapWords(g, me, now)}</span>
      {by && <Give of={of} days={days} d={d} p={by} me={me} onClick={() => give(team, d, g, by)} />}
      {by && self && by.id !== me && !g.cover && <Give of={of} days={days} d={d} p={self} me={me} quiet onClick={() => give(team, d, g, self)} />}
    </span>
  );
}

function LineMenu({ team, d, me, now, gone, gaps, can }: { team: Duties; d: Duty; me: string | undefined; now: number; gone: readonly Person[]; gaps: readonly Gap[]; can: (p: Person, g: Gap) => boolean }) {
  const { turn, next } = d, press = (run: () => Promise<string | null>) => void team.pressed(d, run);
  // Those who come next stand first; nobody is offered a turn who is not in the team any more.
  const at = d.people.findIndex((p) => p.id === turn.by.id), line = [...d.people.slice(at + 1), ...d.people.slice(0, at + 1)].filter((p) => !team.left(p));
  const others = (t: Turn) => line.filter((p) => p.id !== t.who.id && p.id !== me && !(t.handed && p.id === t.by.id));
  // Days nobody has can go to anybody who is there, and days that are covered go back.
  const today = dayText(dayIn(d.zone, now)), some = gaps.filter((g) => !g.whole), back = d.covered.flatMap((c): Covered[] => { const days = c.days.filter((x) => x >= today); return days.length && !team.left(c.for) ? [{ ...c, days }] : []; });
  const self = team.self();
  const mineNext = next.who.id === me && turn.who.id !== me, day = changeWords(d.zone, next.start, now);
  return (
    <MoreMenu label={`More for ${d.title}`} width={280}>{(pick) => (
      <>
        {some.map((g) => (
          <Fragment key={`d${g.days[0]}`}>
            {self && can(self, g) && <MenuItem icon="hand" onClick={pick(() => give(team, d, g, self))}>{`Take ${daysWords(g.days, now)}`}</MenuItem>}
            {line.filter((p) => p.id !== me && can(p, g)).map((p) => <MenuItem key={p.id} icon="right" onClick={pick(() => give(team, d, g, p))}>{`Hand ${daysWords(g.days, now)} to ${p.name}`}</MenuItem>)}
          </Fragment>
        ))}
        {back.map((c) => <MenuItem key={`b${c.start}${c.who.id}`} icon="history" onClick={pick(() => press(() => team.uncover(d, c)))}>{c.for.id === me ? `Take ${daysWords(c.days, now)} back` : `Give ${daysWords(c.days, now)} back to ${c.for.name}`}</MenuItem>)}
        {turn.who.id !== me && self && <MenuItem icon="hand" onClick={pick(() => press(() => team.hand(d, turn, self)))}>{d.on ? "Take this turn" : "Take the next turn"}</MenuItem>}
        {turn.handed && turn.by.id !== me && !team.left(turn.by) && <MenuItem icon="history" onClick={pick(() => press(() => team.giveBack(d, turn)))}>{`Give it back to ${turn.by.name}`}</MenuItem>}
        {next.who.id !== turn.who.id && !team.left(next.who) && <MenuItem icon="refresh" onClick={pick(() => press(() => team.swap(d, turn, next)))}>{turn.who.id === me ? `Swap with ${next.who.name}` : next.who.id === me ? `Swap with ${turn.who.name}` : `Swap ${turn.who.name} and ${next.who.name}`}</MenuItem>}
        {others(turn).map((p) => <MenuItem key={p.id} icon="right" onClick={pick(() => press(() => team.hand(d, turn, p)))}>{`Hand ${d.on ? "this turn" : "it"} to ${p.name}`}</MenuItem>)}
        {mineNext && others(next).map((p) => <MenuItem key={`n${p.id}`} icon="right" onClick={pick(() => press(() => team.hand(d, next, p)))}>{`Hand my turn from ${day} to ${p.name}`}</MenuItem>)}
        {gone.map((p) => <MenuItem key={`g${p.id}`} icon="x" onClick={pick(() => press(() => team.takeOut(d, p)))}>{`Take ${p.name} out of the order`}</MenuItem>)}
        <MenuItem icon="edit" onClick={pick(() => { modal.value = { t: "duty", key: d.key }; })}>Change…</MenuItem>
        <MenuItem icon="trash" danger onClick={pick(() => press(() => team.remove(d)))}>Remove for everyone</MenuItem>
      </>
    )}</MoreMenu>
  );
}

const HANDED_SHOWN = 3;
/** Who says that they are away today. It names nobody else, so it never says that the others are here. */
export function AwayLine({ away }: { away: readonly AwayNow[] }) {
  return <p class="du-away" dir="auto"><span class="du-name">Away:</span> {awayWords(away)}</p>;
}

/** What those who are away handed over, and who has it: a line each, which leads to Check-ins. */
export function HandedLines({ handed, onOpen }: { handed: readonly Handed[]; onOpen: () => void }) {
  return (
    <ul class="wu-lines du-handed" aria-label="Their work while they are away">
      {handed.slice(0, HANDED_SHOWN).map((h) => (
        <li key={h.name}>
          <button type="button" class="wu-line" title="Open Check-ins" onClick={onOpen}>
            <span class="wu-line-t" dir="auto"><span class="du-name">{h.yours ? "Your work:" : `${h.name}’s work:`}</span> {h.words}</span>
          </button>
        </li>
      ))}
      {handed.length > HANDED_SHOWN && <li><button type="button" class="wu-line tt-quiet" onClick={onOpen}>{`${handed.length - HANDED_SHOWN} more in Check-ins`}</button></li>}
    </ul>
  );
}
