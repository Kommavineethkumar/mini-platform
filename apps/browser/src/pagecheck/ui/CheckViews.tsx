// The panel's lasting views: every page check, one check with its last result, and a run as it goes.
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Dialog, Disclosure, Empty, ErrorNote, Field, Icon, IconButton, MenuItem, MenuSep, Skeleton, wgAgo } from "@mini/kit";
import { mustNotKeep } from "../core/redact";
import { blankName, blanksUsed, callsRule, countSteps, isCallsRule, type Step } from "../core/steps";
import { blanksFor, reportText, startHost, type CheckRuns, type LastRun, type PageCheck, type Picture, type RunFact } from "../core/store";
import type { SecretKind } from "../core/steps";
import { change, checkById, checks, duplicate, loadChecks, loaded, openFile, panel, picture, remove, rename, runs, saveFile, type RunView } from "../checks";
import { asking, offers, putAway, runAll, runCheck, stopRun, takeRepair, type Asking } from "../run";
import { Dock } from "./Dock";
import { beginRecording } from "./PageCheck";
import { PlainSteps, RanSteps } from "./StepList";
import { canAddAnother, TaskDialog, TaskLine } from "./TaskViews";
import { askTask, taskAsk, whenSaid } from "../task";
import { canOfferLogin } from "../../core/loginOffer";
import { hostOf } from "../../core/url";
import { quietToast } from "../../live";
import { mini } from "../../mini";
import { pages } from "../../pages";
import { tabs } from "../../state";
import { copyAndToast } from "../../tabActions";
import { anchorBelow, Popup } from "../../ui/common";
import { LoginOfferPanel } from "../../ui/LoginOffer";
import { recording, whyNot } from "../record";
import { duringSaid, runCalls } from "../../pagecalls/forChecks";
import { pageCallsOn } from "../../pagecalls/live";
import { showCalls } from "../../pagecalls/ui/PageCalls";
import { activate } from "../../tabActions";
import { activeTab } from "../../state";

const sorry = (e: unknown) => mini.ui.toastError((e as Error)?.message || "That didn't work. Try again.");
const close = () => { panel.value = null; };
const toList = () => { panel.value = { view: "list" }; };
const run = (id: string, how: Parameters<typeof runCheck>[1] = {}) => { void runCheck(id, how).catch(sorry); };
/** A value's name as a label: "First name" for `first_name`. */
const blankSaid = (n: string) => { const s = n.replace(/_/g, " "); return s.charAt(0).toUpperCase() + s.slice(1); };
const stepsSaid = (c: PageCheck) => { const n = countSteps(c.steps); return `${n} ${n === 1 ? "step" : "steps"}`; };

type MarkState = "passed" | "failed" | "none";
const markOf = (f: RunFact | undefined): MarkState => (!f || f.stopped ? "none" : f.ok ? "passed" : "failed");
const Mark = ({ state, size = 16 }: { state: MarkState; size?: number }) => <span class="pc-mark" data-state={state} aria-hidden="true"><Icon name={state === "passed" ? "check" : state === "failed" ? "x" : "minus"} size={size} /></span>;
const resultWord = (f: RunFact): string => (f.stopped ? "Stopped" : f.ok ? "Passed" : "Failed");

// ------------------------------------------------------------------ every check

