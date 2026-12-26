// What a recipe's step is given, as plain fields made from its action's own schema (../stepFields.ts), with the exact text under
// "Technical details". The text is what is kept and the only thing kept: a field reads its value from it and writes it back,
// so the two can't differ, and what no field can show stays there untouched.
import { Button, DateField, IconButton, Select, TextArea } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { type FieldProblem, type Offers, type StepField, fits, numberOf, readInput, refProblems, unshown, withValue } from "../stepFields";
import { thingsOf } from "../stepChoices";
import { wholePath } from "../stepEach";
import { pathWords } from "../stepWords";
import { type Place, TokenField } from "./TokenField";

const NONE = "", KEPT = "=", ASK = "?";

export function StepFields({ n, input, fields, place, offers, problem, onInput, rest }: {
  /** What follows the fields, with the exact text in it. `open`: that text is what has to be seen. */
  rest: (technical: ComponentChildren, open: boolean) => ComponentChildren;
  /** The step's number, as the person counts. */
  n: number;
  /** The step's text as it is kept. */
  input: string;
  /** Null: the action is not installed, so nothing is known of what it takes. */
  fields: StepField[] | null; place: Place; offers: (key: string) => Offers;
  /** What a save said about one of these fields. */
  problem?: FieldProblem | undefined;
  onInput: (text: string) => void;
}) {
  const read = readInput(input);
  // While the text can't be read, the fields stay where they are with what they last had, so nothing jumps under the person's hands.
  const last = useRef<Record<string, unknown>>({});
  if (read) last.current = read;
  const values = read ?? last.current;
  // Which fields show at once is settled when the step opens: one filled in under More details stays where it was typed.
  const first = useRef<{ of: StepField[] | null; keys: Set<string> }>();
  if (first.current?.of !== fields) first.current = { of: fields, keys: new Set((fields ?? []).filter((f) => f.required || Object.hasOwn(values, f.key)).map((f) => f.key)) };
  const front = (f: StepField) => !!first.current?.keys.has(f.key);

  const own = (fields ?? []).filter((f) => f.kind !== "other");
  const more = own.filter((f) => !front(f));
  const filled = more.some((f) => Object.hasOwn(values, f.key)) || more.some((f) => f.key === problem?.key);
  const [open, setOpen] = useState(() => !!place.ask && !!fields && own.length > 0 && !own.some(front));
  useEffect(() => { if (filled) setOpen(true); }, [filled]);
  // Open by itself while the text is all there is to see, or is what needs looking at.
  const [techSet, setTech] = useState<boolean>();
  const tech = techSet ?? !fields;
  useEffect(() => { if (!read) setTech(true); }, [!read]);
  const text = useRef<HTMLDetailsElement>(null);
  const kept = fields ? unshown(fields, values) : [];
  const needed = (fields ?? []).filter((f) => f.kind === "other" && f.required && !Object.hasOwn(values, f.key)).map((f) => f.label);
  const could = (fields ?? []).filter((f) => f.kind === "other" && !f.inner && !f.required && !Object.hasOwn(values, f.key)).map((f) => f.label);
  const refs = refProblems(fields, values, place.at, place.words);

  const showText = () => { setTech(true); setTimeout(() => text.current?.querySelector("textarea")?.focus(), 0); };
  const set = (key: string, value: unknown) => {
    const now = withValue(last.current, key, value);
    last.current = readInput(now) ?? last.current; // a second edit before the next paint goes on from this one
    onInput(now);
  };
  const field = (f: StepField) => <OneField key={f.key} f={f} value={values[f.key]} place={place} offers={() => offers(f.key)} error={problem?.key === f.key ? sentence(problem.text) : undefined} onChange={(v) => set(f.key, v)} />;

  return (
    <>
      {refs.length > 0 && <ul class="rc-step-refs">{refs.map((r) => <li key={r}>{r} Nothing would be put in there.</li>)}</ul>}
      {!fields && <div class="rc-sub">This action is not installed here, so what it is given shows only as text, under Technical details.</div>}
      {own.length > 0 && (
        <fieldset class="rc-fields" disabled={!read}>
          <legend class="sr-only">What step {n} is given</legend>
          {own.filter(front).map(field)}
          {more.length > 0 && (
            <details class="rc-more" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
              <summary>More details</summary>
              <div class="rc-more-body">{more.map(field)}</div>
            </details>
          )}
        </fieldset>
      )}
      {fields && own.length === 0 && kept.length === 0 && needed.length === 0 && <div class="rc-sub">There is nothing to fill in for this step.</div>}
      {(kept.length > 0 || needed.length > 0) && (
        <div class="rc-kept">
          <span>{[kept.length ? `Also given, kept as it is: ${kept.join(", ")}.` : "", needed.length ? `Still needed: ${needed.join(", ")}.` : ""].filter(Boolean).join(" ")}</span>
          {!tech && <Button size="sm" kind="ghost" onClick={showText}>Show as text</Button>}
        </div>
      )}
      {rest(<details ref={text} class="rc-more" open={tech} onToggle={(e) => { if (e.currentTarget.open !== tech) setTech(e.currentTarget.open); }}>
        <summary>Technical details</summary>
        <div class="rc-more-body">
          <TextArea label="Input (JSON, templates allowed)" value={input} onInput={onInput} rows={Math.min(12, Math.max(3, input.split("\n").length))} mono
            hint={[own.length > 0 ? "The same as the fields above. A change in one shows in the other." : "", could.length ? `This action can also take, here only: ${could.join(", ")}.` : ""].filter(Boolean).join(" ") || undefined}
            error={read ? undefined : `This text can’t be read, so step ${n} can’t be saved yet. Check its quotes, commas and brackets.${own.length ? " The fields wait until it can." : ""}`} />
        </div>
      </details>, tech)}
    </>
  );
}

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function OneField({ f, value, place, offers, error, onChange }: { f: StepField; value: unknown; place: Place; offers: () => Offers; error?: string | undefined; onChange: (v: unknown) => void }) {
  const wrap = (c: ComponentChildren) => <div data-field={f.key}>{c}</div>;
  const usual = f.usual ? `Normally ${f.usual}.` : "";
  const hint = [f.hint, usual].filter(Boolean).join(" ") || undefined;
  if (!fits(f, value)) return null; // named under the fields, with its text
  const common = { name: f.label, label: f.label, place, required: f.required, hint, error };
  switch (f.kind) {
    case "text": case "long":
      return wrap(<TokenField {...common} value={(value as string | undefined) ?? ""} offers={offers} long={f.kind === "long" || String(value ?? "").includes("\n")} onInput={(v) => onChange(v === "" ? undefined : v)} />);
    case "date": return wrap(<DayField f={f} value={value as string | undefined} place={place} offers={offers} hint={hint} error={error} onChange={onChange} />);
    case "number": return wrap(<NumberField {...common} {...(place.ask ? { offers } : {})} value={value as number | string | undefined} onChange={onChange} />);
    case "list": return wrap(<ListField f={f} value={value as string[] | string | undefined} place={place} offers={offers} hint={hint} error={error} onChange={onChange} />);
    case "moment": return wrap(<MomentField {...common} value={value as number | string | undefined} offers={offers} onChange={onChange} />);
    case "found": return wrap(<FoundField {...common} value={value as string | undefined} onChange={onChange} />);
    case "yesno": case "choice": return wrap(<ChoiceField f={f} value={value as string | number | boolean | undefined} place={place} offers={offers} hint={hint} error={error} onChange={onChange} />);
    default: return null;
  }
}

