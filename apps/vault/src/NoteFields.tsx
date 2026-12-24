// The fields of a secure note in New item: a ready form (noteForms.ts) or an empty note. Everything typed lives in the New item
// form's own state and goes when that is emptied; nothing is kept here.
import { Chip, ChipGroup, Disclosure } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { Item } from "./core";
import { NOTE_FORMS, noteForm, suggestedName, valueKey, type NoteField, type NoteFormId, type NoteValues } from "./noteForms";

/** Not a word to correct, learn or offer again: a browser's helpers stay away from all of it. */
const quiet = { autoComplete: "off", autoCapitalize: "none", autoCorrect: "off", spellcheck: false } as const;

function MaskedInput({ id, field, value, hideSignal, onInput }: { id: string; field: NoteField; value: string; hideSignal: number; onInput: (value: string) => void }) {
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(false), [hideSignal]);
  const what = field.label.toLowerCase();
  return <div class="input-action short">
    <input {...quiet} id={id} required={field.required} type={shown ? "text" : "password"} value={value} onInput={e => onInput(e.currentTarget.value)} />
    <button type="button" class="use-generated" aria-label={shown ? `Hide ${what}` : `Show ${what}`} onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</button>
  </div>;
}

export function NoteFields({ form: chosen, values, text, name, items, hideSignal, onForm, onValue, onText, onName }: {
  form: NoteFormId;
  values: NoteValues;
  /** The whole note when it is blank; what is written under the fields otherwise. */
  text: string;
  name: string;
  items: Item[];
  /** Changes each time the app is hidden: a value on show is covered then. */
  hideSignal: number;
  onForm: (form: NoteFormId) => void;
  onValue: (key: string, value: string) => void;
  onText: (text: string) => void;
  onName: (name: string) => void;
}) {
  const form = noteForm(chosen);
  const [more, setMore] = useState(false);
  return <>
    <div class="field note-start">
      <span id="vault-note-start">Start from</span>
      <ChipGroup labelledBy="vault-note-start">
        <Chip pressed={!form} onClick={() => onForm("blank")}>Blank</Chip>
        {NOTE_FORMS.map(f => <Chip key={f.id} pressed={f.id === chosen} onClick={() => onForm(f.id)}>{f.label}</Chip>)}
      </ChipGroup>
    </div>
    {form ? <>
      {form.fields.map(field => {
        const key = valueKey(form, field), id = `vault-note-${form.id}-${field.id}`;
        return <div class="field" key={key}>
          <label for={id}>{field.label}</label>
          {field.options ? <select id={id} class="inp" value={values[key] ?? field.options[0]?.[0]} onChange={e => onValue(key, e.currentTarget.value)}>
            {field.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
            : field.masked ? <MaskedInput id={id} field={field} value={values[key] ?? ""} hideSignal={hideSignal} onInput={value => onValue(key, value)} />
            : <input {...quiet} id={id} required={field.required} placeholder={field.placeholder} value={values[key] ?? ""} onInput={e => onValue(key, e.currentTarget.value)} />}
        </div>;
      })}
      <label class="field">Name in the list<input maxLength={500} value={name} placeholder={suggestedName(form, values, items)} onInput={e => onName(e.currentTarget.value)} />
        <small>Left empty, it gets the name shown. Names are not hidden, so leave passwords and codes out.</small></label>
      <Disclosure id="vault-note-more" title="More details" sub="Anything else to keep with it" open={more || !!text} onToggle={setMore}>
        <label class="field">Anything else<textarea value={text} onInput={e => onText(e.currentTarget.value)} rows={3} /></label>
      </Disclosure>
    </> : <>
      <label class="field">Name<input required maxLength={500} value={name} onInput={e => onName(e.currentTarget.value)} placeholder="e.g. Recovery codes" /></label>
      <label class="field">Secure note<textarea required value={text} onInput={e => onText(e.currentTarget.value)} rows={4} /></label>
    </>}
    <p class="transfer-note">This app cannot show a note again once it is saved. To read it, open Settings › Privacy and security › Vault, find it under Notes and press Show. To change it, press Edit there and write the whole note again.</p>
  </>;
}
