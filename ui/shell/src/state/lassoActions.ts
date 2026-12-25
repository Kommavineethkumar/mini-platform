// Lasso shortcuts (design: docs/superpowers/specs/2026-11-26-lasso-design.md, part 2). The core setting `lasso` holds the person's
// prefs; this module is the pure model both the panel and Settings use: built-ins, tolerant parsing, scope and kind filtering, and
// template filling. No signals, no network. Selections come from arbitrary web pages, so every placeholder value is encoded for
// the place it lands (URL or JSON string) and is never expanded a second time.

import type { IconName } from "@mini/kit";
import { aboutPerson, ADD_PERSON, isAddPerson, PEOPLE_ADD } from "./lassoPeople";

export const LASSO_KEY = "lasso";
/** Notes' "Save to Notes" sheet as an intent handler (`<appId>/view:<view>`, apps/notes/manifest.json `share.text`). */
export const NOTES_CAPTURE = "dev.mini.notes/view:capture";
/** The most selected text a shortcut ever sees; the rest is cut so a whole page can't be sent by accident. */
export const MAX_SELECTION = 4000;

export type LassoOn = "text" | "image" | "any";
export type LassoRun =
  | { kind: "prompt"; template: string; answer?: "panel" | "agent" }
  | { kind: "copy" }
  | { kind: "url"; template: string }
  | { kind: "intent"; intent: string; handler?: string; /** Always ask which app, a remembered one included. */ choose?: true }
  | { kind: "action"; action: string; input: string };
export interface LassoAction { id: string; label: string; icon: string; enabled: boolean; builtin?: boolean; on: LassoOn; run: LassoRun; scope?: { apps?: string[]; urls?: string[] } }
export interface LassoPrefs { enabled: boolean; answer: "panel" | "agent"; actions: LassoAction[] }
export interface LassoContext { kind: "text" | "image"; text: string; app: string; appName?: string; url?: string; title?: string }

const MAX_ACTIONS = 40;
const MAX_LABEL = 40;
const MAX_TEXT = 4000;
const MAX_SCOPE = 20;
const MAX_SCOPE_LEN = 200;
const MAX_ID = 80;
const MAX_NAME = 100;
const MAX_URL_TESTED = 2048;
const ON_VALUES: readonly LassoOn[] = ["text", "image", "any"];

/** Shortcut icons come from the kit's named set; these suit actions and are what the editor's picker offers. */
export const LASSO_ICONS: readonly IconName[] = ["wand", "zap", "star", "agent", "search", "note", "link", "send", "copy", "book", "doc", "globe", "bookmark", "flag", "tag", "pin", "mail", "edit", "reader", "speaker", "list", "code", "layers", "bell", "user"];

// Same default engine as the Browser (apps/browser/src/core/url.ts SEARCH_URLS.duckduckgo). "Save to Notes" opens Notes' capture sheet
// (`share.text` to its `capture` view, docs/CONTRACT.md § 3.8), so the person sees what is kept and nothing is saved until they press
// Save there, like every other "Save to Notes"; `create.note` stays the silent action for automations and custom shortcuts.
export const BUILTIN_ACTIONS: readonly LassoAction[] = [
  { id: "summarize", label: "Summarise", icon: "list", enabled: true, builtin: true, on: "text", run: { kind: "prompt", template: "Summarise the following in a few short bullet points. Keep the key facts and leave out filler.\n\n{text}" } },
  { id: "translate", label: "Translate", icon: "globe", enabled: true, builtin: true, on: "text", run: { kind: "prompt", template: "Translate the following into the reader's language (English unless they have said otherwise). Reply with only the translation, nothing else.\n\n{text}" } },
  { id: "explain", label: "Explain", icon: "wand", enabled: true, builtin: true, on: "any", run: { kind: "prompt", template: "Explain the following in plain words, briefly: what it means and why it matters. Give an example only if it helps.\n\n{text}" } },
  { id: "copy", label: "Copy", icon: "copy", enabled: true, builtin: true, on: "text", run: { kind: "copy" } },
  { id: "search", label: "Search the web", icon: "search", enabled: true, builtin: true, on: "text", run: { kind: "url", template: "https://duckduckgo.com/?q={text}" } },
  { id: "save-note", label: "Save to Notes", icon: "note", enabled: true, builtin: true, on: "text", run: { kind: "intent", intent: "share.text", handler: NOTES_CAPTURE } },
  { id: "send-to", label: "Send to…", icon: "send", enabled: true, builtin: true, on: "text", run: { kind: "intent", intent: "share.text", choose: true } },
  { id: "ask-agent", label: "Ask the Agent", icon: "agent", enabled: true, builtin: true, on: "any", run: { kind: "prompt", template: "{text}", answer: "agent" } },
  // Opens People's Add form; shows only beside someone's contact details, and while People is on (lassoPeople.ts). Last, so it moves nothing.
  { id: ADD_PERSON, label: "Add to People", icon: "user", enabled: true, builtin: true, on: "text", run: { kind: "intent", intent: "share.text", handler: PEOPLE_ADD } },
];
const BUILTIN_IDS: readonly string[] = BUILTIN_ACTIONS.map((a) => a.id);

