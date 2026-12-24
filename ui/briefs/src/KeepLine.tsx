// "Add to…" on a message: a small form that turns one of its lines into a task or an event. It says who will see it, and adds
// nothing until its button is pressed.
import { useId, useRef, useState } from "preact/hooks";
import { Button, DateField, Icon, Popover, Segmented, TimeField } from "@mini/kit";
import type { Message } from "@mini/types";
import type { Names } from "@mini/sdk/conversations";
import { TITLE_MAX, draftOf, keepProblem, lineToKeep, type Draft, type Keep, type KeptAs } from "./keep";
import type { Keeper } from "./useKeep";

const WIDTH = 320;
const WHO: Record<KeptAs, string> = {
  task: "Goes on the board of the workspace you have open. Everyone there can see it.",
  event: "Goes in your Schedule for 30 minutes. Only you see it.",
};

export function KeepButton({ m, names, today, keep, open, went }: { m: Message; names: Names; today: string; keep: Keeper; open: (key: string) => boolean; went: () => string | null }) {
  const [at, setAt] = useState<{ x: number; y: number; draft: Draft } | null>(null);
  const press = (e: MouseEvent) => {
    const button = e.currentTarget as HTMLElement, row = button.closest<HTMLElement>("[data-id]");
    const sel = window.getSelection?.();
    const from = sel && !sel.isCollapsed && sel.anchorNode ? (sel.anchorNode.nodeType === 1 ? sel.anchorNode as Element : sel.anchorNode.parentElement) : null;
    const picked = from && row?.contains(from) ? from.closest<HTMLElement>("[data-line]")?.dataset.line : undefined;
    const line = lineToKeep(m, today, { picked, went: went(), open });
    if (!line) return;
    const r = button.getBoundingClientRect();
    setAt(at ? null : { x: r.right - WIDTH, y: r.bottom + 4, draft: draftOf(m, line, names, today, picked ? String(sel) : "") });
  };
  return <>
    <Button size="sm" haspopup="dialog" expanded={!!at} title="Make a task or an event from this message, or from the words you selected in it" onClick={press}>Add to…</Button>
    {at && <Popover x={at.x} y={at.y} width={WIDTH} role="dialog" label="Add this line to Board or Schedule" modal onClose={() => setAt(null)}>
      <KeepForm draft={at.draft} today={today} keep={keep} onDone={() => setAt(null)} />
    </Popover>}
  </>;
}

function KeepForm({ draft, today, keep, onDone }: { draft: Draft; today: string; keep: Keeper; onDone: () => void }) {
  const [k, setK] = useState<Keep>({ as: "task", title: draft.title, day: draft.day, time: draft.time });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const id = useId();
  const change = (part: Partial<Keep>) => { setError(""); setK((was) => ({ ...was, ...part })); };
  const add = async () => {
    if (running.current) return;
    const problem = keepProblem(k);
    if (problem) { setError(problem); return; }
    running.current = true; setBusy(true); setError("");
    const why = await keep.add(draft.key, k);
    running.current = false; setBusy(false);
    if (why === null) onDone(); else setError(why);
  };
  const before = keep.kept.get(draft.key);
  return (
    <form class="brief-keep" onSubmit={(e) => { e.preventDefault(); void add(); }}>
      <Segmented<KeptAs> kind="choice" label="Add to" value={k.as} onChange={(as) => change({ as })} items={[{ value: "task", label: "Board" }, { value: "event", label: "Schedule" }]} />
      <textarea class="inp" autofocus rows={2} maxLength={TITLE_MAX[k.as]} aria-label={k.as === "task" ? "What needs doing" : "What it is"} aria-describedby={id} value={k.title.slice(0, TITLE_MAX[k.as])}
        onInput={(e) => change({ title: e.currentTarget.value })}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); void add(); } }} />
      <div class="brief-keep-when">
        <DateField label={k.as === "task" ? "Due (optional)" : "Day"} value={k.day} min={today} onInput={(day) => change({ day })} />
        {k.as === "event" && <TimeField label="Time" value={k.time} onInput={(time) => change({ time })} />}
      </div>
      <p id={id} class="brief-keep-who">{WHO[k.as]}</p>
      {before && !error && <p class="brief-keep-who">You already made {before === "task" ? "a task" : "an event"} from this line.</p>}
      {error && <p class="brief-keep-error" role="alert"><Icon name="warn" size={12} /> {error}</p>}
      <div class="brief-box-acts">
        <Button size="sm" onClick={onDone}>Cancel</Button>
        <Button size="sm" type="submit" kind="primary" disabled={busy}>{busy ? "Adding…" : k.as === "task" ? "Add task" : "Add event"}</Button>
      </div>
    </form>
  );
}

/** What a line has become, after its words. */
export const KeptMark = ({ as }: { as: KeptAs }) => <span class="brief-kept"><Icon name={as === "task" ? "check" : "cal"} size={11} />{as === "task" ? "Made a task" : "In your Schedule"}</span>;
