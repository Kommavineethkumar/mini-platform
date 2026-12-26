// A button of the person's (state/buttons.ts) pressed in the launcher: it asks for what it needs, shows each step as it goes, and
// says how it went with the way back. Recipes does the work; this only draws it. Closed meanwhile, the run goes on and a notice
// says how it ended.
import { AppIcon, Button, Icon, Pill, Spinner } from "@mini/kit";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { api } from "../../api/client";
import { type ButtonInput, type ButtonRow, type ButtonRun, type StepState, buttonRuns, forgetRun, openRun, reviewWaiting, startButton, stopButton, undoButton, waitingOn, watchRun } from "../../state/buttons";
import { protection, showsLock } from "../../state/lock";
import { coerceInput, type Field, type FormValues } from "../../state/schema";
import { navigate, openView } from "../../state/store";
import { FieldInput } from "../PaneField";
import { composing, keyIs } from "./keys";
import { Crumb, Foot, type Place, type PlaceHost } from "./Place";
import "./button.css";

const today = (): string => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
type Option = { value: string; label: string };
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** What an input that is one of the person's own things is chosen from. */
const THINGS: Readonly<Record<string, { action: string; input: () => Record<string, unknown>; read: (o: Record<string, unknown>) => Option[] }>> = {
  note: { action: "notes.list.v1", input: () => ({ limit: 50 }), read: (o) => options(o.notes, "Untitled note") },
  task: { action: "teamboard.tasks.list.v1", input: () => ({ limit: 200 }), read: (o) => options(o.tasks, "Untitled task") },
  event: {
    action: "schedule.events.list.v1", input: () => ({ from: today(), limit: 100 }),
    read: (o) => (Array.isArray(o.events) ? o.events : []).map(rec).flatMap((e) => (typeof e.id === "string" ? [{ value: `${e.private === true ? "me:" : ""}${e.id}${e.repeats ? `@${String(e.day ?? "")}` : ""}`, label: [String(e.title ?? "An event"), String(e.day ?? "")].filter(Boolean).join(" · ") }] : [])),
  },
};
const options = (v: unknown, untitled: string): Option[] => (Array.isArray(v) ? v : []).map(rec).flatMap((n) => (typeof n.id === "string" && n.id ? [{ value: n.id, label: (typeof n.title === "string" && n.title.trim()) || untitled }] : []));

export function fieldFor(i: ButtonInput, things: Readonly<Record<string, Option[] | null>>): Field {
  const base = { key: i.name, label: i.label, required: i.required === true };
  if (i.type === "choice") return { ...base, type: "enum", options: (i.options ?? []).map((o) => ({ value: o, label: o })) };
  if (i.type === "day") return { ...base, type: "string", format: "mini-day" };
  const list = things[i.type];
  if (THINGS[i.type] && list) return { ...base, type: "enum", options: list };
  return { ...base, type: "string", ...(i.multiline ? { multiline: true } : {}), ...(i.type === "folder" ? { description: "The folder’s path in this workspace" } : i.type === "path" ? { description: "The file’s path in this workspace" } : i.placeholder ? { description: `For example: ${i.placeholder}` } : {}) };
}

/** Each step's mark while it goes: those before the one it is at are done, as Recipes goes through them in order. */
export function marksOf(run: ButtonRun | undefined, count: number): (StepState | "going" | null)[] {
  return Array.from({ length: count }, (_, i) => {
    if (!run) return null;
    if (run.end) return run.end.steps[i]?.state ?? (run.end.steps.length ? "skipped" : null);
    if (run.at === null) return null;
    return i < run.at ? "ok" : i === run.at ? "going" : null;
  });
}
const MARK: Record<StepState, [string, string]> = { ok: ["check", "Done"], error: ["warn", "Did not work"], denied: ["x", "Not allowed"], skipped: ["minus", "Left out"], waiting: ["help", "Waits for you"] };

