// The form of one event template: a new one, or one that is changed. What it has no field for (a label or a place that a newer version
// added) stays on the template. Nothing is kept before Save.
import { useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, Icon, PickContact, Segmented, Select, TextArea, addName } from "@mini/kit";
import { parsePeople } from "./form";
import { DAY_MINUTES, KINDS, KIND_ICON, KIND_LABEL, LIMITS, MINUTE, REPEATS, REPEAT_LABEL, REPEAT_UNIT, isJoinLink, type Person, type Repeat, type WeekStart } from "./model";
import { daysIn, onOf } from "./onDays";
import { shortLength } from "./lengths";
import { WeekdayPick } from "./WeekdayPick";
import { POINTS_MAX, nameOf, pointLines, templateProblem, type EventTemplate, type TemplateFields } from "./templates";

export interface TemplateEditProps {
  template: EventTemplate;
  fresh: boolean;
  me: Person;
  known: Person[];
  weekStart: WeekStart;
  chooseVisibility: boolean;
  onSave: (t: EventTemplate) => Promise<void>;
  onCancel: () => void;
}

const LENGTHS = [15, 30, 45, 60, 90, 120, 180];
const KIND_ITEMS = KINDS.map((k) => ({ value: k, label: <span class="kind-item"><Icon name={KIND_ICON[k]} size={12} />{KIND_LABEL[k]}</span> }));
const REPEAT_OPTIONS = REPEATS.map((r) => ({ value: r, label: REPEAT_LABEL[r] }));
const LENGTH_OPTIONS = [...LENGTHS.map((m) => ({ value: String(m), label: shortLength(m * MINUTE) })), { value: "day", label: "All day" }, { value: "other", label: "Another length" }];
const whole = (s: string): number => (/^\d{1,5}$/.test(s.trim()) ? Number(s.trim()) : Number.NaN);

