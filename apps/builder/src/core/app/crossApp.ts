// Reading other apps' data from a generated html app (docs/design/builder-cross-app-data.md). The app calls
// `await mini.use("<action id>", input)`; Mini's route for it is one app invoking another app's action, capability
// `actions.invoke` narrowed to named actions (crates/mini-contract/src/invoke_scope.rs). This module is the whole of
// Builder's side that is not runtime:
//   - the catalog: which actions on this Mini a generated app may read from (`readCatalog`), and the budgeted text the
//     planner is shown so the model names only actions that exist (`catalogText`);
//   - what an app uses, from the string literals in its script, never from what the model says (`usedActions`);
//   - the build-time refusal of anything that is not an installed read-only action (`useProblems`);
//   - the manifest's `actions.invoke` entry with the exact ids (`invokeCapability`), which is what the host enforces and
//     what Mini's install review shows the person;
//   - what to put to the person before the app is kept (`addedUses`, `usesSentence`).
// Pure: no DOM, no Preact.
import { isPagelessType } from "./jobs";
import { scriptType } from "./sanitize";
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
  /** Input fields as `name type`, required ones marked `name* type`. */
  fields: string[];
  /** The shape of the answer, as far as its schema says: `{notes: [], total}`. Empty when it says nothing. */
  returns: string;
}

/** The most action ids one app may name: the host's limit on an `actions.invoke` list (invoke_scope::MAX). */
export const MAX_USES = 16;
/** The most tokens of the planner's prompt the catalog may take (one token per three bytes, as `estimateTokens` counts). */
export const CATALOG_TOKEN_BUDGET = 1200;
/** The most actions the planner is shown, however short their lines. */
export const CATALOG_MAX_ACTIONS = 24;

/** invoke_scope's exact-id shape: dotted segments of [A-Za-z0-9_-], at least three, the last a version (`v1`). */
const ID_RE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+\.v\d+$/;
const ID_MAX = 120;

export function actionIdOk(id: string): boolean {
  return id.length <= ID_MAX && ID_RE.test(id);
}

/**
 * The actions a generated app may read from, out of what the host lists: they change nothing (`sideEffect: "none"`),
 * answer without a view open (`handler: "worker"`), are a real app's (not a started MCP server's tool, not Builder's
 * own), and are not another surface's plumbing (widget data, the kept-items and file-uses interfaces).
 */
export function readCatalog(listed: readonly ListedAction[] | undefined): CatalogAction[] {
  const out: CatalogAction[] = [];
  const seen = new Set<string>();
  for (const a of listed ?? []) {
    if (!a || typeof a.id !== "string" || !actionIdOk(a.id) || seen.has(a.id)) continue;
    if (a.sideEffect !== "none" || a.handler !== "worker") continue;
    if (/^(?:mcp|builder)\./.test(a.id) || /\.(?:widget|kept)\./.test(a.id) || /\.file\.used\.v\d+$/.test(a.id)) continue;
    seen.add(a.id);
    out.push({
      id: a.id,
      title: oneLine(a.title || a.id, 60),
      app: oneLine(a.appName || a.id.split(".")[0] || "", 30),
      about: oneLine(firstSentence(a.description ?? ""), 140),
      fields: inputFields(a.input),
      returns: shape(a.output, 0),
    });
  }
  return out;
}

/**
 * The catalog as the planner reads it: how `mini.use` is called, then one line per action, the ones whose words match
 * the person's request first, cut to `CATALOG_TOKEN_BUDGET`. Empty when there is nothing to offer, so nothing is added.
 * With `matchingOnly` (a change to an app) only the actions the request's words name are listed, so most changes get none.
 */
