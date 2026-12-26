// What opens in a cell of the table to change it: a box to type in where the value is words, and a small panel under the cell where it
// is a day, a person or a choice. Enter and Tab keep it, Escape leaves it as it was, and so a press somewhere else keeps it too.
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, MenuItem, Popover } from "@mini/kit";
import { DateOrNone } from "./DateOrNone";
import { namesById, byName } from "./boardPeople";
import { dueChoices } from "./cardDays";
import { assigneeKind, assigneeName, assigneeValue, parseLabels, unofferedBotLabel } from "./core";
import type { FieldDef, FieldValue, Task } from "./core";
import { OptionChip } from "./fields";
import { addLabel, labelChoices } from "./labelPick";
import { isDay, orderMilestones } from "./plan";
import { LONG_MAX, TEXT_MAX, TITLE_MAX, cellText, readCell, type CellFacts, type CellSet } from "./tableCells";
import type { GridColumn } from "./tableSetup";

/** Where the keyboard goes after: it stays, to the cell below, to the one beside, or where the person just pressed. */
export type After = "stay" | "down" | "next" | "back" | "away";
export interface EditorProps {
  col: GridColumn; task: Task; facts: CellFacts;
  /** What was typed to open it, which takes the place of what was there. */
  typed: string | undefined;
  /** The board's tasks, for the labels in use. */
  tasks: readonly Task[];
  /** The cell it is in. */
  cell: HTMLElement;
  /** Null: nothing is changed. */
  onDone: (set: CellSet | null, after: After) => void;
  onRefuse: (why: string) => void;
}
const fieldSet = (def: FieldDef, v: FieldValue): CellSet => ({ fields: { [def.id]: v } });

/** How a column is changed. */
export const editorOf = (c: GridColumn): "words" | "long" | "day" | "pick" | "chips" | "list" | "tick" =>
  c.type === "due" ? "day" : c.type === "labels" ? "list" : c.type === "title" ? "words" : c.type !== "field" ? "pick"
    : ({ text: "words", number: "words", url: "words", agent: "words", longtext: "long", date: "day", select: "pick", person: "pick", multiselect: "chips", tags: "list", checkbox: "tick" } as const)[(c.def as FieldDef).type];

export function CellEditor(p: EditorProps): JSX.Element | null {
  const kind = editorOf(p.col);
  if (kind === "words" || kind === "long") return <Words {...p} long={kind === "long"} />;
  if (kind === "day") return <Day {...p} />;
  if (kind === "pick") return <Pick {...p} />;
  if (kind === "chips") return <Chips {...p} />;
  if (kind === "list") return <List {...p} />;
  return null;
}

function Words({ col, task, facts, typed, onDone, onRefuse, long }: EditorProps & { long: boolean }) {
  const def = col.def, start = cellText(col, task, facts), [text, setText] = useState(typed ?? start), [why, setWhy] = useState("");
  const box = useRef<HTMLInputElement & HTMLTextAreaElement>(null), over = useRef(false), composing = useRef(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    // What was typed to get here goes on; otherwise all of it is chosen, so that typing takes its place.
    if (typed === undefined && !long) el.select(); else el.setSelectionRange?.(el.value.length, el.value.length);
  }, []);
  const finish = (after: After, leaving = false) => {
    if (over.current) return;
    if (text === start) { over.current = true; onDone(null, after); return; }
    const read = readCell(col, text, facts);
    if ("why" in read) {
      // Somewhere else was pressed: the cell stays as it was, and that is said.
      if (leaving) { over.current = true; onRefuse(read.why); onDone(null, after); } else setWhy(read.why);
      return;
    }
    over.current = true;
    onDone(read.set, after);
  };
  const props = {
    ref: box, class: `tv-in${long ? " tv-in-long" : ""}`, value: text, "aria-label": `${col.name} of ${task.title}`, "aria-invalid": why ? true : undefined, "aria-describedby": why ? "tv-in-why" : undefined,
    maxLength: long ? LONG_MAX : col.type === "title" ? TITLE_MAX : def?.type === "agent" ? 60 : def?.type === "url" ? 2000 : TEXT_MAX,
    onInput: (e: JSX.TargetedEvent<HTMLInputElement | HTMLTextAreaElement>) => { setText(e.currentTarget.value); if (why) setWhy(""); },
    onCompositionStart: () => { composing.current = true; }, onCompositionEnd: () => { composing.current = false; },
    onBlur: () => finish("away", true),
    onKeyDown: (e: KeyboardEvent) => {
      if (composing.current || e.isComposing) return;
      e.stopPropagation();
      if (e.key === "Escape") { e.preventDefault(); over.current = true; onDone(null, "stay"); }
      else if (e.key === "Enter" && !(long && e.shiftKey)) { e.preventDefault(); finish("down"); }
      else if (e.key === "Tab") { e.preventDefault(); finish(e.shiftKey ? "back" : "next"); }
    },
  };
  return <>
    {long ? <textarea {...props} rows={4} /> : <input {...props} type="text" inputMode={def?.type === "number" ? "decimal" : def?.type === "url" ? "url" : undefined} list={def?.type === "agent" ? "tv-agents" : undefined} autoComplete="off" />}
    {def?.type === "agent" && <datalist id="tv-agents">{facts.agents.map((a) => <option key={a} value={a} />)}</datalist>}
    {why && <span id="tv-in-why" class="tv-why" role="alert">{why}</span>}
  </>;
}

