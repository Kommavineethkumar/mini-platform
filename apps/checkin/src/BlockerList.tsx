// "What is in the way": the project's open blockers above its check-ins, each with who is helping and one thing to press. The
// others can say that they help; whoever wrote it can clear it, or ask somebody about it and read here what they say. One that needs
// more than an answer can be brought to a meeting, and the row then says which. See openBlockers.ts, askHelp.ts, meet.ts and
// useOpenBlockers.ts.
//
// Where the choice of a meeting stands: a row has Ask a teammate and Mark cleared for whoever wrote it, so there it waits inside
// Ask a teammate, where they are when an answer is what they look for and it is not enough. Whoever helps has only Stop helping,
// so there it is one quiet link. Everybody else says that they help first. No row ever has more than three
// controls on its side for it.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, ErrorNote, LinkButton, useListMotion } from "@mini/kit";
import { AwayNote } from "./AwayNote";
import type { DaysAway } from "./away";
import { notAsked, quoted, turnedDown, waitingWords, waits, type Asked } from "./askHelp";
import { explain } from "./core";
import { useFocusNext } from "./keepFocus";
import { helpWords, inCleared, isLong, shortText, taskOf, type OpenBlocker } from "./openBlockers";
import { quotedShort, SCHEDULE, toRaise, whenWords, whereWords, type Brought, type Meeting } from "./meet";
import { MeetPick } from "./later";
import { useSchedule } from "./MeetPick";
import { Needs } from "./Needs";
import { PeoplePick } from "./PeoplePick";
import { timeAgo } from "./recent";
import { listNames, type Person } from "./round";
import type { Needs as NeedsHere } from "./useNeeds";
import type { Way } from "./useOpenBlockers";
import type { Talk } from "./useTalk";

const FOLD = 3;

