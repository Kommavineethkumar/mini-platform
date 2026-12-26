// Controls and read-outs for the board's custom fields. One control per field type; the same file draws the chips on cards.
import { homeDates } from "@mini/types/region";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Checkbox, Chip, Icon, NumberField } from "@mini/kit";
import { DateOrNone } from "./DateOrNone";
import { pickName } from "./boardPeople";
import { colorHue, dueInfo, hostOf, isEmptyValue, isWebUrl, optionById, valueWords } from "./core";
import type { FieldDef, FieldOption, FieldValue, Person } from "./core";

/** A coloured option, as on a card or in a picker. */
export function OptionChip({ option, pressed, onClick, small }: { option: Pick<FieldOption, "label" | "color">; pressed?: boolean; onClick?: () => void; small?: boolean }) {
  const style = { "--hue": colorHue(option.color) } as Record<string, string>;
  const cls = `opt${small ? " sm" : ""}${pressed ? " on" : ""}`;
  if (!onClick) return <span class={cls} style={style}>{option.label}</span>;
  return <button type="button" class={cls} style={style} aria-pressed={!!pressed} onClick={onClick}>{pressed && <Icon name="check" size={12} />}{option.label}</button>;
}

interface ControlProps {
  def: FieldDef;
  value: FieldValue;
  onChange: (v: FieldValue) => void;
  people: Person[];
  agents: string[];
  meId?: string;
  disabled?: boolean;
  /** For labelling: the id of the element a `<label for>` points at. */
  id: string;
  invalid?: boolean;
  /** The id of the words that say what is wrong, while they show. */
  errorId?: string;
}

/** The edit control for a field. Empty is `undefined`. What the field is for was only in a tooltip over its name: it is read out with the control. */
export function FieldControl(p: ControlProps) {
  const about = p.def.description?.trim(), id = `${p.id}-about`, words = useRef<HTMLSpanElement>(null);
  const saidWith = [p.invalid && p.errorId, about && id].filter(Boolean).join(" ") || undefined;
  // The kit's number, date and tick boxes take no words of their own while nothing is wrong.
  useLayoutEffect(() => {
    if (saidWith && ["number", "date", "checkbox"].includes(p.def.type)) words.current?.previousElementSibling?.querySelector("input")?.setAttribute("aria-describedby", saidWith);
  });
  return <>
    <Control {...p} saidWith={saidWith} />
    {about && <span ref={words} id={id} hidden>{about}</span>}
  </>;
}

