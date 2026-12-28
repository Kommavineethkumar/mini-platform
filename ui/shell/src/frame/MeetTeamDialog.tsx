// Meet your team (docs/design/project-starters.md, "Meet your team"): everybody in the workspace with what they wrote about themselves,
// how things are with them, their usual hours in the reader's own time, and a message to them. The person writes their own words here
// too. Nothing is kept until "Save", and the notice takes it back.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar, Button, Dialog, Empty, ErrorNote, Field, Skeleton, TextArea, Waiting, markWords, useMakesRoom } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { SaidWhenSettled } from "../pages/common/said";
import { LINE_MAX, NOTE_MAX, fieldOf, findMates, hoursSaid, minuteOf, myZone, nowSaid, sameSaid, saysNothing, teammates, zoneName, type About, type Hours, type Said, type Teammate } from "../state/aboutPeople";
import { aboutFailed, aboutOf, abouts, closeTeam, crew, keepAbout, lastSaid, lookAbout, teamSheet, undoAbout } from "../state/aboutStore";
import { workLine, workText, type Work } from "../state/onNow";
import { lookOnNow, openWork, teamOnNow } from "../state/onNowStore";
import { peopleHere } from "../state/peopleHere";
import { STARTER_APPS } from "../state/starterApps";
import { starterAppHere } from "../state/starters";
import { connection, toast } from "../state/store";
import { statusOf } from "../state/teamStatus";
import { statusWords } from "../state/teamStatusLogic";
import { openWord, wordsIn } from "../state/teamWordsStore";
import { visibleInterval } from "../state/visibleInterval";
import { aboutWords, topicsOf } from "../state/whoToAsk";
import { asks, canWriteTo, lookAsk, writeTo } from "../state/whoToAskStore";
import { FindTimeDialog } from "./FindTimeDialog";
import { focusFrontView } from "./focusReturn";
import "./meetTeam.css";

export function MeetTeamDialog() {
  const it = teamSheet.value;
  return it?.scope.self ? <Team key={`${it.scope.key} ${it.who ?? ""} ${it.write ? "write" : ""}`} scope={it.scope} who={it.who} write={it.write === true} /> : null;
}

/** Looking for a person is offered once the list is longer than a glance, and the list shows this many at once. */
const LONG = 7, SHOWN = 40;
const cut = (v: string, max: number): string => [...v].slice(0, max).join("");

function Team({ scope, who, write }: { scope: CollabScope; who?: string; write: boolean }) {
  const place = scope.label.workspace, may = scope.capabilities.canWrite, me = scope.self?.id ?? "";
  const all = abouts.value, people = crew.value, mine = aboutOf(me);
  const [writing, setWriting] = useState(write && may), [meets, setMeets] = useState<Teammate | null>(null), [back, setBack] = useState(who);
  useEffect(() => { void lookAsk(); void lookOnNow(); }, []);
  if (writing && all) return <Write scope={scope} mine={mine ?? null} onBack={write ? closeTeam : () => setWriting(false)} backWord={write ? "Cancel" : "Back to the team"} />;
  if (meets) return <FindTimeDialog scope={scope} m={meets} onBack={() => { setBack(meets.id); setMeets(null); }} onClose={closeTeam} />;
  return (
    <Dialog class="meet-team" title={`Your team in ${place}`} sub={canWriteTo.value ? "What everybody does, how to reach them, and when they are usually here." : "What everybody does, and when they are usually here."} width={620} onClose={closeTeam} footer={<Button onClick={closeTeam}>Close</Button>}>
      {all && people ? <>
        {(may || mine) && (
          <section class="meet-team-me" aria-label="What you say about yourself">
            <Avatar name={scope.self?.name ?? "You"} size={28} />
            <div class="meet-team-text"><strong>You</strong><span>{mine ? mine.does ?? (mine.reach || mine.note ? "Your teammates can read how to reach you." : "Your teammates can see your usual hours.") : "Your teammates see only your name. A few words help whoever is new."}</span></div>
            {may && <Button size="sm" kind={mine ? undefined : "primary"} label={mine ? "Change what you say about yourself" : undefined} onClick={() => setWriting(true)}>{mine ? "Change" : "Introduce yourself"}</Button>}
          </section>
        )}
        <Mates scope={scope} people={people} all={all} me={me} who={back} onMeet={may && starterAppHere(STARTER_APPS.event.id) ? setMeets : undefined} />
      </> : aboutFailed.value || connection.value !== "online" ? <Empty icon="warn" title="Mini could not read your team" sub="Check your connection, then try again." action={<Button onClick={() => { aboutFailed.value = false; void lookAbout(true); }}>Try again</Button>} />
        : <Waiting class="meet-team-wait" role="status" aria-label={`Reading who is in ${place}`}><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></Waiting>}
    </Dialog>
  );
}