export function ListPanel() {
  const list = checks.value, state = loaded.value;
  const [menu, setMenu] = useState<{ x: number; y: number; check?: PageCheck } | null>(null);
  const [naming, setNaming] = useState<PageCheck | null>(null);
  const [fileError, setFileError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const no = whyNot(activeTab.value), busy = !!recording.value;
  const all = async () => {
    const r = await runAll(list.map((c) => c.id));
    toList();
    if (!r.stopped) quietToast(r.failed.length ? `${r.passed} passed, ${r.failed.length} failed: ${r.failed.slice(0, 2).join(", ")}${r.failed.length > 2 ? " and more" : ""}` : `All ${r.passed} passed.`, undefined, 8000);
  };
  const m = menu?.check;
  const put = (fn: () => void) => () => { setMenu(null); fn(); };
  return (
    <Dock label="Page checks" title="Page checks" sub={list.length ? String(list.length) : undefined} onClose={close}
      actions={<>
        {list.length > 1 && <Button size="sm" icon="play" onClick={() => void all().catch(sorry)}>Run all</Button>}
        {list.length > 0 && <Button size="sm" kind="primary" disabled={!!no || busy} title={no ?? undefined} onClick={beginRecording}>Record a page check</Button>}
        <IconButton icon="more" label="More" haspopup="menu" active={!!menu && !m} onClick={(e) => setMenu(anchorBelow(e.currentTarget as Element, 220))} />
      </>}>
      {fileError && <div class="pc-wrong"><ErrorNote error={fileError} /></div>}
      {state === "loading" && !list.length ? <div role="status" aria-busy="true" aria-label="Loading page checks">{[0, 1, 2].map((i) => <div key={i} style={{ padding: "var(--sp-2)" }}><Skeleton height={32} /></div>)}</div>
        : state === "unavailable" && !list.length ? <Empty icon="warn" title="Page checks couldn't be read" sub="They are still kept on this device." action={<Button onClick={() => void loadChecks()}>Try again</Button>} />
        : !list.length ? <Empty icon="list" title="No page checks yet" sub={no ?? "Do something on this page once, like signing up or searching. Mini can then do it again whenever you like, and say if it still works."}
            action={no ? undefined : <Button kind="primary" onClick={beginRecording}>Record a page check</Button>} />
        : (
          <ul class="pc-list">
            {list.map((c) => {
              const f = runs.value[c.id]?.facts[0], state = markOf(f);
              return (
                <li key={c.id} class="pc-item">
                  <button type="button" class="pc-open" onClick={() => { panel.value = { view: "check", id: c.id }; }}>
                    <Mark state={state} />
                    <b>{c.name}</b>
                    <span class="pc-sub">{f ? `${resultWord(f)} ${wgAgo(f.at).replace(/^Just/, "just")}` : "Not run yet"} · {startHost(c) || "no page"} · {stepsSaid(c)}</span>
                  </button>
                  <Button size="sm" kind="ghost" icon="play" label={`Run ${c.name}`} onClick={() => run(c.id)}>Run</Button>
                  <IconButton icon="more" label={`More for ${c.name}`} haspopup="menu" active={m?.id === c.id} onClick={(e) => setMenu({ ...anchorBelow(e.currentTarget as Element, 220), check: c })} />
                </li>
              );
            })}
          </ul>
        )}
      <input ref={file} class="pc-file" type="file" accept=".json,application/json" aria-label="Open a page check from a file" onChange={(e) => {
        const el = e.currentTarget, f = el.files?.[0];
        el.value = "";
        if (f) void openFile(f).then((why) => setFileError(why ?? ""), sorry);
      }} />
      {menu && (
        <Popup label={m ? `More for ${m.name}` : "More"} x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)}>
          {m ? <CheckItems check={m} put={put} onName={() => setNaming(m)} onEdit={() => { editing = m.id; panel.value = { view: "check", id: m.id }; }} />
            : <MenuItem icon="folder" onClick={put(() => file.current?.click())}>Open from a file…</MenuItem>}
        </Popup>
      )}
      {naming && <NameDialog check={naming} onClose={() => setNaming(null)} />}
    </Dock>
  );
}
/** Which check opens ready to edit: "Edit steps" from the list. */
let editing: string | null = null;

function CheckItems({ check: c, put, onName, onEdit, onTask }: { check: PageCheck; put(fn: () => void): () => void; onName(): void; onEdit(): void; onTask?: () => void }) {
  return <>
    <MenuItem icon="window" disabled={!!whyNot(activeTab.value)} onClick={put(() => run(c.id, { here: true }))}>Run in this tab</MenuItem>
    {onTask && <MenuItem icon="kanban" onClick={put(onTask)}>Add another task…</MenuItem>}
    <MenuSep />
    <MenuItem icon="edit" onClick={put(onName)}>Rename…</MenuItem>
    <MenuItem icon="list" onClick={put(onEdit)}>Edit steps</MenuItem>
    <MenuItem icon="copy" onClick={put(() => void duplicate(c))}>Duplicate</MenuItem>
    <MenuItem icon="download" onClick={put(() => saveFile(c))}>Save as a file</MenuItem>
    <MenuSep />
    <MenuItem icon="trash" danger onClick={put(() => void remove(c))}>Delete page check</MenuItem>
  </>;
}