/** `saidWith`: the ids of the words that are read out with the control. */
function Control(p: ControlProps & { saidWith: string | undefined }) {
  const { def, value, onChange, disabled, id } = p;
  const wrong = { "aria-invalid": p.invalid, "aria-describedby": p.saidWith };
  switch (def.type) {
    case "text":
      return <input id={id} class="inp" value={typeof value === "string" ? value : ""} maxLength={200} disabled={disabled} {...wrong} onInput={(e) => onChange((e.target as HTMLInputElement).value || undefined)} />;
    case "longtext":
      return <textarea id={id} class="inp notes" rows={3} maxLength={10000} value={typeof value === "string" ? value : ""} disabled={disabled} {...wrong} onInput={(e) => onChange((e.target as HTMLTextAreaElement).value || undefined)} />;
    case "number":
      return (
        <NumberField ariaLabel={def.name} step={0.01} min={def.min} max={def.max} value={typeof value === "number" ? value : null} disabled={disabled} invalid={p.invalid} describedBy={p.saidWith}
          placeholder={def.min !== undefined && def.max !== undefined ? `${def.min} to ${def.max}` : undefined}
          onInput={(n) => onChange(n === null || Number.isNaN(n) ? undefined : n)} />
      );
    case "select":
      return (
        <div class="chips" role="group" aria-labelledby={`${id}-l`} aria-describedby={wrong["aria-describedby"]} id={id}>
          {(def.options ?? []).map((o) => <OptionChip key={o.id} option={o} pressed={value === o.id} onClick={disabled ? undefined : () => onChange(value === o.id ? undefined : o.id)} />)}
          {!def.options?.length && <span class="muted">No options yet</span>}
        </div>
      );
    case "multiselect": {
      const on = Array.isArray(value) ? value : [];
      return (
        <div class="chips" role="group" aria-labelledby={`${id}-l`} aria-describedby={wrong["aria-describedby"]} id={id}>
          {(def.options ?? []).map((o) => <OptionChip key={o.id} option={o} pressed={on.includes(o.id)} onClick={disabled ? undefined : () => onChange(on.includes(o.id) ? on.filter((x) => x !== o.id) : (def.options ?? []).map((x) => x.id).filter((x) => x === o.id || on.includes(x)))} />)}
          {!def.options?.length && <span class="muted">No options yet</span>}
        </div>
      );
    }
    case "date":
      return (
        <div class="due-row">
          <DateOrNone ariaLabel={def.name} value={typeof value === "string" ? value : ""} disabled={disabled} invalid={p.invalid} describedBy={p.saidWith} min="1970-01-01" max="2200-12-31" onInput={(v) => onChange(v || undefined)} />
          {value && !disabled && <button type="button" class="btn ghost sm" onClick={() => onChange(undefined)}>Clear</button>}
        </div>
      );
    case "person": {
      const known = p.people.some((x) => x.id === value);
      return (
        <select id={id} class="inp" {...wrong} value={typeof value === "string" ? value : ""} disabled={disabled} onChange={(e) => onChange((e.target as HTMLSelectElement).value || undefined)}>
          <option value="">No one</option>
          {p.people.map((x) => <option value={x.id}>{pickName(x, p.meId)}</option>)}
          {typeof value === "string" && value && !known && <option value={value}>Someone who left</option>}
        </select>
      );
    }
    case "agent":
      return (
        <>
          <input id={id} class="inp" list={`${id}-agents`} value={typeof value === "string" ? value : ""} maxLength={60} disabled={disabled} placeholder="Agent name" {...wrong} onInput={(e) => onChange((e.target as HTMLInputElement).value.trim() ? (e.target as HTMLInputElement).value : undefined)} />
          <datalist id={`${id}-agents`}>{p.agents.map((a) => <option value={a} />)}</datalist>
        </>
      );
    case "checkbox":
      return <Checkbox checked={value === true} disabled={disabled} label={<><span class="sr-only">{def.name}: </span>{value === true ? "Yes" : "No"}</>} onChange={(v) => onChange(v ? true : undefined)} />;
    case "url":
      return (
        <div class="due-row">
          <input id={id} class="inp" type="url" value={typeof value === "string" ? value : ""} disabled={disabled} placeholder="https://" {...wrong} onInput={(e) => onChange((e.target as HTMLInputElement).value.trim() || undefined)} />
          {typeof value === "string" && isWebUrl(value) && <a class="btn ghost sm" href={value} target="_blank" rel="noopener noreferrer" aria-label={`Open ${hostOf(value)}`}>Open</a>}
        </div>
      );
    case "tags":
      return <TagsInput id={id} name={def.name} wrong={wrong} value={Array.isArray(value) ? value : []} disabled={disabled} onChange={(t) => onChange(t.length ? t : undefined)} />;
  }
}

