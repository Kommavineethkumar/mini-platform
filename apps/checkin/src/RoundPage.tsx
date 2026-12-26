// Going round the check-ins together: the line at the top of the feed, the button that starts it, and the page that shows one
// person at a time. See round.ts and useRound.ts.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, ErrorNote, LinkButton, Pill, reducedMotion, settle, SETTLE_SM, useFocusScope, useOverlayHold, useTeamWords } from "@mini/kit";
import { awayLine, todayHere } from "./away";
import { explain, healthLabel, type Update } from "./core";
import { glance } from "./glance";
import { timeAgo } from "./recent";
import { listNames, passedOf, raised, type Person } from "./round";
import { EntryTalk } from "./Talk";
import type { Round } from "./useRound";
import type { Talk } from "./useTalk";

/** At the top of the feed: somebody is going round, or I stepped aside from it. `onAside`: the page is back, for the reason I left it. */
export function RoundLine({ round, onAside }: { round: Round; onAside(): void }) {
  const { going, inside, aside, over, leader } = round;
  const names = round.others.map(o => o.name);
  const said = aside ? (over ? "The round is over." : "You are still in the round.")
    : going && !inside ? (leader.id === round.me && (leader.here || !names.length) ? (leader.here ? "You are going round the check-ins in another window." : "You were going round the check-ins.")
      : leader.here || !names.length ? `${leader.name} is going round the check-ins.` : `${listNames(names)} ${names.length === 1 ? "is" : "are"} going round the check-ins.`) : "";
  useEffect(() => { if (aside) onAside(); }, [aside]);
  return <>
    <span class="sr-only" role="status">{said}</span>
    {said && <p class="round-line"><span aria-hidden="true">{said}</span>{" "}
      {aside ? <><LinkButton onClick={round.comeBack}>{over ? "See what was raised" : "Back to the round"}</LinkButton><LinkButton tone="muted" onClick={round.leave}>{over ? "Close" : "Leave it"}</LinkButton></>
        : <LinkButton label="Join the round" onClick={round.join}>Join</LinkButton>}</p>}
  </>;
}

/** Beside Recent check-ins, while nobody goes round. */
export function RoundStart({ round }: { round: Round }) {
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLSpanElement>(null), went = useRef(false);
  // The button is away while the round goes on, so the page gives the keyboard to its neighbour when I leave: it goes on to the
  // button it came from, unless it has been moved since.
  useEffect(() => {
    if (round.inside) { went.current = true; return; }
    if (!went.current || !round.canStart) return;
    went.current = false;
    const at = document.activeElement;
    if (!at || at === document.body || box.current?.parentElement?.contains(at)) box.current?.querySelector("button")?.focus();
  }, [round.inside, round.canStart]);
  if (!round.canStart) return null;
  return <>
    <span ref={box} class="round-start"><Button size="sm" title="Everyone who joins sees the same check-in, one person at a time" onClick={() => { setProblem(null); void round.start().then(setProblem); }}>Go round together</Button></span>
    {problem && <div class="round-problem"><ErrorNote error={problem} /></div>}
  </>;
}

interface Props { round: Round; talk: Talk; feed: Update[] | null; visible: boolean; onNotice(text: string): void }
export function RoundPage(p: Props) {
  return p.round.inside && !p.round.aside ? <Page {...p} /> : null;
}

const OVER = "\nover";
/** Next for whoever leads, else the name. The end is read first, so a press too many does not close it. */
const landing = (on: string): string[] => on === OVER ? [".round-name"] : [".round-next", ".round-name"];
const editable = (el: Element | null): boolean => !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || (el as HTMLElement).isContentEditable);