/** The panel under a cell. `keep` is what a press outside does; Escape never does it. */
function Under({ cell, label, width = 240, role, keep, leave, children }: { cell: HTMLElement; label: string; width?: number; role: "menu" | "dialog"; keep: () => void; leave: () => void; children: JSX.Element | (JSX.Element | false | null)[] }) {
  const [at] = useState(() => { const r = cell.getBoundingClientRect(); return { x: r.left, y: r.bottom + 2 }; });
  const left = useRef(false);
  useEffect(() => {
    // Before the popover's own Escape, which closes it as a press outside does.
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.isComposing) left.current = true; };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
  return <Popover x={at.x} y={at.y} width={width} label={label} role={role} modal={role === "dialog"} onClose={() => (left.current ? leave() : keep())}>{children}</Popover>;
}

function Day({ col, task, facts, cell, onDone, onRefuse }: EditorProps) {
  const def = col.def, had = def ? task.fields?.[def.id] : task.due, [day, setDay] = useState(typeof had === "string" ? had : "");
  const need = !!def?.required, give = (to: string | null): CellSet => (def ? fieldSet(def, to) : { due: to });
  const keep = (to: string | null) => {
    const after: After = "stay";
    if ((to ?? "") === (typeof had === "string" ? had : "")) { onDone(null, after); return; }
    if (to === null && need) { onRefuse(`${col.name} cannot be empty on this board.`); onDone(null, after); return; }
    onDone(give(to), after);
  };
  const typed = () => (isDay(day) ? day : null);
  return (
    <Under cell={cell} role="dialog" width={248} label={`${col.name} of ${task.title}`} keep={() => keep(day && !isDay(day) ? (typeof had === "string" ? had : null) : typed())} leave={() => onDone(null, "stay")}>
      <form class="tv-day" noValidate onSubmit={(e) => { e.preventDefault(); keep(typed()); }}>
        <DateOrNone ariaLabel={col.name} value={day} min="1970-01-01" max="2200-12-31" onInput={setDay} />
        <div class="tv-day-quick">
          {dueChoices(facts.today).map((d) => <Button key={d.label} size="sm" kind="ghost" title={d.day} onClick={() => keep(d.due)}>{d.label}</Button>)}
          {!need && had ? <Button size="sm" kind="ghost" onClick={() => keep(null)}>No date</Button> : null}
        </div>
      </form>
    </Under>
  );
}

interface Choice { value: string; label: string; sub?: string; color?: string; set: CellSet }
function choicesOf({ col, task, facts }: EditorProps): { now: string; list: Choice[] } {
  const people = () => { const names = namesById(facts.people, facts.meId); return facts.people.map((x) => ({ id: x.id, name: names.get(x.id) ?? x.name })).sort(byName); };
  if (col.type === "column") return { now: task.column, list: facts.columns.map((c) => ({ value: c.id, label: c.name, set: { column: c.id } })) };
  if (col.type === "milestone") return { now: task.milestoneId ?? "", list: [...orderMilestones(facts.milestones.filter((m) => m.status === "open" || m.id === task.milestoneId)).map((m) => ({ value: m.id, label: m.title, set: { milestoneId: m.id } })), { value: "", label: "No milestone", set: { milestoneId: null } }] };
  if (col.type === "assignee") {
    const now = assigneeValue(task), kind = assigneeKind(task);
    const list: Choice[] = [
      ...people().map((x) => ({ value: `user:${x.id}`, label: x.name, set: { assignee: `user:${x.id}` } })),
      ...facts.agents.map((a) => ({ value: `agent:${a}`, label: a, sub: "Agent", set: { assignee: `agent:${a}` } })),
    ];
    if (now && !list.some((c) => c.value === now)) list.push({ value: now, label: kind === "bot" ? unofferedBotLabel(task) : assigneeName(task), set: { assignee: now } });
    return { now, list: [...list, { value: "", label: "Unassigned", set: { assignee: "" } }] };
  }
  const def = col.def as FieldDef, v = task.fields?.[def.id], none: Choice[] = def.required ? [] : [{ value: "", label: def.type === "person" ? "No one" : "None", set: fieldSet(def, null) }];
  if (def.type === "person") return { now: typeof v === "string" ? v : "", list: [...people().map((x) => ({ value: x.id, label: x.name, set: fieldSet(def, x.id) })), ...none] };
  return { now: typeof v === "string" ? v : "", list: [...(def.options ?? []).map((o) => ({ value: o.id, label: o.label, color: o.color, set: fieldSet(def, o.id) })), ...none] };
}
function Pick(p: EditorProps) {
  const { now, list } = choicesOf(p);
  return (
    <Under cell={p.cell} role="menu" width={220} label={`${p.col.name} of ${p.task.title}`} keep={() => p.onDone(null, "stay")} leave={() => p.onDone(null, "stay")}>
      {list.map((c) => <MenuItem key={c.value} check={c.value === now} sub={c.sub} onClick={() => p.onDone(c.value === now ? null : c.set, "stay")}>
        {c.color ? <OptionChip option={{ label: c.label, color: c.color }} small /> : c.label}
      </MenuItem>)}
    </Under>
  );
}

