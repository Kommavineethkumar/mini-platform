// "Run for a list" in a recipe's sheet: pick the input that changes, paste one value per line, and the recipe runs once for
// each, one after another, through the same `api.run` as Run (../runList.ts has the rules). This file holds the list's state
// and draws it; Detail shows it in place of the single run's inputs and buttons.
import { Button, Icon, LinkButton, Select, Spinner, TextArea } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Recipe, type RunRecord, formatWhen, deviceTzOffset, newId } from "../core";
import { planSteps } from "../barPreview";
import { LIST_ALL, LIST_MAX, type ListItem, type ListRow, ROW_WORD, type RowState, gave, likelyInput, listInputs, listItems, listLine, listOffer, planLine, planList, resultsTable, firstRows, rowAfter, rowsAgain, rowsIn } from "../runList";
import { type ActionInfo, api, explain } from "./api";
import { InputsForm } from "./Detail";
import { focusFell } from "./focus";
import { Question } from "./Question";
import { RunResult, copyText } from "./parts";
import { ListUndoBar, leftWhy, undoneLine, undoneWord, useListUndo } from "./ListUndo";
import { PickedList, type Ticks } from "./PickedList";
import { useListPreview } from "./listPreview";
import { type Picked, addsToOneNote, filledBy, thingItems, thingKey, thingsWords } from "../forThings";
import { lastList, rowsAsKept } from "../listRuns";

const placeNow = (): string => { try { const c = mini.context; return JSON.stringify([c.account, c.org, c.workspace, c.project]); } catch { return ""; } };
/** What runs: a change to any of it while the list goes ends the list. */
const whatRuns = (r: Recipe): string => JSON.stringify([r.id, r.inputs, r.steps, r.prompt, r.actions, r.mode]);
const times = (n: number) => `${n} ${n === 1 ? "time" : "times"}`;

type Going = "checking" | "running" | "stopping" | null;

/** What another app handed over, for a recipe that runs once for each of them (../forThings.ts). */
export interface GivenThings { ticks: Ticks; left: Picked["left"]; /** The next ones, offered when these are done, and the line that says so. */ more?: Picked["more"]; next?: string; /** Choose another recipe for them. */ onOther?: () => void }

