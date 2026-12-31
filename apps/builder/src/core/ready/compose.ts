// Writes a ready-made app from its spec (spec.ts): one html page in the format a model writes (app/format.ts), with its tables, its
// script and its plan, so everything that works on a made app works on this one, and a model that is asked to change it reads a page
// with the structure it knows. The script is app.txt, less the parts this app does not use, after the app's own words and choices.
// Pure: no DOM, no Preact.
import type { AppHeader } from "../app/format";
import { applyStyle } from "../app/look";
import { quickPlans } from "../app/quickActs";
import { styleOf } from "../app/planread";
import { sanitize } from "../app/sanitize";
import { deriveCaps } from "../app/permissions";
import { readTables, type TableField, TABLES_ATTR, type TableSpec, typeWord } from "../app/records";
import { glyphBody } from "../appIcon";
import { applyArt, EMPTY_ART } from "../draw/pictureArt";
import { tablesText, WEBSITE } from "./declare";
import { emptyPicture, THINGS } from "./picture";
import script from "./app.txt?raw";
import look from "./look.txt?raw";
import type { Js, ListView, ReadySpec, ReadyView } from "./spec";

const isJs = (v: unknown): v is Js => typeof v === "object" && v !== null && typeof (v as Js).js === "string";
const text = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Data as script: keys without quotes, one entry to a line where it is long, pieces of script as they are. */
export function print(value: unknown, indent = ""): string {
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

const ART = `<svg class="art" viewBox="0 0 240 160" aria-hidden="true"><use href="#${EMPTY_ART}"></use></svg>`;

export function viewMarkup(name: string, v: ReadyView, first: boolean, many: boolean): string {
  const open = many ? `  <section data-tab="${name}" id="${name}"${first ? "" : " hidden"}>` : `  <section data-tab="${name}" id="${name}">`;
  const [title, help] = v.empty ?? ["", ""];
  const empty = `    <div class="panel empty" id="${name}-empty" hidden>${ART}<h2>${text(title)}</h2><p>${text(help)}</p><button class="button primary" type="button" data-add hidden></button></div>`;
  const top = v.top ? [`    <div id="${name}-top"></div>`] : [];
  if (v.kind === "summary") return `${open}</section>`;
  if (v.kind === "month") return [open, ...top, `    <div class="panel" id="${name}-month"></div>`, "  </section>"].join("\n");
  if (v.kind === "board") return [open, ...top, `    <div id="${name}-board"></div>`, empty, "  </section>"].join("\n");
  return [
    open,
    ...(v.quick ? [
      `    <form class="toolbar" id="quick-form" data-mini-needs="add ${v.table}">`,
      `      <input class="field grow" id="quick-text" aria-label="${text(v.quick.label)}" placeholder="${text(v.quick.hint)}" autocomplete="off">`,
      '      <button class="button primary">Add</button>',
      "    </form>",
    ] : []),
    ...top,
    ...(v.whose ? [`    <label class="toolbar">Whose list is this?<select class="field" id="${name}-whose" aria-label="Your name"></select></label>`] : []),
    `    <div class="toolbar bar" id="${name}-bar">`,
    `      <input class="field grow" type="search" aria-label="Search" placeholder="Search">`,
    ...Object.keys(v.filters ?? {}).map((f) => `      <select class="field" data-filter="${text(f)}" aria-label="${text(f)}"></select>`),
    "    </div>",
    `    <div class="panel rows" id="${name}-list"></div>`,
    ...(v.sweep ? [`    <button class="button sweep" type="button" id="${name}-sweep">${text(v.sweep)}</button>`] : []),
    empty,
    `    <p class="panel none" id="${name}-none" hidden>Nothing fits that. <button class="button" type="button" id="${name}-clear">Show all</button></p>`,
    "  </section>",
  ].join("\n");
}


const RECORD = `
  <!-- The page of one record, filled in by drawRecord(). -->
  <section id="record" hidden>
    <button class="button quiet" type="button" id="back"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"></path></svg><span id="back-to">Back</span></button>
    <header class="toolbar">
      <span id="record-lead"></span>
      <div class="grow"><h2 id="record-name"></h2><p class="sub" id="record-sub"></p><p class="sub" id="record-due"></p></div>
      <div class="toolbar"><div class="toolbar" id="record-quick"></div>
      <button class="button" type="button" id="record-open"></button><button class="button" type="button" id="record-hand">Hand over…</button>
      <button class="button" type="button" id="record-history">History</button>
      <button class="button" type="button" id="record-remind">Reminders…</button>
      <button class="button" type="button" id="record-edit">Edit</button></div>
    </header>
//#why
    <p class="sub" id="record-why"></p>
//#end
    <div class="figures" id="record-figures"></div>
    <div id="record-steps"></div>
    <div class="record-body">
      <div class="panel" id="record-facts"></div>
      <div id="record-lists"></div>
//#notes
      <section class="panel" id="notes">
        <h2>Notes</h2>
        <form id="note-form" data-mini-needs="add notes">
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
<!-- The form for adding and editing. Its fields come from the tables below. -->
<dialog class="dialog" id="editor" aria-labelledby="editor-name">
  <form id="editor-form">
    <div><h2 id="editor-name"></h2><p class="sub" id="editor-why"></p></div>
    <fieldset id="editor-fields"></fieldset>
    <div class="toolbar">
      <button class="button danger" type="button" id="editor-remove">Remove</button>
      <span class="grow"></span>
      <button class="button quiet" type="button" id="editor-cancel">Cancel</button>
      <button class="button primary" id="editor-save">Save</button>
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
    if (v.kind === "board") { field(v.table, v.by); return [name, rest]; }
    const { quick: _q, sweep: _s, filters, order, ...kept } = rest as ListView;
    // A filter that goes by one field is that field: it follows a new name, and the words of a choice in their order.
    const by = filters && Object.fromEntries(Object.entries(filters).map(([k, f]) => { const one = /^\(r\) => r\.(\w+)$/.exec(f.js.trim())?.[1]; return [k, one && fieldsOf(v.table).some((x) => x.name === one) ? one : f]; }));
    const ordered = order && Object.fromEntries(Object.entries(order).filter(([k]) => typeof by?.[k] !== "string" || field(v.table, by[k] as string).type !== "choice"));
    return [name, { ...kept, filters: by, order: ordered && Object.keys(ordered).length ? ordered : undefined, ...(v.kind === "list" && v.sweep ? { sweep: true } : {}), ...(v.kind === "list" && v.quick ? { quick: true } : {}) }];
  }));
  const pages = Object.fromEntries(Object.entries(spec.pages).map(([t, p]) => {
    // A field by its name; a line the app works out, with its words.
    const named = (f: ReadySpec["pages"][string]["facts"][number]) => (typeof f === "string" ? field(t, f).name : [f[0], { js: `(r) => ${f[1].js}` }]);
    return [t, {
      sub: p.sub,
      quick: p.quick?.map((f) => field(t, f).name),
      picks: p.picks,
      figures: p.figures,
      facts: p.facts.map(named),
      texts: p.texts.map(named),
      acts: p.acts,
      lists: p.lists,
    }];
  }));
  const others = Object.entries(spec.pages).flatMap(([t, p]) => (p.others ? [[t, p.others] as const] : []));
  const first = firstOf(spec, tables);
  const quick = Object.values(spec.views).find((v): v is ListView => v.kind === "list" && !!v.quick)?.quick;
  const cash = tables.filter((t) => t.fields.some((f) => f.name === "currency")).map((t) => t.name);
  // An empty one needs no words.
  const part = (comment: string, name: string, value: unknown) => `${value && typeof value === "object" && !Object.keys(value).length ? "" : `// ${comment}\n`}const ${name} = ${print(value)};`;
  return [
    "// ---- What this app keeps, and how each thing looks ----",
    `// The tables and their fields are declared above (${declared}). Keep "labels", "hidden", "was" and "added" there: the person's changes`,
    '// to the fields. A name in "hidden" is taken. A new field goes there and in PAGES.',
    `const TABLES = {\n${Object.keys(spec.tables).map((t) => `  ${t}: mini.table(${JSON.stringify(t)}),\n`).join("")}};`,
    `const MAIN = ${JSON.stringify(spec.main)};`,
    ...(cash.length ? [part("Where the currency is kept.", "CASH", cash)] : []),
    part("One and many of each, and the field that names it.", "WORDS", Object.fromEntries(Object.entries(spec.tables).map(([t, d]) => [t, { one: d.one, ...(Object.values(first).some((f) => f.table === t) ? { a: `${/^[aeiou]/i.test(d.one) ? "an" : "a"} ${d.one}` } : {}), many: d.many, title: d.title }]))),
    ...(spec.helpers ? [`// What this app works out.\n${spec.helpers.js.trim()}`] : []),
    ...(tables.some((t) => t.fields.some((f) => f.type === "url")) ? [WEBSITE] : []),
    part("A record in a list: its picture (lead), second line, label, due date, and what ticking it changes.", "SHOW", spec.show),
    part('Labels that are not in the accent: "hot" needs attention, "wait" is held up, "calm" is over.', "TONES", spec.tones ?? {}),
    part("A word's colour, 0 to 359 on the wheel; null is grey. Any other has the accent, or as TONES says.", "HUES", spec.hues ?? {}),
    ...(spec.marks ? [part('The picture of a kind of thing: the symbols "mark-…" at the end of the page.', "MARKS", spec.marks)] : []),
    part("The views, in the order of their tabs.", "VIEWS", views),
    part("A record's page. A table that is not here opens in the form.", "PAGES", pages),
    part("By table: what a new record starts with, what is wrong, what else changes.", "FRESH", spec.fresh ?? {}),
    `const CHECK = ${print(spec.check ?? {})};`,
    `const AFTER = ${print(spec.after ?? {})};`,
    ...(spec.hands ? [part("Whose a record is: follows a hand-over in Mini.", "HANDS", Object.fromEntries(Object.entries(spec.hands).map(([t, f]) => [t, field(t, f).name])))] : []),
    ...(others.length ? [part("What another app keeps about a record. Mini asks first.", "OTHERS", Object.fromEntries(others.map(([t, { kind, ...o }]) => [t, { from: { js: `mini.records(${JSON.stringify(kind)})` }, ...o }])))] : []),
    ...(spec.own ? [part("What the app fills in itself.", "OWN", spec.own)] : []),
    ...(Object.keys(first).length ? [part("What has to be there first, and the field that points at it.", "FIRST", first)] : []),
    ...(quick ? [part("The record a typed line becomes.", "QUICK", quick.makes)] : []),
    `/** The line under the app's name. */\nconst headline = ${spec.headline.js.trim()};`,
    `/** What the widget shows, from the person's own records: own("${spec.main}"). */\nconst widget = ${spec.widget.js.trim()};`,
    ...(spec.reminders ? [`/** Reminders: the day, when it was last changed, the words. */\nconst reminders = ${spec.reminders.js.trim()};`] : []),
  ].join("\n\n");
}

