// The fields of a card, used in place on a person's page and for adding by form. What most people fill is in sight; the rest
// is under More details, open when any of it holds something.
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { Button, Disclosure, Field, IconButton, Select, TextArea, useFieldId } from "@mini/kit";
import { type PlaceForm, placeForm, placeProblem, TheirTimeField } from "./TheirTime";
import { type Contact, LIMITS, type Detail, type Draft, type YearDay } from "../types";

/** A day being filled in: any part can still be missing. */
export interface DayForm { day: string; month: string; year: string }
type ListKey = "phones" | "emails" | "links" | "addresses";
export interface Form extends Omit<Draft, "birthday" | "dates" | "zone"> { bday: DayForm; place: PlaceForm; days: (DayForm & { label: string })[]; tagLine: string; /** The card as it was when its fields were opened: what was typed is a change of this one. */ start?: Contact }

const NO_DAY: DayForm = { day: "", month: "", year: "" };
const dayForm = (d?: YearDay): DayForm => (d ? { day: String(d.day), month: String(d.month), year: d.year ? String(d.year) : "" } : { ...NO_DAY });

export function formOf(c: Draft): Form {
  const { birthday, dates, zone, ...rest } = JSON.parse(JSON.stringify(c)) as Draft;
  const one = (list: Detail[]) => (list.length ? list : [{ value: "" }]);
  return { ...rest, phones: one(rest.phones), emails: one(rest.emails), bday: dayForm(birthday), place: placeForm(zone), days: dates.map((d) => ({ label: d.label, ...dayForm(d) })), tagLine: c.tags.join(", ") };
}

/** The fields of a card that is here already, which may change somewhere else while they are open. */
export const formOfCard = (c: Contact): Form => ({ ...formOf(c), start: c });

function dayOf(d: DayForm): YearDay | undefined {
  const day = Number(d.day), month = Number(d.month), year = Number(d.year);
  // A day with a part missing is passed on as it is typed; the check on the card says what is wrong with it.
  if (!d.day.trim() && !d.month && !d.year.trim()) return undefined;
  return { day, month, ...(d.year.trim() ? { year } : {}) };
}

