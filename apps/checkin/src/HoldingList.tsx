// "What is holding the release" (Labs): the list under the readiness counts of Release gates. See inTheWay.ts.
import { useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button } from "@mini/kit";
import { explain, type Signoff, type Task } from "./core";
import { holdingSentence, holdingText, inTheWay, isSharedReason, rowWords, type Holding } from "./inTheWay";

const FOLD = 5;

/** `known`: the tasks and the sign-offs are both read. Until then there is no list, only word that it is being checked while it is. */
export function HoldingList({ known, checking, tasks, signoffs, doneColumn, today, milestone, onNotice }: {
  known: boolean; checking: boolean; tasks: Task[]; signoffs: Signoff[]; doneColumn: string; today: string; milestone: string; onNotice(text: string): void;
}) {
  const [all, setAll] = useState(false), [unfinished, setUnfinished] = useState(false);
  if (!known && !checking) return null;
  const list = known ? inTheWay(tasks, signoffs, doneColumn, today) : null;
  const rest = list ? list.main.length - FOLD : 0, plain = list?.unfinished.length ?? 0;
  const copy = async () => {
    if (!list) return;
    try { await navigator.clipboard.writeText(holdingText(list, milestone)); onNotice("List copied."); }
    catch { onNotice("Could not copy the list."); }
  };
  const open = (task: string) => {
    try { mini.ui.openView({ app: "dev.mini.teamboard", view: "main", params: { task } }); }
    catch (e) { onNotice(`Could not open the Board: ${explain(e)}`); }
  };
  const row = (r: Holding) => {
    const { task } = r, why = rowWords(r), words = <><span>{r.title}</span>{why && <span class="muted lab-small">{why}</span>}</>;
    return <li key={r.key}>{task === undefined ? <div class="holding-sign lab-text">{words}</div>
      : <button type="button" class="standing-row lab-text" title="Open this task on the Board" onClick={() => open(task)}>{words}</button>}</li>;
  };
  return <section class="lab-card" aria-labelledby="holding-title">
    <div class="lab-head"><h2 id="holding-title">What is holding the release</h2>{list && list.main.length + plain > 0 && <Button size="sm" kind="ghost" onClick={() => void copy()}>Copy list</Button>}</div>
    <p>{list ? holdingSentence(list) : "Checking the tasks and sign-offs…"}</p>
    {list && isSharedReason(list) && <p class="muted lab-small">A task with more than one reason is listed once, with each of them.</p>}
    {list && list.main.length > 0 && <ul class="lab-list">{(all ? list.main : list.main.slice(0, FOLD)).map(row)}</ul>}
    {rest > 0 && <Button size="sm" kind="ghost" class="lab-fold" expanded={all} onClick={() => setAll(v => !v)}>{all ? "Show fewer" : `Show ${rest} more`}</Button>}
    {plain > 0 && <Button size="sm" kind="ghost" class="lab-fold" expanded={unfinished} onClick={() => setUnfinished(v => !v)}>{`${unfinished ? "Hide" : "Show"} ${plain} unfinished ${plain === 1 ? "task" : "tasks"}`}</Button>}
    {list && plain > 0 && unfinished && <ul class="lab-list" aria-label="Unfinished tasks">{list.unfinished.map(row)}</ul>}
  </section>;
}
