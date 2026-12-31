// The work periods of a board (periods.ts): the one it is in with what is left, the ones to come and the finished ones; making or
// changing one, putting tasks in, and finishing one, which asks what happens to the open tasks. At its foot stands what estimates are
// kept in. usePeriods.ts keeps all of it.
import type { ComponentChildren } from "preact";
import { useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Checkbox, DateField, Dialog, Empty, Field, Icon, IconButton, MenuItem, Popover, Radio, Segmented, Select, TextArea } from "@mini/kit";
import type { BoardHistory } from "./boardHistory";
import { assigneeKind, assigneeName, type Column, type FieldDef, type Task } from "./core";
import { LeftChart, StatePill } from "./PeriodParts";
import { ProgressMark } from "./parts";
import { addDays } from "./plan";
import { GOAL_MAX, NAME_MAX, amountWords, daysOf, draftProblem, endedWords, estimateFields, estimateOf, estimatesOf, guessUnit, leftOf, nextDraft, paceWords, rangeOf, stateOf, sumOf, tallyOf, tasksIn, tasksWord, totalWords, type Draft, type Period, type Unit } from "./periods";
import { PLAN_OFFLINE, type PlanStore } from "./usePeriods";
import { useTakeBack } from "./useTakeBack";

export interface PeriodsPanelProps {
  store: PlanStore; tasks: readonly Task[]; columns: readonly Column[]; doneColumn: string | undefined; defs: readonly FieldDef[]; history: BoardHistory | null; today: string;
  personal: boolean; /** Opens the board's settings, for who may change its fields. */ onSettings?: (() => void) | undefined;
  onOpenTask: (t: Task) => void; onClose: () => void;
}
type Page = { k: "list" } | { k: "edit"; id: string | null } | { k: "add"; id: string } | { k: "finish"; id: string };
const FIRST = 40;

export function PeriodsPanel(p: PeriodsPanelProps) {
  const [page, setPage] = useState<Page>({ k: "list" }), { plan } = p.store, list = () => setPage({ k: "list" });
  const one = "id" in page && page.id ? plan.periods.find((x) => x.id === page.id) : undefined;
  if (page.k === "edit" && (page.id === null || one)) return <EditPeriod {...p} was={one} onBack={list} onMade={(id) => setPage({ k: "add", id })} />;
  if (page.k === "add" && one) return <AddTasks {...p} period={one} onBack={list} />;
  if (page.k === "finish" && one) return <FinishPeriod {...p} period={one} onBack={list} />;
  return <PeriodList {...p} onPage={setPage} />;
}

