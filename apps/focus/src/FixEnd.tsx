// "Did you keep working?" after a block ran out, and the pencil on a recent block: the same small change, the time it really ended.
import { Icon, IconButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { useMinute } from "./BlockPlanView";
import { endAsTyped, endsWithin, LOG_KEY, minutesWith, typedOf, wentOn, withEnd, type Ended } from "./blockEnd";
import { changeKey, readKey } from "./store";

/** The block somebody said they did not go on with, so it is not asked again when Focus is opened next. */
const ASKED_KEY = "focus.wentOn";

/** Where it was changed: what became of it, and Undo, stand there. */
type Place = "timer" | "list";

export interface FixEnd {
  /** What was changed last, for Undo. */
  last: { was: Ended; now: Ended } | null;
  problem: string;
  at: Place;
  busy: boolean;
  save(d: Ended, end: number, at: Place): Promise<boolean>;
  undo(): void;
}

/** `began`: when the block on the timer was started. With another one the last change is past, and so is its Undo. */
export function useFixEnd(workspace: string | undefined, began: string | undefined, say: (words: string) => void, minutesSay: (min: number) => string, changed: () => void): FixEnd {
  const [last, setLast] = useState<FixEnd["last"]>(null), [problem, setProblem] = useState(""), [busy, setBusy] = useState(false), [at, setAt] = useState<Place>("timer");
  const here = useRef(workspace);
  here.current = workspace;
  useEffect(() => { setLast(null); setProblem(""); }, [workspace, began]);
  const write = async (d: Ended, end: number): Promise<Ended | null> => {
    if (!workspace || busy) return null;
    setBusy(true); setProblem("");
    try {
      await changeKey(mini, LOG_KEY, workspace, (stored) => withEnd(stored, d, end));
      if (here.current !== workspace) return null;
      changed();
      return { ...d, completedAt: new Date(end).toISOString(), focusedMin: minutesWith(d, end) };
    } catch (e) {
      if (here.current === workspace) { setProblem(e instanceof Error ? e.message : "That could not be saved. Try again."); changed(); }
      return null;
    } finally { setBusy(false); }
  };
  const name = (d: Ended) => d.title || "Focus block";
  return {
    last, problem, busy, at,
    async save(d, end, at) { setAt(at); const now = await write(d, end); if (now) { setLast({ was: d, now }); say(`${name(d)} now counts ${minutesSay(now.focusedMin)}.`); } return !!now; },
    undo() { if (last) void write(last.now, Date.parse(last.was.completedAt)).then((back) => { if (back) { setLast(null); say(`${name(last.was)} counts ${minutesSay(back.focusedMin)} again.`); } }); },
  };
}

/** What became of the last change, with the way back. */
export function FixedLine({ fix, say, at }: { fix: FixEnd; say: (min: number) => string; at: Place }) {
  if (fix.at !== at) return null;
  return <>
    {fix.last && <p class="fixed-end"><span>{fix.last.now.title || "Focus block"} now counts {say(fix.last.now.focusedMin)}.</span><button type="button" class="sec-btn quiet" disabled={fix.busy} onClick={fix.undo}><Icon name="undo" size={14} />Undo</button></p>}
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
  return <IconButton icon="edit" size={14} label={`Change when ${d.title || "this block"} ended`} expanded={open} onClick={onOpen} />;
}

/** The field it opens, under the block's own line. */
export function FixEndForm({ d, list, fix, say, timeOf, onClose }: { d: Ended; list: readonly Ended[]; fix: FixEnd; say: (min: number) => string; timeOf: (ms: number) => string; onClose: () => void }) {
  const range = endsWithin(d, list, Date.now()), [typed, setTyped] = useState(() => typedOf(Date.parse(d.completedAt)));
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus({ preventScroll: true }); input.current?.scrollIntoView?.({ block: "nearest" }); }, []);
  // A block's own end holds seconds, which the field does not show: left as it is, nothing changes.
  const same = typed === typedOf(Date.parse(d.completedAt)), end = range && endAsTyped(typed, range);
  const save = () => { if (same) onClose(); else if (end !== null) void fix.save(d, end, "list").then((ok) => { if (ok) onClose(); }); };
  if (!range) return null;
  return <form class="fix-end" onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
    <label>Ended at<input ref={input} type="time" value={typed} aria-invalid={end === null && !same} aria-describedby={`fix-${d.id}`} onInput={(e) => setTyped(e.currentTarget.value)} /></label>
    <button type="submit" class="sec-btn" disabled={fix.busy || (end === null && !same)}>Save</button>
    <button type="button" class="sec-btn quiet" onClick={onClose}>Cancel</button>
    <p id={`fix-${d.id}`} class="recent-m" role="status">{same ? `Counts ${say(d.focusedMin)}.` : end === null ? `Pick a time from ${timeOf(range.from)} to ${timeOf(range.to)}.` : `It will count ${say(minutesWith(d, end))}.`}</p>
  </form>;
}