/** Without the empty fields: the runtime (app/records.ts) puts those in by itself. */
const said = (r: object) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== "" && v !== null && v !== false));

/** Examples come in the order of the tables, so one that a link points at is there first. */
const examples = (spec: ReadySpec) => [
  "// ---- Examples ----",
  "// They show until the person adds a record of their own; never saved.",
  ...Object.entries(spec.examples).map(([t, all]) => `TABLES.${t}.examples(${print(all.map(said))});`),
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
  if (tables.some((t) => t.rules)) uses.add("why");
  for (const show of Object.values(spec.show)) { if (show.tick || show.done) uses.add("tick"); if (show.tickOn) uses.add("tickon"); if (show.ticks) uses.add("ticks"); for (const k of ["bar", "steps"] as const) if (show[k]) uses.add(k); }
  if (Object.values(spec.pages).some((p) => p.lists?.some((l) => l.every))) uses.add("every");
  if (Object.values(spec.pages).some((p) => p.lists?.some((l) => l.start))) uses.add("start");
  if (spec.own) uses.add("own");
  if (spec.hands) uses.add("hands");
  if (Object.values(spec.pages).some((p) => p.others)) uses.add("others");
  if (Object.values(spec.pages).some((p) => p.acts)) uses.add("acts");
  if (Object.values(spec.pages).some((p) => p.picks)) uses.add("picks");
  if (Object.values(spec.pages).some((p) => p.lists?.some((l) => l.stays))) uses.add("stays");
  // Helpers an app's own words call.
  for (const [part, call] of [["money", /\bCASH\b/], ["total", /\btotal\(/], ["time", /\b(?:day|clock|dayGroup)\(/], ["photo", /\battached\(/], ["few", /\bfew\(/], ["often", /\boften\(/],
    ["face", /\b(?:face|faces|weekStrip)\(/], ["faces", /\b(?:faces|weekStrip)\(/], ["week", /\bweekStrip\(/], ["mark", /\bmark\(/], ["leaf", /\bleaf\(/], ["ring", /\bring\(/], ["cover", /\bcover\(/], ["mix", /\bmixBar\(/]] as const) if (call.test(own)) uses.add(part);
  if (Object.keys(quickPlans(tables)).length) uses.add("press");
  if (Object.values(spec.views).some((v) => v.top && v.kind !== "summary")) uses.add("top");
  if (spec.marks) uses.add("mark").add("marks");
  if ((spec.hues || spec.marks) && Object.values(spec.views).some((v) => v.kind === "list" && v.group)) uses.add("sign");
  if (Object.values(spec.views).some((v) => v.kind === "list" && v.cards)) uses.add("cards");
  return uses;
}

/** The declaration, with a line for each table's words and one for its fields. */
function tablesBlock(spec: ReadySpec): string {
  return `<script type="application/json" ${TABLES_ATTR}>\n${tablesText(spec.tables)}\n</script>`;
}

/** The script: small parts first, since the app's own words use them, then what the app keeps, its examples, and what draws it. */
function scriptOf(spec: ReadySpec, own: string, uses: ReadonlySet<string>): string {
  const [parts, rest] = partsOf(script, uses).split("\n// ---- Records ") as [string, string];
  return [parts, own, `// ---- Records ${rest}`.replace("// ---- Views -", `${Object.keys(spec.examples).length ? `${examples(spec)}\n\n` : ""}// ---- Views -`)].map((t) => t.trim()).join("\n\n");
}

/** The pictures of the kinds of things, as symbols the script shows with mark(). */
function marksOf(spec: ReadySpec): string {
  const names = [...new Set(Object.values(spec.marks ?? {}))];
  if (!names.length) return "";
  const symbol = (name: string) => {
    const body = THINGS[name] ?? glyphBody(name);
    if (!body) throw new Error(`${spec.id}: there is no symbol ${name}`);
    return `<symbol id="mark-${name}" viewBox="0 0 24 24">${body}</symbol>`;
  };
  return `<svg width="0" height="0" style="position:absolute" aria-hidden="true">\n${names.map((n) => `  ${symbol(n)}\n`).join("")}</svg>\n`;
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
    <button class="button primary" type="button" id="add">New ${text((spec.tables[views[0][1].table] as { one: string }).one)}</button>
  </header>
  <div data-mini-team></div>
${many ? `  <nav class="view-tabs" role="tablist" aria-label="Views">\n${views.map(([name, v], i) => `    <button type="button" role="tab" data-view="${name}" aria-selected="${i === 0}">${text(v.label)}</button>\n`).join("")}  </nav>\n` : ""}  <p class="examples" id="examples" hidden>These are examples, so you can look around. They go when you add something of your own.</p>
${views.map(([name, v], i) => viewMarkup(name, v, i === 0, many)).join("\n")}
${partsOf(RECORD.slice(1), uses)}
${uses.has("money") ? '  <div class="sub" id="currency"></div>\n' : ""}</main>
${EDITOR.slice(1)}
${marksOf(spec)}${block}
<script>
${scriptOf(spec, own, uses)}
</script>
</body>
</html>`;
  const plan = planOf(spec);
  const html = sanitize(applyArt(applyStyle(page, styleOf(plan)), [{ id: EMPTY_ART, shapes: emptyPicture(spec.icon, views[0][1].kind) }])).html;
  return { html, header: { name: spec.name, description: spec.description, icon: spec.icon, permissions: deriveCaps(html, [], []).caps } };
}

/** The plan kept with the app, in the shape a planner writes (app/prompt.ts), so a later ask to the model carries what the app is. */
export function planOf(spec: ReadySpec): string {
  const { tables } = readTables(tablesBlock(spec));
  const type = (f: TableField) => `${f.name}${f.label ? ` "${f.label}"` : ""} ${typeWord(f)}${f.required ? "!" : ""}${f.options ? ` (${f.options.join(" | ")})` : ""}${f.table ? ` to ${f.table}` : ""}`;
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
