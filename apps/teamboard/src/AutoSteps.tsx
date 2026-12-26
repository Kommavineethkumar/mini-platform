// The automatic steps of a board on screen (autoStep.ts, useAutoSteps.ts): the list with its switches, a step written as one sentence
// ("When … then …"), what it would do to the tasks there are, and what ran. Whoever can only view the board reads all of it.
import { useEffect, useId, useMemo, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, Dialog, EmptyPanel, Icon, IconButton, LinkButton, MenuItem, MenuSep, Pill, Popover, Segmented, Toggle, agoInline } from "@mini/kit";
import { fieldChoices, type FieldDef, type Task } from "./core";
import { MAX_ACTS, MAX_STEPS, bodyKey, bodyOf, bodyProblem, capital, didWords, doingOf, likeNow, missing, readyMade, stepWords, type Act, type By, type Facts, type Only, type Ran, type Ready, type Step, type StepBody, type When } from "./autoStep";
import { STEPS_OFFLINE, stillSo, type AutoSteps } from "./useAutoSteps";
import { useTakeBack } from "./useTakeBack";
import "./autoSteps.css";

type Page = { at: "list" } | { at: "pick" } | { at: "edit"; step: Step | null; body: StepBody } | { at: "run"; step: Step };
/** Tasks named one by one before "and N more". */
const NAMED = 5;
const tasksWord = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"}`;

export function AutoStepsPanel({ auto, facts, me, reviewColumn, onOpenTask, onClose }: { auto: AutoSteps; facts: Facts; me: By; reviewColumn?: string | undefined; onOpenTask: (id: string) => void; onClose: () => void }) {
  const [page, setPage] = useState<Page>({ at: "list" }), [tab, setTab] = useState<"steps" | "ran">("steps");
  const back = () => setPage({ at: "list" });
  const p = { auto, facts, me, reviewColumn };
  if (page.at === "edit") return <StepForm key={page.step?.id ?? "new"} {...p} step={page.step} start={page.body} onBack={back} />;
  if (page.at === "run") return <RunNow {...p} step={page.step} onBack={back} />;
  const start = (body: StepBody) => setPage({ at: "edit", step: null, body }), scratch = () => start({ when: { k: "added" }, acts: [] });
  if (page.at === "pick") return (
    <Dialog title="New automatic step" sub="Start from one that is ready, and change what you like." width={600} onClose={back} footer={<><Button kind="ghost" onClick={back}>Back</Button><span class="grow" /><Button icon="plus" onClick={scratch}>Start with an empty one</Button></>}>
      <ReadyList {...p} onPick={start} />
    </Dialog>
  );
  const none = auto.known && !auto.steps.length;
  return (
    <Dialog title="Automatic steps" sub="When something happens to a task, Board does the next step for you." width={640} onClose={onClose}
      footer={<><Button kind="ghost" onClick={onClose}>Close</Button><span class="grow" />{auto.mayWrite && tab === "steps" && (none ? <Button icon="plus" onClick={scratch}>Start with an empty one</Button> : <Button kind="primary" icon="plus" disabled={auto.steps.length >= MAX_STEPS} onClick={() => setPage({ at: "pick" })}>New step</Button>)}</>}>
      <div class="as">
        {(auto.ran.length > 0 || tab === "ran") && <Segmented label="Automatic steps" value={tab} onChange={setTab} items={[{ value: "steps", label: "Steps" }, { value: "ran", label: "History" }]} />}
        {auto.offline && <p class="as-line" role="status">{STEPS_OFFLINE}</p>}
        {!auto.known ? <p class="muted" role="status">Reading the steps of this board…</p>
          : tab === "ran" ? <History auto={auto} facts={facts} onOpenTask={onOpenTask} />
          : none ? <>
            <EmptyPanel size="compact" icon="wand" title="No automatic steps yet" body={auto.mayWrite ? "Pick one that suits this board. Nothing starts until you switch it on." : "Somebody who can change this board can add them."} />
            {auto.mayWrite && <ReadyList {...p} onPick={start} />}
          </> : <StepList {...p} onEdit={(step) => setPage({ at: "edit", step, body: bodyOf(step) })} onRun={(step) => setPage({ at: "run", step })} />}
        {auto.known && tab === "steps" && !none && <p class="muted as-foot">Steps follow changes people make in Board{facts.personal ? "" : ", for everyone on it"}. What a step changes never starts another one.{auto.steps.length >= MAX_STEPS ? ` There is room for ${MAX_STEPS}.` : ""}</p>}
      </div>
    </Dialog>
  );
}