function Chips({ col, task, cell, onDone, onRefuse }: EditorProps) {
  const def = col.def as FieldDef, had = task.fields?.[def.id], [on, setOn] = useState<string[]>(Array.isArray(had) ? had : []);
  const keep = () => {
    const after: After = "stay";
    if (def.required && !on.length) { onRefuse(`${def.name} cannot be empty on this board.`); onDone(null, after); return; }
    onDone(fieldSet(def, on.length ? on : null), after);
  };
  return (
    <Under cell={cell} role="dialog" width={260} label={`${col.name} of ${task.title}`} keep={() => keep()} leave={() => onDone(null, "stay")}>
      <div class="tv-chips">
        {/* biome-ignore lint/a11y/useSemanticElements: chips to press, as in the task itself */}
        <div class="chips" role="group" aria-label={def.name}>
          {(def.options ?? []).map((o) => <OptionChip key={o.id} option={o} pressed={on.includes(o.id)} onClick={() => setOn((was) => (was.includes(o.id) ? was.filter((x) => x !== o.id) : (def.options ?? []).map((x) => x.id).filter((x) => x === o.id || was.includes(x))))} />)}
        </div>
        <Button size="sm" kind="primary" onClick={() => keep()}>Done</Button>
      </div>
    </Under>
  );
}

/** Labels and tags: words with commas between them, and the ones in use to press. */
function List({ col, task, tasks, cell, typed, onDone, onRefuse }: EditorProps) {
  const def = col.def, had = def ? (Array.isArray(task.fields?.[def.id]) ? (task.fields[def.id] as string[]) : []) : task.labels;
  const [text, setText] = useState(typed ?? had.join(", ")), box = useRef<HTMLInputElement>(null);
  const pool = def ? tasks.map((t) => ({ labels: Array.isArray(t.fields?.[def.id]) ? (t.fields[def.id] as string[]) : [] })) : tasks;
  const picks = labelChoices(pool, text, 8);
  useLayoutEffect(() => { const el = box.current; el?.focus({ preventScroll: true }); el?.setSelectionRange?.(el.value.length, el.value.length); }, []);
  const keep = () => {
    const after: After = "stay";
    const list = parseLabels(text).map((x) => x.slice(0, 40));
    if (def?.required && !list.length) { onRefuse(`${def.name} cannot be empty on this board.`); onDone(null, after); return; }
    onDone(def ? fieldSet(def, list.length ? list.slice(0, 12) : null) : { labels: list }, after);
  };
  return (
    <Under cell={cell} role="dialog" width={260} label={`${col.name} of ${task.title}`} keep={() => keep()} leave={() => onDone(null, "stay")}>
      <form class="tv-chips" onSubmit={(e) => { e.preventDefault(); keep(); }}>
        <input ref={box} class="inp" autofocus value={text} placeholder="With commas between them" aria-label={col.name} autoComplete="off" onInput={(e) => setText(e.currentTarget.value)} />
        {picks.length > 0 && <ul class="lbl-pick" aria-label="In use on this board">
          {picks.map((l) => <li key={l}><button type="button" class="lbl-add" aria-label={`Add ${l}`} onClick={() => { setText(addLabel(text, l)); box.current?.focus(); }}><Icon name="plus" size={12} /><span class="ell">{l}</span></button></li>)}
        </ul>}
      </form>
    </Under>
  );
}