/** `same`: the inputs as typed right now. `blocked`: a single run, a question or a practice is going on. `given`: run on these, not on a pasted list. */
export function useRunList(recipe: Recipe, same: () => Record<string, string>, blocked: () => boolean, /** The inputs that hold what teammates answered. */ fromTeam: () => string[], actions: readonly ActionInfo[] = [], given?: GivenThings) {
  const offer = listOffer(recipe);
  const [on, setOn] = useState(!!given);
  /** The list the rows are of, and whether it is one from before, which can be read and undone but not run again. */
  const [id, setId] = useState<string | null>(null);
  const [past, setPast] = useState<number | null>(null);
  const preview = useListPreview(recipe);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [rows, paintRows] = useState<ListRow[] | null>(null);
  const [going, setGoing] = useState<Going>(null);
  const [error, setError] = useState<string | null>(null);
  /** The person closed the sheet while the list was going: whether to stop it. */
  const [closing, setClosing] = useState(false);
  const rowsNow = useRef<ListRow[] | null>(null);
  const job = useRef<{ stop: boolean } | null>(null);
  const alive = useRef(false);
  const recipeNow = useRef(recipe);
  recipeNow.current = recipe;
  useLayoutEffect(() => {
    alive.current = true;
    // The sheet is gone: the run going on ends by itself, and no other starts where nobody can see it.
    return () => { alive.current = false; if (job.current) job.current.stop = true; };
  }, []);

  const input = listInputs(recipe).find((i) => i.name === name) ?? likelyInput(recipe);
  const plan = useMemo(() => (input && on ? planList(input, text) : null), [input, on, text]);
  const setRows = (next: ListRow[] | null) => { rowsNow.current = next; if (alive.current) paintRows(next); };
  const undo = useListUndo(recipe.id, id, rows, going === null, actions, (runs) => { if (rowsNow.current) setRows(rowsAsKept(rowsNow.current, runs)); });

  /** Run the rows that wait. `back`: what to show again when nothing could start. */
  const go = async (start: ListRow[], back: ListRow[] | null, list: string) => {
    if (job.current || undo.going || !alive.current || blocked() || !start.some((r) => r.state === "waiting")) return;
    const mine = { stop: false };
    job.current = mine;
    const what = whatRuns(recipe), place = placeNow(), theirs = fromTeam();
    setError(null); setRows(start);
    const put = (i: number, row: ListRow) => setRows((rowsNow.current ?? start).map((r, n) => (n === i ? row : r)));
    /** Why the rest must not run, if something changed under the list. */
    const changed = () => (placeNow() !== place ? "You moved to another workspace or project, so the rest did not run."
      : whatRuns(recipeNow.current) !== what ? "The recipe changed, so the rest did not run. Go through the list again." : "");
    let ended = "";
    try {
      if (planSteps(recipe, [], []).some((s) => s.fate === "unknown")) {
        setGoing("checking");
        const actions = await api.actions({ verified: true }).catch(() => null);
        const missing = actions && planSteps(recipe, [], actions, true).find((s) => s.fate === "missing");
        if (!actions || missing) {
          setRows(back);
          setError(missing ? `“${missing.name}” isn’t available in this workspace. Nothing ran.` : "Couldn’t check this recipe’s steps. Try again. Nothing ran.");
          return;
        }
      }
      if (!mine.stop && alive.current) setGoing("running");
      for (const [i, row] of start.entries()) {
        if (row.state !== "waiting") continue;
        if (!mine.stop) ended = changed();
        if (mine.stop || ended) break;
        put(i, { ...row, state: "running" });
        // One failure does not stop the others.
        put(i, await api.run(recipe.id, row.inputs, false, [], theirs, { id: list, n: i, name: row.name ?? row.value }).then((run) => rowAfter(row, run), (e: unknown): ListRow => ({ ...row, state: "failed", why: explain(e) })));
      }
      setRows((rowsNow.current ?? start).map((r) => (r.state === "waiting" ? { ...r, state: "left" } : r)));
      if (ended) setError(ended);
      if (alive.current && !mini.visible) mini.ui.toast(`${recipe.title}: ${listLine(rowsNow.current ?? [])}`);
    } finally {
      job.current = null;
      if (alive.current) { setGoing(null); setClosing(false); }
    }
  };

  /** The ticked things as runs, with the other inputs as they are typed. */
  const ofGiven = () => (given ? thingItems(recipe, same(), given.ticks.ticked) : []);
  const begin = (items: ListItem[]) => { const list = newId("list"); preview.clear(); setPast(null); setId(list); void go(firstRows(items), null, list); };
  const start = () => {
    if (blocked()) return;
    if (given) { try { if (given.ticks.ticked.length) begin([...ofGiven(), ...thingItems(recipe, same(), given.more ?? [])]); } catch (e) { setError((e as Error).message); } return; }
    if (!input || !plan || plan.problem || !plan.values.length || plan.values.length > LIST_ALL) return;
    try { begin(listItems(recipe, input.name, same(), plan.values)); } catch (e) { setError((e as Error).message); }
  };
  /** Run the rows in this state again. The others stay as they are. */
  const again = (state: RowState) => {
    if (!rows || job.current || !id || past !== null) return;
    void go(rowsAgain(rows, state), rows, id);
  };

  return {
    offer, on, input, text, plan, rows, going, error, closing, given, undo, past, preview,
    startPreview: () => { if (!blocked()) { setError(null); preview.start(ofGiven); } },
    /** Something here would be lost with the sheet: a list typed, going, or its results. */
    held: on && (going !== null || undo.going !== null || rows !== null || text.trim() !== ""),
    open() {
      if (blocked()) return;
      const typed = input ? (same()[input.name] ?? "").trim() : "";
      if (!text.trim() && typed && typed !== input?.default) setText(typed);
      setError(null); setOn(true);
    },
    back() { if (!job.current && !undo.going) { setRows(null); setError(null); setOn(false); } },
    /** Look at how the last list went, from before this sheet was opened. */
    async openLast() {
      const last = lastList(await api.listRuns(recipe.id).catch(() => null));
      if (!last || job.current || blocked() || !alive.current) return;
      setError(null); setPast(last.at); setId(last.id); setRows(last.rows); setOn(true);
    },
    pick(next: string) { setName(next); setError(null); },
    type(next: string) { setText(next); setError(null); },
    start, again,
    stop() { if (job.current) { job.current.stop = true; setGoing("stopping"); } },
    /** Go back to the pasted text. */
    fresh() { if (!job.current && !undo.going) { setRows(null); setError(null); if (past !== null) { setPast(null); setOn(!!given); } } },
    /** True: the list is going, so the sheet stays and asks. */
    keepOpen(): boolean { if (!job.current || job.current.stop) return false; setClosing(true); return true; },
    goOn() { setClosing(false); },
    stopAndClose(close: () => void) {
      const left = rowsIn(rowsNow.current ?? [], "waiting", "next");
      if (job.current) job.current.stop = true;
      close();
      mini.ui.toast(left ? `Stopped the list. ${left} did not run.` : "The last run of the list is finishing.");
    },
  };
}
export type RunListApi = ReturnType<typeof useRunList>;

