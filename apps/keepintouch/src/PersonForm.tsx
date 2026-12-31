// Adding someone, and changing what is kept about them. Only the name is needed; what few people fill in waits under "More details".
import { Button, Chip, ChipGroup, DateField, Disclosure, Field, IconButton, NumberField, Select, TextArea, useKeepFocus, useListMotion, textPx } from "@mini/kit";
import { useKeptForm } from "@mini/kit/src/keptForm";
import { mini } from "@mini/sdk";
import { useRef, useState } from "preact/hooks";
import { CIRCLE_MAX, dateOfParts, type Detail, detailsOf, fold, leapText, STARTER_CIRCLES, type OtherDate } from "./core";
import { MONTHS, monthDayOf, RHYTHMS, yearOf } from "./days";
import { Asked, FormDialog } from "./FormDialog";
import { capital } from "./glances";
import { ReachFields, reachOf, type ReachRow, reachRows } from "./ReachFields";
import type { PersonOut } from "./worker";

export interface FormValues { name: string; circles: string[]; how: string; birthday: string; dates: OtherDate[]; every: string; phones: Detail[]; emails: Detail[]; address: string; lastTalked?: string }

interface Parts { day: number | null; month: string; year: number | null }
const NO_DATE: Parts = { day: null, month: "", year: null };
const partsOf = (date?: string): Parts => { if (!date) return NO_DATE; const md = monthDayOf(date); return { day: Number(md.slice(3)), month: String(Number(md.slice(0, 2))), year: yearOf(date) ?? null }; };
const dateFrom = (p: Parts): string => dateOfParts(p.day, Number(p.month), p.year);

/** A day and a month, and a year only when it is known. */
function DateParts({ legend, hidden, value, onInput }: { legend: string; hidden?: boolean; value: Parts; onInput: (v: Parts) => void }) {
  const leap = value.day === 29 && value.month === "2" ? leapText("02-29") : "";
  return (
    <fieldset class="kt-field">
      <legend class={hidden ? "sr-only" : "lbl"}>{legend}</legend>
      <div class="kt-date">
        <NumberField ariaLabel={`${legend}: day`} placeholder="Day" value={value.day} min={1} max={31} onInput={(day) => onInput({ ...value, day })} width={textPx(64)} />
        <Select ariaLabel={`${legend}: month`} value={value.month} onChange={(month) => onInput({ ...value, month })} width={textPx(128)} options={[{ value: "", label: "Month" }, ...MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))]} />
        <NumberField ariaLabel={`${legend}: year, if you know it`} placeholder="Year, if known" value={value.year} onInput={(year) => onInput({ ...value, year })} width={textPx(118)} />
      </div>
      {leap && <p class="hint">{leap}</p>}
    </fieldset>
  );
}

function CirclePicker({ value, known, fresh, onFresh: setFresh, onChange }: { value: readonly string[]; known: readonly string[]; /** The name of a new circle while it is being written. */ fresh: string | null; onFresh: (v: string | null) => void; onChange: (v: string[]) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const has = (list: readonly string[], c: string) => list.some((x) => x.toLowerCase() === c.toLowerCase());
  const all = [...value, ...STARTER_CIRCLES, ...known].filter((c, i, list) => list.findIndex((x) => x.toLowerCase() === c.toLowerCase()) === i);
  const shown = [...all].sort((a, b) => Number(has(STARTER_CIRCLES, b)) - Number(has(STARTER_CIRCLES, a))).slice(0, Math.max(10, value.length + 3));
  const flip = (c: string) => onChange(has(value, c) ? value.filter((x) => x.toLowerCase() !== c.toLowerCase()) : [...value, c]);
  const done = () => { setFresh(null); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(".kt-new")?.focus()); };
  const add = () => { const c = fresh?.trim(); if (c && !has(value, c)) onChange([...value, c]); done(); };
  return (
    <div ref={box} class="kt-field">
      <span class="lbl" id="kt-circles">Groups</span>
      <ChipGroup labelledBy="kt-circles">
        {shown.map((c) => <Chip key={c} pressed={has(value, c)} onClick={() => flip(c)}>{c}</Chip>)}
        {fresh === null && <Chip class="kt-new" icon="plus" onClick={() => setFresh("")}>New group</Chip>}
      </ChipGroup>
      {fresh !== null && (
        // biome-ignore lint/a11y/noStaticElementInteractions: Enter and Escape here are about the small field, not the whole form
        <div class="kt-add" data-own-escape="" onKeyDown={(e) => { if (e.key === "Enter") e.stopPropagation(); if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); done(); } }}>
          <Asked><Field ariaLabel="Name of the new group" placeholder="Climbing club" value={fresh} onInput={(v) => setFresh(v.slice(0, CIRCLE_MAX))} onEnter={add} /></Asked><Button onClick={add}>Add group</Button>
        </div>
      )}
    </div>
  );
}