export function catalogText(catalog: readonly CatalogAction[] | undefined, ask: string, matchingOnly = false): string {
  if (!catalog || catalog.length === 0) return "";
  const words = new Set(ask.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
  const score = (a: CatalogAction) => {
    const text = `${a.id} ${a.title} ${a.app} ${a.about}`.toLowerCase();
    let n = 0;
    for (const w of words) if (text.includes(w.replace(/s$/, ""))) n += 1;
    return n;
  };
  const ranked = catalog.map((a, i) => ({ a, i, s: score(a) })).sort((x, y) => y.s - x.s || x.i - y.i);
  const lines: string[] = [];
  let used = bytes(CATALOG_INTRO) + bytes(CATALOG_OUTRO);
  for (const { a, s } of ranked) {
    if (matchingOnly && s === 0) break;
    if (lines.length >= CATALOG_MAX_ACTIONS) break;
    const line = catalogLine(a);
    if (Math.ceil((used + bytes(line) + 1) / 3) > CATALOG_TOKEN_BUDGET) break;
    used += bytes(line) + 1;
    lines.push(line);
  }
  return lines.length === 0 ? "" : `${CATALOG_INTRO}\n${lines.join("\n")}\n${CATALOG_OUTRO}`;
}

const CATALOG_INTRO =
  "OTHER APPS ON THIS MINI (the app may read from these, and only these; this replaces \"other apps' data\" under \"Not there\"). Use one only when the request is about what the person already keeps there.";
const CATALOG_OUTRO = [
  'How it is called: const out = await mini.use("<id>", { ...input }); the id is written as plain text in quotes, never built from variables. It only reads; nothing here can change another app.',
  "It asks Mini each time, so call it when the app opens or from a Refresh button, inside try/catch. When it fails (the person said no, or the other app is not installed), show the empty state with one line saying what would show there. Builder's preview answers with a sample answer the page brings for the id; the app itself never invents data.",
  "In the brief's MINI line write each id used, the input sent and the fields read from the answer.",
].join("\n");

function catalogLine(a: CatalogAction): string {
  const about = a.about && a.about.toLowerCase() !== a.title.toLowerCase() ? ` ${a.about}.` : "";
  const input = a.fields.length ? ` Input: ${a.fields.join(", ")}.` : "";
  const returns = a.returns ? ` Returns: ${a.returns}.` : "";
  return `- ${a.id} (${a.app}): ${a.title}.${about}${input}${returns}`;
}

// ---- what an app uses --------------------------------------------------------------------------------------------

export interface UsedActions {
  /** Every action id the script names in a `mini.use("…")` call, in order of first use. */
  ids: string[];
  /** True when a `mini.use(` call does not start with a plain quoted id, so what it reaches cannot be known. */
  dynamic: boolean;
}

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const USE_RE = /(?<![\w$.])mini\s*(?:\?\.|\.)\s*use\b/g;
/** The same without `g`, for a yes or no: a global pattern keeps its place between calls. */
const USE_ONCE_RE = new RegExp(USE_RE.source);
/** After `mini.use`: an opening bracket and one quoted string with no escapes or `${}`, then `,` or `)`. */
const LITERAL_RE = /^\s*(?:\?\.)?\(\s*(?:"([^"\\\n]*)"|'([^'\\\n]*)'|`([^`\\$\n]*)`)\s*[,)]/;

/** The actions `html` (an app's page) reads from. Derived from its script, as its capabilities are (permissions.ts). */
export function usedActions(html: string): UsedActions {
  const ids: string[] = [];
  let dynamic = false;
  for (const script of html.matchAll(SCRIPT_RE)) {
    const type = scriptType(script[1] ?? "");
    if (type && !isPagelessType(type) && !/^(?:text\/javascript|application\/javascript|module)$/i.test(type)) continue;
    const body = script[2] ?? "";
    for (const m of body.matchAll(USE_RE)) {
      const rest = body.slice(m.index + m[0].length);
      // `mini.use` on its own (a test that it is there, as with `mini.notify`) reaches nothing.
      if (!/^\s*(?:\?\.)?\(/.test(rest)) continue;
      const literal = LITERAL_RE.exec(rest);
      const id = literal ? (literal[1] ?? literal[2] ?? literal[3] ?? "") : null;
      if (id === null) dynamic = true;
      else if (!ids.includes(id)) ids.push(id);
    }
  }
  return { ids, dynamic };
}

/** True when the app's script calls or mentions `mini.use`, so the page must be given it. */
export function usesActions(html: string): boolean {
  for (const script of html.matchAll(SCRIPT_RE)) if (USE_ONCE_RE.test(script[2] ?? "")) return true;
  return false;
}

// ---- the build-time refusal ----------------------------------------------------------------------------------------

/**
 * What is wrong with the app's `mini.use` calls, as problems for a repair turn: an id that is not written out, an
 * action this Mini does not have, and one that is not a read (it changes something, or needs a view open). The
 * catalog holds only actions that read, so "not in the catalog" is the refusal. With no catalog (outside Mini, or the
 * list did not load) every use is refused: nothing can be vouched for.
 */
export function useProblems(html: string, catalog: readonly CatalogAction[] | undefined, before?: string): RepairProblem[] {
  const used = usedActions(html);
  const problems: RepairProblem[] = [];
  if (used.dynamic) {
    problems.push({ code: "use.dynamic", message: 'mini.use must name its action as plain text in quotes, like mini.use("notes.list.v1", {}), so Mini can show the person what the app reads.' });
  }
  const known = new Set((catalog ?? []).map((a) => a.id));
  // What the app read from before this turn was vouched for and allowed then. It stays, so a change to such an app still
  // works while the list of actions is empty or could not be read; Mini itself refuses an action that is gone.
  if (before) for (const id of usedActions(before).ids) known.add(id);
  const offered = (catalog ?? []).slice(0, 6).map((a) => a.id);
  for (const id of used.ids) {
    if (known.has(id)) continue;
    problems.push({
      code: "use.unknown",
      message: `mini.use("${oneLine(id, 80)}") is not something this app may read: it is not installed on this Mini, or it changes something. ${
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

/**
 * The `actions.invoke` capability for an app's manifest: the exact ids its script names, and nothing when it names
 * none. The host refuses any other action of another app (`action_not_declared`), and Mini's install review reads
 * "Can use only these actions of other apps: …". Ids that are not well formed are left out, so a bad one can never
 * make the manifest invalid; `useProblems` has already refused them at build time.
 */
export function invokeCapability(html: string): Record<string, unknown>[] {
  const ids = usedActions(html).ids.filter(actionIdOk).slice(0, MAX_USES);
  return ids.length === 0 ? [] : [{ id: "actions.invoke", actions: ids, reason: INVOKE_REASON }];
}

// ---- consent -----------------------------------------------------------------------------------------------------

/** One action the person is asked about before the app is kept. */
export interface AskedUse {
  id: string;
  /** "List notes" when the catalog knows it, else the id. */
  title: string;
  /** "Notes"; empty when the catalog does not know the action. */
  app: string;
}

/** The actions `next` reads from that `prev` (the app's page before this turn; absent for a new app) did not. */
export function addedUses(prev: string | undefined, next: string, catalog: readonly CatalogAction[] | undefined): AskedUse[] {
  const before = new Set(prev === undefined ? [] : usedActions(prev).ids);
  return usedActions(next)
    .ids.filter((id) => !before.has(id))
    .map((id) => {
      const known = catalog?.find((a) => a.id === id);
      return { id, title: known?.title ?? id, app: known?.app ?? "" };
    });
}

/** "read List notes from Notes and List reminders from Platform": the words after "lets the app" in the thread's question. */
export function usesSentence(asked: readonly AskedUse[]): string {
  const parts = asked.map((u) => (u.app ? `"${u.title}" from ${u.app}` : `"${u.title}"`));
  const list = parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `read ${list}`;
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

function oneLine(text: string, max: number): string {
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

/** At most eight input fields, as `name type`; a required one is `name* type`. */
function inputFields(schema: unknown): string[] {
  if (!isObject(schema) || !isObject(schema.properties)) return [];
  const required = Array.isArray(schema.required) ? schema.required : [];
  return Object.entries(schema.properties)
    .slice(0, 8)
    .map(([name, s]) => `${oneLine(name, 30)}${required.includes(name) ? "*" : ""} ${oneLine(typeName(s), 60)}`);
}

/** A field's own words, when they are short enough to stand beside its name: `updatedAt (ms time)`. */
const hint = (s: unknown): string => (isObject(s) && typeof s.description === "string" && s.description.length <= 40 ? ` (${oneLine(s.description, 40)})` : "");

/** An output schema as a shape the model can read fields from: `{notes: [{id, title}], total}`. Two levels deep. */
function shape(schema: unknown, depth: number): string {
  if (!isObject(schema)) return "";
  const t = typeName(schema);
  if (t === "array") {
    const inner = depth < 2 ? shape(schema.items, depth + 1) : "";
    return `[${inner}]`;
  }
  if (!isObject(schema.properties)) return depth === 0 ? "" : t === "object" ? "{}" : "";
  const keys = Object.entries(schema.properties)
    .slice(0, 10)
    .map(([name, s]) => {
      const inner = depth < 2 ? shape(s, depth + 1) : "";
      return inner ? `${oneLine(name, 30)}: ${inner}` : `${oneLine(name, 30)}${hint(s)}`;
    });
  return `{${keys.join(", ")}}`;
}
