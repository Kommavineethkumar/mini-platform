// "What is in the way": the project's open blockers above its check-ins, each with who is helping and one thing to press. The
// others can say that they help; whoever wrote it can clear it, or ask somebody about it and read here what they say. See
// openBlockers.ts, askHelp.ts and useOpenBlockers.ts.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, ErrorNote, LinkButton, useListMotion } from "@mini/kit";
import { notAsked, quoted, turnedDown, waitingWords, waits, type Asked } from "./askHelp";
import { explain } from "./core";
import { useFocusNext } from "./keepFocus";
import { helpWords, inCleared, isLong, shortText, taskOf, type OpenBlocker } from "./openBlockers";
import { Needs } from "./Needs";
import { PeoplePick } from "./PeoplePick";
import { timeAgo } from "./recent";
import { listNames, type Person } from "./round";
import type { Needs as NeedsHere } from "./useNeeds";
import type { Way } from "./useOpenBlockers";
import type { Talk } from "./useTalk";

const FOLD = 3;

/** `needs`: what waits for this person's answer. Those that show above the form are not listed twice. `onGone`: the list left the page while it had the focus. */
export function BlockerList({ way, needs, talk, onGone }: { way: Way; needs: NeedsHere; talk: Talk; onGone(): void }) {
  const [all, setAll] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const [undo, setUndo] = useState<OpenBlocker | null>(null), [heard, setHeard] = useState("");
  const root = useRef<HTMLElement>(null), list = useRef<HTMLUListElement>(null);
  /** The blocker whose writer is choosing whom to ask. */
  const [asking, setAsking] = useState<{ key: string; to: Person[] } | null>(null);
  const waiting = new Set([...needs.top, ...needs.below].filter(r => r.need).map(r => r.key)), open = way.open.filter(b => !waiting.has(b.key));
  const { canWrite, place } = way, back = undo && canWrite && inCleared(way, undo) ? undo : null;
  const rows = all ? open : open.slice(0, FOLD), folds = open.length > FOLD || open.some(isLong), shows = way.ready && (open.length > 0 || needs.below.length > 0 || !!back);
  useListMotion(list, rows.map(b => b.key));
  const { focus, focusOn } = useFocusNext(root);

  // Read before the page changes: afterwards what had the focus is gone, and nothing says where it was.
  const held = useRef(false);
  held.current = !!root.current?.contains(document.activeElement);
  useLayoutEffect(() => { if (held.current && !shows && document.hasFocus()) onGone(); }, [shows]);

  // One polite line when somebody offers to help with a blocker of yours. The list says the rest to whoever reads it.
  const last = useRef<Set<string> | null>(null);
  useEffect(() => {
    const offers = new Map(way.open.flatMap(b => !b.mine ? [] : [...b.helpers.map(h => [`${b.key} ${h.id}`, `${h.name} is helping with ${quoted(b.text)}`] as const),
      ...way.asked(b).flatMap(a => a.said ? [[`${b.key} ${a.id} ${JSON.stringify(a.said)}`, a.said.say === "words" ? `${a.name} answered about ${quoted(b.text)}: ${a.said.text}` : `${turnedDown(a)}: ${quoted(b.text)}`] as const] : [])]));
    const before = last.current;
    last.current = way.ready ? new Set(offers.keys()) : null;
    const came = before && way.ready ? [...offers].filter(([k]) => !before.has(k)).at(-1) : undefined;
    if (came) setHeard(came[1]);
  }, [way.ready, way.open, way.asked]);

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
    <Needs rows={needs.below} way={way} />
    <p class="muted lab-small">Blockers from the latest check-ins of the past week. {canWrite ? `Everyone in ${place} sees who is helping.` : "Your access to this project is view only, so you cannot offer to help here."}{!canWrite && <>{" "}<LinkButton onClick={() => mini.collab.who?.({ ask: true })}>Ask for access…</LinkButton></>}</p>
    {rows.length > 0 && <ul class="lab-list" ref={list}>{rows.map(b => {
      const words = shortText(b.text), task = taskOf(b, talk.thread), helping = helpWords(b.helpers), mine = b.helpers.some(h => h.mine);
      const asked = way.asked(b), waited = waitingWords(asked), told = asked.filter(a => a.said || (a.left && waits(a)));
      const left = b.mine && way.people ? notAsked(way.people, asked, b.helpers) : undefined, choosing = asking?.key === b.key ? asking.to : null;
      /** Someone they suggested, while they can still be asked. */
      const next = (a: Asked) => a.said?.say === "no" && a.said.instead ? left?.find(p => p.id === (a.said?.say === "no" && a.said.instead?.id)) : undefined;
      return <li key={b.key} class="way-row" data-row={b.key} data-flip-key={b.key}>
        <div class="lab-text way-words">
          <span dir="auto">{all ? b.text : words}</span>
          <span class="muted lab-small">{b.mine ? "You" : <bdi>{b.name}</bdi>} · <time dateTime={new Date(b.since).toISOString()} title={`First written ${new Date(b.since).toLocaleString()}`}>{timeAgo(b.since)}</time>{helping && <> · <span class="way-help">{helping}</span></>}{waited && <> · {waited}</>}</span>
          {told.length > 0 && <ul class="way-told lab-small">{told.map(a => {
            const to = canWrite && b.mine ? next(a) : undefined;
            return <li key={a.id} class="way-said"><span>{a.said?.say === "words" ? <><bdi>{a.mine ? "You" : a.name}</bdi>: “<bdi>{a.said.text}</bdi>”</> : turnedDown(a)}</span>{to && <LinkButton label={`Ask ${to.name} about “${words}”`} onClick={once(() => void ask(b, [to]))}>{`Ask ${to.name}`}</LinkButton>}</li>;
          })}</ul>}
        </div>
        <div class="way-acts">
          {task && <LinkButton tone="muted" title={`Open “${task.title}” on the Board`} label={`Open task for “${words}”`} onClick={() => openTask(task.task)}>Open task</LinkButton>}
          {canWrite && b.mine && asked.some(waits) && <LinkButton tone="muted" label={`Stop asking about “${words}”`} onClick={once(() => void stopAsking(b))}>Stop asking</LinkButton>}
          {canWrite && b.mine && <LinkButton tone="muted" class="way-ask" expanded={!!choosing} label={`${asked.length ? "Ask someone else" : "Ask a teammate"} about “${words}”`}
            onClick={() => { setProblem(null); if (choosing) { setAsking(null); return; } focusOn(`[data-row="${b.key}"] .pick input, [data-row="${b.key}"] .pick button`); setAsking({ key: b.key, to: [] }); }}>{asked.length ? "Ask someone else" : "Ask a teammate"}</LinkButton>}
          {canWrite && (b.mine
            ? <Button size="sm" class="way-act" title={`Takes it off the list for everyone in ${place}`} label={`Mark cleared: “${words}”`} onClick={once(() => void clear(b))}>Mark cleared</Button>
            : <Button size="sm" class="way-act" label={`${mine ? "Stop helping" : "I can help"} with “${words}”`} onClick={once(() => void help(b, !mine))}>{mine ? "Stop helping" : "I can help"}</Button>)}
        </div>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: watches Escape from the names and buttons inside, which stay the keyboard path */}
        {canWrite && choosing && <div class="way-choose" onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); stopChoosing(b); } }}>
          <PeoplePick label="Who may know" people={left} place={place} chosen={choosing.map(p => p.id)} none={`There is nobody else in ${place} to ask.`}
            onPick={p => setAsking({ key: b.key, to: choosing.some(c => c.id === p.id) ? choosing.filter(c => c.id !== p.id) : [...choosing, p] })} />
          <p class="muted lab-small">They see it first when they open Check-ins. Everyone in {place} sees whom you ask and what they say.</p>
          <span class="way-acts">{!!left?.length && <Button size="sm" class="way-send" disabled={!choosing.length} onClick={once(() => void ask(b, choosing))}>{choosing.length ? `Ask ${listNames(choosing.map(p => p.name))}` : "Ask"}</Button>}<Button size="sm" kind="ghost" onClick={() => stopChoosing(b)}>Cancel</Button></span>
        </div>}
      </li>;
    })}</ul>}
    {folds && <Button size="sm" kind="ghost" class="lab-fold" expanded={all} onClick={() => setAll(v => !v)}>{all ? "Show fewer" : open.length > FOLD ? `Show all ${open.length}` : "Show all"}</Button>}
    {back && <p class="muted lab-small way-undo"><span role="status">Cleared for everyone: “{shortText(back.text)}”</span> <LinkButton onClick={() => void reopen(back)}>Undo</LinkButton></p>}
    <ErrorNote error={problem ?? way.lost} />
    {way.offline && <p class="muted lab-small" role="status">You are offline. This is the list as it was last read here.{canWrite ? " What you press goes out when you are back online." : ""}</p>}
    <span class="sr-only" role="status">{heard}</span>
  </section>;
}