function NameDialog({ check: c, onClose }: { check: PageCheck; onClose(): void }) {
  const [name, setName] = useState(c.name);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = box.current?.querySelector("input"); el?.focus(); el?.select(); }, []);
  const save = () => { if (name.trim()) void rename(c, name).then((ok) => { if (ok) onClose(); }); };
  return (
    <Dialog title="Rename page check" width={380} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!name.trim()} onClick={save}>Rename</Button></>}>
      <div ref={box}><Field label="Name" value={name} onInput={setName} onEnter={save} /></div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ one check

export function CheckPanel({ id }: { id: string }) {
  const c = checkById(id);
  const [edit, setEdit] = useState(() => { const on = editing === id; editing = null; return on; });
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [naming, setNaming] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  void checks.value;
  // Deleted in another view, or another workspace: back to the list.
  useEffect(() => { if (!c && loaded.peek() === "ready") toList(); }, [!c]);
  if (!c) return null;
  const r = runs.value[id], last = r?.last;
  const put = (fn: () => void) => () => { setMenu(null); fn(); };
  const start = (here = false) => { run(id, { values, here }); };
  const showRan = !!last && !edit;
  return (
    <Dock label={c.name} title={c.name} sub={`${startHost(c)}${startHost(c) ? " · " : ""}${stepsSaid(c)}`} onBack={toList} onClose={close}
      actions={edit ? <Button size="sm" kind="primary" onClick={() => setEdit(false)}>Done</Button> : <>
        {last && <Button size="sm" kind="ghost" icon="copy" onClick={() => void copyAndToast(reportText(c.name, last, whenSaid(last.at), { calls: callsOf(id, last)?.failed }), "Report copied", "Couldn't copy the report")}>Copy report</Button>}
        <Button size="sm" kind="primary" icon="play" onClick={() => start()}>Run</Button>
        <IconButton icon="more" label="More" haspopup="menu" active={!!menu} onClick={(e) => setMenu(anchorBelow(e.currentTarget as Element, 220))} />
      </>}>
      {!edit && <Offers id={id} steps={c.steps} />}
      <div class={showRan || (edit && c.blanks.length) ? "pc-two" : undefined}>
        <div>
          {!edit && c.blanks.length > 0 && (
            <Disclosure title="Values for the next run" sub={c.blanks.map((b) => blankSaid(b.name)).join(", ")} defaultOpen={c.blanks.some((b) => b.default === undefined)}>
              <div class="pc-values">{c.blanks.map((b) => <Field key={b.name} label={blankSaid(b.name)} value={values[b.name] ?? b.default ?? ""} onInput={(v) => setValues({ ...values, [b.name]: v })} />)}</div>
            </Disclosure>
          )}
          {showRan ? <RanSteps steps={last.steps} /> : <PlainSteps steps={c.steps} blanks={c.blanks} edits={edit ? {
            change: (steps, blanks) => { if (!steps.length) { mini.ui.toastError("A page check needs at least one step."); return; } const now = checkById(id); if (now) void change({ ...now, steps, blanks: blanksFor(steps, blanks) }); },
            removed: (line, undo) => { if (c.steps.length > 1) quietToast(line, { label: "Undo", run: undo }); },
          } : undefined} />}
          {edit && pageCallsOn.value && !c.steps.some(isCallsRule) && <div class="pc-add"><Button size="sm" kind="ghost" icon="plus" onClick={() => { const now = checkById(id); if (now) void change({ ...now, steps: [...now.steps, callsRule(now.steps)] }); }}>No call may fail</Button></div>}
        </div>
        {r && last && !edit && <Result id={id} runs={r} last={last} />}
        {edit && c.blanks.length > 0 && <BlankDefaults check={c} />}
      </div>
      {menu && <Popup label={`More for ${c.name}`} x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)}><CheckItems check={c} put={put} onName={() => setNaming(true)} onEdit={() => setEdit(true)} onTask={!edit && canAddAnother(id) ? () => void askTask(id) : undefined} /></Popup>}
      {naming && <NameDialog check={c} onClose={() => setNaming(false)} />}
      {taskAsk.value?.checkId === id && <TaskDialog key={taskAsk.value.last.at} a={taskAsk.value} />}
    </Dock>
  );
}