/** The way in, under the inputs of a single run. */
export function RunListEntry({ list, disabled }: { list: RunListApi; disabled: boolean }) {
  // Coming back from the list puts focus here, where the person went in.
  const box = useRef<HTMLDivElement>(null);
  const was = useRef(list.on);
  useLayoutEffect(() => {
    if (was.current && !list.on && focusFell()) box.current?.querySelector("button")?.focus();
    was.current = list.on;
  }, [list.on]);
  if (list.on) return null;
  if (list.given) return null;
  if (!list.offer.offered) return list.offer.why ? <div class="rc-sub">{list.offer.why}</div> : null;
  return <div ref={box}><Button size="sm" kind="ghost" icon="list" disabled={disabled} title="Run this recipe once for each address or name you paste" onClick={list.open}>Run for a list…</Button></div>;
}

const ICON: Record<RowState, string> = { waiting: "clock", running: "clock", done: "check", partly: "minus", failed: "warn", left: "minus", next: "clock" };

/** "How the last list went", for a list that ran before this sheet was opened: its results and its undo. */
export function LastListLine({ list, recipeId, place }: { list: RunListApi; recipeId: string; /** Counts up when the workspace changes. */ place: number }) {
  const [last, setLast] = useState<ReturnType<typeof lastList>>(null);
  useLayoutEffect(() => {
    let live = true;
    if (!list.on) void Promise.resolve().then(() => api.listRuns(recipeId)).then((v) => { if (live) setLast(lastList(v)); }, () => undefined);
    return () => { live = false; };
  }, [list.on, recipeId, place]);
  if (list.on || !last) return null;
  return <div class="rc-sub rlist-last"><span>Last list: {listLine(last.rows)}, {formatWhen(last.at, deviceTzOffset(), Date.now())}.</span> <LinkButton onClick={() => void list.openLast()}>See it or undo it</LinkButton></div>;
}

