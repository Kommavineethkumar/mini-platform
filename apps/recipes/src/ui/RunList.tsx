// "Run for a list" in a recipe's sheet: pick the input that changes, paste one value per line, and the recipe runs once for
// each, one after another, through the same `api.run` as Run (../runList.ts has the rules). This file holds the list's state
// and draws it; Detail shows it in place of the single run's inputs and buttons.
import { Button, Icon, LinkButton, Select, Spinner, TextArea } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Recipe } from "../core";
import { planSteps } from "../barPreview";
import { LIST_MAX, type ListRow, ROW_WORD, type RowState, gave, likelyInput, listInputs, listItems, listLine, listOffer, planLine, planList, resultsTable, rowAfter, rowsIn } from "../runList";
import { api, explain } from "./api";
import { InputsForm } from "./Detail";
import { focusFell } from "./focus";
import { RunResult, copyText } from "./parts";

const placeNow = (): string => { try { const c = mini.context; return JSON.stringify([c.account, c.org, c.workspace, c.project]); } catch { return ""; } };
/** What runs: a change to any of it while the list goes ends the list. */
const whatRuns = (r: Recipe): string => JSON.stringify([r.id, r.inputs, r.steps, r.prompt, r.actions, r.mode]);
const times = (n: number) => `${n} ${n === 1 ? "time" : "times"}`;

type Going = "checking" | "running" | "stopping" | null;

