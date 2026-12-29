// Reading other apps' data from a generated html app (docs/design/builder-cross-app-data.md). The app calls
// `await mini.use("<action id>", input)`, or `mini.watch("<action id>", input, fn)` to stay up to date (watch.ts); Mini's route for it is one app invoking another app's action, capability
// `actions.invoke` narrowed to named actions (crates/mini-contract/src/invoke_scope.rs). This module is the whole of
// Builder's side that is not runtime:
//   - the catalog: which actions on this Mini a generated app may read from (`readCatalog`), and the budgeted text the
//     planner is shown so the model names only actions that exist (`catalogText`), ordered by crossRank.ts;
//   - what an app uses, from the string literals in its script, never from what the model says (`usedActions`);
//   - the build-time refusal of anything that is not an installed read-only action (`useProblems`);
//   - the manifest's `actions.invoke` entry with the exact ids (`invokeCapability`), which is what the host enforces and
//     what Mini's install review shows the person;
//   - what to put to the person before the app is kept (`addedUses`, `usesSentence`).
// Pure: no DOM, no Preact.
import { AGENT_WORK_IDS, agentSetupOf, WORK_USE } from "./agentSetup";
import { frontDoors, rankFor } from "./crossRank";
import { isPagelessType } from "./jobs";
import { scriptType } from "./sanitize";
import { WATCH_CALL } from "./watch";
import type { RepairProblem } from "./prompt";

/** An action as the host lists it (`GET /api/v1/actions?context=current`), as far as Builder reads it. */
export interface ListedAction {
  id: string;
  title: string;
  /** The app's name (or id) the action belongs to. */
  appName: string;
  description?: string;
  /** `none`, `local`, `external` or `destructive` (mini_contract::SideEffect). Only `none` changes nothing. */
  sideEffect?: string;
  /** `worker` answers headlessly; `ui` needs the other app's view open, so a generated app is not offered it. */
  handler?: string;
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
}

/** One action a generated app may read from. */
export interface CatalogAction {
  id: string;
  title: string;
  app: string;
  /** One line: what it gives. */
  about: string;
  /** Input fields as `name type`, required ones first and marked `name* type`. */
  fields: string[];
  /** The shape of the answer, as far as its schema says: `{notes: [], total}`. Empty when it says nothing. */
  returns: string;
}

/** The most action ids one app may name: the host's limit on an `actions.invoke` list (invoke_scope::MAX). */
export const MAX_USES = 16;
/** The most tokens of the planner's prompt the catalog may take (one token per three bytes, as `estimateTokens` counts). */
export const CATALOG_TOKEN_BUDGET = 1500;
/** The most actions the planner is shown, however short their lines. */
export const CATALOG_MAX_ACTIONS = 24;
/** The most a new app's planner is offered when the request's words name nothing kept in another app. */
export const CATALOG_FRONT_DOORS = 4;
/** The most characters an action's input fields and its answer's shape may take on its line, so one long schema (Schedule's)
 *  leaves room for other apps. Required inputs are never cut. */
const INPUT_MAX = 170;
const RETURNS_MAX = 260;

/** invoke_scope's exact-id shape: dotted segments of [A-Za-z0-9_-], at least three, the last a version (`v1`). */
const ID_RE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+\.v\d+$/;
const ID_MAX = 120;

export function actionIdOk(id: string): boolean {
  return id.length <= ID_MAX && ID_RE.test(id);
}

/** Ids of what Mini's own surfaces ask for: launcher screens, widgets, kept items, and the Agent's guide and its own store. */
const SURFACE_ID = /\.(?:launcher|widgets?|kept)\.|\.(?:dates\.list|linked\.items|live)\.v\d+$|^platform\.(?:guide|store)\./;
/**
 * What an action's own description says that makes it no use to a made app: it is behind a Labs switch or for diagnosis,
 * it answers a surface of Mini's or one app in particular, or it refuses any other app (or answers it with nothing).
 */
const NOT_FOR_APPS: readonly RegExp[] = [
  /^(?:labs|diagnostics?)\b/i,
  /\bMini's own (?:window|screens|card)\b|\bin the top bar\b/i,
  /^For Mini itself\b|^For an app that\b|^\w+ only:|\bAnswered only to\b|\bfor [A-Z]\w+ to show\b|^Whether\b/,
  /\bonly for the person\b|\bitself and the person\b|\bthe person and \w+ itself\b/i,
  /\bapps?\b[^.,:;]*\b(?:is|are) refused\b|\bnever (?:an agent or )?another app\b/i,
];