function Mates({ scope, people, all, me, who, onMeet }: { scope: CollabScope; people: readonly { userId: string; name: string }[]; all: readonly About[]; me: string; who?: string; /** Where there is a Schedule to put it in. */ onMeet?: (m: Teammate) => void }) {
  const [q, setQ] = useState(""), [open, setOpen] = useState<string | null>(who ?? null), [now, setNow] = useState(() => Date.now()), list = useRef<HTMLUListElement>(null);
  // The order is made once: nobody jumps to another place while they are being read about.
  const [here] = useState(() => new Set(peopleHere.peek().map((p) => p.id)));
  const mates = useMemo(() => teammates(people, all, me, here), [people, all, me]);
  const topics = asks.value, work = teamOnNow.value, found = findMates(mates, q, (id) => `${topicsOf(topics, id).map((t) => `${t.topic} ${t.note ?? ""}`).join(" ")} ${workText(work.get(id))}`);
  // Opened at one person who stands further down: they are shown too.
  const shown = found.filter((m, i) => i < SHOWN || (!q.trim() && m.id === who));
  useEffect(() => visibleInterval(() => setNow(Date.now()), 30_000), []);
  useEffect(() => { if (who) { const row = list.current?.querySelector<HTMLElement>(`[data-mate="${CSS.escape(who)}"]`); row?.scrollIntoView({ block: "nearest" }); row?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }); } }, []);
  if (!mates.length) return <Empty icon="users" title="Nobody else is here yet" sub="When teammates join this workspace, you find them here." />;
  return <>
    {mates.length >= LONG && <Field ariaLabel="Find a teammate" placeholder="Find a name, or what somebody works on" icon="search" value={q} onInput={setQ} />}
    <ul class="meet-team-list" ref={list} aria-label="Your teammates">
      {shown.map((m) => <Mate key={m.id} m={m} scope={scope} now={now} open={open === m.id} asks={aboutWords(topicsOf(topics, m.id))} work={work.get(m.id) ?? NONE} onOpen={() => setOpen(open === m.id ? null : m.id)} onMeet={onMeet} />)}
    </ul>
    <SaidWhenSettled text={!q.trim() ? "" : found.length ? `${found.length} found` : `Nobody here goes by “${cut(q.trim(), 40)}”.`} />
    {!found.length && <p class="meet-team-none">Nobody here goes by “{cut(q.trim(), 40)}”.</p>}
    {found.length > shown.length && <p class="meet-team-none">And {found.length - shown.length} more. Type a name to find them.</p>}
  </>;
}

const NONE: readonly Work[] = [];
function Mate({ m, scope, now, open, asks: about, work, onOpen, onMeet }: { m: Teammate; scope: CollabScope; now: number; open: boolean; asks: string; /** What they are on, from their work. */ work: readonly Work[]; onOpen: () => void; onMeet?: (m: Teammate) => void }) {
  const a = m.about, says = statusOf(m.id), here = peopleHere.value.some((p) => p.id === m.id), hours = a?.hours && hoursSaid(a.hours, now);
  const row = useRef<HTMLLIElement>(null);
  useMakesRoom(row, open ? "open" : "", ":scope > dl");
  const mark = (text: string) => markWords(text, wordsIn(scope), (w) => { closeTeam(); openWord(w); });
  const how = [says ? statusWords(says, now) : here ? "Here now" : "", nowSaid(a?.hours, now)].filter(Boolean);
  const go = (w: Work) => { if (openWork(w)) { closeTeam(); focusFrontView(); } else toast(`“${w.title}” could not be opened here`, { icon: "warn" }); };
  const rows: [string, preact.ComponentChildren][] = [
    ...(work.length ? [["On now", <ul class="meet-team-work">{work.map((w) => <li key={w.key}><button type="button" class="home-row" onClick={() => go(w)}><span class="home-row-text"><span class="home-row-title">{w.title}</span>{w.sub && <span class="home-row-sub">{w.sub}</span>}</span></button></li>)}</ul>] as [string, preact.ComponentChildren]] : []),
    ...(a?.reach ? [["Best way to reach them", mark(a.reach)] as [string, preact.ComponentChildren]] : []),
    ...(hours ? [["Usual hours", <>{hours.yours}{hours.theirs && <small>Your time. That is {hours.theirs}.</small>}</>] as [string, preact.ComponentChildren]] : []),
    ...(about ? [["Ask them about", about] as [string, preact.ComponentChildren]] : []),
    ...(a?.note ? [["Good to know", mark(a.note)] as [string, preact.ComponentChildren]] : []),
  ];
  return (
    <li ref={row} data-mate={m.id}>
      <Avatar name={m.name} size={28} />
      <div class="meet-team-text">
        <strong>{m.name}</strong>
        {a?.does ? <span>{mark(a.does)}</span> : about && !open ? <span>Ask about {about}</span> : null}
        {!open && !!work.length && <span class="meet-team-on">{workLine(work, now)}</span>}
        {!!how.length && <small data-here={here && !says ? "" : undefined}>{how.join(". ")}</small>}
      </div>
      <div class="meet-team-do">
        {!!rows.length && <Button size="sm" kind="ghost" expanded={open} label={`More about ${m.name}`} onClick={onOpen}>{open ? "Less" : "More"}</Button>}
        {onMeet && <Button size="sm" kind="ghost" label={`Find a time with ${m.name}`} onClick={() => onMeet(m)}>Find a time</Button>}
        {canWriteTo.value && <Button size="sm" label={`Write to ${m.name}`} onClick={() => { if (writeTo({ id: m.id, name: m.name })) { closeTeam(); focusFrontView(); } }}>Write a message</Button>}
      </div>
      {open && !!rows.length && <dl>{rows.map(([what, v]) => <div key={what}><dt>{what}</dt><dd>{v}</dd></div>)}</dl>}
    </li>
  );
}