function PeriodList(p: PeriodsPanelProps & { onPage: (to: Page) => void }) {
  const { store, today } = p, { plan } = store, est = estimatesOf(plan, p.defs), open = plan.periods.filter((x) => !x.done), ended = plan.periods.filter((x) => x.done), may = store.mayWrite;
  const [busy, setBusy] = useState<string | null>(null), [error, setError] = useState<string | null>(null), [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null), [asking, setAsking] = useState<string | null>(null);
  const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set()), took = useTakeBack();
  const run = async (id: string, what: () => Promise<string | null>): Promise<boolean> => { setBusy(id); setError(null); const why = await what(); setBusy(null); setError(why); return why === null; };
  const at = plan.periods.find((x) => x.id === menu?.id), gone = plan.periods.find((x) => x.id === asking);
  const put = async (x: Period, t: Task) => { if (await run(x.id, () => store.assign([t.id], ""))) took(`“${t.title}” is out of ${x.name}`, async () => { const why = await store.assign([t.id], x.id); if (why) mini.ui.toastError(why); return !why; }); };
  const card = (x: Period) => {
    const inside = tasksIn(plan, x, p.tasks), done = inside.filter((t) => t.column === p.doneColumn), left = leftOf(x, inside, est, { history: p.history, doneColumn: p.doneColumn, today, now: Date.now() }), all = shown.has(x.id);
    const order = [...inside.filter((t) => t.column !== p.doneColumn), ...done];
    return (
      <li key={x.id} class="pd-item" data-state={stateOf(x, today)}>
        <div class="pd-head">
          <div class="pd-names"><h3>{x.name}</h3><span class="muted">{rangeOf(x)}</span></div>
          <StatePill p={x} today={today} />
          {may && <IconButton icon="more" label={`More for ${x.name}`} haspopup="menu" expanded={menu?.id === x.id} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu((m) => (m ? null : { id: x.id, x: Math.max(8, r.right - 200), y: r.bottom + 4 })); }} />}
        </div>
        {x.goal && <p class="pd-goal">{x.goal}</p>}
        <div class="pd-line">{inside.length > 0 && <ProgressMark done={done.length} total={inside.length} />}<span>{paceWords(x, left, today)}</span></div>
        {stateOf(x, today) !== "planned" && <LeftChart period={x} left={left} today={today} />}
        {inside.length > 0 && <div class="pd-tasks">
          <button type="button" class="pd-fold" aria-expanded={all} onClick={() => setShown((s) => { const n = new Set(s); if (n.has(x.id)) n.delete(x.id); else n.add(x.id); return n; })}><span aria-hidden="true"><Icon name={all ? "down" : "right"} size={12} /></span>{tasksWord(inside.length)}{est ? ` · ${totalWords(inside, est) || "no estimates yet"}` : ""}</button>
          {all && <ul>{order.map((t) => <li key={t.id} data-done={t.column === p.doneColumn ? "" : undefined}>
            <button type="button" class="pd-task" onClick={() => p.onOpenTask(t)}><span class="ell">{t.title}</span><span class="muted ell">{[p.columns.find((c) => c.id === t.column)?.name, assigneeKind(t) ? assigneeName(t) : ""].filter(Boolean).join(" · ")}</span></button>
            {est && <span class="num pd-est">{estimateOf(t, est) || <span class="muted">—</span>}</span>}
            {may && <IconButton icon="x" size={13} label={`Take “${t.title}” out of ${x.name}`} disabled={busy !== null} onClick={() => void put(x, t)} />}
          </li>)}</ul>}
        </div>}
        {may && <div class="pd-acts">
          <Button size="sm" icon="plus" onClick={() => p.onPage({ k: "add", id: x.id })}>Add tasks</Button>
          {stateOf(x, today) !== "planned" && inside.length > 0 && <Button size="sm" kind={stateOf(x, today) === "over" ? "primary" : undefined} icon="check" onClick={() => p.onPage({ k: "finish", id: x.id })}>Finish…</Button>}
        </div>}
      </li>
    );
  };
  return (
    <Dialog title="Work periods" sub="A week or two of work, with a goal and an end." width={680} onClose={p.onClose}
      footer={<><Button onClick={p.onClose}>Close</Button><span class="grow" />{may && plan.periods.length > 0 && <Button kind="primary" icon="plus" onClick={() => p.onPage({ k: "edit", id: null })}>New period</Button>}</>}>
      <div class="pd">
        {store.offline && <p class="pd-note" role="status">{PLAN_OFFLINE}</p>}
        {error && <p class="pd-note err" role="alert">{error}</p>}
        {!store.known ? <p class="muted" role="status">Reading the work periods of this board…</p>
          : plan.periods.length === 0 ? <Empty icon="clock" title="No work periods yet" sub={`Pick the tasks for the next week or two, and see what is left as it goes.${p.personal ? "" : " Everyone on this board sees it."}`}
            action={may ? <Button kind="primary" icon="plus" onClick={() => p.onPage({ k: "edit", id: null })}>New period</Button> : undefined} />
          : <>
            {open.length > 0 ? <ul class="pd-list" aria-label="Open periods">{open.map(card)}</ul> : <p class="muted">Every period is finished. The next one starts where the last one ended.</p>}
            {ended.length > 0 && <section class="pd-ended"><h3>Finished</h3><ul>{ended.map((x) => <li key={x.id}>
              <div class="pd-names"><b>{x.name}</b><span class="muted">{rangeOf(x)}</span></div><p>{endedWords(x, est?.unit ?? null, plan.periods)}</p>
              {may && <Button size="sm" kind="ghost" busy={busy === x.id} disabled={busy !== null} label={`Open ${x.name} again`} onClick={() => void run(x.id, () => store.reopen(x.id))}>Open again</Button>}
            </li>)}</ul></section>}
          </>}
        {store.known && <EstimateRow {...p} />}
      </div>
      {menu && at && <Popover x={menu.x} y={menu.y} width={200} label={at.name} onClose={() => setMenu(null)}>
        <MenuItem icon="edit" onClick={() => { setMenu(null); p.onPage({ k: "edit", id: at.id }); }}>Change</MenuItem>
        <MenuItem icon="trash" danger onClick={() => { setMenu(null); setAsking(at.id); }}>Delete…</MenuItem>
      </Popover>}
      {gone && <Dialog title={`Delete ${gone.name}?`} width={380} onClose={() => setAsking(null)} footer={<><Button onClick={() => setAsking(null)}>Cancel</Button><span class="grow" /><Button kind="danger" busy={busy === gone.id} onClick={() => void run(gone.id, () => store.remove(gone.id)).then(() => setAsking(null))}>Delete period</Button></>}>
        <p>Its tasks stay on the board, in no period.</p></Dialog>}
    </Dialog>
  );
}