type Shared = { auto: AutoSteps; facts: Facts; me: By; reviewColumn?: string | undefined };

function ReadyList({ auto, facts, reviewColumn, onPick }: Shared & { onPick: (b: StepBody) => void }) {
  const have = new Set(auto.steps.map(bodyKey)), all: Ready[] = readyMade(facts, reviewColumn).filter((r) => !have.has(bodyKey(r.body)));
  if (!all.length) return <p class="muted">The ready-made ones are all on this board already.</p>;
  return (
    <ul class="as-ready" aria-label="Ready-made steps">
      {all.map((r) => <li key={r.id}><button type="button" class="as-pick" onClick={() => onPick(r.body)}><b>{r.title}</b><span>{stepWords(r.body)}</span></button></li>)}
    </ul>
  );
}

function StepList({ auto, facts, onEdit, onRun }: Shared & { onEdit: (s: Step) => void; onRun: (s: Step) => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null), [busy, setBusy] = useState<string | null>(null);
  const takeBack = useTakeBack(), at = menu && auto.steps.find((s) => s.id === menu.id), shut = () => setMenu(null);
  const doing = async (id: string, go: () => Promise<void>) => { setBusy(id); try { await go(); } finally { setBusy(null); } };
  const turn = (s: Step, on: boolean) => doing(s.id, async () => { await auto.update(s, { on }); });
  const remove = (s: Step) => doing(s.id, async () => { const back = await auto.remove(s); if (back) takeBack(facts.personal ? "Deleted the step" : "Deleted the step for everyone on this board", back); });
  const copy = (s: Step) => doing(s.id, async () => { const made = await auto.add(bodyOf(s), false); if (made) onEdit(made); });
  const lastRan = (s: Step) => auto.ran.find((r) => r.step === s.id);
  return (
    <>
      <ul class="as-list" aria-label="Automatic steps">
        {auto.steps.map((s) => {
          const gone = missing(s, facts), words = stepWords(s), ran = lastRan(s);
          return (
            <li key={s.id} class="as-step" data-off={s.on ? undefined : ""}>
              {auto.mayWrite && <Toggle on={s.on} disabled={busy === s.id} label={words} onChange={(on) => void turn(s, on)} />}
              <div class="as-main">
                {auto.mayWrite ? <button type="button" class="as-words" onClick={() => onEdit(s)}>{words}</button> : <p class="as-words">{words}</p>}
                {gone.length > 0 ? <p class="as-warn"><Icon name="warn" size={12} /> {gone[0]}, so this step does nothing.</p>
                  : <p class="as-sub muted">{!s.on ? "Off" : ran ? `Last ran ${agoInline(ran.at)}` : "Has not run yet"}{!facts.personal && s.by.name ? ` · saved by ${s.by.name}` : ""}</p>}
              </div>
              {auto.mayWrite && <IconButton icon="more" label={`More for: ${words}`} haspopup="menu" expanded={menu?.id === s.id} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu?.id === s.id ? null : { x: Math.max(8, r.right - 220), y: r.bottom + 4, id: s.id }); }} />}
            </li>
          );
        })}
      </ul>
      {menu && at && <Popover x={menu.x} y={menu.y} width={220} label="This step" onClose={shut}>
        <MenuItem icon="edit" onClick={() => { shut(); onEdit(at); }}>Change</MenuItem>
        {at.when.k !== "added" && !missing(at, facts).length && <MenuItem icon="play" onClick={() => { shut(); onRun(at); }}>Do it now…</MenuItem>}
        {auto.steps.length < MAX_STEPS && <MenuItem icon="copy" onClick={() => { shut(); void copy(at); }}>Duplicate</MenuItem>}
        <MenuSep />
        <MenuItem icon="trash" danger onClick={() => { shut(); void remove(at); }}>Delete</MenuItem>
      </Popover>}
    </>
  );
}