function Write({ scope, mine, onBack, backWord }: { scope: CollabScope; mine: About | null; onBack: () => void; backWord: string }) {
  const place = scope.label.workspace;
  // Somebody who wrote this in another workspace starts from that, and is told so.
  const [from] = useState(() => (mine ? null : lastSaid(scope))), [was, setWas] = useState(mine), start = mine ?? from?.said;
  const [does, setDoes] = useState(start?.does ?? ""), [reach, setReach] = useState(start?.reach ?? ""), [note, setNote] = useState(start?.note ?? "");
  const [begin, setBegin] = useState(start?.hours ? fieldOf(start.hours.from) : ""), [end, setEnd] = useState(start?.hours ? fieldOf(start.hours.to) : "");
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>(), [wrong, setWrong] = useState<string | undefined>(), live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const zone = myZone(), a = minuteOf(begin), b = minuteOf(end);
  const hours: Hours | undefined = a !== null && b !== null && a !== b ? { from: a, to: b, zone } : undefined;
  const said: Said = { does, reach, note, ...(hours && { hours }) }, empty = saysNothing(said), same = was ? sameSaid(said, was) && !!hours === !!(begin || end) : empty && !begin && !end;
  const change = (set: (v: string) => void, max: number) => (v: string) => { set(cut(v, max)); setError(undefined); };
  const time = (set: (v: string) => void) => (v: string) => { set(v); setWrong(undefined); };

  const save = async (gone = false) => {
    if (busy || (!gone && same)) return;
    if (!gone && (begin || end) && !hours) { setWrong(a !== null && a === b ? "Choose an end that is not the beginning." : "Choose when your hours begin and when they end, or leave both empty."); return; }
    setBusy(true); setError(undefined);
    try {
      const nothing = gone || empty, kept = await keepAbout(scope, nothing ? {} : said, was);
      toast(nothing ? "Your teammates see only your name again" : `Everyone in ${place} can read this about you`, { action: "Undo", undo: true, onAction: () => { void undoAbout(scope, kept); } });
      if (live.current) onBack();
    } catch (e) {
      if (!live.current) { toast((e as Error).message, { icon: "warn" }); return; }
      setWas(aboutOf(scope.self?.id ?? "") ?? null); setError((e as Error).message); setBusy(false);
    }
  };
  return (
    <Dialog class="meet-team" title="A few words about yourself" sub={`Everyone in ${place} can read them. Write as much or as little as you like.`} width={520} typed={[does, reach, note, begin, end]} onClose={busy ? undefined : closeTeam} footer={<>
      {was && <span class="meet-team-out"><Button kind="ghost" disabled={busy} onClick={() => void save(true)}>Take it away</Button></span>}
      <Button disabled={busy} onClick={onBack}>{backWord}</Button>
      <Button kind="primary" disabled={busy || same} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Button>
    </>}>
      <div class="meet-team-form">
        {from && <p class="meet-team-none">This is what you wrote in {from.at}. Change it, or save it here too.</p>}
        <Field label="What you do here" value={does} placeholder="Invoices, and the yearly audit" disabled={busy} autoFocus onInput={change(setDoes, LINE_MAX)} />
        <Field label="Best way to reach you" value={reach} placeholder="A message, or call me when it cannot wait" disabled={busy} onInput={change(setReach, LINE_MAX)} />
        <fieldset class="meet-team-hours" aria-describedby="meet-team-zone">
          <legend class="lbl">Your usual hours</legend>
          <Field ariaLabel="Your hours begin" type="time" value={begin} disabled={busy} onInput={time(setBegin)} />
          <span aria-hidden="true">to</span>
          <Field ariaLabel="Your hours end" type="time" value={end} disabled={busy} onInput={time(setEnd)} />
          <p id="meet-team-zone" class="meet-team-none">As your clock shows them in {zoneName(zone)}. Teammates elsewhere read them in their own time.</p>
        </fieldset>
        <ErrorNote error={wrong} />
        <TextArea label="Good to know" rows={3} value={note} placeholder="I answer in the afternoon. Mornings are for quiet work" maxLength={NOTE_MAX} disabled={busy} onInput={change(setNote, NOTE_MAX)} />
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