/** What is typed stays as typed ("1." on the way to "1.5"), as long as it still means the number that is kept. */
function NumberField({ value, onChange, ...rest }: { offers?: () => Offers; name: string; label: string; place: Place; required: boolean; hint?: string | undefined; error?: string | undefined; value: number | string | undefined; onChange: (v: number | string | undefined) => void }) {
  const [typed, setTyped] = useState("");
  return <TokenField {...rest} numeric value={numberOf(typed) === value ? typed : String(value ?? "")} onInput={(t) => { setTyped(t); onChange(numberOf(t)); }} />;
}

/** A day: today, tomorrow, one of the recipe's own answers, or one that is picked here and is the same at every run. */
function DayField({ f, value, place, offers, hint, error, onChange }: { f: StepField; value: string | undefined; place: Place; offers: () => Offers; hint?: string | undefined; error?: string | undefined; onChange: (v: unknown) => void }) {
  const text = value === undefined ? undefined : /^\{\{\s*([\w.]+)\s*\}\}$/.exec(value)?.[1];
  const [own, setOwn] = useState(false);
  const paths = ["today", "tomorrow", ...offers().inputs.map((o) => o.path)], day = own || (value !== undefined && !value.includes("{{"));
  const options = [
    { value: NONE, label: f.required ? "Choose…" : "Leave it to the app" },
    ...paths.map((p) => ({ value: p, label: p === "today" ? "The day it runs" : p === "tomorrow" ? "The day after it runs" : `Use “${pathWords(p, place.words)}”` })),
    ...(place.ask ? [{ value: ASK, label: "Ask me each time" }] : []),
    { value: KEPT, label: "A day I pick" },
    ...(value !== undefined && !day && (text === undefined || !paths.includes(text)) ? [{ value: "+", label: text ? `Use “${pathWords(text, place.words)}”` : "As written under Technical details" }] : []),
  ];
  return (
    <>
      <Select label={f.required ? `${f.label} (required)` : f.label} value={day ? KEPT : value === undefined ? NONE : text && paths.includes(text) ? text : "+"} options={options} hint={hint && /YYYY-MM-DD/.test(hint) ? undefined : hint} invalid={!!error}
        onChange={(v) => { if (v === "+") return; if (v === ASK) { const path = place.ask?.(f.label, "day"); setOwn(false); if (path) onChange(`{{${path}}}`); return; } setOwn(v === KEPT); onChange(v === NONE || v === KEPT ? undefined : `{{${v}}}`); }} />
      {day && <DateField ariaLabel={`${f.label}, the day`} value={value && !value.includes("{{") ? value : ""} onInput={(v) => onChange(v || undefined)} />}
      {error && <div class="hint rc-err">{error}</div>}
    </>
  );
}

