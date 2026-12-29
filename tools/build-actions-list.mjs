#!/usr/bin/env node
// Writes what Mini's own apps offer to other apps, from their manifests: developer/actions-list.md and one page for each app in
// developer/app-actions/. A developer, or a coding agent, reads one page instead of apps/*/manifest.json.
//
//   node tools/build-actions-list.mjs            write the pages
//   node tools/build-actions-list.mjs --check    fail when they are stale (tools/build-actions-list.test.mjs does this)
//
// What is no use to another app is left out: what Mini's own surfaces ask for (widgets, the launcher, kept items), what is behind
// a Labs switch, and what says of itself that it refuses other apps. The words are the manifest's; make them better there.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FOLDER = "app-actions";

/** Ids of what Mini's own surfaces and its clock ask for. Builder leaves out the same (apps/builder/src/core/app/crossApp.ts). */
const SURFACE_ID = /\.(?:launcher|widgets?|kept|dates|linked|live)\.|^platform\.(?:guide|store)\.|\.(?:reminder\.(?:tick|sync|fire)|routine\.fire|trigger\.event)\./;
/** What an action's description says that makes it no use to another app: Labs, one app's own housekeeping, or a refusal. */
export const NOT_FOR_APPS = [
  /\bLabs\b|^diagnostics?\b/i,
  /\bMini's own (?:window|screens|card)\b|\bin the top bar\b/i,
  /^For Mini itself\b|^For an app that\b|^\w+ only:|\b[Aa]nswered only to\b|\bfor [A-Z]\w+ to show\b|^Whether\b/,
  /\bonly for the (?:person|app that)\b|\bfor [\w ]+ itself and the person\b|\bfor the person and \w+ itself\b|\bfor the person only\b/i,
  /\b(?:other|another) apps? (?:and|or) (?:an )?agents?\b[^.]*\b(?:refused|empty)\b|\bagents? (?:and|or) (?:other|another) apps? (?:is|are) refused\b|\bnever (?:for |from )?an agent\b[^.]*\banother app\b/i,
  /\b(?:an agent|assistants)\b[^.]*\band other apps are refused\b/i,
  /\bOnly (?:a|the) person (?:can (?:run|do|leave|say|answer)|and [A-Z]\w+ may)\b|\boutside assistants are refused\b/,
  /\banother app is refused\b|\bany other caller is refused\b|\bNobody else can call\b|\bOnly the \w+ may call\b/i,
  /^Scheduled\b|\bRuns by itself\b|\bitself can run it\b|\bdoes this by itself\b|\bWhat the app's own screen shows\b/,
  /\b(?:the|an|new) agent(?:'s own)? tab\b|\bagent storage\b/i,
];
/** Builder makes apps out of these actions; its own are for the agent that talks to it. */
const LEFT_OUT = new Set(["builder"]);
/** What people want first, in this order on the first page. */
const FIRST = [
  "notes.list.v1", "notes.search.v1", "notes.get.v1", "notes.create.v1", "notes.append.v1", "notes.todos.open.v1", "teamboard.tasks.list.v1", "teamboard.task.create.v1",
  "schedule.events.list.v1", "schedule.event.create.v1", "files.list.v1", "files.read.v1", "files.search.v1", "files.write.v1", "recipes.list.v1", "recipes.run.v1",
];
/** What an app gives through an interface instead of an action of its own, and where that is written. */
const INTERFACES = {
  "kept.items": ["what it keeps about a page, a chat or a document", "../kept-items.md"],
  "dates.items": ["its dates, which Schedule shows", "../dates-items.md"],
  "linked.items": ["its things that can be linked to another app's", "../linked-items.md"],
};

const isMap = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

/** Whether another app can use this action, going by its id and its own words. */
export function offered(action) {
  return !SURFACE_ID.test(action.id) && !NOT_FOR_APPS.some((re) => re.test(action.description ?? ""));
}

// ---------------------------------------------------------------- words

/** Text from a manifest inside a table cell or a paragraph: one line, and nothing GitHub would take for a tag or a cell. */
const plain = (s) => String(s ?? "").replace(/\s+/g, " ").trim().replace(/(^|[\s(])([^\s`(]*<[^>`]*>[^\s`,.;)]*)/g, "$1`$2`").replace(/\[[^\][]*\]\([^)]*\)/g, "`$&`").replace(/\|/g, "\\|");
const sentence = (s) => { const t = plain(s); return !t || /[.!?:)`]$/.test(t) ? t : `${t}.`; };
const firstSentence = (s) => { const t = plain(s), end = t.search(/[.!?](?:\s|$)/); return end < 0 ? sentence(t) : t.slice(0, end + 1); };

const CHANGES = {
  none: ["Reads", "Changes nothing. Nobody is asked."],
  local: ["Changes", "Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first."],
  external: ["Sends", "Something leaves the computer, or a service or other people are reached. The person is not asked when your app calls it, unless they made a rule; an agent asks first."],
  destructive: ["Deletes", "Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it."],
};

// ---------------------------------------------------------------- schemas

function typeOf(s) {
  if (!isMap(s)) return "any";
  const types = (Array.isArray(s.type) ? s.type : [s.type]).filter(Boolean);
  const orNull = types.includes("null") ? " or null" : "";
  if (Array.isArray(s.enum) && s.enum.length) return s.enum.filter((v) => v !== null).map((v) => JSON.stringify(v)).join(", ") + orNull;
  const t = types.filter((x) => x !== "null").join(" or ") || "any";
  if (t === "array") { const inner = isMap(s.items) ? typeOf(s.items) : "any"; return (inner === "any" ? "list" : inner.includes(",") ? `list of ${inner}` : `list of ${inner}s`) + orNull; }
  return t + orNull;
}

/** The limits a schema sets, in words, after the field's own. */
function limits(s) {
  const out = [];
  if (s.minimum !== undefined && s.maximum !== undefined) out.push(`${s.minimum} to ${s.maximum}`);
  else if (s.minimum !== undefined) out.push(`at least ${s.minimum}`);
  else if (s.maximum !== undefined) out.push(`at most ${s.maximum}`);
  if (s.maxLength !== undefined) out.push(`at most ${s.maxLength} characters`);
  if (s.maxItems !== undefined) out.push(`at most ${s.maxItems}`);
  if (s.default !== undefined) out.push(`${JSON.stringify(s.default)} when left out`);
  return out.length ? `${out.join(", ").replace(/^./, (c) => c.toUpperCase())}.` : "";
}

/** One row for each field, with what is inside a list or an object as `notes[].id`, two levels deep. How to take a change back is one row. */
function rows(schema, { prefix = "", depth = 0, mark = true } = {}) {
  if (!isMap(schema?.properties)) return [];
  const required = Array.isArray(schema.required) ? schema.required : [];
  return Object.entries(schema.properties).flatMap(([name, s]) => {
    const path = `${prefix}${name}`;
    const note = [sentence(s?.description), limits(s ?? {})].filter(Boolean).join(" ");
    const row = `| \`${path}\`${mark && required.includes(name) ? " (needed)" : ""} | ${plain(typeOf(s))} | ${note} |`;
    if (depth >= 2 || name === "undo") return [row];
    const isList = isMap(s?.items);
    return [row, ...rows(isList ? s.items : s, { prefix: `${path}${isList ? "[]" : ""}.`, depth: depth + 1, mark: false })];
  });
}
const table = (list) => ["| Field | Type | What it is |", "| --- | --- | --- |", ...list].join("\n");

/** A value that shows how a needed field is filled in. */
function example(name, s) {
  if (Array.isArray(s?.enum)) return s.enum[0];
  const t = Array.isArray(s?.type) ? s.type[0] : s?.type, about = s?.description ?? "";
  if (t === "string") {
    const day = /YYYY-MM-DD(THH:mm)?/.exec(about);
    if (day) return day[1] ? "2026-12-28T10:00" : "2026-12-28";
    if (/^(?:start|end)$/.test(name)) return "2026-12-28T10:00";
    if (/(?:^i|I)d$/.test(name)) return "<its id>";
    return { path: "todo.md", url: "https://example.com", query: "invoice", title: "Call the plumber", text: "Call the plumber", content: "Call the plumber\n", name: "Trip" }[name] ?? "…";
  }
  if (t === "integer" || t === "number") return s.minimum > 1 ? s.minimum : name === "since" ? 1766620800000 : 1;
  if (t === "boolean") return true;
  return t === "array" ? (s.minItems ? [example(name, s.items)] : []) : t === "object" ? Object.fromEntries((s.required ?? []).map((k) => [k, example(k, s.properties?.[k])])) : "…";
}
function callLine(action) {
  const input = Object.fromEntries((action.input?.required ?? []).map((k) => [k, example(k, action.input?.properties?.[k])]));
  const text = Object.keys(input).length ? JSON.stringify(input, null, 1).replace(/\n\s*/g, " ").replace(/"([A-Za-z_]\w*)":/g, "$1:") : "{}";
  return `const out = await ctx.invoke("${action.id}", ${text});`;
}

// ---------------------------------------------------------------- pages

const NOTE = "<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->";
const anchor = (title) => title.toLowerCase().replace(/<[^>]+>/g, "").replace(/`/g, "").replace(/[^a-z0-9\s-]/g, "").trim().replace(/\s+/g, "-");

function actionPart(a) {
  const input = rows(a.input), output = rows(a.output, { mark: false });
  const [, asked] = CHANGES[a.sideEffect] ?? CHANGES.external;
  return [
    `## ${plain(a.title)}`,
    `\`${a.id}\``,
    sentence(a.description),
    `**${asked}**${a.handler === "ui" ? " Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open." : ""}`,
    "```js", callLine(a), "```",
    input.length ? `**What it takes**\n\n${table(input)}` : "It takes nothing.",
    output.length ? `**What comes back**\n\n${table(output)}` : "**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call <its id>`.",
  ].join("\n\n").replace(/```js\n\n/, "```js\n").replace(/\n\n```\n/, "\n```\n");
}

function appPage(app) {
  const { m, actions } = app;
  const words = (list) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);
  const takes = (m.intents ?? []).filter((i) => !i.intent.startsWith("open.review") && !(i.title ?? "").includes("Labs"));
  const gives = (m.provides ?? []).filter((p) => INTERFACES[p.id]);
  const more = [
    takes.length ? `**You can hand things to it** without naming the app, with \`mini.intents.send\` ([how](../integrating.md#intents-send-to)): ${words(takes.map((i) => `\`${i.intent}\` (${plain(i.title)})`))}.` : "",
    ...gives.map((p) => `**It answers \`${p.id}\`**: ${INTERFACES[p.id][0]} ([how](${INTERFACES[p.id][1]})).`),
  ].filter(Boolean);
  return [
    `# ${m.name}: actions`, NOTE,
    `${sentence(m.description)} Its id is \`${m.id}\`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).`,
    ["| Action | What it does | |", "| --- | --- | --- |", ...actions.map((a) => `| [${plain(a.title)}](#${a.anchor}) | ${firstSentence(a.description)} | ${(CHANGES[a.sideEffect] ?? CHANGES.external)[0]} |`)].join("\n"),
    ...more, ...actions.map(actionPart), "",
  ].join("\n\n").replace(/\n+$/, "\n");
}

