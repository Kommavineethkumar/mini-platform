// The part of a setup's editor that says how to work (core/harness/): what it is for, how, what the person fills in and what is
// watched. Closed until there is one or the person asks for it, since most setups are only choices. Nothing here can hand out a
// permission: those are the setup's limits, below it.
import { Button, Checkbox, Field, IconButton, LinkButton, Select, TextArea } from "@mini/kit";
import { useState } from "preact/hooks";
import { OWN } from "../../core/harness/indicators";
import { specOf } from "../../core/harness/builtin";
import { SPEC_LIMITS, slug } from "../../core/harness/spec";
import { RULE_IDS, type Fill, type FillRole, type Indicator, type SetupWork, type WorkSpec } from "../../core/harness/types";
import { readControl, readStage } from "@mini/types/agentSetup";
import { stagesOf } from "../../core/harness/work";
import { NewControl } from "./deck/Rail";
import "./work.css";
import "./deck/deck.css";

const EMPTY: WorkSpec = {
  v: 1, about: "", fits: [], method: "", fill: [], improves: true,
  indicators: (["request", "known", "proof", "guesses"] as const).map((rule) => ({ id: rule, label: rule, values: [], rule })),
  shows: ["targets", "fill", "indicators", "choices"],
};
/** What a box is for, in the words of the person who makes one. */
export const ROLES: readonly { value: FillRole; label: string }[] = [
  { value: "target", label: "Numbers to reach" }, { value: "focus", label: "Where to look" }, { value: "must", label: "What it must do" },
  { value: "quality", label: "How good it must be" }, { value: "keep", label: "What must not change" }, { value: "remember", label: "Something to keep in mind" },
  { value: "doubt", label: "Where it may be wrong" }, { value: "stop", label: "When to stop" }, { value: "direction", label: "Directions while it works" },
];

const newId = (label: string, used: readonly { id: string }[]): string => { const s = slug(label) || "part"; let id = s; for (let n = 2; used.some((x) => x.id === id); n++) id = `${s}_${n}`; return id; };

function Boxes({ spec, set }: { spec: WorkSpec; set: (p: Partial<WorkSpec>) => void }) {
  const [open, setOpen] = useState("");
  const edit = (id: string, p: Partial<Fill>) => set({ fill: spec.fill.map((f) => (f.id === id ? { ...f, ...p } : f)) });
  const add = () => { const id = newId("part", spec.fill); set({ fill: [...spec.fill, { id, label: "", role: "remember" }] }); setOpen(id); };
  return (
    <div class="wp-part">
      <span class="lbl">What you fill in for each task</span>
      {spec.fill.map((f, n) => {
        const { need: _n, ask: _a, ...bare } = f, name = f.label || `Box ${n + 1}`;
        return (
          <div key={f.id} class="wp-box">
            <div class="wp-row wp-ask"><span class="wp-grow">{f.label || <span class="muted">New box</span>}{f.need && <span class="muted"> · needed</span>}</span>
              <Button size="sm" kind="ghost" label={`${open === f.id ? "Close" : "Change"} ${name}`} onClick={() => setOpen(open === f.id ? "" : f.id)}>{open === f.id ? "Close" : "Change"}</Button>
              <IconButton icon="x" size={12} label={`Take out ${name}`} onClick={() => set({ fill: spec.fill.filter((x) => x.id !== f.id) })} /></div>
            {open === f.id && (
              <div class="wp-form">
                <Field label="Name" value={f.label} onInput={(label) => edit(f.id, { label: label.slice(0, SPEC_LIMITS.label) })} placeholder="Who reads it" />
                <Select label="What it is for" value={f.role} options={[...ROLES]} onChange={(role) => edit(f.id, { role })} />
                <Field label="Example" value={f.hint ?? ""} onInput={(hint) => edit(f.id, { hint: hint.slice(0, SPEC_LIMITS.hint) })} />
                <Field label="Question it asks you when this is empty" value={f.ask?.text ?? ""} onInput={(t) => set({ fill: spec.fill.map((x) => (x.id !== f.id ? x : t.trim() ? { ...x, ask: { ...(x.ask ?? { worth: 2 }), text: t.slice(0, SPEC_LIMITS.ask) } } : { ...bare, ...(f.need ? { need: true as const } : {}) })) })} />
                <Checkbox size="sm" checked={!!f.need} label="A good result needs this" onChange={(on) => set({ fill: spec.fill.map((x) => (x.id !== f.id ? x : { ...bare, ...(f.ask ? { ask: f.ask } : {}), ...(on ? { need: true as const } : {}) })) })} />
              </div>
            )}
          </div>
        );
      })}
      {spec.fill.length < SPEC_LIMITS.fill && <div><Button size="sm" icon="plus" onClick={add}>Add a box</Button></div>}
    </div>
  );
}

