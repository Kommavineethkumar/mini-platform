// Team today: one card above the grid in a team workspace. Each person writes one line for today and everyone in the team sees the
// lines as they are written; under them, the team's shared events still to come (the reader's own view, never written to the
// room). App.tsx mounts it only while it is not hidden and nothing else asks for the first look. Words, days and what counts
// are in core/teamToday.ts, the room in teamTodayState.ts.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, MenuItem, Popover, useCollabRoom, useListMotion } from "@mini/kit";
import { LINE_MAX, linesNow, plain, togetherToday, whenWords, type ShownLine, type TeamLine } from "../core/teamToday";
import { SCHEDULE_APP } from "../core/briefing";
import type { Store } from "../store";
import { notices } from "../noticesState";
import { TeamToday, VIEW_ONLY } from "../teamTodayState";
import { modal } from "./ctx";
import { audience, showsAll } from "./Redacted";

const MENU_WIDTH = 240;
const SHOWN = 6;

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
  void audience.value; // subscribe: `redact` reads the current audience
  const now = store.minute.value;
  const { entries, peers, readOnly, status, room } = useCollabRoom<TeamLine, never>(team.room.value);
  const scope = team.scope.value;
  useEffect(() => team.prune(), [team, entries, status, now]);
  useEffect(() => { if (scope) void team.readSchedule(); }, [team, scope, now, store.decls.value]);
  const card = useRef<HTMLElement>(null);
  useEffect(() => { if (pressed) card.current?.querySelector<HTMLElement>(".tt-in, .tt-mine, button")?.focus(); }, []);

  if (!scope || status === "access-removed" || !showsAll("private")) return null;
  const me = scope.self?.id;
  const { mine, others } = linesNow(entries, me, now);
  // Until the room is open the shell's word on the role stands, so the box does not jump in later.
  const canWrite = room ? !readOnly : scope.capabilities.canWrite && !!me;
  const read = team.schedule.value;
  const together = read && showsAll(read.privacy) ? togetherToday(read.out, now) : { events: [], more: false };
  const here = new Set(peers.map((p) => p.id));
  const lines = !canWrite && mine ? [mine, ...others] : others;
  const some = lines.length > 0 || together.events.length > 0;
  if (!canWrite && !some) return null;
  if (team.failed.value && !room) return (
    <section class="tt-card" aria-labelledby="tt-title" data-testid="team-today">
      <h2 id="tt-title" class="sr">Team today</h2>
      <div class="tt-row">
        <p class="tt-view" role="status">Team today could not be opened.</p>
        <Button size="sm" onClick={() => { void team.retry().then(() => requestAnimationFrame(() => document.querySelector<HTMLElement>(".tt .tt-in, .tt .tt-mine, .tt button")?.focus())); }}>Try again</Button>
        <More store={store} />
      </div>
    </section>
  );
  return (
    <section ref={card} class="tt-card" aria-labelledby="tt-title" data-testid="team-today" data-mini-region="team-today" data-mini-region-label="Team today">
      <h2 id="tt-title" class={some ? "tt-title" : "sr"}>Team today</h2>
      <div class="tt-row">
        {canWrite ? <Mine team={team} mine={mine} now={now} offline={status === "offline"} /> : <p class="tt-view">{VIEW_ONLY}</p>}
        <More store={store} onRemove={mine && canWrite ? () => { void team.remove().then(() => card.current?.querySelector<HTMLElement>(".tt-in, .tt-mine")?.focus()); } : undefined} />
      </div>
      {lines.length > 0 && <Lines lines={lines} me={me} here={here} now={now} />}
      {together.events.length > 0 && (
        <div class="tt-next">
          <h3 class="wu-h" id="tt-next">Together today</h3>
          <ul class="wu-lines" aria-labelledby="tt-next">
            {together.events.map((e) => (
              <li key={`${e.id}:${e.at}`}>
                <button type="button" class="wu-line" title="Open Schedule" onClick={() => store.open({ app: SCHEDULE_APP, view: "main" })}>
                  <span class="wu-when num">{e.time}</span><span class="wu-line-t" dir="auto">{e.title}</span>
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

function Lines({ lines, me, here, now }: { lines: ShownLine[]; me: string | undefined; here: ReadonlySet<string>; now: number }) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const shown = all ? lines : lines.slice(0, SHOWN);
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
      {lines.length > SHOWN && <span class="tt-all"><Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${lines.length}`}</Button></span>}
    </>
  );
}

function More({ store, onRemove }: { store: Store; onRemove?: () => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const pick = (fn: () => void) => () => { setMenu(null); fn(); };
  const hide = () => {
    store.showTeam(false);
    store.say("Team today is hidden for you. To show it again, press Edit, then More.", "info");
    // The way back is where the keyboard goes.
    document.querySelector<HTMLElement>('.bar [aria-keyshortcuts="E"]')?.focus();
  };
  return (
    <>
      <IconButton icon="more" label="More for Team today" haspopup="menu" expanded={!!menu} onClick={(e) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setMenu(menu ? null : { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 });
      }} />
      {menu && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="More for Team today" onClose={() => setMenu(null)}>
          {notices(store).canWrite.value && <MenuItem icon="pin" onClick={pick(() => { modal.value = { t: "notice" }; })}>Put up a notice…</MenuItem>}
          {onRemove && <MenuItem icon="trash" onClick={pick(onRemove)}>Remove my line</MenuItem>}
          <MenuItem icon="eyeoff" onClick={pick(hide)}>Hide Team today</MenuItem>
        </Popover>
      )}
    </>
  );
}