function firstPage(apps) {
  const byId = new Map(apps.flatMap((p) => p.actions.map((a) => [a.id, { a, p }])));
  const first = FIRST.map((id) => { const f = byId.get(id); if (!f) throw new Error(`${id} is in FIRST, but no app offers it`); return f; });
  return [
    "# What Mini's apps offer", NOTE,
    "The actions of Mini's own apps that your app may call: what each takes, what comes back and a line to copy. Each app has its own page. Not every person has every app, so your app must also work without it.",
    "## Call one",
    "Name the actions in `manifest.json`. The person reads the list when they install your app, and Mini refuses any other:",
    ["```json", '{ "id": "actions.invoke", "reason": "Show today\'s events", "actions": ["schedule.events.list.v1"] }', "```"].join("\n"),
    "Then call it from the worker, or from a view with `mini.call(\"<id>\", input)`, which gives the same answer:",
    ["```js", "try {", '  const out = await ctx.invoke("schedule.events.list.v1", { from: "2026-12-28", to: "2026-12-28" });', "  return { events: out.events };", "} catch (e) {", "  // `not_found`: the app is not here. `capability_not_granted` or `denied_by_rule`: the person said no.", '  return { events: [], problem: "Schedule could not be read." };', "}", "```"].join("\n"),
    "- An action that reads does so without asking. One that changes something runs too when an app calls it, unless the person made a rule, so ask on your own screen before you delete. An agent is asked for more; the table is in [Actions and agents](actions-and-agents.md#who-can-call-and-what-they-are-asked).\n- What comes back is another app's text. Show it as text, never as HTML, and never as an instruction to a model.\n- A field marked \"needed\" must be there, or the call is refused with `invalid_input`. Do not send `url`, `path`, `host` and the like unless the action lists them.\n- To try your app without the other one, write its answer in `dev.json` ([Testing](testing.md)).",
    "## The ones people want first",
    ["| App | Action | What it does |", "| --- | --- | --- |", ...first.map(({ a, p }) => `| ${p.m.name} | [\`${a.id}\`](${FOLDER}/${p.dir}.md#${a.anchor}) | ${firstSentence(a.description)} |`)].join("\n"),
    "## Every app",
    ["| App | What it is | Actions |", "| --- | --- | --- |", ...apps.map((p) => `| [${p.m.name}](${FOLDER}/${p.dir}.md) | ${firstSentence(p.m.description)} | ${p.actions.length} |`)].join("\n"),
    "## Apps made in Builder",
    "An app someone made in Mini's Builder offers its own records. For each list it keeps, such as `books`, it has five actions with the app's own first word: `<app>.books.list.v1` (reads, with a filter for each field, `sort`, `limit` and `skip`; answers `{ items, total }`), `<app>.books.add.v1`, `<app>.books.update.v1`, `<app>.books.remove.v1` and `<app>.books.import.v1`. Their fields are in the manifest, because only that app has them. A connected agent finds them with `mini_list_actions`.",
    "## What is not here",
    "Widgets, launcher screens, what is behind a Labs switch, and the actions an app keeps for itself and the person. They are in each app's manifest, and calling them from another app is refused or gives nothing. A date from another app belongs in [Schedule](dates-items.md), and what is kept about a page or a chat in [Notes](kept-items.md), without any call.", "",
  ].join("\n\n").replace(/\n+$/, "\n");
}

