// The ready forms a secure note can start from: what each asks, and the plain text it writes. No screen here (NoteFields.tsx).
//
// Mini stores a note as one text, and never hands that text back to Vault. So a form is only a way to write a note well: what is
// saved is lines a person can read in Settings, Vault ("Network: Home"), and nothing says later which form it came from except
// the name. The name is in the list, for Vault and everything else that may list the vault, so a form suggests one from the
// fields marked `named` alone. A field that is worth stealing is never one of those.
import type { Item } from "./core";

export type NoteFormId = "blank" | "wifi" | "licence" | "membership" | "code" | "bank" | "identity";
export interface NoteField {
  id: string;
  /** Asked with, and written before the value in the note. */
  label: string;
  required?: boolean;
  /** Typed hidden, with a button to look at it. Kept exactly as typed: a space can be part of a password. */
  masked?: boolean;
  /** Part of the suggested name. */
  named?: boolean;
  placeholder?: string;
  /** A choice instead of typing. The first one is what an untouched field holds; an empty value is left out of the note. */
  options?: [value: string, label: string][];
}
export interface NoteForm {
  id: Exclude<NoteFormId, "blank">;
  label: string;
  fields: NoteField[];
  /** "Wi-Fi Home", "Gym membership"; `known` is what the named field holds, perhaps nothing yet. */
  name: (known: string) => string;
}
/** What is typed, by form and field, so a value never turns up in another form that has a field of the same name. */
export type NoteValues = Record<string, string>;
export const valueKey = (form: NoteForm, field: NoteField): string => `${form.id}.${field.id}`;

/** "Gym" and "Gym membership" both become "Gym membership". */
const ending = (word: string, alone: string) => (known: string) =>
  !known ? alone : new RegExp(`(^|\\s)${word}$`, "i").test(known) ? known : `${known} ${word}`;
const same = (...words: string[]): [string, string][] => words.map(word => [word, word]);

export const NOTE_FORMS: NoteForm[] = [
  { id: "wifi", label: "Wi-Fi", name: known => !known ? "Wi-Fi" : /wi-?fi/i.test(known) ? known : `Wi-Fi ${known}`, fields: [
    { id: "network", label: "Network", required: true, named: true, placeholder: "The name your phone shows" },
    { id: "password", label: "Password", masked: true },
    { id: "security", label: "Security", options: [["", "Not sure"], ["WPA2 or WPA3", "WPA2 or WPA3 (most homes)"], ...same("WPA", "WEP"), ["None", "None, open to everyone"]] },
  ] },
  { id: "licence", label: "Software licence", name: ending("licence", "Software licence"), fields: [
    { id: "software", label: "Software", required: true, named: true, placeholder: "e.g. Photo editor 5" },
    { id: "key", label: "Licence key", required: true },
    { id: "bought", label: "Bought on", placeholder: "e.g. 12 March 2026" },
    { id: "email", label: "Email", placeholder: "The address it was bought with" },
  ] },
  { id: "membership", label: "Membership", name: ending("membership", "Membership"), fields: [
    { id: "organisation", label: "Organisation", required: true, named: true, placeholder: "e.g. City library" },
    { id: "number", label: "Number", required: true },
    { id: "until", label: "Valid until", placeholder: "e.g. 31 March 2028" },
  ] },
  { id: "code", label: "Code", name: ending("code", "Code"), fields: [
    { id: "for", label: "What it is for", required: true, named: true, placeholder: "e.g. Front door" },
    { id: "code", label: "Code", required: true, masked: true },
  ] },
  { id: "bank", label: "Bank account", name: ending("account", "Bank account"), fields: [
    { id: "bank", label: "Bank", required: true, named: true },
    { id: "holder", label: "Account holder" },
    { id: "number", label: "IBAN or account number", required: true },
    { id: "bic", label: "BIC", placeholder: "Also called SWIFT code" },
  ] },
  { id: "identity", label: "Identity document", name: known => known || "Identity document", fields: [
    { id: "kind", label: "Kind", named: true, options: same("Passport", "Identity card", "Driving licence", "Residence permit", "Health insurance card", "Other document") },
    { id: "number", label: "Number", required: true },
    { id: "until", label: "Valid until", placeholder: "e.g. 31 March 2028" },
  ] },
];
export const noteForm = (id: NoteFormId): NoteForm | undefined => NOTE_FORMS.find(form => form.id === id);

/** What a field holds: what was typed or chosen, else its first choice. One line, so a paste cannot start a line that looks like another field. */
export function fieldValue(form: NoteForm, field: NoteField, values: NoteValues): string {
  const typed = (values[valueKey(form, field)] ?? field.options?.[0]?.[0] ?? "").replace(/[\r\n\u2028\u2029]+/g, " ");
  return field.masked && typed.trim() ? typed : typed.trim();
}

/** The note as a person reads it in Settings: one line for each filled field, then anything else they wrote, after an empty line. */
export function noteText(form: NoteForm, values: NoteValues, more = ""): string {
  const lines = form.fields.flatMap(field => { const value = fieldValue(form, field, values); return value ? [`${field.label}: ${value}`] : []; });
  return [lines.join("\n"), more.trim()].filter(Boolean).join("\n\n");
}

/** The first field that has to be filled and is not: a browser's own check lets a space through. */
export const missingField = (form: NoteForm, values: NoteValues): NoteField | undefined => form.fields.find(field => field.required && !fieldValue(form, field, values));

const MAX_NAME = 80;
/** The name an item gets when none is typed. Numbered when the vault has one like it, so two passports can be told apart. */
export function suggestedName(form: NoteForm, values: NoteValues, items: Item[]): string {
  const known = form.fields.filter(field => field.named).map(field => fieldValue(form, field, values)).filter(Boolean).join(" ");
  const chars = [...known];
  const name = form.name(chars.length > MAX_NAME ? `${chars.slice(0, MAX_NAME - 1).join("").trimEnd()}…` : known);
  const taken = new Set(items.map(item => item.name.toLowerCase()));
  for (let n = 1; ; n++) { const numbered = n === 1 ? name : `${name} ${n}`; if (!taken.has(numbered.toLowerCase())) return numbered; }
}