function Watched({ spec, set }: { spec: WorkSpec; set: (p: Partial<WorkSpec>) => void }) {
  const [name, setName] = useState(""), [values, setValues] = useState("");
  const own = spec.indicators.filter((i) => !i.rule), list = values.split(",").map((v) => v.trim()).filter(Boolean).slice(0, SPEC_LIMITS.values);
  const add = () => {
    const seen: { id: string }[] = [], made: Indicator = { id: newId(`own_${name}`, spec.indicators), label: name.trim().slice(0, SPEC_LIMITS.label), values: list.map((label) => { const v = { id: newId(label, seen), label, tone: "none" as const }; seen.push(v); return v; }) };
    set({ indicators: [...spec.indicators, made] });
    setName(""); setValues("");
  };
  return (
    <div class="wp-part">
      <span class="lbl">What to watch</span>
      {RULE_IDS.map((r) => (
        <Checkbox key={r} size="sm" checked={spec.indicators.some((i) => i.rule === r)} label={OWN[r].label} sub={OWN[r].how}
          onChange={(on) => set({ indicators: on ? [...spec.indicators, { id: r, label: r, values: [], rule: r }] : spec.indicators.filter((i) => i.rule !== r) })} />
      ))}
      {own.map((i) => <div key={i.id} class="wp-row wp-ask"><span class="wp-grow">{i.label}<span class="muted wp-small wp-block">{i.values.map((v) => v.label).join(", ")}. The Agent's view</span></span><IconButton icon="x" size={12} label={`Stop watching ${i.label}`} onClick={() => set({ indicators: spec.indicators.filter((x) => x !== i) })} /></div>)}
      {spec.indicators.length < SPEC_LIMITS.indicators && (
        <div class="wp-row wp-pair">
          <Field ariaLabel="Something else to watch" placeholder="Something else, like Tone" value={name} onInput={setName} />
          <Field ariaLabel="What it can be, with commas between" placeholder="Too stiff, Right, Too casual" value={values} onInput={setValues} />
          <Button size="sm" disabled={!name.trim() || list.length < 2} onClick={add}>Add</Button>
        </div>
      )}
    </div>
  );
}

export function WorkEditor({ work, onChange, disabled }: { work?: SetupWork; onChange: (w: SetupWork | undefined) => void; disabled?: boolean }) {
  const [was] = useState(!!work);
  if (!work) return <div><Button size="sm" icon="plus" disabled={disabled} onClick={() => onChange({ spec: EMPTY })}>Say how to work</Button></div>;
  const spec = specOf(work);
  // Changed by hand, it is the person's own from here on, and no longer follows Mini's newer words.
  const set = (p: Partial<WorkSpec>) => { const { own: _own, ...rest } = work; onChange({ ...rest, spec: { ...spec, ...p } }); };
  return (
    <details class="ag-fold" open={!was || undefined}>
      <summary>How to work</summary>
      <fieldset class="wp-editor" disabled={disabled}>
        <Field label="What it is for" value={spec.about} onInput={(about) => set({ about: about.slice(0, SPEC_LIMITS.about) })} placeholder="Answer support mail kindly and with the right facts" />
        <TextArea label="How the Agent should work" rows={5} value={spec.method} onInput={(method) => set({ method: method.slice(0, SPEC_LIMITS.method) })} placeholder={"Look the order up first.\nAnswer the question in the first sentence."} />
        <Boxes spec={spec} set={set} />
        <Way spec={spec} set={set} />
        <Turned spec={spec} set={set} />
        <details class="ag-fold">
          <summary>What to watch, and when it is offered</summary>
          <div class="wp-part">
            <Watched spec={spec} set={set} />
            <Words spec={spec} set={set} />
            <Checkbox size="sm" checked={spec.improves} label="Let it learn small things by itself" sub="You see each line and can undo it. Bigger changes always wait for you." onChange={(improves) => set({ improves })} />
          </div>
        </details>
        <div><LinkButton tone="muted" onClick={() => onChange(undefined)}>Take out how to work</LinkButton></div>
      </fieldset>
    </details>
  );
}

/** The stations of the canvas (deck/), a line each. */
function Way({ spec, set }: { spec: WorkSpec; set: (p: Partial<WorkSpec>) => void }) {
  const [text, setText] = useState(stagesOf(spec).map((s) => (s.about ? `${s.label}: ${s.about}` : s.label)).join("\n"));
  const take = (t: string) => {
    setText(t);
    const used = new Set<string>(), was = stagesOf(spec), stages = t.split("\n").slice(0, SPEC_LIMITS.stages).flatMap((l) => { const [label = "", ...rest] = l.split(":"), old = was.find((s) => s.label === label.trim()); return readStage({ ...(old ? { id: old.id } : {}), label, about: rest.join(":") }, used) ?? []; });
    if (stages.length > 1) set({ stages });
  };
  return <TextArea label="The parts of the work" rows={5} value={text} onInput={take} hint="One part to a line. They are the stations on the Canvas, and you can stop the Agent before each." placeholder={"Look: gather the facts\nWrite\nCheck: read it as the customer"} />;
}

/** What the person can turn on the canvas. */
function Turned({ spec, set }: { spec: WorkSpec; set: (p: Partial<WorkSpec>) => void }) {
  const [adding, setAdding] = useState(false), own = spec.controls ?? [];
  const add = async (x: unknown) => { const made = own.length < SPEC_LIMITS.controls ? readControl(x, new Set(own.map((k) => k.id))) : undefined; if (made) set({ controls: [...own, made] }); return !!made; };
  return (
    <div class="wp-part">
      <span class="lbl">What you can turn while it works</span>
      {own.map((k) => <div key={k.id} class="wp-row wp-ask"><span class="wp-grow">{k.label}<span class="muted wp-small wp-block">{k.shape === "steps" ? k.options.join(", ") : k.shape === "number" ? `${k.min} to ${k.max}${k.unit ? ` ${k.unit}` : ""}` : "On or off"}</span></span><IconButton icon="x" size={12} label={`Take out ${k.label}`} onClick={() => set({ controls: own.filter((o) => o.id !== k.id) })} /></div>)}
      {adding ? <NewControl onAdd={add} onClose={() => setAdding(false)} /> : <div><Button size="sm" icon="plus" onClick={() => setAdding(true)}>Add a control</Button></div>}
    </div>
  );
}

/** Kept as typed until the box is left, so a comma is not taken away while the next word is on its way. */
function Words({ spec, set }: { spec: WorkSpec; set: (p: Partial<WorkSpec>) => void }) {
  const [text, setText] = useState(spec.fits.join(", "));
  const take = (t: string) => { setText(t); set({ fits: [...new Set(t.split(",").map((w) => w.trim().toLowerCase().slice(0, SPEC_LIMITS.fit)).filter((w) => w.length > 2))].slice(0, SPEC_LIMITS.fits) }); };
  return <TextArea label="Words in a task that call for it" value={text} rows={2} onInput={take} hint="A task on the Board with one of these words starts with this setup." placeholder="support, customer, refund" />;
}