function BlankDefaults({ check: c }: { check: PageCheck }) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const used = blanksUsed(c.steps), usual = (n: string) => c.blanks.find((b) => b.name === n)?.default ?? "";
  // Kept when the person leaves a field; one that may not be kept stays in the field with the reason under it.
  const save = () => {
    const changed = used.filter((n) => draft[n] !== undefined && draft[n] !== usual(n) && !mustNotKeep(draft[n]));
    if (changed.length) void change({ ...c, blanks: blanksFor(c.steps, [...c.blanks.filter((b) => !changed.includes(b.name)), ...changed.map((name) => ({ name, default: draft[name] }))]) });
  };
  return (
    <fieldset class="pc-side pc-set" onFocusOut={save}>
      <legend class="pc-h">Usual values</legend>
      {used.map((n) => <Field key={n} label={blankSaid(n)} value={draft[n] ?? usual(n)} onInput={(v) => setDraft({ ...draft, [n]: v })} hint={`In a step it is written {{${blankName(n)}}}`}
        error={mustNotKeep(draft[n] ?? "") ? "That looks like a card number or a key. A page check never keeps one." : undefined} />)}
    </fieldset>
  );
}

/** Better ways to find an element from the last run, one at a time. Taking one changes the check; nothing changes by itself. */
function Offers({ id, steps }: { id: string; steps: readonly Step[] }) {
  const list = (offers.value[id] ?? []).filter((x) => steps.some((s) => s.id === x.stepId)), o = list[0];
  if (!o) return null;
  const at = steps.findIndex((s) => s.id === o.stepId) + 1;
  if (!at) return null;
  return (
    <Banner tone="info" icon="wand" title={`Step ${at}.`} onDismiss={() => putAway(id, o)} dismissLabel="Leave the step as it is"
      action={<Button size="sm" onClick={() => void takeRepair(id, o).then((ok) => { if (ok) quietToast(`Step ${at} updated.`); })}>Update the check</Button>}>
      {o.say}{list.length > 1 ? ` ${list.length - 1} more after this.` : ""}
    </Banner>
  );
}

/** What the page's calls came to in the run shown, while its Labs switch is on and the Browser has not closed since. */
const callsOf = (id: string, last: LastRun) => { const c = pageCallsOn.value ? runCalls.value[id] : undefined; return c && c.at === last.at && c.failed.length ? c : undefined; };
/** The failed calls of a run, with the way to them while its tab is open. */
function RunCallsNote({ id, last }: { id: string; last: LastRun }) {
  const c = callsOf(id, last), tabId = c?.tabId;
  if (!c) return null;
  const there = !!tabId && tabs.value.tabs.some((t) => t.id === tabId);
  return (
    <div class="pc-calls">
      {/* The rule "no call may fail" has said it already. */}
      {!last.said.includes(c.failed[0] ?? "\n") && <p class="pc-note">{duringSaid(c.failed)}</p>}
      {there && tabId && <Button size="sm" onClick={() => void activate(tabId).then(() => showCalls(() => { panel.value = { view: "check", id }; })).catch(sorry)}>See the calls</Button>}
    </div>
  );
}

