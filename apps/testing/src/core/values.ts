// `{{name}}` in an address, a header or a body: which names a text uses, and the text with the values in.
import type { Collection, Req, ValueSet } from "./types";

/** What a name stands for. `empty`: it is there and holds nothing on purpose (an empty cell in a row of values). */
export type Lookup = ((name: string) => string | undefined) & { empty?: (name: string) => boolean };
const PLACE = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** The names a text uses, in order, once each. */
export function namesIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PLACE)) { const n = m[1] ?? ""; if (n && !out.includes(n)) out.push(n); }
  return out;
}

/** The text with every value in place. A name with no value is put in `missing` and stays as it is written. */
export function fill(text: string, look: Lookup, missing: string[], write: (value: string, at: number) => string = (v) => v): string {
  return text.replace(PLACE, (all, name: string, at: number) => {
    if (!name) return all;
    const v = look(name);
    if (v === undefined || (v === "" && !look.empty?.(name))) { if (!missing.includes(name)) missing.push(name); return all; }
    return write(v, at);
  });
}

/** Is `at` inside a JSON string? */
export function inString(text: string, at: number): boolean {
  let open = false;
  for (let i = 0; i < at; i++) { if (text[i] === "\\" && open) i++; else if (text[i] === '"') open = !open; }
  return open;
}

/** Every text of a request that may name a value. */
export const textsOf = (r: Req): string[] => (r.page ? r.page.blanks.map((b) => b.value || `{{${b.name}}}`) : [
  r.url, ...r.headers.filter((h) => !h.off).flatMap((h) => [h.name, h.value]),
  ...(r.body.kind === "form" ? r.body.fields.filter((f) => !f.off).flatMap((f) => [f.name, f.value]) : r.body.kind === "none" ? [] : [r.body.text]),
  ...(r.signIn.as === "none" || r.signIn.item ? [] : [r.signIn.user, r.signIn.secret]),
]);
export const namesOf = (r: Req): string[] => [...new Set(textsOf(r).flatMap(namesIn))];
export const namesOfAll = (c: Collection): string[] => [...new Set(c.requests.flatMap(namesOf))];

/** What was kept from an answer wins over what was typed: it is newer. */
export const lookIn = (set: ValueSet | undefined, kept: Readonly<Record<string, string>>): Lookup => (name) =>
  Object.hasOwn(kept, name) ? kept[name] : set?.values.find((v) => v.name === name)?.value;

export const validName = (name: string): boolean => /^[^{}\s][^{}]{0,59}$/.test(name.trim()) && name.trim() !== "";
