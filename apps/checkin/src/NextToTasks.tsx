// "Up next into tasks" (Labs): the quiet line under the form after a check-in is posted, and its short list. See linesToTasks.ts.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Checkbox, DateField, IconButton } from "@mini/kit";
import { explain, type Context, type Update } from "./core";
import { readBoard, type Client } from "./service";
import { addLine, CREATE_ACTION, linesToAdd, type AddWays, type NextLine, type Outcome } from "./linesToTasks";

/** How long a press waits when a rule of the person's asks first. */
const ASK_MS = 10 * 60_000;
type Row = NextLine & { picked: boolean; due: string; end?: Outcome };

async function canCreate(): Promise<boolean> {
  const r = await mini.cap<{ actions?: { id?: string }[] } | null>("actions.invoke", "list", {});
  return Array.isArray(r?.actions) && r.actions.some(a => a.id === CREATE_ACTION);
}

export function NextToTasks({ posted, ctx, client, onClose }: { posted: Update; ctx: Context; client: Client; onClose(): void }) {
  const [rows, setRows] = useState<Row[]>([]), [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [told, setTold] = useState("");
  const alive = useRef(true), running = useRef(false), card = useRef<HTMLElement>(null), focusOn = useRef<string>();
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => {
    // Nothing is offered unless the Board is here and can be read.
    canCreate().then(can => can ? readBoard(client, ctx) : null).then(board => {
      if (alive.current && board) setRows(linesToAdd(posted, board).map(l => ({ ...l, picked: true, due: "" })));
    }).catch(() => {});
  }, []);
  // What was pressed may be gone: focus goes to what took its place.
  useLayoutEffect(() => {
    if (!focusOn.current) return;
    const target = card.current?.querySelector<HTMLElement>(focusOn.current);
    if (target) { focusOn.current = undefined; target.focus(); }
  });
  if (!rows.length) return null;

  const waiting = rows.filter(r => r.end?.is !== "added"), added = rows.filter(r => r.end?.is === "added"), chosen = waiting.filter(r => r.picked);
  const change = (id: string, part: Partial<Row>) => setRows(all => all.map(r => (r.id === id ? { ...r, ...part } : r)));
  const still = () => alive.current && mini.context?.workspace === ctx.workspace && mini.context?.project === ctx.project && mini.context?.account === ctx.account;
  const ways: AddWays = {
    send: (input, key) => mini.cap("actions.invoke", "invoke", { action: CREATE_ACTION, input, waitMs: 0, idempotencyKey: key }),
    read: () => readBoard(client, ctx),
    still,
    answered: async request => {
      for (const until = Date.now() + ASK_MS; still() && Date.now() < until;) {
        const r = await mini.cap<{ status?: unknown }>("actions.invoke", "wait", { request, timeoutMs: 25_000 }).catch(() => undefined);
        if (r?.status === "allowed" || r?.status === "denied") return r.status;
        if (r?.status !== "pending") break;
      }
      return "none";
    },
  };
  const add = async () => {
    if (running.current || !chosen.length) return;
    running.current = true;
    setBusy(true); setTold("");
    let made = 0;
    for (const row of chosen) {
      const end = await addLine(row, row.due, row.end?.is === "unsure", ways);
      if (!alive.current || end.is === "stopped") break;
      change(row.id, { end, ...(end.is === "refused" ? { attempt: end.attempt } : {}) });
      if (end.is === "added") made++;
      if (end.is === "unsure") break; // the way there is down: the others wait for the next press
    }
    running.current = false;
    if (!alive.current) return;
    if (made === chosen.length && card.current?.contains(document.activeElement)) focusOn.current = ".next-added button";
    setBusy(false);
    setTold(made ? `${made} ${made === 1 ? "task" : "tasks"} added to the board.` : "");
  };
  const openTask = (task: string | undefined) => {
    try { mini.ui.openView({ app: "dev.mini.teamboard", view: "main", ...(task ? { params: { task } } : {}) }); }
    catch (e) { setTold(`Could not open the Board: ${explain(e)}`); }
  };
  const n = rows.length;
  if (!open) return <section class="next-offer" ref={card} aria-label="Up next into tasks">
    <span class="muted">{n === 1 ? "1 line in your Up next is not on the board." : `${n} lines in your Up next are not on the board.`}</span>
    <Button size="sm" onClick={() => { focusOn.current = "input"; setOpen(true); }}>{n === 1 ? "Add it to the board" : `Add ${n} of these to the board`}</Button>
    <IconButton icon="x" label="Dismiss" onClick={onClose} />
  </section>;
  return <section class="lab-card next-card" ref={card} aria-labelledby="next-title">
    <div class="lab-head"><h2 id="next-title">Put your Up next on the board</h2><IconButton icon="x" label="Close" onClick={onClose} /></div>
    {waiting.length > 0 && <ul class="lab-list">{waiting.map(r => <li key={r.id} class="next-row">
      <Checkbox checked={r.picked} disabled={busy} label={r.title} onChange={picked => change(r.id, { picked })} />
      {/* The date stays as it was sent while Mini cannot say whether the task was made. */}
      <DateField ariaLabel={`Due date for ${r.title} (optional)`} value={r.due} disabled={busy || !r.picked || r.end?.is === "unsure"} width={150} min="1970-01-01" max="2200-12-31" onInput={due => change(r.id, { due })} />
      {r.end?.is === "refused" && <p class="lab-small next-problem" role="alert">This was not added. {r.end.why}</p>}
      {r.end?.is === "unsure" && <p class="lab-small next-problem" role="alert">Mini could not confirm this one. Add it again to check; it is never added twice.</p>}
    </li>)}</ul>}
    {waiting.length > 0 && <div class="actions"><Button size="sm" busy={busy} disabled={!chosen.length} onClick={() => void add()}>{busy ? "Adding…" : chosen.length ? `Add ${chosen.length} to the board` : "Add to the board"}</Button>
      <span class="muted lab-small">Each is assigned to you.</span></div>}
    {added.length > 0 && <div class="next-added"><h3 class="lab-sub">On the board</h3>
      <ul class="lab-list">{added.map(r => <li key={r.id}><button type="button" class="standing-row said-row" onClick={() => openTask(r.end?.is === "added" ? r.end.task : undefined)}><span>{r.title}</span><span class="muted lab-small">Open on the Board</span></button></li>)}</ul></div>}
    <p class="sr-only" aria-live="polite">{told}</p>
  </section>;
}