/** The card the fields make: empty rows gone, words trimmed. */
export function tidyForm(f: Form): Draft {
  const { bday, place, days, tagLine, start: _start, ...rest } = f;
  const list = (l: Detail[]) => l.map((d) => ({ value: d.value.trim(), ...(d.label?.trim() ? { label: d.label.trim() } : {}) })).filter((d) => d.value);
  const d: Draft = { ...rest, name: rest.name.trim(), phones: list(rest.phones), emails: list(rest.emails), links: list(rest.links), addresses: list(rest.addresses),
    tags: [...new Set(tagLine.split(/[,\n]/).map((t) => t.trim().replace(/^#/, "")).filter(Boolean))], dates: [] };
  for (const k of ["nickname", "company", "role", "about"] as const) { const v = d[k]?.trim(); if (v) d[k] = v; else delete d[k]; }
  const b = dayOf(bday);
  if (b) d.birthday = b;
  if (place.zone) d.zone = place.zone;
  for (const x of days) { const day = dayOf(x); if (day) d.dates.push({ label: x.label.trim() || "Date", ...day }); }
  return d;
}

type DayPart = "day" | "month" | "year";
/** Which box is wrong: the birthday (-1) or one of the other days, by its place in the list, and which part of it. */
interface DayWrong { at: number; part: DayPart; text: string }
function dayWrong(f: Form): DayWrong | null {
  for (const [at, what, d] of [[-1, "the birthday", f.bday] as const, ...f.days.map((x, i) => [i, `“${x.label.trim() || "Date"}”`, x] as const)]) {
    const day = dayOf(d);
    if (!day) continue;
    if (!d.day.trim() || !d.month) return { at, part: d.day.trim() ? "month" : "day", text: `Give ${what} a day and a month, or clear it. The year can stay empty.` };
    const most = new Date(day.year || 2000, day.month, 0).getDate();
    if (!Number.isInteger(day.day) || day.day < 1 || day.day > most) return { at, part: "day", text: `Check the day of ${what}: that month has ${most} days.` };
    if (day.year !== undefined && (!Number.isInteger(day.year) || day.year < 1000 || day.year > 9999)) return { at, part: "year", text: `Check the year of ${what}.` };
  }
  return null;
}
/** Why the days, or the place, cannot be kept as typed, in words; null when they can. */
export const dayProblem = (f: Form): string | null => dayWrong(f)?.text ?? placeProblem(f.place);

/** The id of the words under the form that say what is wrong with it. The box they are about points at them. */
export const WRONG_ID = "pp-wrong";

const monthName = new Intl.DateTimeFormat("en", { month: "long" });
const MONTHS = [{ value: "", label: "Month" }, ...Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: monthName.format(new Date(2000, i, 1)) }))];

export function PersonFields({ form, onForm, tags, onSave, withAbout, refused }: { form: Form; onForm: (f: Form) => void; tags: string[]; onSave: () => void; withAbout?: boolean; /** Why it was not saved stands under the form (WRONG_ID). */ refused?: boolean }) {
  const set = (part: Partial<Form>) => onForm({ ...form, ...part });
  const more = !!(form.nickname || form.role || form.links.length || form.addresses.length || form.days.length || form.place.text || form.tagLine || (withAbout && form.about));
  const [open, setOpen] = useState(more);
  const root = useRef<HTMLDivElement>(null);
  // The box that is wrong is marked until it is right.
  const wrong = refused ? dayWrong(form) : null, tidy = refused && !wrong ? tidyForm(form) : null;
  const nameless = !!tidy && !(tidy.name || tidy.emails.length || tidy.phones.length || tidy.company);
  /** A new row takes focus; a removed one hands it to the "Add" button of its group. */
  const focusIn = (group: string, sel: string) => requestAnimationFrame(() => { const all = root.current?.querySelectorAll<HTMLElement>(`[data-group="${group}"] ${sel}`); all?.[all.length - 1]?.focus(); });

  const list = (key: ListKey, title: string, one: string, type: string, kinds: string) => {
    const nameOf = (i: number) => (form[key].length > 1 ? `${one} ${i + 1}` : one);
    const put = (i: number, part: Partial<Detail>) => set({ [key]: form[key].map((x, j) => (j === i ? { ...x, ...part } : x)) });
    return (
    <fieldset class="pp-set" data-group={key}>
      <legend class="lbl">{title}</legend>
      {form[key].map((d, i) => (
        <div class="pp-set-row" key={i}>
          <div class="pp-set-main" data-text={key === "addresses" ? d.value : undefined}>
            {key === "addresses"
              // An address has lines, and a one-line box would drop them.
              ? <textarea class="inp" rows={Math.max(1, d.value.split("\n").length)} spellcheck={false} aria-label={nameOf(i)} value={d.value} onInput={(e) => put(i, { value: e.currentTarget.value })} />
              : <Field type={type} ariaLabel={nameOf(i)} value={d.value} onInput={(value) => put(i, { value })} onEnter={onSave} />}
          </div>
          <input class="inp pp-set-kind" aria-label={`What kind of ${one.toLowerCase()}, such as ${kinds}`} placeholder="Kind" value={d.label ?? ""} maxLength={40}
            onInput={(e) => put(i, { label: e.currentTarget.value })} />
          {/* The one empty row a form starts with has nothing to remove; its place is kept so that the boxes do not move. */}
          <IconButton icon="x" label={`Remove ${one.toLowerCase()}${d.value ? ` ${d.value}` : ""}`} disabled={form[key].length === 1 && !d.value && !d.label && (key === "phones" || key === "emails")}
            onClick={() => {
              const rest = form[key].filter((_, j) => j !== i);
              set({ [key]: rest.length || key === "links" || key === "addresses" ? rest : [{ value: "" }] });
              focusIn(key, ".pp-set-add");
            }} />
        </div>
      ))}
      <Button size="sm" kind="ghost" icon="plus" class="pp-set-add" onClick={() => { set({ [key]: [...form[key], { value: "" }] }); /* An address is a textarea: with "input" alone the keyboard stayed on the button. */ focusIn(key, ".pp-set-main .inp"); }}>{form[key].length ? `Another ${one.toLowerCase()}` : `Add ${/^[aeiou]/i.test(one) ? "an" : "a"} ${one.toLowerCase()}`}</Button>
    </fieldset>
    );
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the shortcut for Save, from any field inside
    <div class="pp-fields" ref={root} onKeyDown={(e) => { /* A box that answers Enter itself has saved already. */ if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing && !e.defaultPrevented) { e.preventDefault(); onSave(); } }}>
      <Field label="Name" invalid={nameless} describedBy={WRONG_ID} value={form.name} onInput={(name) => set({ name })} onEnter={onSave} />
      {list("phones", "Phone", "Phone", "tel", "mobile or work")}
      {list("emails", "Email", "Email", "email", "work or home")}
      <Field label="Company" value={form.company ?? ""} onInput={(company) => set({ company })} onEnter={onSave} />
      <DayFields legend="Birthday" what="birthday" wrong={wrong?.at === -1 ? wrong.part : undefined} value={form.bday} onValue={(bday) => set({ bday })} onEnter={onSave} />
      <Disclosure title="More details" open={open} onToggle={setOpen}>
        <div class="pp-fields-more">
          <Field label="Nickname" value={form.nickname ?? ""} onInput={(nickname) => set({ nickname })} onEnter={onSave} />
          <Field label="Role" value={form.role ?? ""} onInput={(role) => set({ role })} onEnter={onSave} />
          {list("addresses", "Address", "Address", "text", "home or work")}
          <TheirTimeField value={form.place} wrong={refused && !wrong && placeProblem(form.place) ? WRONG_ID : undefined} addresses={form.addresses} onValue={(place) => set({ place })} onEnter={onSave} />
          {list("links", "Links", "Link", "url", "site or profile")}
          <div class="pp-set" data-group="days">
            {form.days.map((d, i) => (
              <DayFields key={i} legend={d.label || "Another date"} what={d.label || "date"} wrong={wrong?.at === i ? wrong.part : undefined} value={d} onValue={(v) => set({ days: form.days.map((x, j) => (j === i ? { ...x, ...v } : x)) })} onEnter={onSave}
                lead={<input class="inp pp-day-name" aria-label="What the date is" placeholder="Wedding day" maxLength={LIMITS.tag} value={d.label} onInput={(e) => set({ days: form.days.map((x, j) => (j === i ? { ...x, label: e.currentTarget.value } : x)) })} />}
                onRemove={() => { set({ days: form.days.filter((_, j) => j !== i) }); focusIn("days", ".pp-set-add"); }} />
            ))}
            <Button size="sm" kind="ghost" icon="plus" class="pp-set-add" disabled={form.days.length >= LIMITS.dates} onClick={() => { set({ days: [...form.days, { label: "", ...NO_DAY }] }); focusIn("days", ".pp-day-name"); }}>Add a date to remember</Button>
          </div>
          <Field label="Tags" value={form.tagLine} onInput={(tagLine) => set({ tagLine })} onEnter={onSave} hint={tags.length ? `Commas between them. In use: ${tags.slice(0, 6).join(", ")}` : "Commas between them, such as family, choir"} />
          {withAbout && <TextArea label="About" value={form.about ?? ""} onInput={(about) => set({ about })} maxLength={LIMITS.about} rows={3} />}
        </div>
      </Disclosure>
    </div>
  );
}

function DayFields({ legend, what, value, onValue, onEnter, lead, onRemove, wrong }: { legend: string; what: string; value: DayForm; wrong?: DayPart | undefined; onValue: (d: DayForm) => void; onEnter: () => void; lead?: ComponentChildren; onRemove?: () => void }) {
  const id = useFieldId("day");
  // The list of months has no place for words, so the box beside it holds them for both.
  const marks = (part: DayPart) => ({ "aria-invalid": wrong === part || undefined, "aria-describedby": wrong && (wrong === part || (part === "day" && wrong === "month")) ? WRONG_ID : undefined });
  return (
    <fieldset class="pp-day" aria-labelledby={id}>
      <legend class={lead ? "sr-only" : "lbl"} id={id}>{legend}</legend>
      {lead}
      <input class="inp pp-day-d" inputMode="numeric" maxLength={2} aria-label={`Day of the ${what}`} placeholder="Day" {...marks("day")} value={value.day} onInput={(e) => onValue({ ...value, day: e.currentTarget.value })} onKeyDown={(e) => { if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) onEnter(); }} />
      <Select ariaLabel={`Month of the ${what}`} value={value.month} invalid={wrong === "month"} options={MONTHS} onChange={(month) => onValue({ ...value, month })} />
      <input class="inp pp-day-y" inputMode="numeric" maxLength={4} aria-label={`Year of the ${what}, if you know it`} placeholder="Year, if known" {...marks("year")} value={value.year} onInput={(e) => onValue({ ...value, year: e.currentTarget.value })} onKeyDown={(e) => { if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) onEnter(); }} />
      {onRemove && <IconButton icon="x" label={`Remove ${what}`} onClick={onRemove} />}
    </fieldset>
  );
}