// ---------------------------------------------------------------- one step, written as a sentence

/** The fields a step can look at and set: those with a list to choose from. */
const listed = (defs: readonly FieldDef[]): FieldDef[] => defs.filter((d) => d.type === "select" || d.type === "multiselect" || d.type === "checkbox" || d.type === "person");
const choices = (d: FieldDef, f: Facts): { value: string; label: string }[] => (d.type === "checkbox" ? [{ value: "true", label: "Yes" }, { value: "false", label: "No" }] : fieldChoices(d, f.tasks, f.people).filter((c) => c.value !== "none"));

function Pick({ label, value, onPick, children }: { label: string; value: string; onPick: (v: string) => void; children: ComponentChildren }) {
  return <select class="inp sm" aria-label={label} value={value} onChange={(e) => onPick(e.currentTarget.value)}>{children}</select>;
}
function Label({ label, value, onLabel, labels }: { label: string; value: string; onLabel: (v: string) => void; labels: readonly string[] }) {
  const id = useId();
  return <><input class="inp sm" aria-label={label} placeholder="Label" value={value} maxLength={40} list={id} onInput={(e) => onLabel(e.currentTarget.value)} /><datalist id={id}>{labels.map((l) => <option key={l} value={l} />)}</datalist></>;
}
/** One column, person or field with its choice: a select for each. */
function Columns({ facts, value, onPick, label }: { facts: Facts; value: { to: string; name: string }; onPick: (to: string, name: string) => void; label: string }) {
  return <Pick label={label} value={value.to} onPick={(to) => onPick(to, facts.columns.find((c) => c.id === to)?.name ?? "")}>
    {!facts.columns.some((c) => c.id === value.to) && <option value={value.to}>{value.name} (gone)</option>}{facts.columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Pick>;
}
function People({ facts, value, onPick, label, extra = [] }: { facts: Facts; value: { to: string; name: string }; onPick: (to: string, name: string) => void; label: string; extra?: readonly { to: string; label: string }[] }) {
  const known = extra.some((x) => x.to === value.to) || facts.people.some((p) => `user:${p.id}` === value.to);
  return <Pick label={label} value={value.to} onPick={(to) => onPick(to, facts.people.find((p) => `user:${p.id}` === to)?.name ?? "")}>
    {extra.map((x) => <option key={x.to} value={x.to}>{x.label}</option>)}{!known && <option value={value.to}>{value.name} (gone)</option>}{facts.people.map((p) => <option key={p.id} value={`user:${p.id}`}>{p.name}</option>)}</Pick>;
}
type FieldPart = { id: string; name: string; value: string; label: string };
function firstField(facts: Facts, id?: string): FieldPart | null {
  for (const d of listed(facts.defs)) { const c = choices(d, facts)[0]; if (c && (id === undefined || d.id === id)) return { id: d.id, name: d.name, value: c.value, label: c.label }; }
  return null;
}
function Fields({ facts, value, onPick }: { facts: Facts; value: FieldPart; onPick: (f: FieldPart) => void }) {
  const defs = listed(facts.defs).filter((d) => choices(d, facts).length), def = defs.find((d) => d.id === value.id), all = def ? choices(def, facts) : [];
  return <>
    <Pick label="Field" value={value.id} onPick={(id) => { const f = firstField(facts, id); if (f) onPick(f); }}>{!def && <option value={value.id}>{value.name} (gone)</option>}{defs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Pick>
    <Pick label={`Value of ${value.name}`} value={value.value} onPick={(v) => onPick({ ...value, value: v, label: all.find((c) => c.value === v)?.label ?? "" })}>{!all.some((c) => c.value === value.value) && <option value={value.value}>{value.label} (gone)</option>}{all.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Pick>
  </>;
}
const SOON = [0, 1, 2, 3, 7, 14], LATER = [0, 1, 2, 3, 5, 7, 14, 30];
const soonWords = (n: number): string => (n === 0 ? "that day" : n === 1 ? "the day before" : `${n} days before`), laterWords = (n: number): string => (n === 0 ? "the same day" : n === 1 ? "the day after" : `${n} days later`);
const withNow = (all: readonly number[], n: number | null): number[] => (n === null || all.includes(n) ? [...all] : [...all, n].sort((a, b) => a - b));

function StepForm({ auto, facts, me, step, start, onBack }: Shared & { step: Step | null; start: StepBody; onBack: () => void }) {
  const [body, setBody] = useState(start), [busy, setBusy] = useState(false);
  const now = step && auto.steps.find((s) => s.id === step.id), changed = !!step && !!now && now.at !== step.at, gone = !!step && !now;
  const labels = useMemo(() => [...new Set(facts.tasks.flatMap((t) => t.labels))].sort((a, b) => a.localeCompare(b)).slice(0, 60), [facts.tasks]);
  const team = !facts.personal, field = firstField(facts), first = facts.columns[0], done = facts.columns.find((c) => c.id === facts.doneColumn) ?? first;
  const set = (part: Partial<StepBody>) => setBody((b) => ({ ...b, ...part }));
  const { when: w, only: o } = body, setWhen = (when: When) => set({ when });
  const newWhen = (k: string): When => k === "moved" ? { k, to: done?.id ?? "", name: done?.name ?? "" } : k === "label" ? { k, label: "" } : k === "person" ? { k, to: "", name: "" } : k === "soon" ? { k, days: 1 } : k === "over" ? { k } : { k: "added" };
  const newOnly = (k: string): Only | undefined => k === "label" ? { k, label: "" } : k === "person" ? { k, to: "", name: "" } : k === "nodate" ? { k } : k === "field" && field ? { k, ...field } : undefined;
  const newAct = (k: string): Act | null => k === "move" ? { k, to: (done ?? { id: "" }).id, name: done?.name ?? "" } : k === "assign" ? { k, to: "doer", name: "" } : k === "due" ? { k, days: 1 } : k === "label" || k === "unlabel" ? { k, label: "" } : k === "field" && field ? { k, ...field } : k === "comment" ? { k, text: "" } : k === "tell" ? { k, to: "holder", name: "", text: "" } : null;
  const act = (i: number, a: Act | null) => setBody((b) => ({ ...b, acts: a ? b.acts.map((x, n) => (n === i ? a : x)) : b.acts.filter((_, n) => n !== i) }));
  const trimmed: StepBody = useMemo(() => tidyBody(body), [body]);
  const lost = missing(trimmed, facts), problem = bodyProblem(trimmed) ?? (lost.length ? `${lost[0]}. Choose another one.` : null), same = !!step && bodyKey(trimmed) === bodyKey(step);
  const same2 = !step && auto.steps.some((s) => bodyKey(s) === bodyKey(trimmed));
  const save = async () => {
    if (busy || problem || !auto.mayWrite) return;
    setBusy(true);
    const ok = step ? !!(await auto.update(step, { when: trimmed.when, only: trimmed.only, acts: trimmed.acts } as Partial<StepBody>)) : !!(await auto.add(trimmed));
    if (ok) onBack(); else setBusy(false);
  };
  const actKinds: { k: Act["k"]; label: string }[] = [
    { k: "move", label: "move it to" }, ...(team ? [{ k: "assign", label: "give it to" } as const] : []), { k: "due", label: "make it due" }, { k: "label", label: "add the label" }, { k: "unlabel", label: "take off the label" },
    ...(field ? [{ k: "field", label: "set the field" } as const] : []), { k: "comment", label: "comment" }, ...(team ? [{ k: "tell", label: "tell" } as const] : []),
  ];
  const speaks = body.acts.some((a) => a.k === "comment" || a.k === "tell"), dated = w.k === "soon" || w.k === "over";
  return (
    <Dialog title={step ? "Change this step" : "New automatic step"} width={640} onClose={onBack} typed={body} first="select"
      footer={<><Button kind="ghost" onClick={onBack}>Cancel</Button><span class="grow" /><Button kind="primary" busy={busy} disabled={busy || !!problem || same || gone || changed || !auto.mayWrite} onClick={() => void save()}>{step ? "Save step" : "Switch it on"}</Button></>}>
      <div class="as as-form">
        {(gone || changed) && <p class="as-line" role="alert">{gone ? "Somebody deleted this step meanwhile." : "Somebody changed this step meanwhile. Close it and open it again to see it."}</p>}
        <section class="as-part" aria-label="When">
          <h3>When</h3>
          <div class="as-row">
            <Pick label="What starts it" value={w.k} onPick={(k) => setWhen(newWhen(k))}>
              <option value="added">a task is added</option><option value="moved">a task comes to</option><option value="label">a task gets the label</option>
              {(team || w.k === "person") && <option value="person">a task is given to</option>}<option value="soon">a task is nearly due</option><option value="over">a task is past its date</option>
            </Pick>
            {w.k === "moved" && <Columns facts={facts} label="Which column starts it" value={w} onPick={(to, name) => setWhen({ k: "moved", to, name })} />}
            {w.k === "label" && <Label label="Which label starts it" value={w.label} labels={labels} onLabel={(label) => setWhen({ k: "label", label })} />}
            {w.k === "person" && <People facts={facts} label="Which person starts it" value={w} extra={[{ to: "", label: "anybody" }]} onPick={(to, name) => setWhen({ k: "person", to, name })} />}
            {w.k === "soon" && <Pick label="How long before" value={String(w.days)} onPick={(d) => setWhen({ k: "soon", days: Number(d) })}>{withNow(SOON, w.days).map((n) => <option key={n} value={String(n)}>{soonWords(n)}</option>)}</Pick>}
          </div>
        </section>
        {o ? <section class="as-part" aria-label="Only if">
          <h3>Only if</h3>
          <div class="as-row">
            <Pick label="What the task must be like" value={o.k} onPick={(k) => set({ only: newOnly(k) as Only })}>
              {(team || o.k === "person") && <option value="person">it is with</option>}<option value="nodate">it has no date</option><option value="label">it has the label</option>{(field || o.k === "field") && <option value="field">the field</option>}
            </Pick>
            {o.k === "person" && <People facts={facts} label="Who has it" value={o} extra={[{ to: "", label: "nobody" }]} onPick={(to, name) => set({ only: { k: "person", to, name } })} />}
            {o.k === "label" && <Label label="Which label it has" value={o.label} labels={labels} onLabel={(label) => set({ only: { k: "label", label } })} />}
            {o.k === "field" && <Fields facts={facts} value={o} onPick={(f) => set({ only: { k: "field", ...f } })} />}
            <span class="grow" /><IconButton icon="x" size={13} label="Take the condition away" onClick={() => setBody(({ only: _, ...b }) => b)} />
          </div>
        </section> : <div class="as-part"><span /><span><LinkButton onClick={() => set({ only: newOnly(team ? "person" : "nodate") as Only })}>Only for some tasks</LinkButton></span></div>}
        <section class="as-part" aria-label="Then">
          <h3>Then</h3>
          <div class="as-side">
          {body.acts.map((a, i) => (
            <div class="as-row" key={`${i} ${a.k}`}>
              <Pick label={`What it does, ${i + 1}`} value={a.k} onPick={(k) => { const n = newAct(k); if (n) act(i, n); }}>{actKinds.map((x) => <option key={x.k} value={x.k}>{x.label}</option>)}{!actKinds.some((x) => x.k === a.k) && <option value={a.k}>{a.k === "tell" ? "tell" : a.k === "assign" ? "give it to" : "set the field"}</option>}</Pick>
              {a.k === "move" && <Columns facts={facts} label="Which column it goes to" value={a} onPick={(to, name) => act(i, { k: "move", to, name })} />}
              {a.k === "assign" && <People facts={facts} label="Who gets it" value={a} extra={[{ to: "doer", label: dated ? "whoever has Board open" : "whoever did that" }, { to: "", label: "nobody" }]} onPick={(to, name) => act(i, { k: "assign", to, name })} />}
              {a.k === "due" && <Pick label="When it is due" value={String(a.days)} onPick={(d) => act(i, { k: "due", days: d === "null" ? null : Number(d) })}>{withNow(LATER, a.days).map((n) => <option key={n} value={String(n)}>{laterWords(n)}</option>)}<option value="null">no date at all</option></Pick>}
              {(a.k === "label" || a.k === "unlabel") && <Label label={a.k === "label" ? "Label to add" : "Label to take off"} value={a.label} labels={labels} onLabel={(label) => act(i, { k: a.k, label })} />}
              {a.k === "field" && <Fields facts={facts} value={a} onPick={(f) => act(i, { k: "field", ...f })} />}
              {a.k === "comment" && <input class="inp sm as-wide" aria-label="The comment" placeholder="What the comment says" maxLength={500} value={a.text} onInput={(e) => act(i, { k: "comment", text: e.currentTarget.value })} />}
              {a.k === "tell" && <><People facts={facts} label="Who is told" value={a} extra={[{ to: "holder", label: "whoever has it" }]} onPick={(to, name) => act(i, { ...a, to, name })} />
                <input class="inp sm as-wide" aria-label="What they are told" placeholder="Your words, or leave it empty" maxLength={500} value={a.text} onInput={(e) => act(i, { ...a, text: e.currentTarget.value })} /></>}
              <span class="grow" /><IconButton icon="x" size={13} label={`Take away: ${actKinds.find((x) => x.k === a.k)?.label ?? "this"}`} onClick={() => act(i, null)} />
            </div>
          ))}
          {body.acts.length < MAX_ACTS && <Pick label={body.acts.length ? "And then" : "What it does"} value="" onPick={(k) => { const n = newAct(k); if (n) set({ acts: [...body.acts, n] }); }}>
            <option value="">{body.acts.length ? "and also…" : "Choose what it does…"}</option>{actKinds.filter((x) => x.k === "label" || x.k === "unlabel" || x.k === "field" || !body.acts.some((a) => a.k === x.k)).map((x) => <option key={x.k} value={x.k}>{x.label}</option>)}</Pick>}
          {speaks && <p class="muted as-note">{dated ? "The comment is on the task, from somebody who has Board open that day." : "The comment is on the task, from whoever made the change."}{body.acts.some((a) => a.k === "tell") ? " Whoever is told finds it in their inbox." : ""}</p>}
          {dated && <p class="muted as-note">It runs once for each date, the next time somebody who can change this board has it open.</p>}
          </div>
        </section>
        <section class="as-try" aria-label="What it would do">
          {problem ? <p class="muted" role="status">{problem}</p> : <>
            <p class="as-says">{stepWords(trimmed)}</p>
            {same2 && <p class="as-warn"><Icon name="warn" size={12} /> There is a step like this already.</p>}
            <Preview body={trimmed} facts={facts} me={me} saved={false} />
          </>}
        </section>
      </div>
    </Dialog>
  );
}
/** Without spaces around what was typed. */
function tidyBody(b: StepBody): StepBody {
  const { when: w, only: o } = b;
  return bodyOf({ when: w.k === "label" ? { ...w, label: w.label.trim() } : w, ...(o ? { only: o.k === "label" ? { ...o, label: o.label.trim() } : o } : {}), acts: b.acts.map((a) => (a.k === "label" || a.k === "unlabel" ? { ...a, label: a.label.trim() } : a.k === "comment" || a.k === "tell" ? { ...a, text: a.text.trim() } : a)) });
}

// ---------------------------------------------------------------- what it would do

const SAMPLE = { id: "", title: "A new task", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, order: 0, createdAt: 0, updatedAt: 0, commentCount: 0 };
/** What the step does to one task, in words; "" when it is so already. */
function would(body: StepBody, t: Task, facts: Facts, me: By): string {
  const d = doingOf(body, t, facts, me);
  return [...didWords(d.set, t, facts), ...d.comments.map((c) => c.did), ...d.not.map((n) => n.replace(/\.$/, "").replace(/^No person/, "no person"))].join(", ");
}
function Preview({ body, facts, me, saved }: { body: StepBody; facts: Facts; me: By; saved: boolean }) {
  if (body.when.k === "added") {
    const only = body.only, t = { ...SAMPLE, column: facts.columns[0]?.id ?? "" } as unknown as Task, like: Task = only?.k === "label" ? { ...t, labels: [only.label] } : only?.k === "person" && only.to ? { ...t, assignee: only.to as Task["assignee"], assigneeLabel: only.name } : t;
    return <p class="as-like"><b>The next task added:</b> {capital(would(body, like, facts, me) || "nothing to change")}.</p>;
  }
  const like = likeNow(body, facts);
  if (!like.length) return <p class="as-like muted">No task is like this right now. It waits for the next one.</p>;
  return (
    <>
      <p class="as-like">{saved ? <><b>{tasksWord(like.length)}</b> {like.length === 1 ? "is" : "are"} like this right now.</> : <><b>{tasksWord(like.length)}</b> {like.length === 1 ? "is" : "are"} like this right now. {like.length === 1 ? "It stays" : "They stay"} as {like.length === 1 ? "it is" : "they are"}: it starts with the next one. It would do this:</>}</p>
      <ul class="as-tasks">
        {like.slice(0, NAMED).map((t) => <li key={t.id}><span class="ell">{t.title}</span><span class="as-did">{capital(would(body, t, facts, me) || "nothing to change")}</span></li>)}
        {like.length > NAMED && <li class="muted">and {like.length - NAMED} more</li>}
      </ul>
    </>
  );
}
function RunNow({ auto, facts, me, step, onBack }: Shared & { step: Step; onBack: () => void }) {
  const [busy, setBusy] = useState(false), like = likeNow(step, facts).filter((t) => would(step, t, facts, me)), first = like.slice(0, 25);
  const go = async () => { setBusy(true); await auto.runFor(step, first); onBack(); };
  return (
    <Dialog title="Do it now?" sub={stepWords(step)} width={560} onClose={busy ? undefined : onBack} footer={<><Button kind="ghost" disabled={busy} onClick={onBack}>Cancel</Button><span class="grow" /><Button kind="primary" busy={busy} disabled={busy || !first.length || !auto.mayWrite} onClick={() => void go()}>{busy ? "Working…" : first.length ? `Do it for ${tasksWord(first.length)}` : "Nothing to do"}</Button></>}>
      <div class="as"><Preview body={step} facts={facts} me={me} saved />{like.length > first.length && <p class="muted">It goes through the first {first.length}. Do it again for the rest.</p>}</div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- what ran

function History({ auto, facts, onOpenTask }: { auto: AutoSteps; facts: Facts; onOpenTask: (id: string) => void }) {
  const [shown, setShown] = useState(12), [busy, setBusy] = useState<string | null>(null);
  const byId = useMemo(() => new Map(facts.tasks.map((t) => [t.id, t])), [facts.tasks]);
  useEffect(() => { if (busy && !auto.ran.some((r) => r.id === busy)) setBusy(null); }, [auto.ran, busy]);
  if (!auto.ran.length) return <EmptyPanel size="compact" icon="history" title="Nothing has run yet" body="What a step did is listed here, and can be undone." />;
  const undo = async (r: Ran) => { setBusy(r.id); try { await auto.putBack(r); } finally { setBusy(null); } };
  return (
    <>
      <ul class="as-ran" aria-label="What ran">
        {auto.ran.slice(0, shown).map((r) => {
          const t = byId.get(r.task), can = auto.mayWrite && (r.end === "done" || r.end === "part") && Object.keys(r.set).length > 0 && !!t && !!stillSo(t, r.set, r.back);
          return (
            <li key={r.id} data-end={r.end}>
              <Icon name={r.end === "not" || r.end === "part" ? "warn" : r.end === "back" ? "history" : "check"} size={14} />
              <div class="as-main">
                <p class="as-ran-t">{t ? <button type="button" class="as-words" onClick={() => onOpenTask(t.id)}>{r.title}</button> : <span>{r.title}</span>} {r.end === "back" && <Pill>Put back</Pill>}</p>
                <p>{r.did.length ? `${capital(r.did.join(", "))}.` : "Nothing was changed."}{r.why && <span class="as-why"> {r.why}</span>}</p>
                <p class="as-sub muted">{r.says} {capital(agoInline(r.at))}{!facts.personal && r.by.name ? ` · ${r.by.name}` : ""}</p>
              </div>
              {can && <Button size="sm" busy={busy === r.id} disabled={busy !== null} label={`Undo for ${r.title}`} onClick={() => void undo(r)}>Undo</Button>}
            </li>
          );
        })}
      </ul>
      {auto.ran.length > shown && <Button size="sm" kind="ghost" onClick={() => setShown(shown + 20)}>Show {Math.min(20, auto.ran.length - shown)} more</Button>}
      <p class="muted as-foot">Undo puts back what is still as the step left it. A comment stays.</p>
    </>
  );
}
