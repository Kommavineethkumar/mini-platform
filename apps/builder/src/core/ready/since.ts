// What a ready-made app has gained since somebody took it (docs/design/builder-ready.md, "Apps people already use"). An app is a copy: it
// stays as it was when a later Mini brings a better one. Two things work in it without a word of its script being changed, since a
// composed page draws its fields from its declaration and Mini does the rest: files and pictures kept with a record, and work that comes
// back. This finds which of the two the app of today has and this one does not, and writes them into the declaration. No model runs, and
// no record is touched. Whatever the person hid, took away or named themselves stays as they have it. Pure.
import { readTables, type TableField, type TableSpec } from "../app/records";
import { type Def, declare, declared, plainName, readFields } from "../fieldsEdit";
import type { Idea } from "../ideas";

export interface Gained { html: string; idea: Idea }

const low = (label: string) => (/^[A-Z]{2}/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1));
const and = (parts: readonly string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "");
const an = (one: string) => `${/^[aeiou]/i.test(one) ? "an" : "a"} ${one}`;

/**
 * `html`: the app as it is. `today`: the same ready-made app, as it is offered now. `versions`: every page kept of the app, so that what
 * was in one of them and is gone is not offered again. Null when there is nothing to add, or the page draws its fields in a way of its own.
 */
export function gainedSince(html: string, today: string, name: string, versions: readonly string[] = []): Gained | null {
  if (!readFields(html)?.byHand) return null;
  const theirs = readTables(html).tables, had = versions.flatMap((v) => readTables(v).tables), now = declared(today);
  let defs = declared(html);
  if (!defs || !now) return null;
  const said: string[] = [], keys: string[] = [];
  /** Takes a change of one table when the declaration still reads well with it. */
  const take = (t: TableSpec, change: (def: Def) => Def, words: string, key: string, comes = false): boolean => {
    const next = { ...defs, [t.name]: change((defs as Record<string, Def>)[t.name] as Def) };
    const read = readTables(declare(html, next));
    if (read.problems.length || (comes && !read.tables.find((x) => x.name === t.name)?.repeats)) return false;
    defs = next;
    said.push(words);
    keys.push(`${t.name}.${key}`);
    return true;
  };
  for (const to of readTables(today).tables) {
    const t = theirs.find((x) => x.name === to.name), def = now[to.name];
    if (!t || !def) continue;
    const known = (f: string) => [t, ...had.filter((x) => x.name === t.name)].some((x) => [...x.fields, ...(x.hidden ?? [])].some((o) => o.name.toLowerCase() === f.toLowerCase() || o.moved?.some((m) => m.name === f)));
    const add = (f: TableField, type: string) => (d: Def): Def => ({
      ...d, fields: { ...d.fields, [f.name]: type }, added: [...(d.added ?? []), f.name],
      ...(f.label && f.label !== plainName(f.name) ? { labels: { ...d.labels, [f.name]: f.label } } : {}),
    });
    const files = t.fields.filter((f) => f.type === "file"), asked = to.fields.find((f) => f.type === "file" && f.many);
    if (asked && !files.length && !known(asked.name)) take(t, add(asked, "files"), `keep ${low(asked.label ?? plainName(asked.name))} with each ${t.one}`, asked.name);
    // One picture becomes the first of several. A script that reads the field itself was written for one, so there it stays one.
    const one = files.find((f) => f.name === asked?.name && !f.many && !f.moved);
    if (one && asked && !new RegExp(`\\.${one.name}\\b`).test(html) && !versions.some((v) => readTables(v).tables.some((x) => x.name === t.name && x.fields.some((f) => f.name === one.name && f.many)))) {
      const label = one.label ?? asked.label;
      take(t, (d) => ({ ...d, fields: { ...d.fields, [one.name]: String(d.fields[one.name]).replace(/^\s*file/, "files") }, ...(label ? { labels: { ...d.labels, [one.name]: label } } : {}) }),
        `keep several ${low(asked.label ?? plainName(asked.name))} with each ${t.one}`, `${one.name}s`);
    }
    const back = to.fields.find((f) => f.repeat);
    if (back?.repeat && !t.repeats && !known(back.name)) {
      const clear = back.repeat.clear.filter((f) => t.fields.some((x) => x.name === f && !x.works));
      take(t, add(back, `repeat: ${[to.repeats?.date ?? back.repeat.date, ...clear].join(" | ")}`), `let ${an(t.one)} come back every day, week, month or year`, back.name, true);
    }
  }
  if (!said.length) return null;
  const words = and(said);
  return {
    html: declare(html, defs),
    idea: { id: "gained", key: `gained:${keys.join(",")}`, ask: words.charAt(0).toUpperCase() + words.slice(1), why: `The ready-made ${name} has this now. It goes into your app as it is, and what you put in stays.` },
  };
}
