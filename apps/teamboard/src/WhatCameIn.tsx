// "What came in" inside Request forms (incoming.ts): the requests nobody has picked up, the longest wait first, each with a button to
// take it and a list to give it to somebody, and under them the ones that somebody has. View-only people read the same list.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ago, Badge, Button, Dialog, Empty, ListRow, Listbox, Pill } from "@mini/kit";
import { mini } from "@mini/sdk";
import { userAddress, type Address } from "@mini/types";
import type { Column, Person, Task } from "./core";
import { LabelPill } from "./parts";
import { waitWords, waitingWords, withWords, type Asked, type CameIn } from "./incoming";
import type { TakeBack } from "./useSavedViews";

/** Shown of each list before "Show n more". */
const LIST_CAP = 8;

export interface IncomingProps {
  came: CameIn; columns: readonly Pick<Column, "id" | "name">[]; people: readonly Person[]; meId: string; place: string; canWrite: boolean;
  /** Saves who has a task. Null when it was not saved; the board has said why. */
  onHand: (t: Task, to: Address | null) => Promise<Task | null>;
  /** The task as this window last read it, also once this list is closed: an Undo is pressed later. */
  find: (id: string) => Task | undefined;
  /** What was changed of this task is only on this device so far. */
  waits: (id: string) => boolean;
  told: (text: string, back: TakeBack) => void;
  onOpen: (task: string) => void; onBack: () => void; onClose: () => void;
}

export function Incoming(p: IncomingProps) {
  const { waiting, taken } = p.came, now = Date.now(), box = useRef<HTMLDivElement>(null), live = useRef(p); live.current = p;
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set()), [all, setAll] = useState(false), [allTaken, setAllTaken] = useState(false);
  const mine = userAddress(p.meId);
  const others = useMemo(() => p.people.flatMap((x) => { const to = x.id === p.meId ? null : userAddress(x.id); return to ? [{ value: to as string, label: x.name }] : []; }), [p.people, p.meId]);
  const save = async (t: Task, to: Address | null) => {
    setBusy((b) => new Set(b).add(t.id));
    try { return await live.current.onHand(t, to); }
    finally { setBusy((b) => { const left = new Set(b); left.delete(t.id); return left; }); }
  };
  /** The row that was pressed, by its place: it goes to the other list, and the keyboard goes on to the one that takes its place. */
  const next = useRef<number | null>(null);
  const hand = async (t: Task, to: Address, name: string | null) => {
    const at = waiting.findIndex((a) => a.task.id === t.id);
    const saved = await save(t, to);
    if (!saved) return;
    next.current = at;
    const later = live.current.waits(t.id), who = name ?? "you";
    p.told(later ? `“${t.title}” goes to ${who} once you are online` : `“${t.title}” is with ${who} now`, async () => {
      const there = live.current.find(t.id);
      if (!there || there.assignee !== to) { mini.ui.toastError("This request has changed hands since, so it was not taken back."); return false; }
      return !!(await live.current.onHand(there, null));
    });
  };
  useEffect(() => {
    const at = next.current;
    if (at === null) return;
    next.current = null;
    const rows = box.current?.querySelectorAll<HTMLElement>(".rf-came li"), row = rows?.[Math.min(at, rows.length - 1)];
    (row?.querySelector<HTMLElement>(".rf-take") ?? box.current?.querySelector<HTMLElement>(".rf-came-t"))?.focus();
  }, [waiting]);
  const free = all || waiting.length <= LIST_CAP + 1 ? waiting : waiting.slice(0, LIST_CAP), had = allTaken || taken.length <= LIST_CAP + 1 ? taken : taken.slice(0, LIST_CAP);
  const label = (t: Task) => (t.labels.length ? t.labels.slice(0, 2).map((l) => <LabelPill key={l} label={l} />) : undefined);
  const from = (a: Asked) => `${a.form}, asked by ${a.task.createdBy?.id === p.meId ? "you" : a.by}`;
  return (
    <Dialog title="What came in" sub={`What ${p.place || "this team"} was asked for with its forms, and who has it.`} width={620} onClose={p.onClose} first=".rf-take, .rf-list .mini-lr button, .df .btn"
      footer={<><Button onClick={p.onBack}>Back</Button><span class="grow" /><Button onClick={p.onClose}>Close</Button></>}>
      <div ref={box} class="rf">
        {waiting.length + taken.length === 0 ? <Empty icon="hand" title="No open requests" sub="A request that somebody sends with one of the forms shows here until it is done." /> : <>
          <section class="rf-mine" aria-labelledby="rf-came-t">
            <h3 id="rf-came-t" class="cap rf-came-t" tabIndex={-1}>Waiting for somebody</h3>
            <p class="muted rf-note" role="status">{waitingWords(waiting, now)}</p>
            {free.length > 0 && <ul class="rf-list rf-came">{free.map((a) => { const t = a.task; return (
              <li key={t.id}>
                <ListRow wrap title={t.title} sub={`${from(a)} · waiting ${waitWords(a.at, now)}`} trail={label(t)} onClick={() => p.onOpen(t.id)} />
                {p.canWrite && mine && <div class="rf-give">
                  <Button size="sm" class="rf-take" disabled={busy.has(t.id)} label={`Take it: “${t.title}”`} onClick={() => void hand(t, mine, null)}>Take it</Button>
                  {others.length > 0 && <Listbox ariaLabel={`Give “${t.title}” to`} placeholder="Give to…" value="" width={112} disabled={busy.has(t.id)} options={others}
                    onChange={(v) => { const to = others.find((o) => o.value === v); if (to) void hand(t, to.value as Address, to.label); }} />}
                </div>}
              </li>
            ); })}</ul>}
            {free.length < waiting.length && <div><Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show {waiting.length - free.length} more</Button></div>}
          </section>
          {taken.length > 0 && <section class="rf-mine" aria-labelledby="rf-had-t">
            <h3 id="rf-had-t" class="cap">Picked up</h3>
            <ul class="rf-list">{had.map((a) => (
              <li key={a.task.id}><ListRow wrap title={a.task.title} sub={`${withWords(a.task, p.meId)} · ${from(a)} · ${ago(a.at, now)}`} trail={<Badge kind="neutral">{p.columns.find((c) => c.id === a.task.column)?.name ?? "On the board"}</Badge>} onClick={() => p.onOpen(a.task.id)} /></li>
            ))}</ul>
            {had.length < taken.length && <div><Button size="sm" kind="ghost" onClick={() => setAllTaken(true)}>Show {taken.length - had.length} more</Button></div>}
          </section>}
        </>}
      </div>
    </Dialog>
  );
}