/** Tags as removable chips and an input: Enter or a comma adds, Backspace on an empty input removes the last. */
function TagsInput({ id, name, wrong, value, onChange, disabled }: { id: string; name: string; wrong: { "aria-invalid": boolean | undefined; "aria-describedby": string | undefined }; value: string[]; onChange: (t: string[]) => void; disabled?: boolean }) {
  const [text, setText] = useState("");
  const composing = useRef(false);
  const add = (raw: string) => {
    const next = [...value];
    for (const part of raw.split(",")) {
      const t = part.trim();
      if (t && next.length < 12 && !next.some((x) => x.toLowerCase() === t.toLowerCase())) next.push(t);
    }
    if (next.length !== value.length) onChange(next);
    setText("");
  };
  return (
    <div class="tags">
      {value.map((t) => (
        <Chip key={t} onRemove={disabled ? undefined : () => onChange(value.filter((x) => x !== t))}>{t}</Chip>
      ))}
      {!disabled && (
        <input id={id} class="tag-in" value={text} placeholder={value.length ? "" : "Add a tag"} maxLength={40} aria-label={`${name}: add a tag`} {...wrong}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={(e) => { composing.current = false; setText(e.currentTarget.value); }}
          onInput={(e) => {
            const draft = e.currentTarget.value;
            if (!composing.current && !(e as InputEvent).isComposing && draft.includes(",")) add(draft);
            else setText(draft);
          }}
          onKeyDown={(e) => {
            if (composing.current || e.isComposing || e.keyCode === 229) return;
            const draft = e.currentTarget.value;
            if (e.key === "Enter") { e.preventDefault(); add(draft); }
            else if (e.key === "Backspace" && !draft && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={(e) => {
            const draft = e.currentTarget.value;
            if (!composing.current && draft.trim()) add(draft);
          }} />
      )}
      {disabled && value.length === 0 && <span class="muted">None</span>}
    </div>
  );
}

/** A value for reading: chips for options and tags, a link for a URL, words otherwise. Empty shows a dash. */
export function FieldReadout({ def, value, people, today }: { def: FieldDef; value: FieldValue; people: Person[]; today?: string }) {
  if (isEmptyValue(value) && def.type !== "checkbox") return <span class="muted">—</span>;
  switch (def.type) {
    case "select": {
      const o = optionById(def, value);
      return o ? <OptionChip option={o} /> : <span class="muted">—</span>;
    }
    case "multiselect":
      return <span class="chips">{(Array.isArray(value) ? value : []).flatMap((v) => optionById(def, v) ?? []).map((o) => <OptionChip key={o.id} option={o} />)}</span>;
    case "tags":
      return <span class="tags">{(Array.isArray(value) ? value : []).map((t) => <Chip key={t}>{t}</Chip>)}</span>;
    case "url":
      return typeof value === "string" && isWebUrl(value) ? <a href={value} target="_blank" rel="noopener noreferrer">{hostOf(value)}</a> : <span>{String(value)}</span>;
    case "date": {
      const d = today ? dueInfo(String(value), today) : null;
      return <span class={d ? `due ${d.tone}` : undefined}>{d ? d.label.replace(/^Due /, "") : String(value)}</span>;
    }
    default:
      return <span class="pre">{valueWords(def, value, people).join(", ")}</span>;
  }
}

const SHORT = { month: "short", day: "numeric", timeZone: "UTC" } as const;
const DUE_WORDS = /due|deadline|sla|by when/i;

/** What a card shows for one of its (up to two) fields; nothing when the task has no value. */
export function CardField({ def, value, people, today }: { def: FieldDef; value: FieldValue; people: Person[]; today: string }) {
  if (isEmptyValue(value) && !(def.type === "checkbox" && value === true)) return null;
  // A chip shows only its value ("Medium"); what it is a value of is heard, and is in the task itself for everyone else.
  const name = <span class="sr-only">{def.name}: </span>;
  if (def.type === "select") {
    const o = optionById(def, value);
    return o ? <>{name}<OptionChip option={o} small /></> : null;
  }
  if (def.type === "multiselect") {
    const os = (Array.isArray(value) ? value : []).flatMap((v) => optionById(def, v) ?? []);
    if (!os.length) return null;
    return <>{name}{os.slice(0, 2).map((o) => <OptionChip key={o.id} option={o} small />)}{os.length > 2 && <span class="cf-more">+{os.length - 2}<span class="sr-only"> more</span></span>}</>;
  }
  let text: string;
  let tone = "";
  if (def.type === "date") {
    const s = String(value);
    const d = DUE_WORDS.test(def.name) ? dueInfo(s, today) : null;
    if (d) { text = d.label.replace(/^Due /, ""); tone = d.tone; }
    else { const [y, m, dd] = s.split("-").map(Number); text = new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString(homeDates() ?? "en-US", SHORT); }
  } else if (def.type === "checkbox") text = "";
  else if (def.type === "tags") text = (value as string[]).slice(0, 2).join(", ") + ((value as string[]).length > 2 ? ` +${(value as string[]).length - 2}` : "");
  else text = valueWords(def, value, people).join(", ");
  return <span class={`cf${tone ? ` due ${tone}` : ""}`} title={`${def.name}: ${text || "Yes"}`}><span class="cf-k">{def.name}</span> {text}</span>;
}
