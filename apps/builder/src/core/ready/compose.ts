// Writes a ready-made app from its spec (spec.ts): one html page in the format a model writes (app/format.ts), with its tables, its
// script and its plan, so everything that works on a made app works on this one, and a model that is asked to change it reads a page
// with the structure it knows. The script is app.txt, less the parts this app does not use, after the app's own words and choices.
// Pure: no DOM, no Preact.
import type { AppHeader } from "../app/format";
import { applyStyle } from "../app/look";
import { styleOf } from "../app/planread";
import { sanitize } from "../app/sanitize";
import { deriveCaps } from "../app/permissions";
import { readTables, type TableField, TABLES_ATTR, type TableSpec } from "../app/records";
import script from "./app.txt?raw";
import look from "./look.txt?raw";
import type { Js, ListView, ReadySpec, ReadyView } from "./spec";

const isJs = (v: unknown): v is Js => typeof v === "object" && v !== null && typeof (v as Js).js === "string";
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "dueBack" as a person reads it: "Due back". */
const words = (field: string) => capital(field.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").toLowerCase());
const text = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Data as script: keys without quotes, one entry to a line where it is long, pieces of script as they are. */
function print(value: unknown, indent = ""): string {
  if (isJs(value)) return value.js.trim().replace(/\n/g, `\n${indent}`);
  if (Array.isArray(value)) {
    const items = value.map((v) => print(v, `${indent}  `));
    const flat = `[${items.join(", ")}]`;
    return flat.length + indent.length < 150 && !flat.includes("\n") ? flat : `[\n${items.map((i) => `${indent}  ${i},\n`).join("")}${indent}]`;
  }
  if (typeof value === "object" && value !== null) {
    const items = Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${print(v, `${indent}  `)}`);
    const flat = `{ ${items.join(", ")} }`;
    if (items.length === 0) return "{}";
    return flat.length + indent.length < 150 && !flat.includes("\n") ? flat : `{\n${items.map((i) => `${indent}  ${i},\n`).join("")}${indent}}`;
  }
  return JSON.stringify(value);
}

/** app.txt with only the parts in `uses`: whole lines between `//#name` and `//#end`, and pieces between the same marks in a line. */
export function partsOf(source: string, uses: ReadonlySet<string>): string {
  return source
    .replace(/^\/\/#(\w+)\n([\s\S]*?)^\/\/#end\n/gm, (_, name: string, body: string) => (uses.has(name) ? body : ""))
    .replace(/\/\*#(\w+)\*\/(.*?)\/\*#end\*\//g, (_, name: string, body: string) => (uses.has(name) ? body : ""));
}

/** How a field's value is shown on a record's page. */
function shown(f: TableField): string {
  const r = `r.${f.name}`;
  switch (f.type) {
    case "date": return `dateWords(${r})`;
    case "datetime": return `line(dateWords(day(${r})), clock(${r}))`;
    case "yesno": return `${r} ? "Yes" : "No"`;
    case "url": return `website(${r})`;
    case "file": return `attached(${r})`;
    case "link": return `nameOf(${JSON.stringify(f.table)}, ${r})`;
    default: return r;
  }
}

const EMPTY_ART = '<svg class="art" viewBox="0 0 240 160" aria-hidden="true"><use href="#art-empty"></use></svg>';

function viewMarkup(name: string, v: ReadyView, first: boolean, many: boolean): string {
  const open = many ? `  <section data-tab="${name}" id="${name}"${first ? "" : " hidden"}>` : `  <section data-tab="${name}" id="${name}">`;
  const [title, help] = v.empty ?? ["", ""];
  const empty = `    <div class="panel empty" id="${name}-empty" hidden>${EMPTY_ART}<h2>${text(title)}</h2><p>${text(help)}</p></div>`;
  if (v.kind === "summary") return `${open}</section>`;
  if (v.kind === "month") return [open, `    <div class="panel" id="${name}-month"></div>`, "  </section>"].join("\n");
  if (v.kind === "board") return [open, `    <div id="${name}-board"></div>`, empty, "  </section>"].join("\n");
  return [
    open,
    ...(v.quick ? [
      '    <form class="toolbar" id="quick-form">',
      `      <input class="field grow" id="quick-text" aria-label="${text(v.quick.label)}" placeholder="${text(v.quick.hint)}" autocomplete="off">`,
      '      <button class="button primary">Add</button>',
      "    </form>",
    ] : []),
    ...(v.whose ? [`    <label class="toolbar">Whose list is this?<select class="field" id="${name}-whose" aria-label="Your name"></select></label>`] : []),
    `    <div class="toolbar bar" id="${name}-bar">`,
    `      <input class="field grow" type="search" aria-label="Search" placeholder="Search">`,
    ...Object.keys(v.filters ?? {}).map((f) => `      <select class="field" aria-label="${text(f)}"></select>`),
    "    </div>",
    `    <div class="panel rows" id="${name}-list"></div>`,
    ...(v.sweep ? [`    <button class="button sweep" type="button" id="${name}-sweep">${text(v.sweep)}</button>`] : []),
    empty,
    `    <p class="panel none" id="${name}-none" hidden>Nothing fits that. <button class="button" type="button" id="${name}-clear">Show all</button></p>`,
    "  </section>",
  ].join("\n");
}


const RECORD = `
  <!-- The page of one record. Its parts are filled in by drawRecord(). -->
  <section id="record" hidden>
    <button class="button quiet" type="button" id="back"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"></path></svg><span id="back-to">Back</span></button>
    <header class="toolbar">
      <div class="grow"><h2 id="record-name"></h2><p class="sub" id="record-sub"></p></div>
      <div class="toolbar" id="record-quick"></div>
      <button class="button" type="button" id="record-edit">Edit</button>
    </header>
    <div class="figures" id="record-figures"></div>
    <div class="record-body">
      <div class="panel" id="record-facts"></div>
      <div id="record-lists"></div>
//#notes
      <section class="panel" id="notes">
        <h2>Notes</h2>
        <form id="note-form">
          <textarea class="field" id="note-text" rows="2" aria-label="New note" placeholder="What happened, or what to remember"></textarea>
          <button class="button">Add note</button>
        </form>
        <div id="notes-list"></div>
        <p class="sub" id="notes-none" hidden>Notes you add show here with their date, newest first.</p>
      </section>
//#end
    </div>
  </section>`;

const EDITOR = `
<!-- The one form for adding and editing. Its fields come from the tables below. -->
<dialog class="dialog" id="editor" aria-labelledby="editor-name">
  <form id="editor-form">
    <div><h2 id="editor-name"></h2><p class="sub" id="editor-why"></p></div>
    <div id="editor-fields"></div>
    <div class="toolbar">
      <button class="button danger" type="button" id="editor-remove">Remove</button>
      <span class="grow"></span>
      <button class="button quiet" type="button" id="editor-cancel">Cancel</button>
      <button class="button primary">Save</button>
    </div>
  </form>
</dialog>`;

/** Tables whose records belong to one of another: a loan needs an item. Notes are written on the record's own page, so they never wait. */
function firstOf(spec: ReadySpec, tables: readonly TableSpec[]): Record<string, { table: string; by: string }> {
  const notes = new Set(Object.values(spec.pages).flatMap((p) => (p.lists ?? []).filter((l) => l.notes).map((l) => l.table)));
  return Object.fromEntries(tables.flatMap((t) => {
    const link = notes.has(t.name) ? undefined : t.fields.find((f) => f.type === "link" && f.required && f.table);
    return link ? [[t.name, { table: link.table as string, by: link.name }]] : [];
  }));
}

/** The app's own words and choices, above the part of the script every ready-made app shares. */
function config(spec: ReadySpec, tables: readonly TableSpec[], declared: string): string {
  const fieldsOf = (t: string) => tables.find((x) => x.name === t)?.fields ?? [];
  const field = (t: string, f: string): TableField => {
    const found = fieldsOf(t).find((x) => x.name === f);
    if (!found) throw new Error(`${spec.id}: the table ${t} has no field ${f}`);
    return found;
  };
  const views = Object.fromEntries(Object.entries(spec.views).map(([name, v]) => {
    const { label: _l, about: _a, empty: _e, ...rest } = v;
    if (v.kind === "board") return [name, { ...rest, columns: field(v.table, v.by).options }];
    const { quick: _q, sweep: _s, ...kept } = rest as ListView;
    return [name, { ...kept, ...(v.kind === "list" && v.sweep ? { sweep: true } : {}), ...(v.kind === "list" && v.quick ? { quick: true } : {}) }];
  }));
  const pages = Object.fromEntries(Object.entries(spec.pages).map(([t, p]) => {
    const pair = (f: ReadySpec["pages"][string]["facts"][number]) => typeof f === "string" ? `[${JSON.stringify(words(f))}, ${shown(field(t, f))}]` : `[${JSON.stringify(f[0])}, ${f[1].js}]`;
    return [t, {
      sub: p.sub,
      quick: p.quick && Object.fromEntries(p.quick.map((f) => [f, field(t, f).options])),
      figures: p.figures,
      facts: { js: `(r) => [${p.facts.map(pair).join(", ")}]` },
      texts: { js: `(r) => [${p.texts.map(pair).join(", ")}]` },
      lists: p.lists,
    }];
  }));
  const first = firstOf(spec, tables);
  const quick = Object.values(spec.views).find((v): v is ListView => v.kind === "list" && !!v.quick)?.quick;
  const website = tables.some((t) => t.fields.some((f) => f.type === "url")) ? `/** A web address as a button: Mini shows the address and opens it in the browser. */
function website(url) {
  if (!url) return "";
  const said = make("span", "sub");
  return make("span", "", button(url.replace(/^https?:\\/\\/(www\\.)?/, ""), "quiet link", async () => { said.textContent = await mini.open(/^https?:/.test(url) ? url : "https://" + url); }), said);
}` : "";
  const part = (comment: string, name: string, value: unknown) => `// ${comment}\nconst ${name} = ${print(value)};`;
  return [
    "// ---- What this app keeps, and how each thing looks --------------------------------------",
    `// The tables themselves are declared above, in the ${declared} block.`,
    `const TABLES = {\n${Object.keys(spec.tables).map((t) => `  ${t}: mini.table(${JSON.stringify(t)}),\n`).join("")}};`,
    `const MAIN = ${JSON.stringify(spec.main)};`,
    part("One and many of each, and the field that names it.", "WORDS", Object.fromEntries(Object.entries(spec.tables).map(([t, d]) => [t, { one: d.one, ...(Object.values(first).some((f) => f.table === t) ? { a: `${/^[aeiou]/i.test(d.one) ? "an" : "a"} ${d.one}` } : {}), many: d.many, title: d.title }]))),
    ...(spec.helpers ? [`// What this app works out.\n${spec.helpers.js.trim()}`] : []),
    ...(website ? [website] : []),
    part("How a record looks in a list: its second line, its label, the date it is due, and what ticking it changes.", "SHOW", spec.show),
    part('Labels that are not in the accent: "hot" needs attention, "wait" is held up, "calm" is over.', "TONES", spec.tones ?? {}),
    part("The views, in the order of their tabs.", "VIEWS", views),
    part("The page a record opens on. A table that is not here opens in the form.", "PAGES", pages),
    part("What a new record starts with, what cannot be right, and what else changes with a change, by table.", "FRESH", spec.fresh ?? {}),
    `const CHECK = ${print(spec.check ?? {})};`,
    `const AFTER = ${print(spec.after ?? {})};`,
    ...(Object.keys(first).length ? [part("What has to be there before one of these can be added, and the field that points at it.", "FIRST", first)] : []),
    ...(quick ? [part("The record a typed line becomes.", "QUICK", quick.makes)] : []),
    `/** The line under the app's name. */\nconst headline = ${spec.headline.js.trim()};`,
    `/** What the widget shows, from the person's own records: own("${spec.main}"). */\nconst widget = ${spec.widget.js.trim()};`,
    ...(spec.reminders ? [`/** What to be reminded of: the day, when that was last changed, and the words. */\nconst reminders = ${spec.reminders.js.trim()};`] : []),
  ].join("\n\n");
}

/** Examples come in the order of the tables, so one that a link points at is there first. */
const examples = (spec: ReadySpec) => [
  "// ---- Examples ------------------------------------------------------------------------------",
  "// They show until the person adds a first record of their own, and are never saved.",
  ...Object.entries(spec.examples).map(([t, all]) => `TABLES.${t}.examples(${print(all)});`),
].join("\n");

/** The parts of app.txt and of the markup this app uses. */
function usesOf(spec: ReadySpec, tables: readonly TableSpec[], own: string): Set<string> {
  const uses = new Set<string>(Object.keys(firstOf(spec, tables)).length ? ["first"] : []);
  for (const v of Object.values(spec.views)) {
    uses.add(v.kind);
    if (v.kind === "list") for (const k of ["quick", "sweep", "whose"] as const) if (v[k]) uses.add(k);
  }
  if (Object.values(spec.pages).some((p) => p.lists?.some((l) => l.notes))) uses.add("notes");
  if (spec.reminders) uses.add("remind");
  for (const show of Object.values(spec.show)) for (const k of ["bar", "steps"] as const) if (show[k]) uses.add(k);
  if (Object.values(spec.pages).some((p) => p.lists?.some((l) => l.every))) uses.add("every");
  // Helpers an app's own words call.
  for (const [part, call] of [["money", /\bmoney\b/], ["total", /\btotal\(/], ["time", /\b(?:day|clock|dayGroup)\(/], ["photo", /\battached\(/]] as const) if (call.test(own)) uses.add(part);
  return uses;
}

/** The declaration, with a line for each table's words and one for its fields. */
function tablesBlock(spec: ReadySpec): string {
  const all = Object.entries(spec.tables).map(([name, { fields, ...said }]) =>
    `  ${JSON.stringify(name)}: { ${Object.entries(said).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(", ")},\n    "fields": { ${Object.entries(fields).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(", ")} } }`);
  return `<script type="application/json" ${TABLES_ATTR}>\n{\n${all.join(",\n")}\n}\n</script>`;
}

/** The script: small parts first, since the app's own words use them, then what the app keeps, its examples, and what draws it. */
function scriptOf(spec: ReadySpec, own: string, uses: ReadonlySet<string>): string {
  const [parts, rest] = partsOf(script, uses).split("\n// ---- Records ") as [string, string];
  return [parts, own, `// ---- Records ${rest}`.replace("// ---- Views -", `${examples(spec)}\n\n// ---- Views -`)].map((t) => t.trim()).join("\n\n");
}

/** A whole app from a spec: its page, cleaned as every made app's page is, and its header. */
export function composeApp(spec: ReadySpec): { html: string; header: AppHeader } {
  const block = tablesBlock(spec);
  const { tables, problems } = readTables(block);
  if (problems.length) throw new Error(`${spec.id}: ${problems.join(" ")}`);
  const own = config(spec, tables, TABLES_ATTR);
  const uses = usesOf(spec, tables, own);
  const views = Object.entries(spec.views);
  const many = views.length > 1;
  const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${text(spec.name)}</title>
<style>
${partsOf(look, uses).trim()}
</style>
</head>
<body>
<main class="page">
  <header class="toolbar">
    <div class="grow"><h1>${text(spec.name)}</h1><p class="sub" id="headline"></p></div>
    <button class="button primary" type="button" id="add">New ${text((spec.tables[spec.main] as { one: string }).one)}</button>
  </header>
  <div data-mini-team></div>
${many ? `  <nav class="view-tabs" role="tablist" aria-label="Views">\n${views.map(([name, v], i) => `    <button type="button" role="tab" data-view="${name}" aria-selected="${i === 0}">${text(v.label)}</button>\n`).join("")}  </nav>\n` : ""}  <p class="examples" id="examples" hidden>These are examples, so you can look around. They go when you add something of your own.</p>
${views.map(([name, v], i) => viewMarkup(name, v, i === 0, many)).join("\n")}
${partsOf(RECORD.slice(1), uses)}
${uses.has("money") ? '  <div class="sub" id="currency"></div>\n' : ""}</main>
${EDITOR.slice(1)}
${block}
<script>
${scriptOf(spec, own, uses)}
</script>
</body>
</html>`;
  const plan = planOf(spec);
  const html = sanitize(applyStyle(page, styleOf(plan))).html;
  return { html, header: { name: spec.name, description: spec.description, icon: spec.icon, permissions: deriveCaps(html, [], []).caps } };
}

/** The plan kept with the app, in the shape a planner writes (app/prompt.ts), so a later ask to the model carries what the app is. */
export function planOf(spec: ReadySpec): string {
  const { tables } = readTables(tablesBlock(spec));
  const type = (f: TableField) => `${f.name} ${f.type}${f.required ? "!" : ""}${f.options ? ` (${f.options.join(" | ")})` : ""}${f.table ? ` to ${f.table}` : ""}`;
  return [
    `APP: ${spec.name} - ${spec.description}`,
    `FOR: ${spec.plan.who}`,
    `DATA:\n${tables.map((t) => `- ${t.name} (one ${t.one}, named by ${t.title}): ${t.fields.map(type).join(", ")}`).join("\n")}`,
    `VIEWS:\n${Object.values(spec.views).map((v) => `- ${v.label}: ${v.about}`).join("\n")}`,
    `STYLE: ${spec.style}`,
    `FEATURES:\n${spec.plan.features.map((f) => `- ${f}`).join("\n")}`,
    `RULES:\n${spec.plan.rules.map((f) => `- ${f}`).join("\n")}`,
    `STATES:\n${Object.values(spec.views).filter((v) => v.empty).map((v) => `- ${v.label}: ${v.empty?.join(". ")}`).join("\n")}`,
    `MINI: the records are in tables; the widget (${spec.plan.widget}) is saved with save("widget")${spec.reminders ? ' and the reminders with save("reminders")' : ""}, both worked out from the person's own records in tellMini(). Every view is drawn by draw() from the VIEWS, SHOW and PAGES constants at the top of the script: change those first.`,
    `DONE WHEN:\n${spec.plan.doneWhen.map((f, i) => `${i + 1}. ${f}`).join("\n")}`,
  ].join("\n");
}