const cloneAction = (a: LassoAction): LassoAction => ({ ...a, run: { ...a.run }, ...(a.scope ? { scope: { ...(a.scope.apps ? { apps: [...a.scope.apps] } : {}), ...(a.scope.urls ? { urls: [...a.scope.urls] } : {}) } } : {}) });
const builtinCopies = (): LassoAction[] => BUILTIN_ACTIONS.map(cloneAction);

export const DEFAULT_PREFS: LassoPrefs = { enabled: true, answer: "panel", actions: builtinCopies() };

const rec = (x: unknown): Record<string, unknown> | null => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const str = (x: unknown, max: number): string | undefined => (typeof x === "string" ? x.slice(0, max) : undefined);

function parseScope(raw: unknown): LassoAction["scope"] | undefined {
  const r = rec(raw);
  if (!r) return undefined;
  const list = (x: unknown): string[] | undefined => {
    if (!Array.isArray(x)) return undefined;
    const out = x.filter((s): s is string => typeof s === "string").map((s) => s.trim().slice(0, MAX_SCOPE_LEN)).filter(Boolean).slice(0, MAX_SCOPE);
    return out.length ? out : undefined;
  };
  const apps = list(r.apps), urls = list(r.urls);
  return apps || urls ? { ...(apps ? { apps } : {}), ...(urls ? { urls } : {}) } : undefined;
}

function parseRun(raw: unknown): LassoRun | null {
  const r = rec(raw);
  if (!r) return null;
  switch (r.kind) {
    case "prompt": {
      const template = str(r.template, MAX_TEXT);
      if (template === undefined) return null;
      return { kind: "prompt", template, ...(r.answer === "panel" || r.answer === "agent" ? { answer: r.answer } : {}) };
    }
    case "copy": return { kind: "copy" };
    case "url": {
      const template = str(r.template, MAX_TEXT);
      return template === undefined ? null : { kind: "url", template };
    }
    case "intent": {
      const intent = str(r.intent, MAX_NAME)?.trim();
      if (!intent) return null;
      const handler = str(r.handler, MAX_NAME)?.trim();
      return { kind: "intent", intent, ...(handler ? { handler } : {}), ...(r.choose === true ? { choose: true as const } : {}) };
    }
    case "action": {
      const action = str(r.action, MAX_NAME)?.trim(), input = str(r.input, MAX_TEXT);
      return action && input !== undefined ? { kind: "action", action, input } : null;
    }
    default: return null;
  }
}

/**
 * A built-in saved before it changed, still as it was then, takes its new form: the built-in "Save to Notes" that sent
 * `create.note` (a silent save) now opens Notes' sheet. One the person edited (another intent, a handler of their own) is theirs.
 */
