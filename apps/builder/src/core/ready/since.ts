// What a ready-made app has gained since somebody took it (docs/design/builder-ready.md, "Apps people already use"). An app is a copy: it
// stays as it was when a later Mini brings a better one. This finds what the app of today has and this one does not, and puts it in: files and
// pictures kept with a record and work that comes back, which are words in the declaration (a composed page draws its fields from it and Mini
// does the rest), and views of a list, selecting several and an order by hand, which are a few lines of the script that all these apps share. No model runs,
// and no record is touched. What the person hid, took away, named or had changed stays as they have it. Pure.
import { readTables, type TableField, type TableSpec } from "../app/records";
import { type Def, declare, declared, plainName, readFields } from "../fieldsEdit";
import type { Idea } from "../ideas";

export interface Gained { html: string; idea: Idea }

const low = (label: string) => (/^[A-Z]{2}/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1));
const and = (parts: readonly string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "");
const an = (one: string) => `${/^[aeiou]/i.test(one) ? "an" : "a"} ${one}`;

type Lines = readonly (readonly [was: string, now: string])[];
/** After the list is searched, before it is drawn. */
const SELECT: Lines = [["    .sort(v.sort);\n  const box = $(`${name}-list`);\n", "    .sort(v.sort);\n  now.views.shown(found);\n  const box = $(`${name}-list`);\n"]];
/**
 * What the shared script of these apps (app.txt) learned later, as the lines before and after. Put in only when every line is there once, as
 * Mini wrote it, so a list that was changed stays as it is. `has`: how a page that has it already is known.
 */
export const SCRIPT_STEPS: readonly { key: string; words: string; has: string; lines: Lines }[] = [
  {
    key: "views", words: "save a list's search and filters as a view, select several at once", has: "savedViews(",
    lines: [
      ["  bar.hidden = all.length < (v.quick ? 15 : 4); // a short list needs no search\n", "  now.views.sync();\n"],
      ["    select.hidden = values.length < 2;\n  }\n", "    select.hidden = values.length < 2;\n  }\n  bar.hidden = !now.views.look() && all.length < (v.quick ? 15 : 4); // a short list needs no search\n"],
      ["  const search = bar.querySelector(\"input\");\n", ""],
      ["  search.addEventListener(\"input\", () => { now.text = search.value; draw(); });\n", ""],
      ["  $(`${name}-clear`).addEventListener(\"click\", () => { now.text = search.value = \"\"; now.picks = {}; draw(); search.focus(); });\n",
        "  now.views = savedViews({ table: v.table, at: name, list: now, bar, draw }); // Mini's\n  $(`${name}-clear`).addEventListener(\"click\", () => { now.views.leave(); draw(); bar.querySelector(\"input\").focus(); });\n"],
      ...SELECT,
    ],
  },
  { key: "select", words: "select several from a list at once", has: "now.views.shown(", lines: SELECT },
  {
    key: "hand", words: "order a list by hand", has: "now.views.order(",
    lines: [
      ["  const found = all\n", "  const found = now.views.order(all\n"],
      ["    .sort(v.sort);\n  now.views.shown(found);\n", "    .sort(v.sort), v.group);\n  now.views.shown(found);\n"],
      ["{ group: v.group, ", "{ group: now.views.group(v.group), "],
      ["  $(`${name}-none`).hidden = all", "  now.views.dress(box);\n  $(`${name}-none`).hidden = all"],
      ["  $(\"record-edit\").hidden = ", "  savedViews.pin?.(table, id);\n  $(\"record-edit\").hidden = "],
    ],
  },
  {
    key: "archived", words: "count archived records in the summary when you want to", has: "countOld(",
    lines: [
      ["const rows = (table) => [...once(table, () => TABLES[table].all())];\n", "const rows = (table) => [...once(table === withOld ? `all ${table}` : table, () => [...TABLES[table].all(), ...(table === withOld ? TABLES[table].archived() : [])])];\n/** The table a summary counts the archived ones of, while it is drawn. */\nlet withOld = \"\";\n"],
      ["once(`${table} ${field}`, () =>", "once(`${table} ${field} ${table === withOld}`, () =>"],
      ["function drawSummary(name, v) {\n", "/** What was archived is in no figure, until somebody asks for it. */\nfunction countOld(name, { table }) {\n  const old = TABLES[table].archived?.().length, key = `${name}-archived`, on = Boolean(old && load(key, \"\"));\n  withOld = on ? table : \"\";\n  if (!old) return null;\n  const words = count(old, `archived ${WORDS[table].one}`, `archived ${WORDS[table].many}`);\n  const press = button(`${on ? \"Leave\" : \"Count\"} ${old === 1 ? \"it\" : \"them\"}${on ? \" out\" : \"\"}`, \"quiet\", () => { save(key, on ? \"\" : \"yes\"); draw(); });\n  press.dataset.key = key;\n  return make(\"p\", \"toolbar sub\", `${words} ${on ? \"\" : \"not \"}counted here.`, press);\n}\nfunction drawSummary(name, v) {\n  const old = countOld(name, v);\n"],
      ["    make(\"div\", \"figures\", ...figures.map(figure)),\n", "    make(\"div\", \"figures\", ...figures.map(figure)),\n    ...[old].filter(Boolean),\n"],
      ["[make(\"p\", \"sub\", l.empty)]))),\n  );\n}\n", "[make(\"p\", \"sub\", l.empty)]))),\n  );\n  withOld = \"\";\n}\n"],
    ],
  },
];

/** The page with a step's lines in it; null when it has them, or one of the lines they go in place of is not there as it was. */
function stepped(html: string, step: (typeof SCRIPT_STEPS)[number]): string | null {
  if (html.includes(step.has) || (step.key === "select" && !html.includes("savedViews("))) return null;
  let out = html;
  for (const [was, now] of step.lines) {
    if (out.split(was).length !== 2) return null;
    out = out.replace(was, () => now);
  }
  return out;
}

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
      take(t, add(back, `repeat: ${[to.repeats?.date ?? back.repeat.date, ...clear].join(" | ")}`), `let ${an(t.one)} come back every day, week or month`, back.name, true);
    }
  }
  let out = said.length ? declare(html, defs) : html;
  for (const step of SCRIPT_STEPS) {
    const next = versions.some((v) => v.includes(step.has)) ? null : stepped(out, step);
    if (next === null) continue;
    out = next;
    said.push(step.words);
    keys.push(step.key);
  }
  if (!said.length) return null;
  const words = and(said.flatMap((s) => s.split(/, (?=select )/)));
  return {
    html: out,
    idea: { id: "gained", key: `gained:${keys.join(",")}`, ask: words.charAt(0).toUpperCase() + words.slice(1), why: `The ready-made ${name} has this now. It goes into your app as it is, and what you put in stays.` },
  };
}