/** Which number field the estimates are, and what they count. */
function EstimateRow(p: PeriodsPanelProps) {
  const { store } = p, fields = estimateFields(p.defs), est = estimatesOf(store.plan, p.defs), [error, setError] = useState<string | null>(null);
  const set = async (field: string, unit?: Unit) => setError(await store.estimate(field || null, unit ?? guessUnit(fields.find((f) => f.id === field)?.name ?? "")));
  // A person's own board has the fields it has: with no number among them there is nothing to choose, and nobody to ask.
  if (p.personal && !fields.length) return null;
  return (
    <section class="pd-estimates" aria-label="Estimates">
      <div class="pd-names"><h3>Estimates</h3><span class="muted">{est ? `Columns and rows show how many ${est.unit} they hold.` : fields.length ? "Choose the number field that says how big a task is." : "Estimates are a number field of the board, like Points."}</span></div>
      {fields.length > 0 && (store.mayWrite ? <div class="pd-est-row">
        <Select<string> ariaLabel="Field for estimates" value={est?.field.id ?? ""} width={180} onChange={(v) => void set(v)} options={[{ value: "", label: "No estimates" }, ...fields.map((f) => ({ value: f.id, label: f.name }))]} />
        {est && <Segmented<Unit> kind="choice" label="Estimates are in" value={est.unit} onChange={(u) => void set(est.field.id, u)} items={[{ value: "points", label: "Points" }, { value: "hours", label: "Hours" }]} />}
      </div> : est && <p>{est.field.name}, in {est.unit}</p>)}
      {!fields.length && (p.onSettings ? <Button size="sm" onClick={p.onSettings}>Add a number field</Button> : <p class="muted">Somebody who can change this board's settings can add one.</p>)}
      {error && <p class="pd-note err" role="alert">{error}</p>}
    </section>
  );
}

function EditPeriod(p: PeriodsPanelProps & { was: Period | undefined; onBack: () => void; onMade: (id: string) => void }) {
  const { store, was } = p, others = store.plan.periods.filter((x) => x.id !== was?.id), [d, setD] = useState<Draft>(() => (was ? { name: was.name, goal: was.goal, start: was.start, end: was.end } : nextDraft(store.plan.periods, p.today)));
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), problem = draftProblem(d, others), long = daysOf(d);
  const set = (part: Partial<Draft>) => { setError(null); setD((x) => ({ ...x, ...part })); };
  const save = async () => { if (problem || busy) return; setBusy(true); const r = await store.save(d, was?.id ?? null); setBusy(false); if (typeof r === "string") setError(r); else if (was) p.onBack(); else p.onMade(r.id); };
  return (
    <Dialog title={was ? `Change ${was.name}` : "New work period"} width={480} onClose={p.onBack} typed={[d.goal]} footer={<><Button onClick={p.onBack}>Cancel</Button><span class="grow" /><Button kind="primary" busy={busy} disabled={!!problem || busy || !store.mayWrite} onClick={() => void save()}>{was ? "Save" : "Choose its tasks"}</Button></>}>
      <div class="pd pd-form">
        <Field label="Name" value={d.name} onInput={(name) => set({ name: name.slice(0, NAME_MAX) })} />
        <TextArea label="Goal" value={d.goal} rows={2} maxLength={GOAL_MAX} placeholder="What should be true at the end of it?" onInput={(goal) => set({ goal })} />
        <div class="pd-dates">
          <DateField label="First day" value={d.start} onInput={(start) => set(start ? { start, end: addDays(start, Math.max(1, long || 14) - 1) } : { start })} />
          <DateField label="Last day" value={d.end} min={d.start || undefined} onInput={(end) => set({ end })} />
          <Segmented<string> kind="choice" label="How long" value={long === 7 ? "7" : long === 14 ? "14" : ""} onChange={(n) => { if (d.start) set({ end: addDays(d.start, Number(n) - 1) }); }} items={[{ value: "7", label: "1 week" }, { value: "14", label: "2 weeks" }]} />
        </div>
        {(error || problem) && <p class="pd-note err" role="alert">{error ?? problem}</p>}
      </div>
    </Dialog>
  );
}

function AddTasks(p: PeriodsPanelProps & { period: Period; onBack: () => void }) {
  const { store, period } = p, { plan } = store, est = estimatesOf(plan, p.defs), [words, setWords] = useState(""), [most, setMost] = useState(FIRST), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const can = useMemo(() => p.tasks.filter((t) => t.column !== p.doneColumn && plan.of.get(t.id)?.id !== period.id).sort((a, b) => Number(plan.of.has(a.id)) - Number(plan.of.has(b.id))), [p.tasks, plan, period.id, p.doneColumn]);
  const found = can.filter((t) => t.title.toLowerCase().includes(words.trim().toLowerCase())), inside = tasksIn(plan, period, p.tasks), chosen = can.filter((t) => picked.has(t.id)), sum = sumOf([...inside, ...chosen], est);
  const save = async () => { setBusy(true); const why = await store.assign(chosen.map((t) => t.id), period.id); setBusy(false); if (why) setError(why); else p.onBack(); };
  return (
    <Dialog title={`Add tasks to ${period.name}`} sub={[rangeOf(period), period.goal].filter(Boolean).join(" · ")} width={560} onClose={p.onBack} first=".pd-find input"
      footer={<><Button kind="ghost" onClick={p.onBack}>{inside.length ? "Cancel" : "Later"}</Button><span class="grow" /><span class="muted num" role="status">{chosen.length ? `${tasksWord(inside.length + chosen.length)} in all${est && sum ? `, ${amountWords(sum, est.unit)}` : ""}` : ""}</span>
        <Button kind="primary" busy={busy} disabled={!chosen.length || busy || !store.mayWrite} onClick={() => void save()}>{chosen.length ? `Add ${tasksWord(chosen.length)}` : "Add tasks"}</Button></>}>
      <div class="pd">
        {can.length > 6 && <div class="pd-find"><Field ariaLabel="Find a task" icon="search" placeholder="Find a task" value={words} onInput={setWords} /></div>}
        <span class="sr-only" role="status">{words.trim() ? (found.length ? `${tasksWord(found.length)} found` : "No open task has these words.") : ""}</span>
        {error && <p class="pd-note err" role="alert">{error}</p>}
        {can.length === 0 ? <p class="muted">Every open task is in it already.</p> : found.length === 0 ? <p class="muted">No open task has these words.</p>
          : <ul class="pd-pick">{found.slice(0, most).map((t) => <li key={t.id}>
            <Checkbox checked={picked.has(t.id)} onChange={(on) => setPicked((s) => { const n = new Set(s); if (on) n.add(t.id); else n.delete(t.id); return n; })} label={t.title}
              sub={[p.columns.find((c) => c.id === t.column)?.name, assigneeKind(t) ? assigneeName(t) : p.personal ? "" : "Unassigned", plan.of.has(t.id) ? `now in ${plan.of.get(t.id)?.name}` : ""].filter(Boolean).join(" · ")} />
            {est && <span class="num pd-est">{estimateOf(t, est) || <span class="muted">—</span>}</span>}</li>)}</ul>}
        {found.length > most && <Button size="sm" kind="ghost" onClick={() => setMost((n) => n + FIRST)}>Show {Math.min(FIRST, found.length - most)} more</Button>}
      </div>
    </Dialog>
  );
}

function FinishPeriod(p: PeriodsPanelProps & { period: Period; onBack: () => void }) {
  const { store, period } = p, { plan } = store, est = estimatesOf(plan, p.defs), inside = tasksIn(plan, period, p.tasks), done = inside.filter((t) => t.column === p.doneColumn), open = inside.filter((t) => t.column !== p.doneColumn);
  const later = plan.periods.filter((x) => !x.done && x.id !== period.id && x.start >= period.start), next = nextDraft(plan.periods, p.today);
  const [to, setTo] = useState<string>(later[0]?.id ?? "new"), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), took = useTakeBack();
  const finish = async () => {
    setBusy(true); setError(null);
    let into = open.length ? to : "";
    if (into === "new") { const made = await store.save(next, null); if (typeof made === "string") { setBusy(false); setError(made); return; } into = made.id; setTo(made.id); }
    const why = await store.finish(period.id, { finished: tallyOf(done, est), left: tallyOf(open, est), to: into, moved: open.map((t) => t.id) });
    setBusy(false);
    if (why) { setError(why); return; }
    took(`${period.name} is finished`, async () => { const no = await store.reopen(period.id); if (no) mini.ui.toastError(no); return !no; });
    p.onBack();
  };
  const choice = (id: string, label: string, sub: ComponentChildren) => <Radio key={id} name="pd-to" checked={to === id} onChange={() => setTo(id)} label={label} sub={sub} />;
  return (
    <Dialog title={`Finish ${period.name}`} sub={rangeOf(period)} width={480} onClose={busy ? undefined : p.onBack} footer={<><Button disabled={busy} onClick={p.onBack}>Cancel</Button><span class="grow" /><Button kind="primary" busy={busy} disabled={busy || !store.mayWrite} onClick={() => void finish()}>Finish period</Button></>}>
      <div class="pd">
        {period.goal && <p class="pd-goal">{period.goal}</p>}
        <div class="pd-sums"><p><b class="num">{done.length}</b><span class="muted">done{est && sumOf(done, est) ? `, ${totalWords(done, est)}` : ""}</span></p><p><b class="num">{open.length}</b><span class="muted">still open{est && sumOf(open, est) ? `, ${totalWords(open, est)}` : ""}</span></p></div>
        {open.length > 0 ? <fieldset class="pd-to"><legend>What happens to the {open.length === 1 ? "open task" : `${open.length} open tasks`}?</legend>
          {later.map((x) => choice(x.id, `Go on in ${x.name}`, rangeOf(x)))}
          {!later.length && choice("new", `Go on in a new period, ${next.name}`, rangeOf(next))}
          {choice("", "Go back to the board", "They stay in their columns, in no period.")}
        </fieldset> : <p>Everything in it is done.</p>}
        {error && <p class="pd-note err" role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}