function upgradedRun(id: string, run: LassoRun): LassoRun {
  if (id === "save-note" && run.kind === "intent" && run.intent === "create.note" && !run.handler) return { ...(BUILTIN_ACTIONS.find((b) => b.id === id)?.run ?? run) };
  return run;
}

function parseAction(raw: unknown): LassoAction | null {
  const r = rec(raw);
  if (!r) return null;
  const id = str(r.id, MAX_ID)?.trim(), label = str(r.label, MAX_LABEL)?.trim();
  if (!id || !label) return null;
  const run = parseRun(r.run);
  if (!run) return null;
  const scope = parseScope(r.scope);
  const builtin = BUILTIN_IDS.includes(id) && r.builtin === true;
  return {
    id, label, icon: str(r.icon, MAX_NAME)?.trim() || "wand", enabled: r.enabled !== false,
    ...(builtin ? { builtin: true } : {}),
    on: ON_VALUES.includes(r.on as LassoOn) ? (r.on as LassoOn) : "text", run: builtin ? upgradedRun(id, run) : run, ...(scope ? { scope } : {}),
  };
}

/** Tolerant: anything wrong falls back to defaults or drops that one entry; never throws. Built-ins the person removed (listed in `known`) stay removed, new ones are appended. */
export function parsePrefs(raw: unknown): LassoPrefs {
  try {
    const r = rec(raw);
    if (!r) return { ...DEFAULT_PREFS, actions: builtinCopies() };
    const enabled = typeof r.enabled === "boolean" ? r.enabled : true;
    const answer = r.answer === "agent" ? "agent" : "panel";
    if (!Array.isArray(r.actions)) return { enabled, answer, actions: builtinCopies() };
    const seen = new Set<string>();
    const actions: LassoAction[] = [];
    for (const x of r.actions) {
      const a = parseAction(x);
      if (!a || seen.has(a.id)) continue;
      seen.add(a.id);
      actions.push(a);
      if (actions.length >= MAX_ACTIONS) break;
    }
    // Without a `known` list every current built-in counts as known, so leaving one out means it was removed.
    const known = new Set(Array.isArray(r.known) ? r.known.filter((s): s is string => typeof s === "string") : BUILTIN_IDS);
    for (const b of BUILTIN_ACTIONS) if (!seen.has(b.id) && !known.has(b.id) && actions.length < MAX_ACTIONS) actions.push(cloneAction(b));
    return { enabled, answer, actions };
  } catch {
    return { ...DEFAULT_PREFS, actions: builtinCopies() };
  }
}

/** What is written to the setting; `known` records which built-ins existed so a removed one is not brought back by a later load. */
export function serializePrefs(p: LassoPrefs): Record<string, unknown> {
  return { enabled: p.enabled, answer: p.answer, known: [...BUILTIN_IDS], actions: p.actions.map(cloneAction) };
}

// Page text can hold half a surrogate pair (a cut emoji); encodeURIComponent throws on that, so swap it for U+FFFD first.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const wellFormed = (s: string) => s.replace(LONE_SURROGATE, "�");

// Greedy wildcard match (no regex, so a pattern full of stars can't backtrack for seconds on a long URL).
function globTest(pattern: string, s: string): boolean {
  const p = pattern.toLowerCase(), t = s.toLowerCase();
  let pi = 0, ti = 0, star = -1, mark = 0;
  while (ti < t.length) {
    if (pi < p.length && p[pi] === "*") { star = pi++; mark = ti; }
    else if (pi < p.length && p[pi] === t[ti]) { pi++; ti++; }
    else if (star >= 0) { pi = star + 1; ti = ++mark; }
    else return false;
  }
  while (p[pi] === "*") pi++;
  return pi === p.length;
}