/**
 * The actions a generated app may read from, out of what the host lists: they change nothing (`sideEffect: "none"`),
 * answer without a view open (`handler: "worker"`), are a real app's (not a started MCP server's tool, not Builder's
 * own), and are neither another surface's plumbing (`SURFACE_ID`) nor closed to other apps (`NOT_FOR_APPS`). An app made
 * before that already reads one left out here keeps it (`useProblems`, `before`). `self` is the id of the app that is being changed.
 */
export function readCatalog(listed: readonly ListedAction[] | undefined, self?: string): CatalogAction[] {
  const out: CatalogAction[] = [];
  const seen = new Set<string>();
  for (const a of listed ?? []) {
    if (!a || typeof a.id !== "string" || !actionIdOk(a.id) || seen.has(a.id)) continue;
    // The app itself, once it is added to Mini: it reads its own records with mini.table.
    if (self && a.id.startsWith(`${self}.`)) continue;
    if (a.sideEffect !== "none" || a.handler !== "worker") continue;
    if (/^(?:mcp|builder)\./.test(a.id) || SURFACE_ID.test(a.id)) continue;
    if (NOT_FOR_APPS.some((re) => re.test(a.description ?? ""))) continue;
    seen.add(a.id);
    out.push({
      id: a.id,
      title: oneLine(a.title || a.id, 60),
      app: oneLine(a.appName || a.id.split(".")[0] || "", 30),
      about: oneLine(firstSentence(a.description ?? ""), 140),
      fields: inputFields(a.input),
      returns: returnsOf(a.output),
    });
  }
  return out;
}

/**
 * The catalog as the planner reads it: how `mini.use` is called, then one line per action the person's request is about,
 * best first (`rankFor`), cut to `CATALOG_TOKEN_BUDGET`. When its words name nothing, a new app's planner gets a few plain
 * ways in (`frontDoors`), because the request may be in another language or in words the ranking does not know, and the
 * planner reads both; with `matchingOnly` (a change to an app) it gets none, so most changes carry no list. Empty when
 * there is nothing to offer, so nothing is added.
 */
export function catalogText(catalog: readonly CatalogAction[] | undefined, ask: string, matchingOnly = false, briefed = true): string {
  if (!catalog || catalog.length === 0) return "";
  const about = rankFor(catalog, ask);
  const ranked = about.length || matchingOnly ? about : frontDoors(catalog, CATALOG_FRONT_DOORS);
  const lines: string[] = [];
  let used = bytes(CATALOG_INTRO) + bytes(CATALOG_OUTRO) + bytes(CATALOG_BRIEF) + 2;
  for (const a of ranked) {
    if (lines.length >= CATALOG_MAX_ACTIONS) break;
    const line = catalogLine(a);
    if (Math.ceil((used + bytes(line) + 1) / 3) > CATALOG_TOKEN_BUDGET) continue;
    used += bytes(line) + 1;
    lines.push(line);
  }
  return lines.length === 0 ? "" : `${CATALOG_INTRO}\n${lines.join("\n")}\n${CATALOG_OUTRO}${briefed ? `\n${CATALOG_BRIEF}` : ""}`;
}

const CATALOG_INTRO =
  "OTHER APPS ON THIS MINI (the app may read from these, and only these; this replaces \"other apps' data\" under \"Not there\"). Use one only when the request is about what the person already keeps there.";
const CATALOG_OUTRO = [
  `How it is called: for what the page shows, ${WATCH_CALL}`,
  'To read once (a press, a job): const out = await mini.use("<id>", { ...input }), inside try/catch.',
  "The id is text in quotes, never built from variables. Both only read. When a read fails (refused, or that app is not installed), show the empty state with one line on what would show there. Builder's preview answers with the sample the page brings for the id; the app itself never invents data.",
].join("\n");
/** Only a planner writes a brief. */
const CATALOG_BRIEF = "In the brief's MINI line write each call (mini.watch or mini.use) with its id, the input sent and the fields read from the answer.";

/** A long note on a field ("local time, YYYY-MM-DDTHH:mm") is written out once in a line; the next fields say "same". */
function sayOnce(returns: string): string {
  let last = "";
  return returns.replace(/ \(([^()]{16,})\)/g, (all, note: string) => {
    if (note === last) return " (same)";
    last = note;
    return all;
  });
}