const MOMENTS: readonly { value: string; label: string }[] = [
  { value: "{{weekAgoMs}}", label: "A week ago" }, { value: "{{monthAgoMs}}", label: "A month ago" }, { value: "{{dayStartMs}}", label: "The start of today" },
  { value: "{{nowMs}}", label: "Now" }, { value: "{{dayEndMs}}", label: "The end of today" }, { value: "{{weekEndMs}}", label: "The end of this week" },
];
/** What a list says under it: its hint and what is wrong with it, together, so a screen reader reads both with the field. */
export const under = (hint: string | undefined, error: string | undefined): ComponentChildren => (error ? <>{hint}<div class={hint ? "hint rc-err" : "rc-err"}>{error}</div></> : hint);

/** A moment, chosen by its name; "Another moment…" is the number itself, or another step's. */
function MomentField({ value, offers, onChange, label, hint, error, required, place, name }: { name: string; label: string; place: Place; required: boolean; hint?: string | undefined; error?: string | undefined; value: number | string | undefined; offers: () => Offers; onChange: (v: unknown) => void }) {
  const [own, setOwn] = useState(false);
  const known = MOMENTS.find((m) => typeof value === "string" && m.value === value.replace(/\s/g, ""));
  const other = own || (value !== undefined && !known);
  return (
    <>
      <Select label={required ? `${label} (required)` : label} value={other ? KEPT : known?.value ?? NONE} hint={under(hint, other ? undefined : error)} invalid={!!error && !other}
        options={[...(value === undefined || !required ? [{ value: NONE, label: required ? "Choose…" : "Leave it to the app" }] : []), ...MOMENTS, { value: KEPT, label: "Another moment…" }]}
        onChange={(v) => { setOwn(v === KEPT); if (v !== KEPT) onChange(v === NONE ? undefined : v); }} />
      {other && <TokenField name={`${name}, another moment`} label="Which moment" place={place} offers={offers} numeric value={String(value ?? "")} hint="A time in milliseconds since 1970, or one an earlier step gives." error={error} onInput={(t) => onChange(numberOf(t))} />}
    </>
  );
}

/** A list that a step before this one finds, by what is in it. */
function FoundField({ value, onChange, label, hint, error, required, place }: { label: string; place: Place; required: boolean; hint?: string | undefined; error?: string | undefined; value: string | undefined; onChange: (v: unknown) => void }) {
  const lists = place.lists ?? [], known = lists.some((l) => l.value === value);
  if (!lists.length && value === undefined) return <div><div class="lbl">{label}{required && <span class="rc-need"> (required)</span>}</div><div class={error ? "hint rc-err" : "hint"}>First add a step before this one that finds things, like “Find my open to-dos”.</div></div>;
  return (
    <>
      <Select label={required ? `${label} (required)` : label} value={value ?? NONE} hint={under(hint, error)} invalid={!!error}
        options={[...(value === undefined ? [{ value: NONE, label: "Choose…" }] : []), ...lists.map((l) => ({ value: l.value, label: `The ${thingsOf(l.key)} step ${l.step + 1} finds` })), ...(value !== undefined && !known ? [{ value, label: `Use “${pathWords(wholePath(value) ?? "", place.words)}”` }] : [])]}
        onChange={(v) => { if (v !== NONE) onChange(v); }} />
    </>
  );
}

