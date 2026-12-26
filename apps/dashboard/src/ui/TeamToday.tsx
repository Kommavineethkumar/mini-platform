// Team today: one card above the grid in a team workspace. Each person writes one line for today and everyone in the team sees the
// lines as they are written; under them, who is away and whose turn it is (Duties.tsx), and the team's shared events still to come (the reader's own view, never written to the
// room). One press on its head turns it, in place, to the team's week (TeamWeek.tsx) and back. App.tsx mounts it only while it is not hidden and nothing else asks for the first look. Words, days and what counts
// are in core/teamToday.ts, the room in teamTodayState.ts.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, MenuItem, useCollabRoom, useListMotion, useMakesRoom } from "@mini/kit";
import { LINE_MAX, linesNow, plain, togetherToday, whenWords, type ShownLine, type TeamLine } from "../core/teamToday";
import { SCHEDULE_APP } from "../core/briefing";
import { awayDays, awayToday } from "../core/duties";
import { CHECKIN_APP } from "../core/closeDay";
import { handedOver } from "../core/handedOver";
import { nextOffered, showsNow, type Shows } from "../core/teamWeek";
import { duties } from "../dutiesState";
import type { Store } from "../store";
import { TeamToday, VIEW_ONLY } from "../teamTodayState";
import { turnTo, turned } from "../teamWeekState";
import { toBar } from "./ctx";
import { AwayLine, DutyLines, HandedLines } from "./Duties";
import { useWanted } from "./goto";
import { ForEveryone, MoreMenu } from "./MoreMenu";
import { audience, showsAll } from "./Redacted";
import { TeamWeek } from "./TeamWeek";

/** Lines before "Show all"; fewer while the team has duties, so the card stays about as high. */
const SHOWN = 6, SHOWN_BESIDE = 4;
const TITLE: Record<Shows, string> = { today: "Team today", this: "Team this week", next: "Team next week" };

/** The card, once the Dashboard has been on screen: a page opened out of sight joins no room. */
export function TeamTodayCard({ store, pressed }: { store: Store; /** Opened by a press: the keyboard goes to the box. */ pressed?: boolean }) {
  const away = store.hiddenSince.value !== null;
  const [seen, setSeen] = useState(!away);
  useEffect(() => { if (!away) setSeen(true); }, [away]);
  return seen ? <Card store={store} pressed={pressed} /> : null;
}