interface EditDate { key: number; title: string; parts: Parts; yearly: "yearly" | "once" }

export function PersonForm({ person, start = "", group = "", toBirthday, known, names, today, onSave, onClose }: { person?: PersonOut; /** The name somebody new begins with. */ start?: string; /** The group the list was showing: somebody added there starts in it. */ group?: string; /** Opened to write their birthday down. */ toBirthday?: boolean; known: readonly string[]; names: readonly string[]; today: string; onSave: (v: FormValues) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(person?.name ?? start);
  const [circles, setCircles] = useState<string[]>(person?.circles ?? (group ? [group] : [])), [fresh, setFresh] = useState<string | null>(null);
  const [birthday, setBirthday] = useState(partsOf(person?.birthday));
  const [every, setEvery] = useState<string>(person?.every ?? "none");
  const [last, setLast] = useState("");
  const [how, setHow] = useState(person?.how ?? "");
  const [dates, setDates] = useState<EditDate[]>((person?.dates ?? []).map((d, key) => ({ key, title: d.title, parts: partsOf(d.date), yearly: d.yearly ? "yearly" : "once" })));
  const [phones, setPhones] = useState(reachRows(detailsOf(person?.contact ?? {}, "phone"))), phone = phones[0]?.value ?? "";
  const [emails, setEmails] = useState(reachRows(detailsOf(person?.contact ?? {}, "email"))), email = emails[0]?.value ?? "";
  /** Words that were kept before there could be several are those of the first one. */
  const rowsBack = (rows: ReachRow[], one: string): ReachRow[] => (rows[0] && rows[0].value !== one ? [{ ...rows[0], value: one }, ...rows.slice(1)] : rows);
  const [address, setAddress] = useState(person?.contact?.address ?? "");
  const nextKey = useRef(dates.length), dateRows = useRef<HTMLDivElement>(null);
  const kept = useKeptForm(mini, person ? `edit:${person.id}` : "add", name.trim(), { name, circles, birthday, every, last, how, dates, phone, phones, email, emails, address }, (v) => {
    setName(v.name); setCircles(v.circles); setBirthday(v.birthday); setEvery(v.every); setLast(v.last); setHow(v.how); setDates(v.dates); setPhones(rowsBack(v.phones, v.phone)); setEmails(rowsBack(v.emails, v.email)); setAddress(v.address);
    nextKey.current = Math.max(0, ...v.dates.map((d) => d.key + 1));
  }, person ? {} : { name: "" });
  useKeepFocus(dateRows);
  useListMotion(dateRows, dates.map((d) => String(d.key)));

  // A row nobody filled in is not a date.
  const filled = dates.filter((d) => d.title.trim() || d.parts.day !== null || d.parts.month || d.parts.year !== null);
  // The name of a new group that was typed and not added yet goes with the rest.
  const typed = fresh?.trim(), groups = typed && !circles.some((c) => c.toLowerCase() === typed.toLowerCase()) ? [...circles, typed] : circles;
  const save = () => onSave({
    name, circles: groups, how, birthday: dateFrom(birthday), every, phones: reachOf(phones), emails: reachOf(emails), address, ...(!person && every !== "none" && last ? { lastTalked: last } : {}),
    dates: filled.map((d) => ({ title: d.title, date: dateFrom(d.parts), yearly: d.yearly === "yearly" })),
  });
  const change = (key: number, v: Partial<EditDate>) => setDates((all) => all.map((d) => (d.key === key ? { ...d, ...v } : d)));
  const taken = !!name.trim() && names.some((n) => fold(n) === fold(name.trim()) && n !== person?.name);
  return (
    <FormDialog kept={kept} title={person ? "Edit person" : "Add person"} width={440} save={person ? "Save changes" : "Add person"} first={toBirthday ? '[aria-label="Birthday: day"]' : undefined} typed={[name, circles, fresh ?? "", birthday, every, last, how, filled.map(({ key: _key, ...d }) => d), reachOf(phones), reachOf(emails), address]} onSave={async () => save()} onClose={onClose}>
      {(wrong) => <>
      <Field label="Name" {...wrong} invalid={wrong.invalid && !name.trim()} value={name} onInput={setName} autoFocus={!toBirthday} hint={taken ? "Someone with this name is here already. A surname helps to tell them apart." : undefined} />
      <CirclePicker value={circles} known={known} fresh={fresh} onFresh={setFresh} onChange={setCircles} />
      <DateParts legend="Birthday" value={birthday} onInput={setBirthday} />
      <div class="kt-field">
        <Select label="How often you want to talk" value={every} onChange={setEvery} width={textPx(200)} options={[{ value: "none", label: "Not set" }, ...RHYTHMS.map((r) => ({ value: r.id as string, label: capital(r.text) }))]} />
        {every !== "none" && <p class="hint">When that time has passed, they show under “Say hello”.</p>}
      </div>
      {!person && every !== "none" && <DateField label="Last talked (optional)" value={last} max={today} onInput={setLast} width={textPx(170)} />}
      <Disclosure key={String(kept.back)} title="More details" defaultOpen={!!(how || dates.length || phone || email || address)}>
        <div class="kt-form">
          <Field label="How you know them" value={how} onInput={setHow} placeholder="From the climbing club" />
          <div ref={dateRows} class="kt-field">
            <span class="lbl">Other dates</span>
            {dates.map((d) => (
              <div key={d.key} data-flip-key={d.key} class="kt-other">
                <div class="kt-add"><Asked on={d.key >= (person?.dates.length ?? 0)}><Field ariaLabel="What the date is" placeholder="Wedding anniversary" value={d.title} onInput={(title) => change(d.key, { title })} /></Asked><IconButton icon="x" label={`Remove ${d.title || "this date"}`} onClick={() => setDates((all) => all.filter((x) => x.key !== d.key))} /></div>
                <DateParts legend={d.title || "Date"} hidden value={d.parts} onInput={(parts) => change(d.key, { parts })} />
                <Select ariaLabel={`How often: ${d.title || "this date"}`} value={d.yearly} onChange={(yearly) => change(d.key, { yearly })} width={textPx(128)} options={[{ value: "yearly", label: "Every year" }, { value: "once", label: "Only once" }]} />
              </div>
            ))}
            <span><Button size="sm" icon="plus" onClick={() => setDates((all) => [...all, { key: nextKey.current++, title: "", parts: NO_DATE, yearly: "yearly" }])}>Add a date</Button></span>
          </div>
          <ReachFields kind="phone" rows={phones} onChange={setPhones} />
          <ReachFields kind="email" rows={emails} onChange={setEmails} />
          <TextArea label="Address" value={address} onInput={setAddress} rows={2} />
        </div>
      </Disclosure>
      </>}
    </FormDialog>
  );
}
