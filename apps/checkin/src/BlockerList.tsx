// "What is in the way": the project's open blockers above its check-ins, each with who is helping and one thing to press. The
// others can say that they help; whoever wrote it can clear it. See openBlockers.ts and useOpenBlockers.ts.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, ErrorNote, LinkButton, useListMotion } from "@mini/kit";
import { explain } from "./core";
import { useFocusNext } from "./keepFocus";
import { helpWords, inCleared, isLong, shortText, taskOf, type OpenBlocker } from "./openBlockers";
import { timeAgo } from "./recent";
import type { Way } from "./useOpenBlockers";
import type { Talk } from "./useTalk";

const FOLD = 3;

/** `onGone`: the list left the page while it had the focus. */
export function BlockerList({ way, talk, onGone }: { way: Way; talk: Talk; onGone(): void }) {
  const [all, setAll] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const [undo, setUndo] = useState<OpenBlocker | null>(null), [heard, setHeard] = useState("");
  const root = useRef<HTMLElement>(null), list = useRef<HTMLUListElement>(null);
  const { open, canWrite, place } = way, back = undo && canWrite && inCleared(way, undo) ? undo : null;
  const rows = all ? open : open.slice(0, FOLD), folds = open.length > FOLD || open.some(isLong), shows = way.ready && (open.length > 0 || !!back);
  useListMotion(list, rows.map(b => b.key));
  const { focus, focusOn } = useFocusNext(root);

  // Read before the page changes: afterwards what had the focus is gone, and nothing says where it was.
  const held = useRef(false);
  held.current = !!root.current?.contains(document.activeElement);
  useLayoutEffect(() => { if (held.current && !shows && document.hasFocus()) onGone(); }, [shows]);

  // One polite line when somebody offers to help with a blocker of yours. The list says the rest to whoever reads it.
  const last = useRef<Set<string> | null>(null);
  useEffect(() => {
    const offers = new Map(open.flatMap(b => b.mine ? b.helpers.map(h => [`${b.key} ${h.id}`, `${h.name} is helping with “${shortText(b.text)}”`] as const) : []));
    const before = last.current;
    last.current = way.ready ? new Set(offers.keys()) : null;
    const came = before && way.ready ? [...offers].filter(([k]) => !before.has(k)).at(-1) : undefined;
    if (came) setHeard(came[1]);
  }, [way.ready, open]);

  if (!shows) return null;
  const row = (b: OpenBlocker) => `[data-row="${b.key}"] .way-act`;
  const help = async (b: OpenBlocker, on: boolean) => { setProblem(null); setProblem(await way.help(b, on)); };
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
    <p class="muted lab-small">Blockers from the latest check-ins of the past week. {canWrite ? `Everyone in ${place} sees who is helping.` : "Your access to this project is view only, so you cannot offer to help here."}</p>
    {rows.length > 0 && <ul class="lab-list" ref={list}>{rows.map(b => {
      const words = shortText(b.text), task = taskOf(b, talk.thread), helping = helpWords(b.helpers), mine = b.helpers.some(h => h.mine);
      return <li key={b.key} class="way-row" data-row={b.key} data-flip-key={b.key}>
        <div class="lab-text way-words">
          <span dir="auto">{all ? b.text : words}</span>
          <span class="muted lab-small">{b.mine ? "You" : <bdi>{b.name}</bdi>} · <time dateTime={new Date(b.since).toISOString()} title={`First written ${new Date(b.since).toLocaleString()}`}>{timeAgo(b.since)}</time>{helping && <> · <span class="way-help">{helping}</span></>}</span>
        </div>
        <div class="way-acts">
          {task && <LinkButton tone="muted" title={`Open “${task.title}” on the Board`} label={`Open task for “${words}”`} onClick={() => openTask(task.task)}>Open task</LinkButton>}
          {canWrite && (b.mine
            ? <Button size="sm" class="way-act" title={`Takes it off the list for everyone in ${place}`} label={`Mark cleared: “${words}”`} onClick={once(() => void clear(b))}>Mark cleared</Button>
            : <Button size="sm" class="way-act" label={`${mine ? "Stop helping" : "I can help"} with “${words}”`} onClick={once(() => void help(b, !mine))}>{mine ? "Stop helping" : "I can help"}</Button>)}
        </div>
      </li>;
    })}</ul>}
    {folds && <Button size="sm" kind="ghost" class="lab-fold" expanded={all} onClick={() => setAll(v => !v)}>{all ? "Show fewer" : open.length > FOLD ? `Show all ${open.length}` : "Show all"}</Button>}
    {back && <p class="muted lab-small way-undo"><span role="status">Cleared for everyone: “{shortText(back.text)}”</span> <LinkButton onClick={() => void reopen(back)}>Undo</LinkButton></p>}
    <ErrorNote error={problem ?? way.lost} />
    {way.offline && <p class="muted lab-small" role="status">You are offline. This is the list as it was last read here.{canWrite ? " What you press goes out when you are back online." : ""}</p>}
    <span class="sr-only" role="status">{heard}</span>
  </section>;
}
