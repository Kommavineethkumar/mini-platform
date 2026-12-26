// "What you said, what happened" (Labs): one folded line above the form, and the small hook App.tsx uses. See saidDone.ts.
import { useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Disclosure } from "@mini/kit";
import { explain, type Context, type Draft, type Update } from "./core";
import { readBoard, type Client } from "./service";
import { hasLine } from "./checkinBody";
import type { BoardTasks } from "./boardTasks";
import { putIn, takeBack, type Held } from "./leftOff";
import { plannedItems, saidAndDone, saidSentence, type Said } from "./saidDone";
import type { LastOwn } from "./useLastOwn";
import { blank } from "./keptDraft";

interface Input {
  on: boolean; ctx: Context; client: Client; last: LastOwn; feed: Update[] | null; form: Draft;
  /** Changes the draft now, or answers false when it cannot be changed. */
  edit(change: (draft: Draft) => Draft): boolean;
}
type Carried = { said: Said; held: Held }[];
export interface SaidDoneView {
  key: string; list: Said[];
  /** Lines not done that this check-in does not say yet. */
  open: Said[];
  carried: number;
  carry(): void; takeBack(): void;
}

export function useSaidDone({ on, ctx, client, last, feed, form, edit }: Input): { view: SaidDoneView | null; first: boolean } {
  const { update } = last, key = on ? last.key : "";
  const planned = useMemo(() => on && !!plannedItems(update).length, [on, update]);
  const [read, setRead] = useState<{ ctx: Context; board: BoardTasks | null } | null>(null);
  const [carried, setCarried] = useState<{ key: string; lines: Carried }>({ key: "", lines: [] });
  // Read again with each reading of the list, so coming back from the Board shows what changed there.
  useEffect(() => {
    if (!planned) return;
    let live = true;
    readBoard(client, ctx).then(board => { if (live) setRead({ ctx, board }); }, () => { if (live) setRead(r => (r?.ctx === ctx && r.board ? r : { ctx, board: null })); });
    return () => { live = false; };
  }, [planned, client, ctx, feed]);
  // Posted, or emptied by hand: nothing of it is in the form any more.
  useEffect(() => { if (blank(form)) setCarried(c => (c.lines.length ? { key: "", lines: [] } : c)); }, [form]);
  const mine = read?.ctx === ctx ? read : null, board = mine?.board;
  const list = useMemo(() => (planned && update && board ? saidAndDone(update, board, Date.now()) : []), [planned, update, board]);
  if (!planned || last.justPosted) return { view: null, first: false };
  if (!list.length) return { view: null, first: !mine };
  const held = carried.key === key ? carried.lines : [];
  // The form may say it in the words of the check-in or by its task's name.
  const inForm = (s: Said) => [s.item.lines[0] ?? s.item.text, ...(s.title ? [`- ${s.title}`] : [])].some(line => [form.done, form.next, form.blockers].some(text => hasLine(text, line)));
  const open = list.filter(s => s.became !== "done" && !inForm(s));
  const view: SaidDoneView = {
    key, list, open, carried: held.length,
    carry: () => {
      const lines: Carried = [];
      if (edit(draft => open.reduce((d, said) => { const put = putIn(d, said.item, "keep"); lines.push({ said, held: put.held }); return put.draft; }, draft))) setCarried({ key, lines: [...held, ...lines] });
    },
    takeBack: () => { if (edit(draft => held.reduceRight((d, c) => takeBack(d, c.said.item, c.held).draft, draft))) setCarried({ key: "", lines: [] }); },
  };
  return { view, first: list.some(s => s.task) };
}

export function SaidDoneCard({ view, onProblem }: { view: SaidDoneView; onProblem(text: string): void }) {
  const [told, setTold] = useState("");
  const openTask = (task: string) => {
    try { mini.ui.openView({ app: "dev.mini.teamboard", view: "main", params: { task } }); }
    catch (e) { onProblem(`Could not open the Board: ${explain(e)}`); }
  };
  const n = view.open.length, lines = (k: number) => `${k} ${k === 1 ? "line" : "lines"}`;
  return <section class="said-card" aria-label="What you said, what happened">
    <Disclosure title={saidSentence(view.list)}>
      <ul class="lab-list">{view.list.map(s => {
        const { task } = s, words = <><span>{s.text}</span><span class="muted lab-small">{s.words}</span></>;
        return <li key={s.item.id}>{task === undefined ? <div class="holding-sign said-row">{words}</div>
          : <button type="button" class="standing-row said-row" title="Open this task on the Board" onClick={() => openTask(task)}>{words}</button>}</li>;
      })}</ul>
      {n > 0 ? <Button size="sm" onClick={() => { view.carry(); setTold(`${lines(n)} added to Up next.`); }}>{`Carry ${n} into Up next`}</Button>
        : view.carried > 0 ? <Button size="sm" onClick={() => { view.takeBack(); setTold("Taken out of Up next."); }}>{`Take ${view.carried === 1 ? "it" : `the ${view.carried}`} back out`}</Button>
        : view.list.some(s => s.became !== "done") && <p class="muted lab-small">What is not done is already in this check-in.</p>}
    </Disclosure>
    <p class="sr-only" aria-live="polite">{told}</p>
  </section>;
}