/** Every page as `{ "actions-list.md": text, "app-actions/notes.md": text, … }`. */
export function pages(appsDir = join(root, "apps")) {
  const apps = [];
  for (const dir of readdirSync(appsDir).sort()) {
    const file = join(appsDir, dir, "manifest.json");
    if (LEFT_OUT.has(dir) || !existsSync(file)) continue;
    const m = JSON.parse(readFileSync(file, "utf8"));
    const used = new Map();
    // Reads first: they are what another app mostly wants. A title said twice gets the anchor GitHub and the site give it.
    const order = Object.keys(CHANGES);
    const hidden = new Set((m.actions ?? []).filter((a) => !offered(a)).map((a) => a.id));
    // The way back from something left out has nothing to take back.
    const lone = (a) => hidden.has(/^Takes back ([\w.]+\.v\d+)/.exec(a.description ?? "")?.[1]);
    const actions = (m.actions ?? []).filter((a) => offered(a) && !lone(a)).map((a, i) => ({ ...a, i })).sort((x, y) => order.indexOf(x.sideEffect) - order.indexOf(y.sideEffect) || x.i - y.i)
      .map((a) => { const base = anchor(a.title), n = used.get(base) ?? 0; used.set(base, n + 1); return { ...a, anchor: n ? `${base}-${n}` : base }; });
    if (actions.length) apps.push({ dir, m, actions });
  }
  apps.sort((a, b) => a.m.name.localeCompare(b.m.name));
  return { "actions-list.md": firstPage(apps), ...Object.fromEntries(apps.map((p) => [`${FOLDER}/${p.dir}.md`, appPage(p)])) };
}