/** `needs`: what waits for this person's answer. Those that show above the form are not listed twice. `above`: blockers whose meeting is asked about there. `onGone`: the list left the page while it had the focus. */
export function BlockerList({ way, away, needs, above, talk, onGone }: { way: Way; away: DaysAway; needs: NeedsHere; above: ReadonlySet<string>; talk: Talk; onGone(): void }) {
  const [all, setAll] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const [undo, setUndo] = useState<OpenBlocker | null>(null), [heard, setHeard] = useState<{ of: string; text: string } | null>(null);
  const root = useRef<HTMLElement>(null), list = useRef<HTMLUListElement>(null);
  /** The blocker whose writer is choosing whom to ask. */
  const [asking, setAsking] = useState<{ key: string; to: Person[] } | null>(null);
  /** The blocker a meeting is chosen for. */
  const [meeting, setMeeting] = useState<string | null>(null);
  const waiting = new Set([...needs.top, ...needs.below].filter(r => r.need).map(r => r.key)), open = way.open.filter(b => !waiting.has(b.key));
  const { canWrite, place } = way, back = undo && canWrite && inCleared(way, undo) ? undo : null;
  const rows = all ? open : open.slice(0, FOLD), folds = open.length > FOLD || open.some(isLong), shows = way.ready && (open.length > 0 || needs.below.length > 0 || !!back);
  useListMotion(list, rows.map(b => b.key));
  // Mini is asked whether Schedule is here only once something on the page would open it.
  const schedule = useSchedule(!!asking || way.open.some(b => b.helpers.some(h => h.mine) || way.where(b).ahead.length > 0));
  const { focus, focusOn } = useFocusNext(root);

  // Read before the page changes: afterwards what had the focus is gone, and nothing says where it was.
  const held = useRef(false);
  held.current = !!root.current?.contains(document.activeElement);
  useLayoutEffect(() => { if (held.current && !shows && document.hasFocus()) onGone(); }, [shows]);

  // One polite line when somebody offers to help with a blocker of yours. The list says the rest to whoever reads it.
  const last = useRef<Set<string> | null>(null);
  useEffect(() => {
    const offers = new Map<string, string>(way.open.flatMap(b => !b.mine ? [] : [...b.helpers.map(h => [`${b.key} ${h.id}`, `${h.name} is helping with ${quoted(b.text)}`] as const),
      ...way.asked(b).flatMap(a => a.said ? [[`${b.key} ${a.id} ${JSON.stringify(a.said)}`, a.said.say === "words" ? `${a.name} answered about ${quoted(b.text)}: ${a.said.text}` : `${turnedDown(a)}: ${quoted(b.text)}`] as const] : [])]));
    for (const b of way.open) if (b.mine) for (const m of way.where(b).ahead) if (!m.mine) offers.set(`${b.key} ${m.by.id} ${m.event} ${m.start}`, `${m.by.name} brings ${quoted(b.text)} to ${whereWords(m, Date.now())}`);
    const before = last.current;
    last.current = way.ready ? new Set(offers.keys()) : null;
    const came = before && way.ready ? [...offers].filter(([k]) => !before.has(k)).at(-1) : undefined;
    // What was taken back is not left standing for whoever reads the page with a screen reader.
    setHeard(h => came ? { of: came[0], text: came[1] } : h && offers.has(h.of) ? h : null);
  }, [way.ready, way.open, way.asked, way.where]);

  if (!shows) return null;
  const row = (b: OpenBlocker) => `[data-row="${b.key}"] .way-act`;
  const help = async (b: OpenBlocker, on: boolean) => { setProblem(null); if (!on) needs.keepBelow(b.key); setProblem(await way.help(b, on)); };
  const link = (b: OpenBlocker) => `[data-row="${b.key}"] .way-ask`;
  const stopChoosing = (b: OpenBlocker) => { setAsking(null); focusOn(link(b)); };
  const ask = async (b: OpenBlocker, to: Person[]) => {
    if (!to.length) return;
    setProblem(null); stopChoosing(b);
    const failed = await way.ask(b, to);
    if (failed) setProblem(failed);
  };
  const stopAsking = async (b: OpenBlocker) => { setProblem(null); focusOn(link(b)); setProblem(await way.stopAsking(b)); };
  const pickMeeting = (b: OpenBlocker) => { setProblem(null); setAsking(null); setMeeting(b.key); };
  /** Back to what opened the choice. */
  const donePicking = (b: OpenBlocker) => { setMeeting(null); focusOn(b.mine ? link(b) : `[data-row="${b.key}"] .way-meet`); };
  const bring = async (b: OpenBlocker, m: Meeting) => {
    setProblem(null); setMeeting(null);
    focusOn(`[data-row="${b.key}"] .meet-open`);
    const failed = await way.bring(b, m);
    if (failed) { donePicking(b); setProblem(failed); return; }
    // The row says the meeting already, and keeps its way to add the words when this did not.
    const not = await way.toList(b, m);
    if (not) setProblem(not);
  };
  const takeBack = async (b: OpenBlocker) => { setProblem(null); focusOn(row(b)); setProblem(await way.bring(b, null)); };
  const still = async (b: OpenBlocker, m: Meeting) => { setProblem(null); focusOn(row(b)); setProblem(await way.still(b, m)); };
  /** `talk`: whoever brought it takes the words along. They stand in Schedule's field, and go on the meeting's list when they are added there. */
  const openMeeting = (m: Meeting, talk?: string) => {
    setProblem(null);
    try { mini.ui.openView({ app: SCHEDULE, view: "main", params: { eventId: m.event, day: m.day, ...(talk ? { talk } : {}) } }); }
    catch (e) { setProblem(`Could not open Schedule. ${explain(e)}`); }
  };
  const clear = async (b: OpenBlocker) => {
    setProblem(null); setUndo(b);
    focusOn(".way-undo button");
    const failed = await way.clear(b);
    if (!failed) return;
    setUndo(u => u?.key === b.key ? null : u);
    focusOn(row(b)); setProblem(failed);
  };
  const reopen = async (b: OpenBlocker) => {
    setProblem(null);
    focusOn(row(b));
    const failed = await way.reopen(b);
    if (failed) { focus.current = null; setProblem(failed); }
    else setUndo(u => u?.key === b.key ? null : u);
  };
  const openTask = (task: string) => {
    setProblem(null);
    try { mini.ui.openView({ app: "dev.mini.teamboard", view: "main", params: { task } }); }
    catch (e) { setProblem(`Could not open the Board. ${explain(e)}`); }
  };
  /** The second click of a double click is no press of its own: it would take the first one back, or land on the next row. */
  const once = (go: () => void) => (e: MouseEvent) => { if (e.detail < 2) go(); };

  return <section class="lab-card way" ref={root} aria-labelledby="way-title">
    <h2 id="way-title">What is in the way</h2>
    {/* Always here: it still says what was answered, with Undo, once nothing waits any more. */}
    <Needs rows={needs.below} way={way} away={away} />
    <p class="muted lab-small">Blockers from the latest check-ins of the past week. {canWrite ? `Everyone in ${place} sees who is helping.` : `Whoever can add to ${place} can offer to help.`}</p>
    {rows.length > 0 && <ul class="lab-list" ref={list}>{rows.map(b => {
      const words = shortText(b.text), task = taskOf(b, talk.thread), helping = helpWords(b.helpers), mine = b.helpers.some(h => h.mine);
      const asked = way.asked(b), waited = waitingWords(asked), told = asked.filter(a => a.said || (a.left && waits(a)));
      const left = b.mine && way.people ? notAsked(way.people, asked, b.helpers) : undefined, choosing = asking?.key === b.key ? asking.to : null;
      /** Someone they suggested, while they can still be asked. */
      const next = (a: Asked) => a.said?.say === "no" && a.said.instead ? left?.find(p => p.id === (a.said?.say === "no" && a.said.instead?.id)) : undefined;
      const { ahead, over } = way.where(b), picking = meeting === b.key && canWrite && schedule && (b.mine || mine), now = Date.now(), ended = canWrite && b.mine && !picking && !above.has(b.key) ? over : undefined;
      /** Not on the meeting's list yet, so the words go along. */
      const toAdd = (m: Brought) => m.mine && canWrite && !m.point;
      const whereRow = (m: Brought) => <li key={`${m.event} ${m.by.id}`} class="way-said">
        <span>{m.mine ? "To talk about in" : <><bdi>{m.by.name}</bdi> brings it to</>} <bdi>{m.title}</bdi>, <time dateTime={new Date(m.start).toISOString()} title={new Date(m.start).toLocaleString()}>{whenWords(m, now)}</time></span>
        {schedule && <LinkButton class="meet-open" title={toAdd(m) ? "It stands under What to talk about in Schedule until you add it there" : "Open it in Schedule"} label={toAdd(m) ? `Open ${m.title} with “${words}”` : `Open ${m.title}: “${words}”`}
          onClick={once(() => openMeeting(m, toAdd(m) ? toRaise(b) : undefined))}>{toAdd(m) ? "Open it with the words" : "Open it"}</LinkButton>}
        {canWrite && m.mine && <LinkButton tone="muted" class={schedule ? undefined : "meet-open"} label={`Take back that ${quotedShort(b)} is talked about in ${m.title}`} onClick={once(() => void takeBack(b))}>Take it back</LinkButton>}
      </li>;
      return <li key={b.key} class="way-row" data-row={b.key} data-flip-key={b.key}>
        <div class="lab-text way-words">
          <span dir="auto">{all ? b.text : words}</span>
          <span class="muted lab-small">{b.mine ? "You" : <bdi>{b.name}</bdi>} · <time dateTime={new Date(b.since).toISOString()} title={`First written ${new Date(b.since).toLocaleString()}`}>{timeAgo(b.since)}</time>{helping && <> · <span class="way-help">{helping}</span></>}{waited && <> · {waited}</>}</span>
          {told.length > 0 && <ul class="way-told lab-small">{told.map(a => {
            const to = canWrite && b.mine ? next(a) : undefined;
            return <li key={a.id} class="way-said"><span>{a.said?.say === "words" ? <><bdi>{a.mine ? "You" : a.name}</bdi>: “<bdi>{a.said.text}</bdi>”</> : turnedDown(a)}</span>{to && <LinkButton label={`Ask ${to.name} about “${words}”`} onClick={once(() => void ask(b, [to]))}>{`Ask ${to.name}`}</LinkButton>}{to && <AwayNote to={[to]} away={away} can={left} me={way.me} about={quoted(b.text)} onInstead={(_, cover) => void ask(b, [cover])} />}</li>;
          })}</ul>}
          {(ahead.length > 0 || ended) && <ul class="way-told lab-small">{ahead.map(whereRow)}
            {ended && <li class="way-said"><span>Was it sorted out in <bdi>{ended.title}</bdi>?</span><LinkButton label={`Still in the way after ${ended.title}: “${words}”`} onClick={once(() => void still(b, ended))}>Still in the way</LinkButton></li>}</ul>}
        </div>
        <div class="way-acts">
          {task && <LinkButton tone="muted" title={`Open “${task.title}” on the Board`} label={`Open task for “${words}”`} onClick={() => openTask(task.task)}>Open task</LinkButton>}
          {canWrite && schedule && mine && !ahead.length && <LinkButton tone="muted" class="way-meet" expanded={picking} label={`Talk about “${words}” in a meeting`} onClick={() => { if (picking) donePicking(b); else pickMeeting(b); }}>Talk about it in a meeting</LinkButton>}
          {canWrite && b.mine && asked.some(waits) && <LinkButton tone="muted" label={`Stop asking about “${words}”`} onClick={once(() => void stopAsking(b))}>Stop asking</LinkButton>}
          {canWrite && b.mine && <LinkButton tone="muted" class="way-ask" expanded={!!choosing} label={`${asked.length ? "Ask someone else" : "Ask a teammate"} about “${words}”`}
            onClick={() => { setProblem(null); setMeeting(null); if (choosing) { setAsking(null); return; } focusOn(`[data-row="${b.key}"] .pick input, [data-row="${b.key}"] .pick button`); setAsking({ key: b.key, to: [] }); }}>{asked.length ? "Ask someone else" : "Ask a teammate"}</LinkButton>}
          {canWrite && (b.mine
            ? <Button size="sm" class="way-act" title={`Takes it off the list for everyone in ${place}`} label={`Mark cleared: “${words}”`} onClick={once(() => void clear(b))}>Mark cleared</Button>
            : <Button size="sm" class="way-act" label={`${mine ? "Stop helping" : "I can help"} with “${words}”`} onClick={once(() => void help(b, !mine))}>{mine ? "Stop helping" : "I can help"}</Button>)}
        </div>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: watches Escape from the names and buttons inside, which stay the keyboard path */}
        {canWrite && choosing && <div class="way-choose" onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); stopChoosing(b); } }}>
          <PeoplePick label="Who may know" people={left} place={place} chosen={choosing.map(p => p.id)} none={`There is nobody else in ${place} to ask.`} away={away}
            onPick={p => setAsking({ key: b.key, to: choosing.some(c => c.id === p.id) ? choosing.filter(c => c.id !== p.id) : [...choosing, p] })} />
          <AwayNote to={choosing} away={away} can={left} me={way.me} about={quoted(b.text)} onInstead={(p, cover) => { focusOn(".way-send", true); setAsking({ key: b.key, to: choosing.map(c => c.id === p.id ? cover : c) }); }} />
          <p class="muted lab-small">They see it first when they open Check-ins. Everyone in {place} sees whom you ask and what they say.</p>
          <span class="way-acts">{!!left?.length && <Button size="sm" class="way-send" disabled={!choosing.length} onClick={once(() => void ask(b, choosing))}>{choosing.length ? `Ask ${listNames(choosing.map(p => p.name))}` : "Ask"}</Button>}<Button size="sm" kind="ghost" onClick={() => stopChoosing(b)}>Cancel</Button></span>
          {/* Last, so that nothing moves under a press when Schedule turns out to be here. */}
          {schedule && !ahead.some(m => m.mine) && <p class="lab-small way-said"><span>Needs more than an answer?</span><LinkButton tone="muted" label={`Talk about “${words}” in a meeting`} onClick={() => pickMeeting(b)}>Talk about it in a meeting</LinkButton></p>}
        </div>}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: watches Escape from the meetings and buttons inside, which stay the keyboard path */}
        {picking && <div class="way-choose" onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); donePicking(b); } }}>
          <MeetPick b={b} way={way} onPick={m => void bring(b, m)} onClose={() => donePicking(b)} />
        </div>}
      </li>;
    })}</ul>}
    {folds && <Button size="sm" kind="ghost" class="lab-fold" expanded={all} onClick={() => setAll(v => !v)}>{all ? "Show fewer" : open.length > FOLD ? `Show all ${open.length}` : "Show all"}</Button>}
    {back && <p class="muted lab-small way-undo"><span role="status">Cleared for everyone: “{shortText(back.text)}”</span> <LinkButton onClick={() => void reopen(back)}>Undo</LinkButton></p>}
    <ErrorNote error={problem ?? way.lost} />
    {way.offline && <p class="muted lab-small" role="status">You are offline. This is the list as it was last read here.{canWrite ? " What you press goes out when you are back online." : ""}</p>}
    <span class="sr-only" role="status">{heard?.text}</span>
  </section>;
}
