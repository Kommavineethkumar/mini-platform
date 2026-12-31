import { Badge, Button, Field, Icon, Pill } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Recipe, type RunRecord, type StepResult, AGENT_APP, KNOWN_EVENTS, appInfo, eventChoice, eventGroups, formatWhen, deviceTzOffset, looksLikeEvent, runFailed, stepName } from "../core";
import { maskSecrets } from "../readable";
import { fixStep, plainWhy } from "../whyFailed";
import { howItWent, ownWords } from "../whyStopped";
import { FIX_ICON, OwnWords, doFix } from "./FixIt";
import { type ActionInfo, type RoutineRow, api, explain } from "./api";
import { isQuestion } from "../question";
import { isRetired, knownEvent } from "../events";
import { AppMark } from "./AppMark";
import { resultLine, stepsToSay } from "../resultWords";
import { extrasLine } from "../stepEach";
import { focusFell, useRowKeys } from "./focus";
import type { Discuss } from "./sharedItem";
import { namesOf } from "../runDid";
import { RunDid } from "./RunDid";

/** What the existing action lookup established for display, not whether an app is installed or allowed to run. */
export type CatalogueStatus = "pending" | "checked" | "unavailable";

/** Everything the views show, loaded together and refreshed on demand, on focus and when a routine fires. */
export function useData() {
  const [recipes, setRecipes] = useState<Recipe[] | null>(null);
  const [actions, setActions] = useState<ActionInfo[]>([]);
  const [catalogue, setCatalogue] = useState<CatalogueStatus>("pending");
  const catalogueContext = useRef(0);
  const [routines, setRoutines] = useState<RoutineRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [routineError, setRoutineError] = useState<string | null>(null);
  const inflightRef = useRef<Promise<void> | null>(null);
  const refreshVersion = useRef(0);
  const lastWakeRef = useRef(0);
  /** An event asked for a refresh that has not run yet (the frame was parked, or a refresh was running). */
  const owedRef = useRef(false);

  const refresh = useCallback(async () => {
    const version = ++refreshVersion.current;
    const scope = catalogueContext.current;
    setCatalogue("pending");
    const p = (async () => {
      let checked = false;
      const [r, a, ro] = await Promise.allSettled([api.list(), api.actions({ onCatalogueChecked: (valid) => { checked = valid; } }), api.routines()]);
      if (version !== refreshVersion.current) return;
      if (r.status === "fulfilled") { setRecipes(r.value); setError(null); } else { setRecipes((c) => c ?? []); setError(explain(r.reason)); }
      if (a.status === "fulfilled") setActions(a.value);
      if (scope === catalogueContext.current) setCatalogue(a.status === "fulfilled" && checked ? "checked" : "unavailable");
      if (ro.status === "fulfilled") { setRoutines(ro.value); setRoutineError(null); } else { setRoutines((c) => c ?? []); setRoutineError(explain(ro.reason)); }
    })();
    inflightRef.current = p;
    try { await p; } finally { if (inflightRef.current === p) inflightRef.current = null; }
  }, []);

  useEffect(() => {
    void refresh();
    // Run an owed refresh once the frame is on screen and no refresh is running (then right after it ends).
    let live = true;
    const payOwed = () => {
      if (!live || !owedRef.current || !mini.visible) return;
      const running = inflightRef.current;
      if (running) { void running.then(payOwed); return; }
      owedRef.current = false;
      void refresh();
    };
    const owe = () => { owedRef.current = true; payOwed(); };
    const refreshOnWake = () => {
      const now = Date.now();
      if (inflightRef.current || now - lastWakeRef.current < 300) { payOwed(); return; }
      lastWakeRef.current = now;
      owedRef.current = false;
      void refresh();
    };
    const offVis = mini.on("visibility", (v) => { if (v) refreshOnWake(); });
    const offActive = mini.onActive((a) => { if (a) payOwed(); });
    const offCtx = mini.on("context", () => { catalogueContext.current++; setCatalogue("pending"); owe(); });
    let offFired = () => {};
    try { offFired = mini.on("schedule.fired" as never, owe); } catch { /* events socket unavailable */ }
    window.addEventListener("focus", refreshOnWake);
    // No polling (every list call is an action, logged in Activity): the host's `schedule.fired` event, focus and
    // visibility refresh it. A parked frame keeps those events as one owed refresh; a burst during a refresh adds one.
    return () => { live = false; refreshVersion.current++; offVis(); offActive(); offCtx(); offFired(); window.removeEventListener("focus", refreshOnWake); };
  }, [refresh]);

  const installed = useMemo(() => new Set(actions.map((a) => a.appId)), [actions]);
  return { recipes, actions, routines, error, routineError, refresh, installed, catalogue };
}