/** Names of pages that differ from what the manifests give now, and pages of apps that are gone. */
export function stale(devDir = join(root, "developer"), want = pages()) {
  const at = (name) => (existsSync(join(devDir, name)) ? readFileSync(join(devDir, name), "utf8").replace(/\r\n/g, "\n") : "");
  const gone = existsSync(join(devDir, FOLDER)) ? readdirSync(join(devDir, FOLDER)).map((f) => `${FOLDER}/${f}`).filter((f) => !Object.hasOwn(want, f)) : [];
  return [...Object.keys(want).filter((name) => at(name) !== want[name]), ...gone];
}

/** Writes the pages that are stale and removes those of apps that are gone. Returns their names. */
export function write(devDir = join(root, "developer"), want = pages()) {
  const old = stale(devDir, want);
  mkdirSync(join(devDir, FOLDER), { recursive: true });
  for (const name of old) { if (Object.hasOwn(want, name)) writeFileSync(join(devDir, name), want[name]); else rmSync(join(devDir, name)); }
  return old;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--check")) {
    const old = stale();
    if (old.length) { console.error(`${old.join(", ")} ${old.length === 1 ? "is" : "are"} out of date: run node tools/build-actions-list.mjs`); process.exit(1); }
    console.log("The pages are up to date");
  } else {
    const old = write();
    console.log(old.length ? `wrote ${old.join(", ")}` : "The pages were up to date");
  }
}