function urlMatches(patterns: readonly string[], raw: string): boolean {
  let u: URL | null = null;
  try { u = new URL(raw); } catch { /* not a URL: fall back to the raw text */ }
  const href = raw.slice(0, MAX_URL_TESTED).toLowerCase();
  const bare = href.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  const host = u ? u.hostname.toLowerCase() : "";
  const hostPath = u ? (u.host + u.pathname).toLowerCase() : bare;
  for (const pat of patterns) {
    const p = pat.trim().toLowerCase();
    if (!p) continue;
    if (globTest(p, href) || globTest(p, bare) || globTest(p, hostPath)) return true;
    // A bare host pattern (`github.com`, `*.github.com`) is about the host, so it covers the host and, without a star, its subdomains.
    if (host && !/[/:?#]/.test(p)) {
      if (globTest(p, host)) return true;
      if (!p.includes("*") && host.endsWith(`.${p}`)) return true;
    }
  }
  return false;
}

/** No scope → everywhere. Apps and URLs together: either is enough. A URL-only scope never shows when the page has no URL. */
export function matchesScope(a: LassoAction, ctx: LassoContext): boolean {
  const apps = a.scope?.apps ?? [], urls = a.scope?.urls ?? [];
  if (!apps.length && !urls.length) return true;
  if (apps.includes(ctx.app)) return true;
  return urls.length > 0 && !!ctx.url && urlMatches(urls, ctx.url);
}

/** Enabled shortcuts that fit what was selected, in list order. (Whether Lasso as a whole is on is the caller's check.) */
export function visibleActions(p: LassoPrefs, ctx: LassoContext): LassoAction[] {
  return p.actions.filter((a) => {
    if (!a.enabled) return false;
    if (a.on !== "any" && a.on !== ctx.kind) return false;
    if (ctx.kind === "image" && (a.run.kind === "copy" || a.run.kind === "url")) return false;
    return matchesScope(a, ctx) && (!isAddPerson(a) || aboutPerson(ctx.text));
  });
}

/** One pass over the template, so a `{text}` inside the selection itself is never expanded again. */
export function fillTemplate(t: string, ctx: LassoContext, mode: "plain" | "url" | "json"): string {
  const values: Record<string, string> = { text: ctx.text.slice(0, MAX_SELECTION), url: ctx.url ?? "", title: ctx.title ?? "", app: ctx.appName ?? ctx.app };
  return t.replace(/\{(text|url|title|app)\}/g, (_m, k: string) => {
    const v = wellFormed(values[k] ?? "");
    return mode === "url" ? encodeURIComponent(v) : mode === "json" ? JSON.stringify(v).slice(1, -1) : v;
  });
}

// The selection goes in a fence longer than any backtick run inside it, so the text can't close the block and pose as instructions.
function selectionBlock(ctx: LassoContext): string {
  if (ctx.kind === "image") return "The selected image is attached.";
  const text = wellFormed(ctx.text.slice(0, MAX_SELECTION));
  const fence = "`".repeat(Math.max(3, Math.max(0, ...(text.match(/`+/g) ?? []).map((m) => m.length)) + 1));
  return `The selected text:\n${fence}\n${text}\n${fence}`;
}

/** The words sent to the Agent: the filled template, any typed words, and the selection (appended when the template has no {text}). */
export function promptFor(a: LassoAction, ctx: LassoContext, typed?: string): string {
  const template = a.run.kind === "prompt" ? a.run.template : "{text}";
  const parts = [fillTemplate(template, ctx, "plain").trim()];
  if (typed?.trim()) parts.push(typed.trim());
  if (ctx.kind === "image" || !template.includes("{text}")) parts.push(selectionBlock(ctx));
  return parts.filter(Boolean).join("\n\n");
}

/** What the person typed in the panel's text box, with the selection attached the same way. */
export function freeTextPrompt(typed: string, ctx: LassoContext): string {
  return [typed.trim(), selectionBlock(ctx)].filter(Boolean).join("\n\n");
}

/** Only for `url` shortcuts, and only http(s): a template can't produce `javascript:`, `data:` or `file:`. */
export function urlFor(a: LassoAction, ctx: LassoContext): string | null {
  if (a.run.kind !== "url") return null;
  try {
    const u = new URL(fillTemplate(a.run.template.trim(), ctx, "url"));
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

export function actionInputFor(a: LassoAction, ctx: LassoContext): { ok: true; input: Record<string, unknown> } | { ok: false; error: string } {
  if (a.run.kind !== "action") return { ok: false, error: "This shortcut does not run an app action." };
  let v: unknown;
  try { v = JSON.parse(fillTemplate(a.run.input, ctx, "json")); } catch { return { ok: false, error: "The action's input is not valid JSON." }; }
  const o = rec(v);
  return o ? { ok: true, input: o } : { ok: false, error: "The action's input must be a JSON object." };
}

export function newAction(existing: readonly LassoAction[]): LassoAction {
  const ids = new Set(existing.map((a) => a.id));
  let n = existing.length + 1;
  while (ids.has(`custom-${n}`)) n++;
  return { id: `custom-${n}`, label: "New shortcut", icon: "wand", enabled: true, on: "text", run: { kind: "prompt", template: "Rewrite the following more clearly.\n\n{text}" } };
}

export function moveAction(p: LassoPrefs, id: string, to: number): LassoPrefs {
  const from = p.actions.findIndex((a) => a.id === id);
  if (from < 0) return p;
  const dest = Math.max(0, Math.min(p.actions.length - 1, Math.trunc(to) || 0));
  if (dest === from) return p;
  const actions = [...p.actions];
  const [x] = actions.splice(from, 1);
  if (x) actions.splice(dest, 0, x);
  return { ...p, actions };
}

/** Edited built-ins go back to their default form in place; removed ones return after the built-in that precedes them by default. */
export function restoreBuiltins(p: LassoPrefs): LassoPrefs {
  const actions = [...p.actions];
  BUILTIN_ACTIONS.forEach((b, i) => {
    const at = actions.findIndex((a) => a.id === b.id);
    if (at >= 0) { actions[at] = cloneAction(b); return; }
    let prev = -1;
    for (let j = i - 1; j >= 0 && prev < 0; j--) prev = actions.findIndex((a) => a.id === BUILTIN_ACTIONS[j]?.id);
    actions.splice(prev + 1, 0, cloneAction(b));
  });
  return { ...p, actions };
}

/** A plain-language problem for the editor to show, or null when the shortcut is fine. */
export function validateAction(a: LassoAction): string | null {
  if (!a.label.trim()) return "Give the shortcut a name.";
  if (a.label.length > MAX_LABEL) return `Keep the name to ${MAX_LABEL} characters or fewer.`;
  if (!a.icon.trim()) return "Pick an icon.";
  const r = a.run;
  if (r.kind === "prompt") {
    if (!r.template.trim()) return "Write what the Agent should do with the selection.";
    if (r.template.length > MAX_TEXT) return `Keep the instructions to ${MAX_TEXT} characters or fewer.`;
  } else if (r.kind === "url") {
    if (!/^https?:\/\//i.test(r.template.trim())) return "The address must start with http:// or https://.";
    if (r.template.length > MAX_TEXT) return `Keep the address to ${MAX_TEXT} characters or fewer.`;
  } else if (r.kind === "intent") {
    if (!r.intent.trim()) return "Say which intent to send, for example create.note.";
  } else if (r.kind === "action") {
    if (!r.action.trim()) return "Say which app action to run.";
    if (r.input.length > MAX_TEXT) return `Keep the input to ${MAX_TEXT} characters or fewer.`;
    const sample: LassoContext = { kind: "text", text: 'a "b" \\ c\nd', app: "app", url: "https://example.com/", title: "t" };
    const got = actionInputFor(a, sample);
    if (!got.ok) return got.error;
  }
  if ((a.scope?.apps?.length ?? 0) > MAX_SCOPE || (a.scope?.urls?.length ?? 0) > MAX_SCOPE) return `Use ${MAX_SCOPE} apps or addresses or fewer.`;
  if ([...(a.scope?.apps ?? []), ...(a.scope?.urls ?? [])].some((s) => s.length > MAX_SCOPE_LEN)) return `Keep each app or address pattern to ${MAX_SCOPE_LEN} characters or fewer.`;
  return null;
}
