// The words of a selection, and what of it can be copied. Pure.
import { emailKey, fold, phoneKey } from "../core/keys";
import type { Contact, PeopleActions } from "../types";
import type { Form } from "./PersonFields";
import { peopleSaid } from "./words";

/** One plain address, as a To line takes it. What was typed another way ("asha at example") would break the whole line. */
const ADDRESS = /^[^\s@<>()[\]\\",;:]+@[^\s@<>()[\]\\",;:]+$/;

export type CopyKind = "email" | "phone";
/** The first email address or phone number of each person; two people who share one get it once. `none`: people without any. */
export function oneEach(people: Contact[], kind: CopyKind): { values: string[]; none: number } {
  const found = new Map<string, string>();
  let none = 0;
  for (const c of people) {
    const value = (kind === "email" ? c.emails.map((d) => d.value.trim()).find((v) => ADDRESS.test(v)) : c.phones.map((d) => d.value.trim()).find(Boolean)) ?? "";
    if (!value) { none++; continue; }
    const key = kind === "email" ? emailKey(value) : phoneKey(value) || value;
    if (!found.has(key)) found.set(key, value);
  }
  return { values: [...found.values()], none };
}

const hasNone = (n: number, what: string) => (n ? `${peopleSaid(n)} ${n === 1 ? "has" : "have"} no ${what}.` : "");
/** Sentences for a toast: one alone goes without its full stop, as the app's other toasts do. */
const sentences = (...all: string[]): string => { const said = all.filter(Boolean); return said.length === 1 ? (said[0] ?? "").replace(/\.$/, "") : said.join(" "); };
/** "Copied 3 email addresses. 1 person has no email address." */
export function copiedSaid(kind: CopyKind, count: number, none: number): string {
  const what = kind === "email" ? "email address" : "phone number";
  return sentences(`Copied ${count} ${what}${count === 1 ? "" : kind === "email" ? "es" : "s"}.`, hasNone(none, what));
}

/** The first names of a selection, and how many more there are: never "and 1 more", which is no shorter than the name. */
export function namesInSight(names: string[], most: number): { names: string[]; more: number } {
  return names.length <= most + 1 ? { names, more: 0 } : { names: names.slice(0, most), more: names.length - most };
}

/** What a tag on several people did, and why it did not reach the others. */
export function taggedSaid(tag: string, adding: boolean, r: Pick<PeopleActions["people.tag.v1"]["output"], "changed" | "same" | "full">): string {
  if (!adding) return r.changed ? `Took “${tag}” off ${peopleSaid(r.changed)}` : `No one selected has “${tag}”`;
  const full = r.full ? `${peopleSaid(r.full)} ${r.full === 1 ? "has" : "have"} no room for another tag.` : "";
  if (!r.changed) return full && !r.same ? `Not added. ${full}` : full ? `${peopleSaid(r.same)} had “${tag}” already. ${full}` : `Everyone selected has “${tag}” already`;
  return sentences(`Added “${tag}” to ${peopleSaid(r.changed)}.`, r.same ? `${peopleSaid(r.same)} had it already.` : "", full);
}

/** A card that is being edited while its tags change here: its line of tags follows, so that saving it does not undo this. */
export function formWithTag(form: Form, tag: string, adding: boolean): Form {
  const line = form.tagLine.split(/[,\n]/).map((t) => t.trim()).filter(Boolean), is = (t: string) => fold(t.replace(/^#/, "")) === fold(tag);
  if (adding ? line.some(is) : !line.some(is)) return form;
  return { ...form, tagLine: (adding ? [...line, tag] : line.filter((t) => !is(t))).join(", ") };
}