function Page({ round, talk, feed, visible, onNotice }: Props) {
  const box = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const value = round.value, leading = round.leader.me && round.canLead && !round.over;
  const target = round.over || !value ? OVER : value.stops[value.at]?.id ?? OVER;
  // Whoever is in the middle of a reply keeps the check-in they are replying to until they ask for the next one.
  const [shown, setShown] = useState(target);
  const holding = useRef(false), led = useRef(leading);
  const writing = () => { const a = document.activeElement; return !!stage.current?.contains(a) && editable(a); };
  if (shown === target) holding.current = false;
  else if (!holding.current && !leading && !led.current && writing()) holding.current = true;
  led.current = leading;
  const on = holding.current ? shown : target;
  useLayoutEffect(() => { if (on !== shown) setShown(on); }, [on]);

  useFocusScope(box, { onEscape: round.leave, canEscape: () => !writing(), trap: true, first: landing(on) });
  useOverlayHold("dialog");
  // A new person settles in from the top. What had the focus may have gone with the last one.
  const was = useRef(on);
  useLayoutEffect(() => {
    if (was.current !== on) {
      was.current = on;
      setProblem(null);
      if (box.current) box.current.scrollTop = 0;
      if (stage.current && !reducedMotion()) settle(stage.current, SETTLE_SM);
    }
    const a = document.activeElement;
    if (!a || a === document.body) landing(on).map(to => box.current?.querySelector<HTMLElement>(to)).find(Boolean)?.focus({ preventScroll: true });
  }, [on, leading]);

  const run = (went: Promise<string | null>) => { setProblem(null); void went.then(why => { if (why) setProblem(why); }); };
  const move = useRef(round.move);
  move.current = round.move;
  useEffect(() => {
    if (!leading) return;
    const onKey = (e: KeyboardEvent) => {
      const at = e.target instanceof Element ? e.target : null;
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || editable(at) || document.querySelector(".mini-menu")) return;
      const ahead = getComputedStyle(document.documentElement).direction === "rtl" ? "ArrowLeft" : "ArrowRight";
      // Space on a button presses that button.
      const by = e.key === ahead || (e.key === " " && !at?.closest("button, a")) ? 1 : e.key === "ArrowRight" || e.key === "ArrowLeft" ? -1 : 0;
      if (!by) return;
      e.preventDefault();
      if (!e.repeat) run(move.current(by));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [leading]);

  const lead = round.leader.id, before = useRef(lead), [heard, setHeard] = useState("");
  const called = round.leader.me ? "You are leading" : `${round.leader.name} is leading`;
  useEffect(() => { if (before.current !== lead) { before.current = lead; setHeard(`${called} now.`); } }, [lead, called]);
  if (!value) return null;

  const index = value.stops.findIndex(s => s.id === on), stop = value.stops[index], to = index < 0 ? undefined : round.after(index), next = to === undefined ? undefined : value.stops[to];
  const nameOf = round.nameOf, rest = round.others.filter(o => o.id !== lead), here = rest.length ? `. ${listNames(rest.map(o => o.name))} ${rest.length === 1 ? "is" : "are"} here` : "";
  const waits = holding.current ? value.stops[value.at] : undefined;
  // Whoever is passed over just ahead, and whoever has been, who may turn up after all.
  const passed = passedOf(value), over = value.stops.filter((s, i) => i !== index && (passed.includes(s.id) || (i > value.far && i > index && i < (to ?? value.stops.length))));
  const away = over.flatMap(p => { const off = round.away(p); return off ? [{ name: nameOf(p), back: off.back }] : []; }), there = over.filter(p => !round.away(p) && (round.here(p) || round.checkin(p.id))), others = over.filter(p => !round.away(p) && !there.includes(p));
  const passing = [away.length ? `${awayLine(away, todayHere())} The round passes over ${away.length === 1 ? "their turn" : "their turns"}.` : "", there.length ? `${listNames(there.map(nameOf))} ${there.length === 1 ? "is" : "are"} here after all.` : "", others.length ? `The round passed over ${listNames(others.map(nameOf))}.` : ""].filter(Boolean).join(" ");
  return <div class="round" ref={box} role="dialog" aria-modal="true" aria-label="Going round the check-ins" tabIndex={-1}>
    <span class="sr-only" role="status">{stop ? `${nameOf(stop)}, ${index + 1} of ${value.stops.length}` : ""}</span>
    <span class="sr-only" role="status">{heard}</span>
    <header class="round-top">
      <p class="round-where">{stop ? `${index + 1} of ${value.stops.length}` : "Going round the check-ins"}</p>
      {stop && <p class="muted">{round.leader.here ? called : `${round.leader.name} is away`}{here}</p>}
      {stop && <span class="round-leave">{leading && next && <Button kind="ghost" onClick={() => run(round.end())}>End the round</Button>}<Button kind="ghost" onClick={round.leave}>Leave</Button></span>}
    </header>
    <div class="round-stage" ref={stage}>
      {stop ? <Turn key={stop.id} person={stop} round={round} talk={talk} feed={feed} visible={visible} onNotice={onNotice} /> : <Ending round={round} talk={talk} feed={feed} />}
    </div>
    <footer class="round-foot">
      <ErrorNote error={problem} />
      {holding.current && <p class="round-held"><span role="status">{round.over ? "The round is over." : `The round is at ${waits ? nameOf(waits) : "the next person"} now.`}</span> <LinkButton onClick={() => { holding.current = false; setShown(target); }}>{round.over ? "See what was raised" : "Catch up"}</LinkButton></p>}
      {round.offline && stop && <p class="muted" role="status">You are offline. The round goes on, and this page follows it again once you are back.</p>}
      {stop && over.length > 0 && <p class="muted round-held"><span role="status">{passing}</span>{leading && !round.offline && over.slice(0, 3).map(p => <LinkButton key={p.id} label={`Take ${nameOf(p)}’s turn now`} onClick={e => { if (e.detail < 2) run(round.take(p)); }}>{`Take ${nameOf(p)} now`}</LinkButton>)}</p>}
      {stop ? <div class="round-steps">
        <p class="muted round-after">{next ? `Next: ${nameOf(next)}` : "Last one"}</p>
        {leading ? <>
          {round.before(index) && <Button size="lg" onClick={() => run(round.move(-1))}>Back</Button>}
          <Button size="lg" kind="primary" class="round-next" disabled={round.offline} onClick={() => run(next ? round.move(1) : round.end())}>{next ? "Next" : "End the round"}</Button>
        </> : round.canLead && !round.over ? <Button size="lg" kind={round.leader.here ? undefined : "primary"} disabled={round.offline} onClick={() => run(round.lead())}>Lead from here</Button> : null}
      </div> : <div class="round-steps"><Button size="lg" kind="primary" class="round-next" onClick={round.leave}>Back to check-ins</Button></div>}
    </footer>
  </div>;
}

/** One person's turn: what they wrote, large, with what there is for any check-in under it. */
function Turn({ person, round, talk, feed, visible, onNotice }: Props & { person: Person }) {
  const u = round.checkin(person.id), mine = person.id === round.me, name = round.nameOf(person);
  const off = round.away(person);
  const parts = useMemo(() => u ? glance(u.body) : null, [u]), mark = useTeamWords(mini.words), seen = new Set<string>();
  return <article class="round-turn">
    <h2 class="round-name" tabIndex={-1} dir="auto">{name}{mine && <span class="muted"> (you)</span>}</h2>
    {!u ? (feed === null ? <p class="muted">Loading check-ins…</p> : <>
      <p class="round-none">{mine ? "You have not checked in yet." : off ? awayLine([{ name, back: off.back }], todayHere()) : `${name} has not checked in yet.`}</p>
      {mine && round.canLead && <div><Button size="lg" onClick={round.stepAside}>Write it now</Button><p class="muted round-note">You stay in the round. The check-in form opens with anything you had begun.</p></div>}
    </>) : <>
      <p class="round-when"><time class="muted" dateTime={new Date(u.createdAt).toISOString()} title={new Date(u.createdAt).toLocaleString()}>{timeAgo(u.createdAt)}</time>{u.health === "on_track" ? <span class="sr-only">On track</span> : <Pill kind={u.health === "at_risk" ? "warn" : "danger"} dot>{healthLabel(u.health)}</Pill>}</p>
      {!parts ? <p class="round-words body" dir="auto">{mark(u.body, seen)}</p> : !parts.length ? <p class="muted round-none">Nothing listed.</p>
        : <div class="round-words glance">{parts.map(q => <section key={q.id} class="glance-part" data-part={q.id}><h3 dir="auto">{q.title}</h3>
          <ul>{q.lines.map((l, i) => <li key={i} dir="auto" data-level={l.level || undefined}>{mark(l.text, seen)}</li>)}</ul></section>)}</div>}
      <EntryTalk key={u.id} u={u} talk={talk} visible={visible} onNotice={onNotice} />
    </>}
  </article>;
}

/** What came up, once it is over: the blockers of the check-ins it got to, and what was written meanwhile. */
function Ending({ round, talk, feed }: { round: Round; talk: Talk; feed: Update[] | null }) {
  const [problem, setProblem] = useState<string | null>(null);
  const { value } = round;
  const found = value && raised(value, round.began, round.until, feed ?? [], talk.thread, round.nameOf);
  const open = (task: string) => {
    try { mini.ui.openView({ app: "dev.mini.teamboard", view: "main", params: { task } }); }
    catch (e) { setProblem(`Could not open the Board. ${explain(e)}`); }
  };
  return <div class="round-turn">
    <h2 class="round-name" tabIndex={-1}>The round is over</h2>
    {!found?.blockers.length && <p class="round-none">No blockers came up.</p>}
    {!!found?.blockers.length && <section class="round-raised"><h3>Blockers</h3><ul>{found.blockers.map(b => <li key={b.key}>
      <p dir="auto"><strong>{b.who}</strong> {b.text}</p>
      {b.task && <p class="round-linked"><LinkButton icon="check" tone="muted" title="Open this task on the Board" onClick={() => open(b.task?.task ?? "")}>{`Task: ${b.task.title}`}</LinkButton>{b.during && <span class="muted">Added during the round</span>}</p>}
    </li>)}</ul></section>}
    {!!found?.replies.length && <section class="round-raised"><h3>Replies written during the round</h3><ul>{found.replies.map(r => <li key={r.reply.id}>
      <p dir="auto"><strong>{r.reply.name}</strong> <span class="muted">to {r.to}</span> {r.reply.text}</p>
    </li>)}</ul></section>}
    <ErrorNote error={problem} />
  </div>;
}