function catalogLine(a: CatalogAction): string {
  const about = a.about && a.about.toLowerCase() !== a.title.toLowerCase() ? ` ${a.about}.` : "";
  const input = a.fields.length ? ` Input: ${a.fields.join(", ")}.` : "";
  const returns = a.returns ? ` Returns: ${a.returns}.` : "";
  return `- ${a.id} (${a.app}): ${a.title}.${about}${input}${returns}`;
}

// ---- what an app uses --------------------------------------------------------------------------------------------

export interface UsedActions {
  /** Every action id the script names in a `mini.use("…")` or `mini.watch("…")` call, in order of first use. */
  ids: string[];
  /** True when such a call does not start with a plain quoted id, so what it reaches cannot be known. */
  dynamic: boolean;
}

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const USE_RE = /(?<![\w$.])mini\s*(?:\?\.|\.)\s*(?:use|watch)\b/g;
/** The same without `g`, for a yes or no: a global pattern keeps its place between calls. */
const USE_ONCE_RE = new RegExp(USE_RE.source);
/** After `mini.use` or `mini.watch`: an opening bracket and one quoted string with no escapes or `${}`, then `,` or `)`. */
const LITERAL_RE = /^\s*(?:\?\.)?\(\s*(?:"([^"\\\n]*)"|'([^'\\\n]*)'|`([^`\\$\n]*)`)\s*[,)]/;
const QUOTED = "\\s*(?:\"([^\"\\\\\\n/]*)\"|'([^'\\\\\\n/]*)'|`([^`\\\\$\\n/]*)`)\\s*";
const PAIR_RE = new RegExp(`^\\s*(?:\\?\\.)?\\(${QUOTED},${QUOTED}[,)]`);

/** The actions `html` (an app's page) reads from. Derived from its script, as its capabilities are (permissions.ts). */
export const usedActions = (html: string): UsedActions => namedCalls(html, USE_RE);

/** What the calls that `call` (a global pattern) finds in the page's scripts, jobs and tools name first, as plain quoted text. Website data (webData.ts) is read the same way. */
export const namedCalls = (html: string, call: RegExp): UsedActions => named(html, call, LITERAL_RE);
/** The same for calls that name two things, as `one/two`: a website API and its call (siteCalls.ts). */
export const namedPairs = (html: string, call: RegExp): UsedActions => named(html, call, PAIR_RE);