function Row({ row, actions, onUndone, share }: { row: ListRow; actions: readonly ActionInfo[]; onUndone?: () => unknown; share?: (run: RunRecord) => ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const undone = undoneWord(row.run);
  // What it made, by name, says more than the fields of the last answer.
  const made = row.run?.steps.map((s) => s.made?.name).filter(Boolean).pop();
  const what = leftWhy(row.run) ?? row.why ?? (made && made !== row.name ? made : made ? "" : gave(row.run, 160));
  const words = <>
    <span class="rlist-mark">{row.state === "running" ? <Spinner size={12} /> : <Icon name={ICON[row.state]} size={12} />}</span>
    <span class="rlist-what"><span class="rlist-value">{row.name ?? row.value}</span>{what && <span class="rlist-why">{what}</span>}</span>
    <span class="rlist-word">{undone ?? ROW_WORD[row.state]}</span>
  </>;
  return (
    <li data-state={undone && undone !== "Undone" ? "partly" : row.state}>
      {row.run ? <button type="button" class="rlist-row" aria-expanded={open} title={open ? "Hide the steps" : "Show the steps"} onClick={() => setOpen(!open)}>{words}</button> : <div class="rlist-row">{words}</div>}
      {open && row.run && <RunResult run={row.run} actions={actions} onUndone={onUndone} share={share?.(row.run)} />}
    </li>
  );
}

export function RunListPanel({ list, recipe, values, actions = [], onChange, onComposition, onClose, share }: {
  list: RunListApi; recipe: Recipe; /** The host's list, for what a run changed and its undo. */ actions?: readonly ActionInfo[]; values: Record<string, string>; onChange: (v: Record<string, string>) => void;
  onComposition: (name: string, composing: boolean) => void; onClose: () => void;
  /** The button that shares what a run made (Results.tsx). */ share?: (run: RunRecord) => ComponentChildren;
}) {
  const head = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLElement>(null);
  const ask = useRef<HTMLFieldSetElement>(null);
  const runs = useRef<HTMLOListElement>(null);
  const { rows, going, plan, input, given, preview } = list;
  const phase = !rows ? "set-up" : going ? "going" : "over";
  // The buttons change with each phase: focus goes to the list to paste, then to the line that says how it goes.
  useLayoutEffect(() => {
    if (phase === "set-up") box.current?.querySelector<HTMLElement>(given ? "input" : "textarea")?.focus({ preventScroll: !!given });
    else if (phase === "going" || focusFell()) head.current?.focus();
    else if (!runs.current?.contains(document.activeElement)) head.current?.scrollIntoView?.({ block: "nearest" });
  }, [phase]);
  const asked = useRef(false);
  useLayoutEffect(() => {
    if (list.closing) ask.current?.focus();
    else if (asked.current && focusFell()) head.current?.focus();
    asked.current = list.closing;
  }, [list.closing]);
  // Follow the run going on down a long list, unless the person scrolled away from it.
  const at = rows?.findIndex((r) => r.state === "running") ?? -1;
  useLayoutEffect(() => {
    const li = at < 0 || list.closing ? undefined : runs.current?.children[at];
    const view = li?.closest(".db")?.getBoundingClientRect(), before = li?.previousElementSibling?.getBoundingClientRect();
    if (li && view && before && before.top < view.bottom && before.bottom > view.top) li.scrollIntoView?.({ block: "nearest" });
  }, [at]);
  if (!input && !given && !rows) return null;

  if (rows) {
    // How far it is stays in sight beside Stop, in the sheet's footer.
    const line = going === "checking" ? "Checking steps…" : going ? `Running ${times(rows.length - rowsIn(rows, "next"))}` : `${listLine(rows)}${undoneLine(rows)}${list.past === null ? "" : `, ${formatWhen(list.past, deviceTzOffset(), Date.now())}`}`;
    return (
      <section ref={box} class="rlist" aria-label={given ? "Run on these" : "Run for a list"}>
        <div ref={head} tabIndex={-1} class="rlist-line">{line}</div>
        {/* Said at the start, when stopping and at the end, not after every run. */}
        <div class="sr-only" role="status">{going === "stopping" ? "Stopping after this run" : going ? `Running ${times(rows.length - rowsIn(rows, "next"))}` : `Finished. ${listLine(rows)}${undoneLine(rows)}`}</div>
        {list.closing && (
          <Question box={ask} title="Stop the list and close?" onNo={list.goOn}>
            <div class="rc-sub">The run going on now finishes. {rowsIn(rows, "waiting", "next")} would not run. You can see how the others went, or undo them, in this recipe later.</div>
            <div class="rlist-acts">
              <Button kind="primary" onClick={list.goOn}>Keep going</Button>
              <Button onClick={() => list.stopAndClose(onClose)}>Stop and close</Button>
            </div>
          </Question>
        )}
        {list.error && <div class="rc-err" role="alert">{list.error}</div>}
        {!going && <ListUndoBar undo={list.undo} />}
        <ol ref={runs} class="rlist-rows" aria-label="Each run">{/* Of an earlier list only the start of what each run gave is kept. */ rows.map((r) => <Row key={r.value} row={r} actions={actions} onUndone={list.undo.read} share={going || list.past !== null ? undefined : share} />)}</ol>
        {!going && rows.some((r) => r.state === "failed" && r.run?.steps.some((s) => s.status === "ok")) &&
          <div class="rc-sub">Some failed after a step had worked. Trying again runs every step again.</div>}
      </section>
    );
  }

  const taken = given ? filledBy(recipe, given.ticks.things) : new Set([input?.name]);
  const rest = recipe.inputs.filter((i) => !taken.has(i.name));
  const same = rest.length > 0 && <>
    <div class="rc-sub">The same for every run</div>
    <InputsForm recipe={{ ...recipe, inputs: rest }} values={values} onChange={(v) => { preview.clear(); onChange(v); }} onComposition={onComposition} />
  </>;
  const oneNote = given && addsToOneNote(recipe, given.ticks.ticked);
  if (given) return (
    <section ref={box} class="rlist" aria-label="Run on these">
      {(preview.line || preview.error) && (preview.error ? <div class="rc-err" role="alert">{preview.error}</div> : <div class="pr-line" role="status">{preview.line}</div>)}
      <PickedList ticks={given.ticks} left={given.left} disabled={preview.running} says={(t) => preview.says(thingKey(t))} onChange={preview.clear} />
      {same}
      {given.next && <div class="rc-sub">{given.next}</div>}
      {oneNote && <div class="rc-sub">“{oneNote}” writes the same words to one note each time, so undo may not take all of it back.</div>}
      {list.error && <div class="rc-err" role="alert">{list.error}</div>}
    </section>
  );
  if (!input) return null;
  const inputs = listInputs(recipe);
  const line = plan ? planLine(plan) : "";
  const commas = plan?.byCommas;
  return (
    <section ref={box} class="rlist" aria-label="Run for a list">
      {inputs.length > 1 && <Select label="What changes each time" value={input.name} options={inputs.map((i) => ({ value: i.name, label: i.label }))} onChange={list.pick} />}
      <TextArea label={`${input.label}, one on each line`} value={list.text} onInput={list.type} rows={6} mono={input.type !== "text"}
        placeholder={input.type === "url" ? "https://example.com\nhttps://example.org" : undefined}
        error={plan?.problem} hint={line || "You can paste a column from a spreadsheet."} />
      {commas && <LinkButton onClick={() => { list.type(commas.join("\n")); box.current?.querySelector("textarea")?.focus(); }}>Make it {commas.length} values, split at the commas</LinkButton>}
      {plan && plan.bad.length > 0 && (
        <ul class="rlist-bad" aria-label="Left out">
          {plan.bad.slice(0, 4).map((b, i) => <li key={i}>Line {b.line}: “{b.value.length > 60 ? `${b.value.slice(0, 59)}…` : b.value}”. {b.why}</li>)}
          {plan.bad.length > 4 && <li>And {plan.bad.length - 4} more.</li>}
        </ul>
      )}
      {same}
      {list.error && <div class="rc-err" role="alert">{list.error}</div>}
    </section>
  );
}

/** "6 of 14 run, 3 failed". */
function farLine(rows: ListRow[]): string {
  const all = rows.length - rowsIn(rows, "next"), ran = all - rowsIn(rows, "waiting", "running"), failed = rowsIn(rows, "failed");
  return `${ran} of ${all} run${failed ? `, ${failed} failed` : ""}`;
}

/** The sheet's buttons while the list is open. Every button has its key, so a press held down never lands on the next one. */
export function RunListFooter({ list, disabled }: { list: RunListApi; disabled: boolean }) {
  const { rows, going, plan, input, given, preview } = list;
  if (!rows && given) {
    const { ticked } = given.ticks;
    return <div class="rc-foot">
      <div style={{ flex: "none" }}>{given.onOther && <Button key="other" kind="ghost" icon="left" disabled={preview.running} onClick={given.onOther}>Other recipes</Button>}</div>
      <div>
        {preview.on && <Button key="preview" icon={preview.running ? "stop" : "eye"} disabled={!preview.running && (disabled || !ticked.length)} title={preview.running ? "Stop the preview" : "See what a run would do for each. It only reads, and changes nothing"}
          onClick={preview.running ? preview.stop : list.startPreview}>{preview.running ? "Stop" : "Preview"}</Button>}
        <Button key="start" kind="primary" icon="play" disabled={disabled || !ticked.length || preview.running} onClick={list.start}>{ticked.length ? `Run on ${thingsWords(ticked)}` : "Run"}</Button>
      </div>
    </div>;
  }
  if (!rows) {
    const n = plan?.problem ? 0 : plan?.values.length ?? 0;
    return <>
      <Button key="back" kind="ghost" icon="left" onClick={list.back}>Run once</Button>
      <span style={{ flex: 1 }} />
      <Button key="start" kind="primary" icon="play" disabled={disabled || n === 0 || n > LIST_ALL} onClick={list.start}>{n > LIST_MAX && n <= LIST_ALL ? `Run the first ${LIST_MAX}` : n > 0 && n <= LIST_MAX ? `Run ${times(n)}` : "Run"}</Button>
    </>;
  }
  if (going) return <><span class="rlist-at">{farLine(rows)}</span><Button key="stop" icon="stop" onClick={list.stop}>{going === "stopping" ? "Stopping…" : "Stop after this one"}</Button></>;
  const busy = list.undo.going !== null, again = !busy && list.past === null;
  const failed = again ? rowsIn(rows, "failed") : 0, left = again ? rowsIn(rows, "left") : 0, next = again ? Math.min(LIST_MAX, rowsIn(rows, "next")) : 0;
  return (
    <div class="rc-foot">
      <div>
        <Button key="fresh" kind="ghost" icon="left" disabled={busy} onClick={list.fresh}>{list.past === null ? "Back to the list" : "Back"}</Button>
        <Button key="copy" icon="copy" title="Copy the results as a table, to paste into a spreadsheet" onClick={() => copyText(resultsTable(given ? "Name" : input?.label ?? "Value", rows), "Results copied")}>Copy results</Button>
      </div>
      {failed + left + next > 0 && <div>
        {failed > 0 && <Button key="failed" kind={left || next ? undefined : "primary"} icon="refresh" disabled={disabled} onClick={() => list.again("failed")}>{failed === 1 ? "Try the one that failed again" : `Try the ${failed} that failed again`}</Button>}
        {left > 0 && <Button key="left" kind="primary" icon="play" disabled={disabled} onClick={() => list.again("left")}>{left === 1 ? "Run the one left" : `Run the ${left} left`}</Button>}
        {!left && next > 0 && <Button key="next" kind="primary" icon="play" disabled={disabled} onClick={() => list.again("next")}>{next === 1 ? "Run the last one" : `Run the next ${next}`}</Button>}
      </div>}
    </div>
  );
}