const DAY_BTNS: [number, string, string][] = [[1, "M", "Monday"], [2, "T", "Tuesday"], [3, "W", "Wednesday"], [4, "T", "Thursday"], [5, "F", "Friday"], [6, "S", "Saturday"], [0, "S", "Sunday"]];

/** The days a routine runs on (0 is Sunday): one toggle per day, Monday first. */
export function DayPicker({ days, onChange }: { days: number[]; onChange: (days: number[]) => void }) {
  return (
    <div class="rc-days" role="group" aria-label="Days">
      {DAY_BTNS.map(([d, s, name]) => (
        <button key={d} type="button" class="rc-day" aria-pressed={days.includes(d)} aria-label={name} onClick={() => onChange(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])}>{s}</button>
      ))}
    </div>
  );
}

/** Events a routine can wait for (core.ts). Re-exported for callers that read them from here. */
export { KNOWN_EVENTS };
/** With more events than this the list has a search. */
const EVENTS_SEARCH = 8;

/**
 * What a routine waits for (flow AGT-67), with Choose or Change. That opens the events Mini's apps send, grouped by app, with
 * a search once there are many; "Another event…" (or "Use" on a searched name that is not listed) keeps any other event name
 * typed in by hand. `main`: the routine runs only for this, so the list is open until one is picked.
 */
export function EventTrigger({ value, onChange, events = KNOWN_EVENTS, main = false, made }: { value: string; onChange: (v: string) => void; events?: readonly string[]; main?: boolean; /** The apps the person made (RecordWhen.tsx): how many rows, what is picked in words, whether a search finds one, and the rows. */ made?: { count: number; now?: string; finds: (q: string) => boolean; rows: (q: string, done: () => void) => ComponentChildren } }) {
  const [open, setOpen] = useState(main && !value);
  const [q, setQ] = useState("");
  const [other, setOther] = useState(value !== "" && !events.includes(value) && !isRetired(value) && !made?.now);
  const groups = useMemo(() => eventGroups(events, q), [events, q]);
  const now = value ? eventChoice(value) : null;
  const known = knownEvent(value);
  const typed = q.trim();
  // The picker closes with the choice pressed in it: focus goes to the event's name to type it, else back to the button above.
  const box = useRef<HTMLFieldSetElement>(null);
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    const closed = wasOpen.current && !open;
    wasOpen.current = open;
    if (closed && focusFell()) box.current?.querySelector<HTMLElement>(other ? "input" : "button")?.focus();
  }, [open]);
  const pick = (v: string) => { onChange(v); setOther(false); setOpen(false); setQ(""); };
  return (
    <fieldset ref={box} class="rc-evt">
      <legend class="lbl">{main ? "Runs when" : "Also when something happens (optional)"}</legend>
      {(!main || value || other || !open) && (
        <div class="rc-evt-now">
          <span class="rc-evt-what" title={made?.now ? undefined : now?.event}>{made?.now ? made.now : now ? <>{now.app} · {now.label}</> : main ? "Nothing picked yet" : "No event"}</span>
          <Button size="sm" expanded={open} onClick={() => setOpen(!open)}>{open ? "Close" : value ? "Change" : "Choose an event"}</Button>
        </div>
      )}
      {!open && value && isRetired(value) && <div class="rc-err">No app tells Mini about this now, so it never starts the routine. Choose something else to wait for.</div>}
      {!open && known?.needs && <div class="rc-sub">{known.needs}</div>}
      {open && (
        <EventPick>
          {events.length + (made?.count ?? 0) > EVENTS_SEARCH && <Field ariaLabel="Search events" value={q} onInput={setQ} placeholder="Search events" icon="search" />}
          <span class="sr-only" role="status">{typed && groups.length === 0 && !made?.finds(q) ? `No listed event matches “${typed}”.` : ""}</span>
          {made?.rows(q, () => { setOther(false); setOpen(false); setQ(""); })}
          {groups.map((g) => (
            // biome-ignore lint/a11y/useSemanticElements: WebKit counts a fieldset's legend twice in a column and leaves a gap
            <div key={g.appId} role="group" aria-label={g.app} class="rc-evt-app">
              <div class="rc-evt-cap" aria-hidden="true">{g.app}</div>
              {g.items.map((e) => (
                <button key={e.event} type="button" class="rc-evt-opt" aria-pressed={value === e.event} title={e.event} onClick={() => pick(e.event)}>
                  <span>{e.label}</span>{value === e.event && <Icon name="check" size={14} />}
                </button>
              ))}
            </div>
          ))}
          {groups.length === 0 && !made?.finds(q) && <div class="rc-sub">{typed ? `No listed event matches “${typed}”.` : "None of the apps installed here can start a routine."}</div>}
          {typed && looksLikeEvent(typed) && !events.includes(typed) && <Button size="sm" onClick={() => { onChange(typed); setOther(true); setOpen(false); setQ(""); }}>Use “{typed}”</Button>}
          <div class="rc-evt-foot">
            {value && !main && <Button size="sm" kind="ghost" onClick={() => pick("")}>No event</Button>}
            <Button size="sm" kind="ghost" onClick={() => { if (events.includes(value)) onChange(""); setOther(true); setOpen(false); setQ(""); }}>Another event…</Button>
          </div>
        </EventPick>
      )}
      {other && !open && <Field label="Event name" value={value} onInput={onChange} mono placeholder="app.thing.happened" />}
    </fieldset>
  );
}