export function ButtonPlace({ place, top, host, pop }: { place: Extract<Place, { kind: "button" }>; top: boolean; host: PlaceHost; pop: () => void }) {
  const b: ButtonRow = place.button, needs = b.needs ?? [];
  // Its last run, unless that had ended before this was opened: then a press is a new one.
  const [fresh] = useState(() => { if (buttonRuns.peek()[b.id]?.end) forgetRun(b.id); return true; });
  const run = fresh ? buttonRuns.value[b.id] : undefined;
  const [things, setThings] = useState<Record<string, Option[] | null>>({});
  const [values, setValues] = useState<FormValues>(() => Object.fromEntries(b.inputs.map((i, n) => [i.name, (n === 0 && place.rest) || i.default || (i.type === "day" && i.required ? today() : "")])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [given, setGiven] = useState<Record<string, string> | null>(() => (b.inputs.length ? null : {}));
  const box = useRef<HTMLDivElement>(null);
  const why = useId();
  const asks = b.steps.flatMap((s, i) => (s.asks === "first" ? [i] : [])), blocked = needs.length > 0;
  const fields = b.inputs.map((i) => fieldFor(i, things));
  const stage = blocked ? "needs" : run ? (run.end ? "end" : "going") : given === null ? "form" : asks.length ? "first" : "start";

  const go = (inputs: Record<string, string>, confirmed: number[]) => startButton(b, inputs, confirmed);
  useEffect(() => (run && !showsLock(protection.peek()) ? watchRun(b.id) : undefined), [!!run]);
  useEffect(() => { if (stage === "start") go(given ?? {}, []); }, [stage]);
  useEffect(() => {
    let live = true;
    for (const type of new Set(b.inputs.map((i) => i.type))) {
      const t = THINGS[type];
      if (t) api.invoke({ action: t.action, input: t.input() }).then((r) => { if (live) setThings((now) => ({ ...now, [type]: r.status === "ok" ? t.read(rec(r.output)) : null })); }, () => { if (live) setThings((now) => ({ ...now, [type]: null })); });
    }
    return () => { live = false; };
  }, []);
  // A step that needs the person's OK: the way to it takes the keyboard when it comes.
  const asked = stage === "going" && !!waitingOn();
  // The keyboard goes to what comes next: the first empty field, the question, then what can be done at the end.
  useLayoutEffect(() => {
    if (!top) return;
    const empty = fields.find((f) => !values[f.key]) ?? fields[0];
    const el = stage === "form" && empty ? box.current?.querySelector<HTMLElement>(`[data-field="${empty.key}"] :is(input,select,textarea)`) : box.current?.querySelector<HTMLElement>(".bp-main") ?? box.current;
    el?.focus({ preventScroll: true });
  }, [top, stage, run?.undo, asked]);
  // What it asks for and what it did are not drawn while Mini is locked.
  if (showsLock(protection.value)) return null;

  const submit = () => {
    const { input, errors: bad } = coerceInput(fields, values);
    setErrors(bad);
    const first = fields.find((f) => bad[f.key]);
    if (first) { box.current?.querySelector<HTMLElement>(`[data-field="${first.key}"] :is(input,select,textarea)`)?.focus(); return; }
    setGiven(Object.fromEntries(Object.entries(input).map(([k, v]) => [k, String(v)])));
  };
  const set = (k: string, v: string | boolean) => { setValues((p) => ({ ...p, [k]: v })); if (errors[k]) setErrors(({ [k]: _, ...rest }) => rest); };
  const end = run?.end, waits = stage === "going" ? waitingOn() : undefined, marks = marksOf(run, b.steps.length);
  const again = () => { forgetRun(b.id); setGiven(b.inputs.length ? null : {}); };
  const seeRun = () => { host.close(); openRun(b.id); };
  const now = run?.at ?? 0;
  const line = stage === "needs" ? `This button needs ${needs.join(" and ")}, which ${needs.length === 1 ? "is" : "are"} not in Mini yet.`
    : stage === "form" ? b.description ?? (b.inputs.length === 1 ? "One thing first." : "A few things first.")
      : stage === "first" ? `${asks.length === 1 ? "One step asks" : `${asks.length} steps ask`} before ${asks.length === 1 ? "it runs" : "they run"}. Nothing has been done yet.`
        : waits ? "A step waits for your OK." : run?.stopping ? "Stopping after this step…"
          : end ? (run.undoSaid ?? end.said) : `Step ${Math.min(now + 1, b.steps.length)} of ${b.steps.length}`;
  const tone = run?.undo === "done" ? "undone" : end ? (end.status === "ok" ? "ok" : end.status === "handoff" || end.status === "waiting" ? "wait" : "bad") : stage === "needs" ? "wait" : "";
  const main = stage === "form" ? { label: "Run", key: fields.length > 1 || fields[0]?.multiline ? "Mod+Enter" : "Enter", run: submit } : undefined;
  return (
    <div ref={box} class="bp mini-tone" data-tone={b.tone} role="group" aria-label={b.title} tabIndex={-1} onKeyDown={(e) => {
      if (stage === "form" && !composing(e) && keyIs("Mod+Enter", e)) { e.preventDefault(); submit(); }
      if (stage === "going" && !composing(e) && keyIs("Mod+.", e)) { e.preventDefault(); stopButton(b.id); }
    }}>
      <div class="pal-head"><Crumb place={{ ...place, icon: "zap" }} title="Your buttons" pop={pop} /><span class="bp-gap" />{stage === "going" && !waits && <Button size="sm" icon="stop" disabled={run?.stopping} onClick={() => stopButton(b.id)}>Stop</Button>}</div>
      <div class="lp-body lp-pad bp-body">
        <div class="bp-top" data-end={tone || undefined}>
          <span class="bp-mark" aria-hidden="true">
            <Icon name={run?.undo === "done" ? "undo" : tone === "ok" ? "check" : tone === "bad" ? "warn" : b.icon} size={22} />
            {stage === "going" && <svg class="bp-ring" viewBox="0 0 56 56"><circle cx="28" cy="28" r="26" pathLength={100} /><circle class="on" cx="28" cy="28" r="26" pathLength={100} stroke-dasharray={`${Math.max(4, Math.round((now / Math.max(1, b.steps.length)) * 100))} 100`} /></svg>}
          </span>
          <span class="bp-said"><b>{b.title}</b><span id={why} role={tone === "bad" ? "alert" : "status"} aria-live="polite">{line}</span></span>
        </div>
        {stage === "form" && <div class="bp-form">
          {fields.map((f) => <div key={f.key} data-field={f.key}><FieldInput f={f} value={values[f.key] ?? ""} error={errors[f.key]} idPrefix="bp_" onChange={(v) => set(f.key, v)} onEnter={submit} /></div>)}
        </div>}
        <ol class="bp-steps" aria-label="Steps" data-undone={run?.undo === "done" ? "" : undefined}>
          {b.steps.map((s, i) => {
            const m = marks[i], end = run?.end?.steps[i], said = m && m !== "going" ? MARK[m][1] : m === "going" ? (waits ? "Waits for your OK" : "Now") : stage === "first" && s.asks === "first" ? "Asks first" : null;
            return (
              <li key={i} data-state={m ?? undefined} aria-current={m === "going" ? "step" : undefined}>
                <span class="bp-dot" aria-hidden="true">{m === "going" ? (waits ? <Icon name="hand" size={12} /> : <Spinner size={12} color="var(--home-tone)" />) : m ? <Icon name={MARK[m][0]} size={12} /> : i + 1}</span>
                {s.app ? <AppIcon src={api.iconUrl(s.app)} size={18} fallback="box" /> : <Icon name="zap" size={16} />}
                <span class="bp-step"><span>{s.label}</span>{end?.why && m !== "ok" && <small>{end.why}</small>}</span>
                {said && (m && m !== "going" ? <span class={m === "ok" ? "sr-only" : "bp-word"}>{said}</span> : <Pill kind={waits || !m ? "warn" : "neutral"}>{said}</Pill>)}
              </li>
            );
          })}
          {b.agent && <li data-state={end?.status === "handoff" ? "waiting" : undefined}><span class="bp-dot" aria-hidden="true">{b.steps.length + 1}</span><Icon name="agent" size={16} /><span class="bp-step"><span>The Agent goes on from there</span></span></li>}
        </ol>
        <div class="bp-do">
          {stage === "needs" && <><Button class="bp-main" kind="primary" size="sm" icon="download" onClick={() => { host.close(); if (b.get) navigate(`library/show/${b.get}`); else openView({ appId: "core", viewId: "library" }); }}>Get {needs[0]}</Button><Button size="sm" onClick={pop}>Back</Button></>}
          {stage === "form" && <><Button kind="primary" size="sm" icon="play" onClick={submit}>Run</Button><Button size="sm" onClick={pop}>Back</Button></>}
          {stage === "first" && <><Button class="bp-main" kind="primary" size="sm" onClick={() => go(given ?? {}, asks)}>{asks.length === b.steps.length ? "Yes, run it" : "Yes, run it all"}</Button>{asks.length < b.steps.length && <Button size="sm" onClick={() => go(given ?? {}, [])}>Leave {asks.length === 1 ? "it" : "them"} out</Button>}<Button size="sm" onClick={pop}>Back</Button></>}
          {waits && <><Button class="bp-main" kind="primary" size="sm" icon="shield" onClick={() => { host.close(); reviewWaiting(); }}>Look and answer</Button><Button size="sm" onClick={() => stopButton(b.id)}>Stop</Button></>}
          {end && <>
            {end.handoff ? <Button class="bp-main" kind="primary" size="sm" icon="agent" onClick={seeRun}>Go on with the Agent</Button>
              : end.status === "waiting" && end.runId ? <Button class="bp-main" kind="primary" size="sm" onClick={seeRun}>Answer it</Button>
                : <Button class="bp-main" kind="primary" size="sm" onClick={host.close}>Done</Button>}
            {end.undo && run?.undo !== "done" && <Button size="sm" icon="undo" disabled={run?.undo === "going"} onClick={() => void undoButton(b.id)}>Undo</Button>}
            {(end.status === "error" || end.status === "partial") && <Button size="sm" onClick={seeRun}>See the run</Button>}
            {!end.handoff && end.status !== "waiting" && <Button size="sm" kind="ghost" icon="refresh" onClick={again}>Run again</Button>}
          </>}
        </div>
      </div>
      <Foot name="Its runs are kept in Recipes" main={main} />
    </div>
  );
}