export function TemplateEdit({ template, fresh, me, known, weekStart, chooseVisibility, onSave, onCancel }: TemplateEditProps) {
  const f = template.fields;
  const [name, setName] = useState(template.name), [title, setTitle] = useState(f.title === template.name ? "" : f.title);
  const [kind, setKind] = useState(f.kind);
  const [length, setLength] = useState(template.days ? "day" : LENGTHS.includes(template.minutes) ? String(template.minutes) : "other");
  const [other, setOther] = useState(String(template.days ? 60 : template.minutes)), [days, setDays] = useState(String(template.days ?? 1));
  const [repeat, setRepeat] = useState<Repeat>(f.repeat ?? "none"), [every, setEvery] = useState(String(f.every ?? 1)), [on, setOn] = useState(template.on ?? "");
  const names = f.attendees.map((p) => p.name).join(", ");
  const [people, setPeople] = useState(names), [link, setLink] = useState(f.link ?? ""), [notes, setNotes] = useState(f.notes ?? "");
  const [points, setPoints] = useState(template.points.join("\n")), [own, setOwn] = useState(!!template.own);
  const [tried, setTried] = useState(false), [failure, setFailure] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  const unit = REPEAT_UNIT[repeat], nth = whole(every.trim() || "1"), manyDays = whole(days), long = whole(other);
  const linkWrong = link.trim() && !isJoinLink(link.trim()) ? "The join link must start with https://" : undefined;
  const lengthWrong = length === "other" && !(long >= LIMITS.minMinutes && long <= DAY_MINUTES) ? `Use a whole number from ${LIMITS.minMinutes} to ${DAY_MINUTES}.`
    : length === "day" && !(manyDays >= 1 && manyDays <= LIMITS.maxDays) ? `Use a whole number from 1 to ${LIMITS.maxDays}.` : undefined;
  const everyWrong = unit && !(nth >= 1 && nth <= LIMITS.every) ? `Use a whole number from 1 to ${LIMITS.every}.` : undefined;
  const made = (): EventTemplate => {
    const { notes: _n, link: _l, repeat: _r, every: _e, count, ...rest } = f, { days: _d, on: _o, own: _w, ...top } = template;
    const repeats = repeat !== "none", called = nameOf(name);
    return {
      ...top, name: called, minutes: length === "day" ? DAY_MINUTES : length === "other" ? long : Number(length), ...(length === "day" ? { days: manyDays } : {}),
      ...(repeat === "weekly" && on ? { on } : {}), ...(own ? { own: true as const } : {}), points: pointLines(points.split("\n")),
      fields: {
        ...rest, title: title.trim() || called, kind, attendees: people === names ? f.attendees : parsePeople(people, [...f.attendees, ...known]).filter((p) => p.id !== me.id),
        ...(notes.trim() ? { notes: notes.trim() } : {}), ...(link.trim() ? { link: link.trim() } : {}),
        ...(repeats ? { repeat } : {}), ...(unit && nth !== 1 ? { every: nth } : {}), ...(repeats && count !== undefined ? { count } : {}),
      } as TemplateFields,
    };
  };
  const nameWrong = tried && !nameOf(name) ? "Give the template a name." : undefined;
  const problem = nameOf(name) && !linkWrong && !lengthWrong && !everyWrong ? templateProblem(made()) : null;
  const save = async () => {
    setTried(true);
    if (busy) return;
    if (!nameOf(name) || linkWrong || lengthWrong || everyWrong || problem) {
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setBusy(true); setFailure(null);
    try { await onSave(made()); } catch (e) { setFailure(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  const count = pointLines(points.split("\n")).length, typedPoints = points.split("\n").filter((l) => l.trim()).length;

  return (
    <Dialog class="tpl-window" title={fresh ? "New template" : "Change template"} sub={fresh ? "What you would fill in each time" : "Events you made from it before stay as they are"} width={520} onClose={onCancel}
      typed={[name, title, kind, length, other, days, repeat, every, on, people, link, notes, points, own]}
      footer={<><span class="grow" /><Button onClick={onCancel} disabled={busy}>Cancel</Button><Button kind="primary" onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : fresh ? "Keep template" : "Save"}</Button></>}>
      <form ref={form} class="event-form tpl-form" onSubmit={(e) => { e.preventDefault(); void save(); }}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.defaultPrevented && !e.isComposing && !e.repeat && e.target instanceof HTMLInputElement && e.target.name !== "tpl-people" && e.target.type !== "checkbox") { e.preventDefault(); void save(); } }}>
        <Field label="Name" value={name} onInput={setName} placeholder="Weekly team meeting" error={nameWrong} />
        <div class="kind-row">
          <span class="lbl">Kind</span>
          <Segmented kind="choice" label="Kind" items={KIND_ITEMS} value={kind} onChange={setKind} />
        </div>
        <div class="tpl-pair">
          <Select label="Length" value={length} options={LENGTH_OPTIONS} onChange={setLength} />
          {length === "other" && <Field label="How long" type="number" value={other} onInput={setOther} error={lengthWrong} trailing={<span class="unit">minutes</span>} />}
          {length === "day" && <Field label="How many days" type="number" value={days} onInput={setDays} error={lengthWrong} trailing={<span class="unit">{days.trim() === "1" ? "day" : "days"}</span>} />}
        </div>
        <div class="tpl-pair">
          <Select label="Repeat" value={repeat} options={REPEAT_OPTIONS} onChange={setRepeat} />
          {unit && <Field label="Every" type="number" value={every} onInput={setEvery} error={everyWrong} trailing={<span class="unit">{every.trim() === "1" || !every.trim() ? unit : `${unit}s`}</span>} />}
        </div>
        {repeat === "weekly" && <div class="tpl-on"><WeekdayPick on={on} weekStart={weekStart} disabled={false} onToggle={(d) => setOn(on.includes(String(d)) ? on.replace(String(d), "") : onOf([...daysIn(on), d]))} />
          {!on && <p class="hint">With no day chosen, it is on the day you start it.</p>}</div>}
        <Field label="People" name="tpl-people" value={people} onInput={setPeople} placeholder="Names, separated by commas"
          trailing={<PickContact onPick={(n) => setPeople(addName(people, n))} />} />
        <TextArea label="What to talk about" value={points} onInput={setPoints} rows={3} placeholder={"What changed since last time\nWhat to decide today"}
          hint={typedPoints > POINTS_MAX ? `The first ${POINTS_MAX} are kept.` : count > 0 ? `${count} ${count === 1 ? "line" : "lines"}, one thing each` : "One thing on each line"} />
        <TextArea label="Notes" value={notes} onInput={setNotes} rows={3} maxLength={LIMITS.notes} placeholder="Agenda, what to bring, what to read first" />
        <Field label="Join link" value={link} onInput={setLink} placeholder="https://" icon="link" error={linkWrong} />
        <Field label="Title of the event" value={title} onInput={setTitle} placeholder={nameOf(name) || "The same as the name"} hint="Leave it empty to use the name" />
        {chooseVisibility && <Checkbox checked={own} onChange={setOwn} label={<span class="kind-item"><Icon name="lock" size={12} />Only me</span>} sub="Nobody else sees the events you make from it." />}
        {tried && problem && <ErrorNote error={problem} />}
        {failure && <ErrorNote error={failure} />}
      </form>
    </Dialog>
  );
}