function Result({ id, runs: r, last }: { id: string; runs: CheckRuns; last: LastRun }) {
  const [shot, setShot] = useState<Picture | null>(null);
  const [big, setBig] = useState(false);
  useEffect(() => { let live = true; setShot(null); if (last.hasPicture) void picture(id).then((p) => { if (live) setShot(p); }); return () => { live = false; }; }, [id, last.at, last.hasPicture]);
  const src = shot ? `data:${shot.mime};base64,${shot.data}` : "";
  const failed = last.steps.findIndex((s) => s.state === "failed") + 1, past = r.facts.filter((f) => !f.stopped);
  const c = checkById(id), narrower = c?.width && last.width && Math.abs(c.width - last.width) > 120 ? c.width : 0;
  return (
    <div class="pc-side" data-first="">
      <div class="pc-result" role="status">
        <Mark state={markOf(last)} size={18} />
        <p class="pc-said">{last.said}</p>
        {last.instead && <p class="pc-note">{last.instead}</p>}
        <p class="pc-note">{wgAgo(last.at)}</p>
      </div>
      <RunCallsNote id={id} last={last} />
      <TaskLine id={id} last={last} />
      {!last.ok && narrower > 0 && <p class="pc-note">The page was {narrower} px wide when this was recorded and {last.width} px in this run. Some pages show other controls at another width.</p>}
      {src && <button type="button" class="pc-shot" aria-label="Show the picture larger" onClick={() => setBig(true)}><img src={src} alt={`The page at step ${failed}, where the check failed`} /></button>}
      {last.errors.length > 0 && <div><h3 class="pc-h">Errors the page reported</h3><ul class="pc-errors">{last.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></div>}
      {last.errorsKnown && !last.errors.length && !last.ok && !last.stopped && <p class="pc-note">The page reported no errors.</p>}
      {past.length > 1 && <div class="pc-past">{[...past].reverse().map((f) => <span key={f.at} class="pc-mark" data-state={markOf(f)} title={`${resultWord(f)}, ${new Date(f.at).toLocaleString()}`} aria-hidden="true"><Icon name={f.ok ? "check" : "x"} size={11} /></span>)}<span class="num">Passed {past.filter((f) => f.ok).length} of the last {past.length} runs</span></div>}
      {big && <Dialog title={`Step ${failed}`} sub={last.said} width={960} onClose={() => setBig(false)}><img class="pc-big" src={src} alt={`The page at step ${failed}, where the check failed`} /></Dialog>}
    </div>
  );
}

// ------------------------------------------------------------------ a run as it goes

const SECRET_ASK: Record<SecretKind, string> = { password: "Type your password", card: "Type your card details", code: "Type the code you were sent", secret: "Fill in this private field" };

export function RunPanel({ run: r }: { run: RunView }) {
  const at = r.steps.findIndex((s) => s.state === "running"), a = asking.value;
  const begun = r.steps.some((s) => s.state === "passed" || s.state === "failed");
  const now = at >= 0 ? `Step ${at + 1} of ${r.steps.length}` : begun ? "Finishing" : "Opening the page";
  const body = useRef<HTMLDivElement>(null);
  // The step under way stays in sight as the list goes on.
  useEffect(() => { body.current?.querySelector('[data-state="running"]')?.scrollIntoView?.({ block: "nearest" }); }, [at]);
  return (
    <Dock label={`Running ${r.name}`} title={r.name} sub={`${now}${r.queue ? ` · ${r.queue} more after this` : ""}`} actions={<Button size="sm" kind="primary" icon="stop" onClick={stopRun}>Stop</Button>}>
      {a && <AskBanner a={a} tabId={r.tabId} />}
      <div ref={body} role="status" aria-label={now}><RanSteps steps={r.steps} /></div>
    </Dock>
  );
}

function AskBanner({ a, tabId }: { a: Asking; tabId?: string }) {
  const [login, setLogin] = useState<{ x: number; y: number } | null>(null);
  const tab = tabs.value.tabs.find((t) => t.id === tabId), page = tabId ? pages.value[tabId] : undefined;
  const ask = a.ask;
  if (ask.why === "question") return <Banner tone="warn" title="The page asks something.">Answer it to go on. {ask.says ? `It says “${ask.says}”.` : ""}</Banner>;
  if (ask.why === "took") return <Banner tone="info" icon="hand" title="Paused." action={<Button size="sm" onClick={() => a.answer("go")}>Go on</Button>}>You used the page, so the run waits for you.</Banner>;
  const vault = ask.what === "password" && canOfferLogin(tab, { wvId: page?.wvId, loading: page?.loading, failed: page?.failed, offscreen: page?.adapter === "offscreen" });
  return <>
    <Banner tone="info" icon="key" title="Your turn." action={<>
      {vault && <Button size="sm" kind="ghost" onClick={(e) => setLogin(anchorBelow(e.currentTarget as Element, 300))}>Use saved login</Button>}
      <Button size="sm" onClick={() => a.answer("go")}>Go on</Button>
    </>}>{SECRET_ASK[ask.what]} on the page{ask.field ? `, in ${ask.field}` : ""}, then go on. Mini doesn't read or keep it.</Banner>
    {login && tab && <LoginOfferPanel offer={{ tabId: tab.id, url: tab.url, host: hostOf(tab.url), field: "password" }} x={login.x} y={login.y} onClose={() => setLogin(null)} />}
  </>;
}