function named(html: string, call: RegExp, plain: RegExp): UsedActions {
  const ids: string[] = [];
  let dynamic = false;
  for (const script of html.matchAll(SCRIPT_RE)) {
    const type = scriptType(script[1] ?? "");
    if (type && !isPagelessType(type) && !/^(?:text\/javascript|application\/javascript|module)$/i.test(type)) continue;
    const body = script[2] ?? "";
    for (const m of body.matchAll(call)) {
      const rest = body.slice(m.index + m[0].length);
      // `mini.use` on its own (a test that it is there, as with `mini.notify`) reaches nothing.
      if (!/^\s*(?:\?\.)?\(/.test(rest)) continue;
      const literal = plain.exec(rest);
      const id = literal ? literal.slice(1).filter((x) => x !== undefined).join("/") : null;
      if (id === null) dynamic = true;
      else if (!ids.includes(id)) ids.push(id);
    }
  }
  return { ids, dynamic };
}

const CHANGE_RE = /(?<![\w$.])mini\s*\.\s*change(?![\w$])/g;
/** What `mini.change` may name (crossChange.ts): adding, changing or removing one record of an app made with Mini. */
const CHANGE_ID = /^(local\.[a-z0-9_-]+\.[A-Za-z0-9_-]+)\.(add|update|remove)\.v1$/;
export const changeIdOk = (id: string): boolean => id.length <= ID_MAX && CHANGE_ID.test(id);
/** The most changes in other apps one app may name. */
export const MAX_CHANGES = 6;
/** The changes `html` makes in other apps, from its `mini.change("…")` calls. */
export const usedChanges = (html: string): UsedActions => namedCalls(html, CHANGE_RE);
/** The action that does the same while the other app's records are shared with a team: its own page does it, as the person (records.ts). */
export const sharedTwin = (id: string): string => id.replace(CHANGE_ID, (_all, table: string, verb: string) => `${table}.${verb === "remove" ? "remove" : "change"}-shared.v1`);
const changesOf = (html: string): string[] => usedChanges(html).ids.filter(changeIdOk).slice(0, MAX_CHANGES);

/** What an app with a setup for the Agent (agentSetup.ts) may ask of it when its page calls `mini.work`: the work of its own setup. */
export const agentActions = (html: string): readonly string[] => (WORK_USE.test(html) && agentSetupOf(html) ? AGENT_WORK_IDS : []);
/** Every action of another app the page may call, as the manifest and the installed page name them. */
export const reachedActions = (html: string): string[] => [...usedActions(html).ids.filter(actionIdOk).slice(0, MAX_USES), ...new Set(changesOf(html).flatMap((id) => [id, sharedTwin(id)])), ...agentActions(html)];

/** True when the app's script calls or mentions `mini.use` or `mini.watch`, so the page must be given them. */
export function usesActions(html: string): boolean {
  for (const script of html.matchAll(SCRIPT_RE)) if (USE_ONCE_RE.test(script[2] ?? "")) return true;
  return false;
}

// ---- the build-time refusal ----------------------------------------------------------------------------------------

/**
 * What is wrong with the app's `mini.use` and `mini.watch` calls, as problems for a repair turn: an id that is not written out, an
 * action this Mini does not have, and one that is not a read (it changes something, or needs a view open). The
 * catalog holds only actions that read, so "not in the catalog" is the refusal. With no catalog (outside Mini, or the
 * list did not load) every use is refused: nothing can be vouched for.
 */
export function useProblems(html: string, catalog: readonly CatalogAction[] | undefined, before?: string): RepairProblem[] {
  const used = usedActions(html);
  const problems: RepairProblem[] = [];
  if (used.dynamic) {
    problems.push({ code: "use.dynamic", message: 'mini.use and mini.watch must name their action as plain text in quotes, like mini.use("notes.list.v1", {}), so Mini can show the person what the app reads.' });
  }
  const known = new Set((catalog ?? []).map((a) => a.id));
  // What the app read from before this turn was vouched for and allowed then. It stays, so a change to such an app still
  // works while the list of actions is empty or could not be read; Mini itself refuses an action that is gone.
  if (before) for (const id of usedActions(before).ids) known.add(id);
  for (const id of used.ids) {
    if (known.has(id)) continue;
    // The ones nearest to the id that was made up, else the plain ways in, else whatever there is.
    const near = rankFor(catalog ?? [], id.replace(/[._-]/g, " "));
    const offered = [...new Set([...near, ...frontDoors(catalog ?? [], 6), ...(catalog ?? [])])].slice(0, 6).map((a) => a.id);
    problems.push({
      code: "use.unknown",
      message: `${html.includes("mini.use") ? "mini.use" : "mini.watch"}("${oneLine(id, 80)}") is not something this app may read: it is not installed on this Mini, or it changes something. ${
        offered.length ? `Use one of: ${offered.join(", ")}; or` : "No other app's data is available here, so"
      } have the person type the values in.`,
    });
  }
  if (used.ids.length > MAX_USES) {
    problems.push({ code: "use.many", message: `The app reads from ${used.ids.length} actions of other apps; Mini allows ${MAX_USES}. Use fewer.` });
  }
  return problems;
}

// ---- the manifest ------------------------------------------------------------------------------------------------

/** Why the app asks, in the install review's "reason" line. */
export const INVOKE_REASON = "Read what you already keep in your other apps, to show it here. It cannot change anything there.";

/** The same for an app that also changes records there. The host asks once for each kind (crates/mini-host/src/made_access.rs). */
export const CHANGE_REASON = "Use what you keep in your other apps, and add or change records there. Mini asks you before the first change of each kind.";

/** The same for an app that also has a setup for the Agent. */
export const AGENT_REASON = "Show the Agent's work panel and canvas when it works by this app's setup, fill in its boxes, turn its controls and set stage stops.";

/**
 * The `actions.invoke` capability for an app's manifest: the exact ids its script names, and nothing when it names
 * none. The host refuses any other action of another app (`action_not_declared`), and Mini's install review reads
 * "Can use only these actions of other apps: …". Ids that are not well formed are left out, so a bad one can never
 * make the manifest invalid; `useProblems` has already refused them at build time.
 */
export function invokeCapability(html: string): Record<string, unknown>[] {
  const ids = reachedActions(html), agent = agentActions(html).length, changes = changesOf(html).length > 0;
  const others = changes ? CHANGE_REASON : agent ? "Read what you already keep in your other apps, to show it here." : INVOKE_REASON;
  return ids.length === 0 ? [] : [{ id: "actions.invoke", actions: ids, reason: !agent ? others : ids.length === agent ? AGENT_REASON : `${AGENT_REASON} ${others}` }];
}

// ---- consent -----------------------------------------------------------------------------------------------------

/** One action the person is asked about before the app is kept. */
export interface AskedUse {
  id: string;
  /** "List notes" when the catalog knows it, else the id. */
  title: string;
  /** "Notes", or the site of website data (webCatalog.ts) or of a website API (siteCalls.ts); empty when it is not known. */
  app: string;
  /** It changes something there, and Mini asks each time. `once`: in another app made with Mini, where one yes holds for the kind. */
  changes?: true | "once";
}

/** The actions `next` reads from that `prev` (the app's page before this turn; absent for a new app) did not. */
export function addedUses(prev: string | undefined, next: string, catalog: readonly CatalogAction[] | undefined): AskedUse[] {
  const before = new Set(prev === undefined ? [] : usedActions(prev).ids);
  const asked = usedActions(next)
    .ids.filter((id) => !before.has(id))
    .map((id) => {
      const known = catalog?.find((a) => a.id === id);
      return { id, title: known?.title ?? id, app: known?.app ?? "" };
    });
  const agent = agentActions(next).length && !(prev !== undefined && agentActions(prev).length);
  return agent ? [...asked, { id: AGENT_WORK_IDS[1]!, title: "its setup's work", app: "Agent" }] : asked;
}

/** "read List notes from Notes and List reminders from Platform": the words after "lets the app" in the thread's question. */
export function usesSentence(asked: readonly AskedUse[]): string {
  const parts = asked.map((u) => (u.app ? `"${u.title}" from ${u.app}` : `"${u.title}"`));
  const list = parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `read ${list}`;
}

/** The whole question before the app is kept: what it may read, and what an app with a setup for the Agent does there. */
export function usesLine(asked: readonly AskedUse[]): string {
  const others = asked.filter((u) => !AGENT_WORK_IDS.includes(u.id)), agent = others.length < asked.length, reads = others.filter((u) => !u.changes), does = others.filter((u) => u.changes === true), kept = others.filter((u) => u.changes === "once");
  return [
    reads.length ? `This lets the app ${usesSentence(reads)}.${does.length + kept.length ? "" : " It can only read, never change anything there."}` : "",
    kept.length ? `It ${reads.length ? "also " : ""}lets the app do ${kept.map((u) => `"${u.title}"`).join(" and ")}. Mini asks you the first time.` : "",
    does.length ? `It ${reads.length + kept.length ? "also " : ""}lets the app ${does.map((u) => `do "${u.title}"${u.app ? ` on ${u.app}` : ""}`).join(" and ")}. Mini asks you each time before that.` : "",
    agent ? `This lets the app show the Agent's work panel and canvas when it works by ${others.length ? "the app's" : "this app's"} setup, with what you fill in and what came out, fill in its boxes, turn its controls and set stage stops. It does not see the chat itself.` : "",
  ].filter(Boolean).join(" ");
}

/** The row for the planner's platform table (core/app/platform.ts), for whoever keeps that table. */
export const CROSS_APP_PLATFORM_ROW = {
  id: "actions.invoke",
  api: 'await mini.use("<action id>", input)',
  permission: "none in the header: Mini works it out from the ids in the code and asks the person",
  prompt:
    'Other apps\' data: await mini.use("<id>", input) reads from an action listed under OTHER APPS ON THIS MINI, and only from those. It only reads, it can fail (always inside try/catch), and it always fails in Builder\'s preview.',
} as const;

// ---- helpers -----------------------------------------------------------------------------------------------------

const bytes = (text: string): number => new TextEncoder().encode(text).length;

export function oneLine(text: string, max: number): string {
  const flat = String(text).replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const end = flat.search(/[.!?](?:\s|$)/);
  return end < 0 ? flat : flat.slice(0, end);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function typeName(schema: unknown): string {
  if (!isObject(schema)) return "any";
  if (Array.isArray(schema.enum)) return schema.enum.slice(0, 6).map(String).join("|");
  const t = Array.isArray(schema.type) ? schema.type.filter((x) => x !== "null")[0] : schema.type;
  return typeof t === "string" ? t : "any";
}

const described = (schema: unknown): string => (isObject(schema) && typeof schema.description === "string" ? schema.description : "");

/** An input's type as the model must write it: a day or a moment named in its description says more than "string". */
function inputType(schema: unknown): string {
  const type = typeName(schema);
  if (type === "string") return /YYYY-MM-DD(?:THH:mm)?/.exec(described(schema))?.[0] ?? type;
  return (type === "number" || type === "integer") && /\bms time\b|\bmilliseconds\b/i.test(described(schema)) ? `${type} (ms time)` : type;
}

/** Input fields as `name type`, required ones first as `name* type`: at most eight, and no more than fit in `INPUT_MAX`. */
export function inputFields(schema: unknown): string[] {
  if (!isObject(schema) || !isObject(schema.properties)) return [];
  const required = Array.isArray(schema.required) ? schema.required : [];
  const all = Object.entries(schema.properties).map(([name, s]) => ({
    must: required.includes(name),
    text: `${oneLine(name, 30)}${required.includes(name) ? "*" : ""} ${oneLine(inputType(s), 60)}`,
  }));
  const out: string[] = [];
  let used = 0;
  for (const { must, text } of [...all.filter((f) => f.must), ...all.filter((f) => !f.must)]) {
    if (!must && (out.length >= 8 || used + text.length > INPUT_MAX)) break;
    out.push(text);
    used += text.length + 2;
  }
  return out;
}

/** A field's own words, when they are short enough to stand beside its name: `updatedAt (ms time)`. */
const hint = (s: unknown): string => {
  const said = described(s);
  return said && said.length <= 40 ? ` (${oneLine(said, 40)})` : "";
};

/** How much of a schema `shape` writes: fields of the answer, fields of what is inside, and whose words stand beside them. */
interface Detail {
  outer: number;
  inner: number;
  hints: "all" | "forms" | "none";
}
/** Tried in turn until the shape fits `RETURNS_MAX`: hints go before fields, and the fields inside a list before the lists. */
const DETAILS: readonly Detail[] = [
  { outer: 10, inner: 10, hints: "all" },
  { outer: 10, inner: 10, hints: "forms" },
  { outer: 6, inner: 10, hints: "forms" },
  { outer: 5, inner: 8, hints: "forms" },
  { outer: 4, inner: 6, hints: "forms" },
  { outer: 3, inner: 5, hints: "forms" },
  { outer: 3, inner: 5, hints: "none" },
];

/** What an action answers, as the model reads fields from: `{notes: [{id, title}], total}`. Two levels deep, bounded. */
function returnsOf(schema: unknown): string {
  let text = "";
  for (const detail of DETAILS) {
    text = sayOnce(shape(schema, 0, detail));
    if (text.length <= RETURNS_MAX) return text === "{}" ? "" : text;
  }
  return "";
}

/** The fields an app shows or reckons with, kept when a schema has more than fit. */
const USEFUL = /^(?:id|title|name|text|start|end|day|date|due|when|next|amount|total|count|done|status|column|kind|path|size|content|rows|note|people|birthday|days|problem)$/i;

/** The `max` properties worth most, in the schema's own order: lists first at the top level, else the useful names. */
function keyFields(properties: Record<string, unknown>, max: number, depth: number): [string, unknown][] {
  const all = Object.entries(properties);
  if (all.length <= max) return all;
  const worth = ([name, s]: [string, unknown]) => (depth === 0 && isObject(s) && shape(s, 1, { outer: 1, inner: 1, hints: "none" }).length > 2 ? 2 : 0) + (USEFUL.test(name) ? 1 : 0);
  const keep = new Set(all.map((e, i) => ({ i, w: worth(e) })).sort((x, y) => y.w - x.w || x.i - y.i).slice(0, max).map((e) => e.i));
  return all.filter((_, i) => keep.has(i));
}

function shape(schema: unknown, depth: number, detail: Detail): string {
  if (!isObject(schema)) return "";
  const t = typeName(schema);
  if (t === "array") {
    const inner = depth < 2 ? shape(schema.items, depth + 1, detail) : "";
    return `[${inner}]`;
  }
  if (!isObject(schema.properties)) return depth === 0 ? "" : t === "object" ? "{}" : "";
  const keys = keyFields(schema.properties, depth === 0 ? detail.outer : detail.inner, depth).map(([name, s]) => {
    const inner = depth < 2 ? shape(s, depth + 1, detail) : "";
    if (inner) return `${oneLine(name, 30)}: ${inner}`;
    const says = detail.hints === "none" ? "" : hint(s);
    return `${oneLine(name, 30)}${detail.hints === "all" || /YYYY|ms time/.test(says) ? says : ""}`;
  });
  return `{${keys.join(", ")}}`;
}