/** The open list of events: its rows are one Tab stop, whatever app they are under. */
function EventPick({ children }: { children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  const keys = useRowKeys(box, ".rc-evt-opt");
  return <div ref={box} class="rc-evt-pick" {...keys}>{children}</div>;
}

export function AppTiles({ recipe, installed, catalogue = "pending", size = 24, agent = true, max = Infinity }: {
  recipe: Recipe; installed?: Set<string>; catalogue?: CatalogueStatus; size?: number; /** False where words say that it uses the Agent. */ agent?: boolean; /** At most this many places; the last then says how many more. */ max?: number;
}) {
  const tileTitle = (name: string, app: string) => catalogue === "unavailable" ? `${name} — Couldn’t check the action list` :
    catalogue === "pending" ? `${name} — Checking the action list…` : !installed?.has(app) ? `${name} — No actions listed here` : name;
  const apps = recipe.apps.filter((a) => a !== AGENT_APP);
  const few = apps.length > max ? max - 1 : apps.length;
  return (
    <span class="rc-tiles">
      {apps.slice(0, few).map((a) => {
        const info = appInfo(a);
        const missing = installed && installed.size > 0 && !installed.has(a);
        return <span key={a} class={`rc-tile${missing ? " missing" : ""}`} style={{ width: size, height: size }} title={tileTitle(info.name, a)}><AppMark app={a} size={14} /></span>;
      })}
      {apps.length > few && <span class="rc-tile-n" title={apps.slice(few).map((a) => appInfo(a).name).join(", ")}>+{apps.length - few}</span>}
      {agent && recipe.prompt.trim() && <span class="rc-tile agent" style={{ width: size, height: size }} title={tileTitle("Uses Mini's agent", AGENT_APP)}><Icon name="agent" size={14} /></span>}
    </span>
  );
}

export function StepsPreview({ recipe }: { recipe: Recipe }) {
  return (
    <ol class="rc-steps">
      {recipe.steps.map((s, i) => (
        <li key={i}><span class="n">{i + 1}</span><span><span title={s.action}>{stepName(s)}</span>{s.each || s.when ? <span class="rc-sub"> · {extrasLine(s, recipe.inputs, i)}</span> : null}{s.ask ? <> · <b>asks you first</b></> : isQuestion(s) ? <span class="rc-sub"> · waits for your answer</span> : null}</span></li>
      ))}
      {recipe.prompt.trim() && (
        <li><span class="n agent"><Icon name="agent" size={12} /></span><span>Mini's agent does the rest{recipe.actions.length ? <>, using only <span title={recipe.actions.join(", ")}>{recipe.actions.length} {recipe.actions.length === 1 ? "action" : "actions"}</span></> : null}</span></li>
      )}
    </ol>
  );
}

const STATUS: Record<string, { kind: "ok" | "agent" | "warn" | "danger" | "neutral"; label: string }> = {
  ok: { kind: "ok", label: "Done" },
  handoff: { kind: "agent", label: "With the agent" },
  partial: { kind: "warn", label: "Partly done" },
  error: { kind: "danger", label: "Failed" },
  denied: { kind: "danger", label: "Blocked" },
  pending: { kind: "warn", label: "Waiting for you" },
  skipped: { kind: "neutral", label: "Skipped" },
  waiting: { kind: "warn", label: "Waiting for you" },
};
export const StatusPill = ({ status }: { status?: string | null }) => {
  const s = STATUS[status ?? ""] ?? { kind: "neutral" as const, label: status ?? "Not run yet" };
  return <Pill kind={s.kind} dot>{s.label}</Pill>;
};

function stepLine(s: StepResult) {
  const icon = s.status === "ok" ? "check" : s.status === "skipped" ? "minus" : "warn";
  return (
    <div style={{ display: "flex", gap: "var(--sp-15)", alignItems: "baseline" }}>
      <Icon name={icon} size={12} color={s.status === "ok" ? "var(--ok-ink)" : s.status === "skipped" ? "var(--muted)" : "var(--danger-ink)"} />
      <span style={{ flex: 1, minWidth: 0 }}>{stepName(s)}{s.error ? <span class="rc-sub"> · {plainWhy(maskSecrets(s.error))}</span> : null}{s.note ? <span class="rc-sub"> · {s.note}</span> : null}</span>
      {!isQuestion(s) && s.status !== "skipped" && <span class="rc-mono">{s.ms} ms</span>}
    </div>
  );
}

/** A step without what its app said, which is among the details. */
const withoutWords = ({ error: _said, ...s }: StepResult): StepResult => s;

/** After a run whose step did only the first part of a long list. Focus lands on the run's result, so it is reached next. */
export const RunNext = ({ n, disabled, onRun }: { n: number; disabled: boolean; onRun: () => void }) => (
  <div class="rdid-undo"><Button size="sm" icon="play" disabled={disabled} onClick={onRun}>{n === 1 ? "Run the last one" : `Run the next ${n}`}</Button><span class="rc-sub rdid-plan">Runs the recipe again for the ones it did not come to.</span></div>
);

/** `actions`: the host's list, for "What this run did" under the result; without it every step is a line. */
export function RunResult({ run, actions = [], onUndone, share, next, after, fix, noModel = false }: { /** The Agent has no model, so what it was handed is not being done. */ noModel?: boolean; /** Where the step that puts it right is offered: the recipe and its answers as they are now, and how to go to one. */ fix?: { recipe: Recipe; inputs: Readonly<Record<string, string>>; installed: ReadonlySet<string>; edit: (input: string, was: string) => void }; /** RunDid.tsx */ after?: (run: RunRecord) => ComponentChildren; /** Go on with the rest of a list (`RunNext`). */ next?: ComponentChildren; run: RunRecord; actions?: readonly ActionInfo[]; onUndone?: () => unknown; /** The button that shares what it made (Results.tsx). */ share?: ComponentChildren }) {
  const did = actions.length > 0;
  // Why it stopped is the line itself, and the step's own words are under it. Running it again is the sheet's own button.
  const why = run.fail, stopped = why?.step ? run.steps[why.step - 1] : undefined;
  const step = why && fix ? fixStep({ reason: "", fail: why }, fix.recipe, fix) : null;
  const tone = run.status === "handoff" && noModel ? "" : run.status === "ok" || run.status === "handoff" ? "good" : run.status === "skipped" || run.status === "waiting" || (run.stopped && !runFailed(run)) ? "" : "bad";
  return (<>
    <div class={`rc-result ${tone}`} role="status">
      <div class="rc-result-h">
        <StatusPill status={howItWent(run)} />
        <span class="sum">{did ? resultLine(run) : run.summary}</span>
        <span class="rc-sub">{formatWhen(run.at, deviceTzOffset(), Date.now())}</span>
      </div>
      {(did ? stepsToSay(run) : run.steps).map((s, i) => (did && s.status === "ok" && !isQuestion(s) ? null : <div key={i}>{stepLine(s === stopped ? withoutWords(s) : s)}</div>))}
      {why && fix && step && step.kind !== "none" && step.kind !== "deleted" && <div class="rs-acts"><Button size="sm" icon={FIX_ICON[step.kind]} onClick={() => doFix(step, { edit: (input) => { if (input) fix.edit(input, why.value ?? ""); } })}>{step.label}</Button></div>}
      {why && <OwnWords words={ownWords(run)} action={stopped?.action} />}
      {next}
      {run.started?.length ? <div class="rc-sub">Started {namesOf(run.started.map((t) => `“${t.label}”`))}, which {run.started.length === 1 ? "runs" : "run"} after this.</div> : null}
      {run.text && <div style={{ whiteSpace: "pre-wrap" }}>{run.text}</div>}
      {(run.text?.trim() || share) && <div class="rs-acts">{run.text?.trim() && <Button size="sm" icon="copy" onClick={() => copyText(run.text ?? "", "Answer copied")}>Copy answer</Button>}{share}</div>}
      {run.status === "handoff" && run.prompt && (
        <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
          <span class="rc-sub" style={{ flex: 1 }}>{noModel ? "The Agent has no model yet, so its part is not done. Connect a model above, then run this again." : "The prompt went to the Agent panel. If it did not open, copy the prompt into the Agent."}</span>
          <Button size="sm" icon="copy" onClick={() => copyText(run.prompt!)}>Copy prompt</Button>
        </div>
      )}
    </div>
    {did && <RunDid run={run} actions={actions} onUndone={onUndone} after={after} />}
  </>);
}

/** A recipe's steps as a numbered plain-text list, for "Copy steps": one line each, the agent's part last. */
export function stepsText(recipe: Recipe): string {
  const lines = recipe.steps.map((s, i) => `${i + 1}. ${stepName(s)}${s.each || s.when ? `, ${extrasLine(s, recipe.inputs, i).toLowerCase()}` : ""}${s.ask ? " (asks you first)" : isQuestion(s) ? " (waits for your answer)" : ""}`);
  if (recipe.prompt.trim()) lines.push(`${lines.length + 1}. Mini's agent does the rest`);
  return lines.length ? `${recipe.title}\n${lines.join("\n")}` : "";
}

/** Mini's discussion of the shared recipe or result on screen, where there is one to have (sharedItem.ts). */
export const DiscussButton = ({ discuss }: { discuss?: Discuss }) => (discuss
  ? <Button icon="chat" label={discuss.count ? `Discuss, ${discuss.count} ${discuss.count === 1 ? "message" : "messages"}` : undefined} onClick={discuss.open}>Discuss{discuss.count > 0 && <Badge>{discuss.count}</Badge>}</Button> : null);

export function copyText(text: string, copied = "Prompt copied") {
  const done = () => mini.ui.toast(copied);
  if (navigator.clipboard?.writeText) { navigator.clipboard.writeText(text).then(done, () => mini.ui.toastError("Could not copy")); return; }
  const ta = document.createElement("textarea");
  ta.value = text; document.body.append(ta); ta.select();
  const ok = document.execCommand("copy"); ta.remove();
  ok ? mini.ui.toast(copied) : mini.ui.toastError("Could not copy");
}
