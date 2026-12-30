// A project as a small form: what it is called, how it looks, and, when the person wants, what done looks like, the hours and the day.
import { BusyButton, Button, Checkbox, DateField, Dialog, ErrorNote, Field, Icon, NumberField, rovingNext, TextArea } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import type { Row } from "../core";
import { cut } from "../words";
import { ProjectMark } from "./parts";
import { cleanName, COLOR_NAMES, COLORS, type Color, freeColor, GOAL_MAX, HOURS_MAX, hoursWord, MARK_NAMES, MARKS, type Mark, NAME_MAX, type Project, projectNamed } from "./projectModel";

export interface ProjectFields { name: string; color: Color; mark: Mark | ""; goal: string; expectedHours: number; due: string }
/** Hours that go in with a new project. */
export interface StartWith { name: string; hours: Row[] }

function Choice<T extends string>({ legend, items, value, onChange, children }: { legend: string; items: { value: T; label: string }[]; value: T; onChange: (value: T) => void; children: (value: T) => preact.ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  return <div ref={box} class="pj-choice" role="radiogroup" aria-label={legend}><span class="lbl" aria-hidden="true">{legend}</span><div>{items.map(i =>
    // biome-ignore lint/a11y/useSemanticElements: tiles in a row, moved through with the arrow keys as the kit's own choice is.
    <button key={i.value} type="button" role="radio" class="pj-pick" aria-checked={value === i.value} aria-label={i.label} title={i.label} tabIndex={value === i.value ? 0 : -1} onClick={() => onChange(i.value)}
      onKeyDown={e => { const to = rovingNext(items, value, e.key); if (!to) return; e.preventDefault(); onChange(to.value); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus()); }}>{children(i.value)}</button>)}</div></div>;
}

export function ProjectForm({ project, projects, startWith, onSave, onClose }: {
  /** The one being changed; none makes a new one. */ project?: Project; projects: Project[]; startWith?: StartWith;
  /** Gets only what was changed of a project that is there. Answers why it could not be saved, or "" when it was. */ onSave: (fields: Partial<ProjectFields>, hours: Row[]) => Promise<string>; onClose: () => void;
}) {
  const [name, setName] = useState(project?.name ?? startWith?.name ?? ""), [color, setColor] = useState<Color>(() => project?.color ?? freeColor(projects)), [mark, setMark] = useState<Mark | "">(project?.mark ?? "");
  const [goal, setGoal] = useState(project?.goal ?? ""), [hours, setHours] = useState<number | null>(project?.expectedHours ?? null), [due, setDue] = useState(project?.due ?? "");
  const [bring, setBring] = useState(true), [busy, setBusy] = useState(false), [wrong, setWrong] = useState(""), [problem, setProblem] = useState(""), working = useRef(false);
  const clean = cleanName(name), twin = clean ? projects.find(p => p.id !== project?.id && projectNamed([p], clean)) : undefined;
  const fields: ProjectFields = { name: clean, color, mark, goal: goal.trim(), expectedHours: hours ?? 0, due }, [opened] = useState(fields);
  const save = async () => {
    if (working.current) return;
    if (!clean) { setWrong("Give it a name."); return; }
    if (twin) { setWrong(`You have a project called “${twin.name}” already.`); return; }
    working.current = true; setBusy(true); setProblem("");
    const said = await onSave(project ? Object.fromEntries(Object.entries(fields).filter(([k, v]) => v !== opened[k as keyof ProjectFields])) : fields, bring ? startWith?.hours ?? [] : []);
    working.current = false; setBusy(false);
    if (said) setProblem(said);
  };
  const look = { name: clean || "New", color, mark }, n = startWith?.hours.length ?? 0;
  return <Dialog title={project ? "Change this project" : "New project"} width={480} onClose={onClose} first="input" typed={[name, color, mark, goal, hours, due]} footer={<>
    <Button onClick={onClose}>Cancel</Button>
    <BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{project ? "Save" : "Make project"}</BusyButton></>}>
    <form class="pj-form" onSubmit={e => { e.preventDefault(); void save(); }}>
      <div class="pj-form-top"><ProjectMark project={look} size="lg"/><Field label="Name" value={name} placeholder="Launch the new site" error={wrong || undefined} onInput={v => { setWrong(""); setName(cut(v, NAME_MAX)); }}/></div>
      <Choice legend="Colour" items={COLORS.map(value => ({ value, label: COLOR_NAMES[value] }))} value={color} onChange={setColor}>{c => <span class="pj-dot mini-tone" data-tone={c}>{c === color && <Icon name="check" size={13}/>}</span>}</Choice>
      <Choice<Mark | ""> legend="Sign" items={[{ value: "", label: "First letter" }, ...MARKS.map(value => ({ value, label: MARK_NAMES[value] }))]} value={mark} onChange={setMark}>{m => <ProjectMark project={{ ...look, mark: m }}/>}</Choice>
      <TextArea label="What does done look like? (optional)" placeholder="The new site is live and the old one sends people there" rows={2} maxLength={GOAL_MAX} value={goal} onInput={setGoal}/>
      <div class="pj-form-two">
        <NumberField label="Hours you expect (optional)" min={1} max={HOURS_MAX} value={hours} onInput={v => setHours(v === null ? null : Math.min(HOURS_MAX, Math.max(1, Math.round(v))))}/>
        <DateField label="Done by (optional)" value={due} onInput={setDue}/>
      </div>
      {n > 0 && <Checkbox checked={bring} onChange={setBring} label={`Put the ${hoursWord(n)} called “${startWith?.name}” in it`}/>}
      {problem && <ErrorNote error={problem}/>}
      <button type="submit" hidden tabIndex={-1} aria-hidden="true"/>
    </form>
  </Dialog>;
}