function ChoiceField({ f, value, place, offers, hint, error, onChange }: { f: StepField; value: string | number | boolean | undefined; place: Place; offers: () => Offers; hint?: string | undefined; error?: string | undefined; onChange: (v: unknown) => void }) {
  const set: { value: string | number | boolean; label: string }[] = f.kind === "yesno" ? [{ value: true, label: "Yes" }, { value: false, label: "No" }] : [...(f.options ?? [])];
  const text = typeof value === "string" ? /^\{\{\s*([\w.]+)\s*\}\}$/.exec(value)?.[1] : undefined;
  const at = value === undefined ? -1 : set.findIndex((o) => o.value === value);
  // One of the recipe's own inputs can choose, when each of its choices is one this field takes.
  const asked = f.kind === "choice" ? offers().inputs.filter((o) => {
    const i = place.words.inputs.find((x) => x.name === o.path) as { type?: string; options?: string[] } | undefined;
    return o.path !== text && i?.type === "choice" && !!i.options?.length && i.options.every((c) => set.some((s) => s.value === c));
  }) : [];
  const options = [
    ...(value === undefined || !f.required ? [{ value: NONE, label: f.required ? "Choose…" : "Leave it to the app" }] : []),
    ...set.map((o, i) => ({ value: String(i), label: o.label })),
    ...asked.map((o) => ({ value: `{{${o.path}}}`, label: `Use “${o.label}”` })),
    // Anything else that is kept there now: a template, or a choice this version of the app no longer has.
    ...(at < 0 && value !== undefined ? [{ value: KEPT, label: text ? `Use “${pathWords(text, place.words)}”` : String(value) }] : []),
  ];
  return (
    <>
      <Select label={f.required ? `${f.label} (required)` : f.label} value={at >= 0 ? String(at) : value === undefined ? NONE : KEPT} options={options} hint={under(hint, error)} invalid={!!error}
        onChange={(v) => { if (v !== KEPT) onChange(v === NONE ? undefined : v.startsWith("{{") ? v : set[Number(v)]?.value); }} />
    </>
  );
}

/** One field for each text. An empty one is not kept, so a row just added sends nothing until something is written in it. */
function ListField({ f, value, place, offers, hint, error, onChange }: { f: StepField; value: string[] | string | undefined; place: Place; offers: () => Offers; hint?: string | undefined; error?: string | undefined; onChange: (v: unknown) => void }) {
  const kept = value === undefined ? [] : Array.isArray(value) ? value : [value];
  const [rows, setRows] = useState(kept);
  const box = useRef<HTMLFieldSetElement>(null), note = useId();
  const same = (a: readonly string[]) => a.length === kept.length && a.every((x, i) => x === kept[i]);
  const shown = same(rows) || same(rows.filter(Boolean)) ? rows : kept; // changed in the text: that wins
  const put = (next: string[]) => {
    setRows(next);
    const list = next.filter(Boolean);
    if (!same(list) || typeof value === "string") onChange(list.length || f.required ? list : undefined);
  };
  const focus = (i: number) => setTimeout(() => { const all = box.current?.querySelectorAll("textarea"); (all?.[Math.min(i, all.length - 1)] ?? box.current?.querySelector<HTMLElement>(".rc-list-add"))?.focus(); }, 0);
  return (
    <fieldset ref={box} class="rc-fields rc-texts" aria-describedby={error || hint ? note : undefined}>
      <legend class="lbl">{f.label}{f.required && <span class="rc-need"> (required)</span>}</legend>
      {shown.map((t, i) => (
        <TokenField key={i} name={`${f.label}, text ${i + 1}`} value={t} place={place} offers={offers} onInput={(v) => put(shown.map((x, j) => (j === i ? v : x)))}
          trailing={<IconButton icon="x" label={`Remove text ${i + 1} from ${f.label}`} onClick={() => { put(shown.filter((_, j) => j !== i)); focus(i); }} />} />
      ))}
      <div><Button size="sm" icon="plus" class="rc-list-add" label={`Add a text to ${f.label}`} onClick={() => { setRows([...shown, ""]); focus(shown.length); }}>Add</Button></div>
      {error ? <div id={note} class="hint rc-err">{error}</div> : hint && <div id={note} class="hint">{hint}</div>}
    </fieldset>
  );
}