function Card({ store, pressed }: { store: Store; pressed?: boolean }) {
  const team = useMemo(() => new TeamToday(store), [store]);
  useEffect(() => () => team.dispose(), [team]);
  const round = useMemo(() => duties(store), [store]);
  useEffect(() => round.hold(), [round]);
  void audience.value; // subscribe: `redact` reads the current audience
  const now = store.minute.value, due = (round.rows.value?.length ?? 0) > 0;
  const { entries, peers, readOnly, status, room } = useCollabRoom<TeamLine, never>(team.room.value);
  const scope = team.scope.value;
  useEffect(() => team.prune(), [team, entries, status, now]);
  const at = turned(store), shows = showsNow(at.value, now);
  useEffect(() => { if (scope) void (shows === "today" ? team.readSchedule(due) : team.readWeek()); }, [team, scope, now, store.decls.value, due, shows]);
  useEffect(() => round.meet(entries), [round, entries]);
  useEffect(() => round.tick(), [round, round.rows.value, now, round.failed.value]);
  const card = useRef<HTMLElement>(null);
  const turn = (to: Shows) => { if (to === shows) return; byHand.current = true; turnTo(at, to, now); store.announce.value = TITLE[to]; };
  // The buttons of the head keep their places, and with them the keyboard. When the head comes or goes it is put where it went.
  const byHand = useRef(false);
  useEffect(() => {
    if (!byHand.current) return;
    byHand.current = false;
    const on = document.activeElement;
    if (on && on !== document.body && on.isConnected) return;
    const next = card.current?.querySelector<HTMLElement>(shows === "today" ? ".tt-in, .tt-mine, button" : ".tt-turn button");
    if (next) next.focus(); else toBar();
  }, [shows]);
  useWanted("duties", () => turn("today")); // a duty that is asked for has its line on today
  useEffect(() => { if (pressed) card.current?.querySelector<HTMLElement>(".tt-in, .tt-mine, button")?.focus(); }, []);

  if (!scope || status === "access-removed" || !showsAll("private")) return null;
  const me = scope.self?.id;
  const { mine, others } = linesNow(entries, me, now);
  // Until the room is open the shell's word on the role stands, so the box does not jump in later.
  const canWrite = room ? !readOnly : scope.capabilities.canWrite && !!me;
  const read = team.schedule.value;
  const together = read && showsAll(read.privacy) ? togetherToday(read.out, now) : { events: [], more: false };
  const away = read && showsAll(read.privacy) ? awayToday(read.out, now) : [], turns = round.list(now);
  const ahead = read && showsAll(read.privacy) ? awayDays(read.ahead) : [];
  const handed = away.length > 0 ? handedOver(team.handed.value, away) : [];
  const here = new Set(peers.map((p) => p.id));
  const lines = !canWrite && mine ? [mine, ...others] : others;
  const some = lines.length > 0 || together.events.length > 0 || turns.length > 0 || away.length > 0;
  if (shows === "today" && !canWrite && !some) return null;
  const turner = (
    <span class="tt-turn">
      <Button size="sm" kind="ghost" onClick={() => turn(shows === "today" ? "this" : "today")}>{shows === "today" ? "This week" : "Today"}</Button>
      {(shows !== "today" || nextOffered(now)) && <Button size="sm" kind="ghost" onClick={() => turn(shows === "next" ? "this" : "next")}>{shows === "next" ? "This week" : "Next week"}</Button>}
    </span>
  );
  if (shows !== "today") return (
    <section ref={card} class="tt" aria-labelledby="tt-title" data-testid="team-today" data-mini-region="team-today" data-mini-region-label="Team today">
      <div class="cu-head tt-head"><h2 id="tt-title" class="tt-title">{TITLE[shows]}</h2>{turner}<More store={store} /></div>
      {/* A line that was still being saved when the card was turned: its words wait on today. */}
      {team.problem.value && <p class="tt-problem" role="alert">{team.problem.value}</p>}
      <TeamWeek store={store} team={team} shows={shows} now={now} />
    </section>
  );
  if (team.failed.value && !room) return (
    <section class="tt" aria-labelledby="tt-title" data-testid="team-today">
      <h2 id="tt-title" class="sr">Team today</h2>
      <div key="row" class="tt-row">
        <p class="tt-view" role="status">Team today could not be opened.</p>
        <Button size="sm" onClick={() => { void team.retry().then(() => requestAnimationFrame(() => document.querySelector<HTMLElement>(".tt .tt-in, .tt .tt-mine, .tt button")?.focus())); }}>Try again</Button>
        <More store={store} />
      </div>
    </section>
  );
  const more = <More store={store} onWeek={some ? undefined : () => turn("this")} onRemove={mine && canWrite ? () => { void team.remove().then(() => card.current?.querySelector<HTMLElement>(".tt-in, .tt-mine")?.focus()); } : undefined} />;
  return (
    <section ref={card} class="tt" aria-labelledby="tt-title" data-testid="team-today" data-mini-region="team-today" data-mini-region-label="Team today">
      {/* The menu stands beside the title, as in the cards around it. With nothing written the title is not drawn, so it stands beside the box. */}
      {some ? <div class="cu-head tt-head"><h2 id="tt-title" class="tt-title">{TITLE.today}</h2>{turner}{more}</div> : <h2 id="tt-title" class="sr">Team today</h2>}
      <div key="row" class="tt-row">
        {canWrite ? <Mine team={team} mine={mine} now={now} offline={status === "offline"} /> : <p class="tt-view">{VIEW_ONLY}</p>}
        {!some && more}
      </div>
      {lines.length > 0 && <Lines lines={lines} me={me} here={here} now={now} most={turns.length > 0 ? SHOWN_BESIDE : SHOWN} />}
      {away.length > 0 && <AwayLine away={away} />}
      {handed.length > 0 && <HandedLines handed={handed} onOpen={() => store.open({ app: CHECKIN_APP, view: "main" })} />}
      {turns.length > 0 && <DutyLines team={round} list={turns} away={ahead} now={now} />}
      {together.events.length > 0 && (
        <div class="tt-next">
          <h3 class="wu-h" id="tt-next">Together today</h3>
          <ul class="wu-lines" aria-labelledby="tt-next">
            {together.events.map((e) => (
              <li key={`${e.id}:${e.at}`}>
                <button type="button" class="wu-line" title="Open Schedule" onClick={() => store.open({ app: SCHEDULE_APP, view: "main" })}>
                  <span class="wu-when num">{e.time}</span><span class="tt-event"><span class="wu-line-t" dir="auto">{e.title}</span>{e.late && <span class="tt-late" dir="auto">{e.late}</span>}</span>
                </button>
              </li>
            ))}
            {together.more && <li><button type="button" class="wu-line tt-quiet" onClick={() => store.open({ app: SCHEDULE_APP, view: "main" })}>More today in Schedule</button></li>}
          </ul>
        </div>
      )}
    </section>
  );
}

