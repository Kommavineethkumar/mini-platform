// "Did you keep working?" after a block ran out, and the pencil on a recent block: the same small change, the time it really ended.
// The pencil also names a block that was started without a name, or with the wrong one, so its time counts for the right thing.
// The pencil also takes a block out that should not count, such as a try or one that Finish early ended by mistake.
import { Icon, IconButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { useMinute } from "./BlockPlanView";
import { endAsTyped, endsWithin, LOG_KEY, minutesWith, typedOf, wentOn, withBlock, withEnd, withoutBlock, type Ended } from "./blockEnd";
import { cleanTitle } from "./blockPlan";
import { changeKey, readKey } from "./store";

/** The block somebody said they did not go on with, so it is not asked again when Focus is opened next. */
const ASKED_KEY = "focus.wentOn";

/** Where it was changed: what became of it, and Undo, stand there. */
type Place = "timer" | "list";

export interface FixEnd {
  /** What was changed last, for Undo. `gone`: the block was taken out, and this is its record as it was stored. */
  last: { was: Ended; now: Ended; gone?: unknown } | null;
  problem: string;
  at: Place;
  busy: boolean;
  /** `title`: another name, when it gets one. */
  save(d: Ended, end: number, at: Place, title?: string): Promise<boolean>;
  remove(d: Ended): Promise<boolean>;
  undo(): void;
}

/** `began`: when the block on the timer was started. With another one the last change is past, and so is its Undo. */
export function useFixEnd(workspace: string | undefined, began: string | undefined, say: (words: string) => void, minutesSay: (min: number) => string, changed: () => void): FixEnd {
  const [last, setLast] = useState<FixEnd["last"]>(null), [problem, setProblem] = useState(""), [busy, setBusy] = useState(false), [at, setAt] = useState<Place>("timer");
  const here = useRef(workspace);
  here.current = workspace;
  useEffect(() => { setLast(null); setProblem(""); }, [workspace, began]);
  const change = async (to: (stored: unknown) => unknown[]): Promise<boolean> => {
    if (!workspace || busy) return false;
    setBusy(true); setProblem("");
    try {
      await changeKey(mini, LOG_KEY, workspace, to);
      if (here.current !== workspace) return false;
      changed();
      return true;
    } catch (e) {
      if (here.current === workspace) { setProblem(e instanceof Error ? e.message : "That could not be saved. Try again."); changed(); }
      return false;
    } finally { setBusy(false); }
  };
  const write = async (d: Ended, end: number, title: string): Promise<Ended | null> =>
    (await change((stored) => withEnd(stored, d, end, undefined, title))) ? { ...d, title, completedAt: new Date(end).toISOString(), focusedMin: minutesWith(d, end) } : null;
  const name = (d: Ended) => d.title || "Focus block";
  return {
    last, problem, busy, at,
    async save(d, end, at, title = d.title) { setAt(at); const now = await write(d, end, title); if (now) { setLast({ was: d, now }); say(changedWords(d, now, minutesSay)); } return !!now; },
    async remove(d) {
      setAt("list");
      let gone: unknown;
      const ok = await change((stored) => { const without = withoutBlock(stored, d); gone = without.gone; return without.log; });
      if (ok) { setLast({ was: d, now: d, gone }); say(`${name(d)} no longer counts.`); }
      return ok;
    },
    undo() {
      if (last && "gone" in last) { void change((stored) => withBlock(stored, last.gone)).then((back) => { if (back) { setLast(null); say(`${name(last.was)} counts again.`); } }); return; }
      // Its own minutes, not counted back from the end: a block cut short to nothing has none left to count from.
      if (last) void change((stored) => withEnd(stored, last.now, Date.parse(last.was.completedAt), last.was.focusedMin, last.was.title)).then((back) => { if (back) { setLast(null); say(last.now.title === last.was.title ? `${name(last.was)} counts ${minutesSay(last.was.focusedMin)} again.` : `${name(last.was)} is as it was.`); } });
    },
  };
}

/** "Write now counts 40 min.", "Focus block is now Write.", or both. */
function changedWords(was: Ended, now: Ended, say: (min: number) => string): string {
  const name = (d: Ended) => d.title || "Focus block", counts = was.completedAt !== now.completedAt || was.focusedMin !== now.focusedMin;
  if (was.title === now.title) return `${name(now)} now counts ${say(now.focusedMin)}.`;
  return `${name(was)} is now ${name(now)}${counts ? ` and counts ${say(now.focusedMin)}` : ""}.`;
}

/** What became of the last change, with the way back. */
export function FixedLine({ fix, say, at }: { fix: FixEnd; say: (min: number) => string; at: Place }) {
  if (fix.at !== at) return null;
  return <>
    {fix.last && <p class="fixed-end"><span>{"gone" in fix.last ? `${fix.last.now.title || "Focus block"} no longer counts.` : changedWords(fix.last.was, fix.last.now, say)}</span><button type="button" class="sec-btn quiet" disabled={fix.busy} onClick={fix.undo}><Icon name="undo" size={14} />Undo</button></p>}
    {fix.problem && <p role="alert" class="error">{fix.problem}</p>}
  </>;
}

/** Under the timer once a block ran out and nothing has started since. `rests`: a break is on, which is an answer too. `quiet`: not now. */
export function WentOn({ list, workspace, fix, say, timeOf, rests, quiet, disabled, onOther, onDone }: { list: readonly Ended[]; workspace: string; fix: FixEnd; say: (min: number) => string; timeOf: (ms: number) => string; rests: boolean; quiet: boolean; disabled: boolean; onOther: (id: string) => void; onDone: () => void }) {
  const now = useMinute(true), offer = wentOn(list, Math.max(now, Date.now()));
  const [asked, setAsked] = useState<string | null>(null);
  const due = !!offer;
  useEffect(() => { if (!due) return; let live = true; void readKey(mini, ASKED_KEY, workspace).then((v) => { if (live) setAsked(typeof v === "string" ? v : ""); }, () => { if (live) setAsked(""); }); return () => { live = false; }; }, [workspace, due]);
  const id = list[0]?.id;
  const no = () => { if (!id) return; setAsked(id); void changeKey(mini, ASKED_KEY, workspace, () => id).catch(() => { /* asked once more when Focus opens again */ }); };
  useEffect(() => { if (rests && id && asked !== id) no(); }, [rests, id, asked]);
  if (!offer || rests || quiet || asked === null || asked === offer.block.id || fix.last) return null;
  const { block, minutes } = offer;
  return <div class="went-on">
    <p>Did you keep working{block.title ? <> on <strong>{block.title}</strong></> : ""} after {timeOf(Date.parse(block.completedAt))}?</p>
    <div class="went-on-b">
      <button type="button" class="sec-btn" disabled={disabled || fix.busy} onClick={() => void fix.save(block, Date.parse(block.completedAt) + minutes * 60_000, "timer").then((ok) => { if (ok) onDone(); })}><Icon name="plus" size={14} />Add {say(minutes)}</button>
      <button type="button" class="sec-btn quiet" disabled={disabled || fix.busy} onClick={() => onOther(block.id)}>I stopped at…</button>
      <button type="button" class="sec-btn quiet" onClick={() => { no(); onDone(); }}>No</button>
    </div>
  </div>;
}

/** The pencil on a recent block. */
export function FixEndButton({ d, open, onOpen }: { d: Ended; open: boolean; onOpen: () => void }) {
  return <IconButton icon="edit" size={14} label={`Change or remove ${d.title || "this block"}`} expanded={open} onClick={onOpen} />;
}

/** The field it opens, under the block's own line. */
export function FixEndForm({ d, list, fix, say, timeOf, onClose }: { d: Ended; list: readonly Ended[]; fix: FixEnd; say: (min: number) => string; timeOf: (ms: number) => string; onClose: () => void }) {
  const range = endsWithin(d, list, Date.now()), [typed, setTyped] = useState(() => typedOf(Date.parse(d.completedAt)));
  const input = useRef<HTMLInputElement>(null), form = useRef<HTMLFormElement>(null);
  useEffect(() => { (input.current ?? form.current?.querySelector("button"))?.focus({ preventScroll: true }); form.current?.scrollIntoView?.({ block: "nearest" }); }, []);
  // A block's own end holds seconds, which the field does not show: left as it is, nothing changes.
  const same = typed === typedOf(Date.parse(d.completedAt)), end = range && endAsTyped(typed, range);
  // One for a task or a planned hour has the name of that.
  const names = !d.linkedTaskId && !d.linkedHourId, [title, setTitle] = useState(d.title), called = cleanTitle(title), renamed = names && called !== cleanTitle(d.title);
  const save = () => { const to = same ? Date.parse(d.completedAt) : end; if (same && !renamed) onClose(); else if (to !== null) void fix.save(d, to, "list", renamed ? called : d.title).then((ok) => { if (ok) onClose(); }); };
  const remove = <button type="button" class="sec-btn quiet" disabled={fix.busy} title="Take this block out of what you focused" onClick={() => void fix.remove(d).then((ok) => { if (ok) onClose(); })}><Icon name="trash" size={14} />Remove</button>;
  // `range` is missing in the first minute after it began: no other end fits yet, but it can go.
  return <form ref={form} class="fix-end" onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
    {range && <label>Ended at<input ref={input} type="time" value={typed} aria-invalid={end === null && !same} aria-describedby={`fix-${d.id}`} onInput={(e) => setTyped(e.currentTarget.value)} /></label>}
    {names && <label class="fix-name">Name<input type="text" value={title} placeholder="Focus block" onInput={(e) => setTitle(e.currentTarget.value)} /></label>}
    {(range || names) && <button type="submit" class="sec-btn" disabled={fix.busy || (!!range && end === null && !same)}>Save</button>}
    <button type="button" class="sec-btn quiet" onClick={onClose}>Cancel</button>
    {remove}
    <p id={`fix-${d.id}`} class="recent-m" role="status">{same || !range ? `Counts ${d.focusedMin ? say(d.focusedMin) : "under a minute"}.` : end === null ? `Pick a time from ${timeOf(range.from)} to ${timeOf(range.to)}.` : `It will count ${say(minutesWith(d, end))}.`}</p>
  </form>;
}