/** `same`: the inputs as typed right now. `blocked`: a single run, a question or a practice is going on. */
export function useRunList(recipe: Recipe, same: () => Record<string, string>, blocked: () => boolean, /** The inputs that hold what teammates answered. */ fromTeam: () => string[]) {
  const offer = listOffer(recipe);
  const [on, setOn] = useState(false);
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

  /** Run the rows that wait. `back`: what to show again when nothing could start. */
  const go = async (start: ListRow[], back: ListRow[] | null) => {
    if (job.current || !alive.current || blocked() || !start.some((r) => r.state === "waiting")) return;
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
        put(i, await (theirs.length ? api.run(recipe.id, row.inputs, false, [], theirs) : api.run(recipe.id, row.inputs, false)).then((run) => rowAfter(row, run), (e: unknown): ListRow => ({ ...row, state: "failed", why: explain(e) })));
      }
      setRows((rowsNow.current ?? start).map((r) => (r.state === "waiting" ? { ...r, state: "left" } : r)));
      if (ended) setError(ended);
      if (alive.current && !mini.visible) mini.ui.toast(`${recipe.title}: ${listLine(rowsNow.current ?? [])}`);
    } finally {
      job.current = null;
      if (alive.current) { setGoing(null); setClosing(false); }
    }
  };

  const start = () => {
    if (!input || !plan || plan.problem || !plan.values.length || plan.values.length > LIST_MAX) return;
    try { void go(listItems(recipe, input.name, same(), plan.values).map((x) => ({ ...x, state: "waiting" })), null); } catch (e) { setError((e as Error).message); }
  };
  /** Run the rows in this state again. The others stay as they are. */
  const again = (state: RowState) => {
    if (!rows || job.current) return;
    void go(rows.map((r) => (r.state === state ? { value: r.value, inputs: r.inputs, state: "waiting" } : r)), rows);
  };

  return {
    offer, on, input, text, plan, rows, going, error, closing,
    /** Something here would be lost with the sheet: a list typed, going, or its results. */
    held: on && (going !== null || rows !== null || text.trim() !== ""),
    open() {
      if (blocked()) return;
      const typed = input ? (same()[input.name] ?? "").trim() : "";
      if (!text.trim() && typed && typed !== input?.default) setText(typed);
      setError(null); setOn(true);
    },
    back() { if (!job.current) { setRows(null); setError(null); setOn(false); } },
    pick(next: string) { setName(next); setError(null); },
    type(next: string) { setText(next); setError(null); },
    start, again,
    stop() { if (job.current) { job.current.stop = true; setGoing("stopping"); } },
    /** Go back to the pasted text. */
    fresh() { if (!job.current) { setRows(null); setError(null); } },
    /** True: the list is going, so the sheet stays and asks. */
    keepOpen(): boolean { if (!job.current || job.current.stop) return false; setClosing(true); return true; },
    goOn() { setClosing(false); },
    stopAndClose(close: () => void) {
      const left = rowsIn(rowsNow.current ?? [], "waiting");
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
  if (!list.offer.offered) return list.offer.why ? <div class="rc-sub">{list.offer.why}</div> : null;
  return <div ref={box}><Button size="sm" kind="ghost" icon="list" disabled={disabled} title="Run this recipe once for each address or name you paste" onClick={list.open}>Run for a list…</Button></div>;
}

const ICON: Record<RowState, string> = { waiting: "clock", running: "clock", done: "check", partly: "minus", failed: "warn", left: "minus" };

function Row({ row }: { row: ListRow }) {
  const [open, setOpen] = useState(false);
  const what = row.why ?? gave(row.run, 160);
  const words = <>
    <span class="rlist-mark">{row.state === "running" ? <Spinner size={12} /> : <Icon name={ICON[row.state]} size={12} />}</span>
    <span class="rlist-what"><span class="rlist-value">{row.value}</span>{what && <span class="rlist-why">{what}</span>}</span>
    <span class="rlist-word">{ROW_WORD[row.state]}</span>
  </>;
  return (
    <li data-state={row.state}>
      {row.run ? <button type="button" class="rlist-row" aria-expanded={open} title={open ? "Hide the steps" : "Show the steps"} onClick={() => setOpen(!open)}>{words}</button> : <div class="rlist-row">{words}</div>}
      {open && row.run && <RunResult run={row.run} />}
    </li>
  );
}

export function RunListPanel({ list, recipe, values, onChange, onComposition, onClose }: {
  list: RunListApi; recipe: Recipe; values: Record<string, string>; onChange: (v: Record<string, string>) => void;
  onComposition: (name: string, composing: boolean) => void; onClose: () => void;
}) {
  const head = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLElement>(null);
  const ask = useRef<HTMLFieldSetElement>(null);
  const runs = useRef<HTMLOListElement>(null);
  const { rows, going, plan, input } = list;
  const phase = !rows ? "set-up" : going ? "going" : "over";
  // The buttons change with each phase: focus goes to the list to paste, then to the line that says how it goes.
  useLayoutEffect(() => {
    if (phase === "set-up") box.current?.querySelector("textarea")?.focus();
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
  if (!input) return null;

  if (rows) {
    // How far it is stays in sight beside Stop, in the sheet's footer.
    const line = going === "checking" ? "Checking steps…" : going ? `Running ${times(rows.length)}` : listLine(rows);
    return (
      <section ref={box} class="rlist" aria-label="Run for a list">
        <div ref={head} tabIndex={-1} class="rlist-line">{line}</div>
        {/* Said at the start, when stopping and at the end, not after every run. */}
        <div class="sr-only" role="status">{going === "stopping" ? "Stopping after this run" : going ? `Running ${times(rows.length)}` : `Finished. ${listLine(rows)}`}</div>
        {list.closing && (
          <fieldset ref={ask} tabIndex={-1} class="rc-ask">
            <legend class="lbl">Stop the list and close?</legend>
            <div class="rc-sub">The run going on now finishes. {rowsIn(rows, "waiting")} would not run, and these results are not kept.</div>
            <div class="rlist-acts">
              <Button kind="primary" onClick={list.goOn}>Keep going</Button>
              <Button onClick={() => list.stopAndClose(onClose)}>Stop and close</Button>
            </div>
          </fieldset>
        )}
        {list.error && <div class="rc-err" role="alert">{list.error}</div>}
        <ol ref={runs} class="rlist-rows" aria-label="Each run">{rows.map((r) => <Row key={r.value} row={r} />)}</ol>
        {!going && rows.some((r) => r.state === "failed" && r.run?.steps.some((s) => s.status === "ok")) &&
          <div class="rc-sub">Some failed after a step had worked. Trying again runs every step again.</div>}
      </section>
    );
  }

  const inputs = listInputs(recipe);
  const rest = recipe.inputs.filter((i) => i.name !== input.name);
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
      {rest.length > 0 && <>
        <div class="rc-sub">The same for every run</div>
        <InputsForm recipe={{ ...recipe, inputs: rest }} values={values} onChange={onChange} onComposition={onComposition} />
      </>}
      {list.error && <div class="rc-err" role="alert">{list.error}</div>}
    </section>
  );
}

/** "6 of 14 run, 3 failed". */
function farLine(rows: ListRow[]): string {
  const ran = rows.length - rowsIn(rows, "waiting", "running"), failed = rowsIn(rows, "failed");
  return `${ran} of ${rows.length} run${failed ? `, ${failed} failed` : ""}`;
}

/** The sheet's buttons while the list is open. Every button has its key, so a press held down never lands on the next one. */
export function RunListFooter({ list, disabled }: { list: RunListApi; disabled: boolean }) {
  const { rows, going, plan, input } = list;
  if (!rows) {
    const n = plan?.problem ? 0 : plan?.values.length ?? 0;
    return <>
      <Button key="back" kind="ghost" icon="left" onClick={list.back}>Run once</Button>
      <span style={{ flex: 1 }} />
      <Button key="start" kind="primary" icon="play" disabled={disabled || n === 0 || n > LIST_MAX} onClick={list.start}>{n > 0 && n <= LIST_MAX ? `Run ${times(n)}` : "Run"}</Button>
    </>;
  }
  if (going) return <><span class="rlist-at">{farLine(rows)}</span><Button key="stop" icon="stop" onClick={list.stop}>{going === "stopping" ? "Stopping…" : "Stop after this one"}</Button></>;
  const failed = rowsIn(rows, "failed"), left = rowsIn(rows, "left");
  return (
    <div class="rc-foot">
      <div>
        <Button key="fresh" kind="ghost" icon="left" onClick={list.fresh}>Back to the list</Button>
        <Button key="copy" icon="copy" title="Copy the results as a table, to paste into a spreadsheet" onClick={() => copyText(resultsTable(input?.label ?? "Value", rows), "Results copied")}>Copy results</Button>
      </div>
      <div>
        {failed > 0 && <Button key="failed" kind={left ? undefined : "primary"} icon="refresh" disabled={disabled} onClick={() => list.again("failed")}>{failed === 1 ? "Try the one that failed again" : `Try the ${failed} that failed again`}</Button>}
        {left > 0 && <Button key="left" kind="primary" icon="play" disabled={disabled} onClick={() => list.again("left")}>{left === 1 ? "Run the one left" : `Run the ${left} left`}</Button>}
      </div>
    </div>
  );
}