/** The person's own line: a box until it is written, then the words, which open the box again. */
function Mine({ team, mine, now, offline }: { team: TeamToday; mine: ShownLine | null; now: number; offline: boolean }) {
  const draft = team.draft.value, problem = team.problem.value, busy = team.busy.value;
  const writing = draft !== null || !mine;
  const text = draft ?? "";
  // Who will see it is said once the person is at the box, and stays put so nothing moves under the pointer as they leave it.
  const [told, setTold] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useMakesRoom(box, writing ? "box" : "words");
  // The box and the words take each other's place: the keyboard goes to the one that is there now.
  const follow = useRef(false);
  useEffect(() => {
    if (!writing) setTold(false);
    if (!follow.current) return;
    follow.current = false;
    box.current?.querySelector<HTMLElement>(".tt-in, .tt-mine")?.focus();
  }, [writing]);
  const save = () => {
    const stays = !plain(team.draft.peek() ?? "", LINE_MAX);
    follow.current = !stays;
    void team.save().then((ok) => { if (!ok || stays) { follow.current = false; box.current?.querySelector<HTMLElement>(".tt-in")?.focus(); } });
  };
  const cancel = () => { follow.current = !!mine; team.cancel(); };

  if (!writing) {
    const when = whenWords(mine.at, now);
    return (
      <div ref={box} class="tt-own">
        <button type="button" class="tt-mine" onClick={() => { follow.current = true; team.draft.value = mine.text; }}>
          <span class="tt-name">You</span>
          <span class="tt-text" dir="auto">{mine.text}</span>
          <span class="sr">Edit your line</span>
          <span class="tt-pen"><Icon name="edit" size={13} /></span>
        </button>
        {offline && mine.pending ? <span class="tt-meta" role="status">Sent when Mini is back online</span> : when && <span class="tt-meta num">{when}</span>}
      </div>
    );
  }
  const changed = plain(text, LINE_MAX) !== (mine?.text ?? "");
  return (
    <div ref={box} class="tt-own tt-form">
      <input class="inp tt-in" type="text" dir="auto" maxLength={LINE_MAX} value={text} placeholder="What are you on today?" aria-label="What are you on today?"
        aria-describedby={problem ? "tt-problem tt-hint" : "tt-hint"} aria-invalid={problem ? true : undefined} autocomplete="off"
        onFocus={() => setTold(true)} onInput={(e) => { team.draft.value = e.currentTarget.value; team.problem.value = ""; }}
        onKeyDown={(e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") { e.preventDefault(); if (!e.repeat && (mine || plain(e.currentTarget.value, LINE_MAX))) save(); }
          else if (e.key === "Escape" && draft !== null) { e.preventDefault(); e.stopPropagation(); cancel(); }
        }} />
      {mine && <Button kind="ghost" onClick={cancel}>Cancel</Button>}
      {changed && <Button kind="primary" busy={busy} disabled={busy} onClick={save}>{plain(text, LINE_MAX) ? "Save" : "Remove"}</Button>}
      {problem && <p id="tt-problem" class="tt-problem" role="alert">{problem}</p>}
      <p id="tt-hint" class={told || draft !== null ? "tt-hint" : "sr"}>{`Everyone in ${team.place()} sees your line until midnight, and whether your Dashboard is open.`}</p>
    </div>
  );
}

function Lines({ lines, me, here, now, most }: { most: number; lines: ShownLine[]; me: string | undefined; here: ReadonlySet<string>; now: number }) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const shown = all ? lines : lines.slice(0, most);
  useListMotion(list, shown.map((l) => l.id));
  return (
    <>
      <ul ref={list} class="tt-lines" id="tt-lines" aria-label="What your team is on">
        {shown.map((l) => {
          const when = whenWords(l.at, now);
          return (
            <li key={l.id} data-flip-key={l.id} class="tt-line line-in">
              <span class="tt-name" dir="auto">{l.id === me ? "You" : l.name}</span>
              <span class="tt-text" dir="auto">{l.text}</span>
              {(when || (here.has(l.id) && l.id !== me)) && (
                <span class="tt-meta">
                  {here.has(l.id) && l.id !== me && <span class="tt-here"><i aria-hidden="true" />Here now</span>}
                  {when && <span class="num">{when}</span>}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {lines.length > most && <span class="tt-all"><Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${lines.length}`}</Button></span>}
    </>
  );
}

function More({ store, onWeek, onRemove }: { store: Store; /** Where the head, which has it, is not drawn. */ onWeek?: () => void; onRemove?: () => void }) {
  const hide = () => {
    store.showTeam(false);
    store.say("Team today is hidden for you. To show it again, press Edit, then More.", "info");
    toBar(); // the way back is there
  };
  return (
    <MoreMenu label="More for Team today">{(pick) => (
      <>
        <ForEveryone store={store} pick={pick} />
        {onWeek && <MenuItem icon="cal" onClick={pick(onWeek)}>This week</MenuItem>}
        <MenuItem icon="eyeoff" onClick={pick(hide)}>Hide Team today</MenuItem>
        {onRemove && <MenuItem icon="trash" danger onClick={pick(onRemove)}>Remove my line</MenuItem>}
      </>
    )}</MoreMenu>
  );
}
