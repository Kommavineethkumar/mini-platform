// "What it may do", in a recipe's sheet and a routine's (ui/MayDo.tsx): what it reads, what it changes, what leaves this computer
// and what asks first, a plain line each. From its own steps and grants and what the host says each action does (its title and
// its declared side effect), never from the recipe's description, which could say anything. A step that will not run says so
// instead of being counted, by the same rules a run goes by (worker.ts `runSteps`). Never an id. Pure.
import { BOT_TRIGGER, OWN_ACTIONS, type Recipe, type RecipeStep, type SideEffect, allowed, appInfo, mayRun, stepAllowed, stepName } from "./core";
import { usesAgent } from "./gallery";
import type { Listed } from "./needs";
import { isQuestion } from "./question";

export interface MayDo {
  reads: string[];
  changes: string[];
  /** What goes out of this computer. */
  sends: string[];
  /** The steps the person is asked about first; in a routine with a time they are left out, and in one that something starts the run waits there. */
  asks: string[];
  /** The steps that do not run, with why. */
  leftOut: string[];
  /** The steps whose app is not here, so nobody can say what they do. */
  unknown: string[];
  /** It deletes, runs a program or sends something out: said in sight, without opening anything. */
  risk: string;
}

export interface MayDoOf {
  /** As a routine: its own list of allowed steps, and no step that asks first, unless something starts it (`waits`): its run waits for the yes. */
  routine?: { allow: readonly string[]; waits?: boolean };
  /** The answers there are now, for the folder or the address a step works on. */
  values?: Readonly<Record<string, string>>;
}

// ---------------------------------------------------------------- an action's title as something it does

/** The verbs titles begin with. A title that begins with another word is no sentence: it is quoted. */
const VERBS = new Set(("add answer ask attach back bookmark bring change check choose click clear close collect comment commit compare complete convert copy correct create decide delete download draft duplicate edit empty export extract fetch fill find finish fire follow forget get give go hand import join keep lend list look make mark move open pause plan play post preview press publish put read record remember remove rename reply restore resume review run save say schedule screenshot search see select send set share shorten show skip start stop suggest sum summarise summarize switch take tell tick tidy translate trigger turn type undo update upload use write").split(" "));
const thirdPerson = (v: string): string => (/[^aeiou]y$/.test(v) ? `${v.slice(0, -1)}ies` : /(?:s|sh|ch|x|z|o)$/.test(v) ? `${v}es` : `${v}s`);
/** "Add to a note" → "Adds to a note". Null when it does not begin with a verb. */
export function doesOf(title: string): string | null {
  const m = /^([A-Za-z]+)([\s\S]*)$/.exec(title.trim()), verb = m?.[1]?.toLowerCase() ?? "";
  if (!m || !VERBS.has(verb) || !m[2]?.trim()) return null;
  const s = thirdPerson(verb);
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}${m[2].replace(/\bmy\b/g, "your")}`;
}

/** Verbs that say something is looked at. "Export the bills" keeps nothing either, but does not say that it reads. */
const LOOKS = /^(?:read|list|see|find|search|look|show|check|compare|summari[sz]e|plan|follow|preview)\b/i;

const THE: ReadonlySet<string> = new Set(["Browser", "Board"]);
const nameOf = (a: Listed): string => {
  const known = a.appId === "dev.mini.platform" ? "Mini" : a.appName ?? (a.appId ? appInfo(a.appId).name : ""), n = known.charAt(0).toUpperCase() + known.slice(1);
  return THE.has(n) ? `the ${n}` : n;
};
/** The title already says where ("Create a note" is in Notes), so the app is not named again. */
const saysApp = (words: string, app: string): boolean => words.toLowerCase().includes(app.toLowerCase().replace(/^the /, "").replace(/s$/, ""));

/** The titles that are no sentence of their own, of the actions recipes use most. */
const SAID: Readonly<Record<string, string>> = {
  "browser.open.v1": "Opens pages in the Browser", "focus.session.start.v1": "Starts a focus timer", "focus.session.digest.v1": "Reads your focus time",
  "platform.notify.v1": "Shows you a message", "recipes.activity.v1": "Reads what you did in Mini",
};

function wordsFor(a: Listed): string {
  const said = SAID[a.id];
  if (said) return said;
  const title = (a.title ?? "").trim().replace(/\bworkspace (?=file|folder)/g, ""), app = nameOf(a);
  if (a.sideEffect === "none" && app && !LOOKS.test(title)) return `Reads from ${app}`;
  const words = doesOf(title) ?? (title ? `Uses “${title}”` : "Does something");
  return !app || app === "Mini" || saysApp(words, app) ? words : `${words} in ${app}`;
}

// ---------------------------------------------------------------- on what

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const FILLED = /\{\{\s*(?:inputs\.)?([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;
const clip = (s: string): string => (s.length > 60 ? `${s.slice(0, 59).trimEnd()}…` : s);

/** A step's value as it will be, or "" when something only a run knows is in it. */
function filled(v: unknown, recipe: Pick<Recipe, "inputs">, values: Readonly<Record<string, string>>): string {
  const t = text(v).replace(FILLED, (all, name: string) => { const i = recipe.inputs.find((x) => x.name === name); return i ? values[name]?.trim() || i.default || all : all; });
  return t.includes("{{") ? "" : t;
}

/** The one note, folder or file it works on, when its step says so by name. An id says nothing to a person, so it is left out. */
function thingOf(step: RecipeStep, recipe: Pick<Recipe, "inputs">, values: Readonly<Record<string, string>>): string {
  const input = step.input ?? {};
  if (step.action === "notes.append.v1") return clip(filled(input.title, recipe, values));
  for (const key of ["folder", "path"]) {
    const at = filled(input[key], recipe, values).replace(/^\$\{workspace\}\/?/, "").replace(/\/+$/, "");
    if (at && at !== ".") return clip(at);
  }
  return "";
}

/** The actions that ask a web address of their own input. */
const ASKS_WEB: ReadonlySet<string> = new Set(["browser.open.v1", "browser.navigate.v1", "browser.tab.new.v1", "browser.page.compare.v1", "platform.web.fetch.v1"]);
/** The web address a step asks: by its site, else as the one the person gives. "" when it asks none. */
function addressOf(step: RecipeStep, recipe: Pick<Recipe, "inputs">, values: Readonly<Record<string, string>>): string {
  if (!ASKS_WEB.has(step.action) || !step.input) return "";
  const raw = Array.isArray(step.input.urls) ? step.input.urls[0] : step.input.url ?? step.input.urls, at = filled(raw, recipe, values);
  try { if (at) return `Asks ${new URL(at).hostname.replace(/^www\./, "")} for a page`; } catch { /* not one address */ }
  const gives = [...text(raw).matchAll(FILLED)].some((m) => recipe.inputs.some((i) => i.name === m[1]));
  return gives || at ? "Asks the web address you give" : "Asks the web addresses it finds";
}

/** Programs that may use the internet, whatever they do on this computer. */
const ONLINE: ReadonlySet<string> = new Set(["platform.command.online.v1", "platform.command.outside.v1"]);

const joined = (l: readonly string[]): string => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);

/** What a run may do. Null while the host's list is not known: then nothing is claimed. */
export function mayDo(recipe: Pick<Recipe, "steps" | "prompt" | "actions" | "mode" | "inputs">, listed: readonly Listed[], o: MayDoOf = {}): MayDo | null {
  if (!listed.length) return null;
  const all = new Map<string, Listed>([...listed, ...OWN_ACTIONS].map((a) => [a.id, a]));
  const values = o.values ?? {};
  const lists = { reads: new Set<string>(), changes: new Set<string>(), sends: new Set<string>(), asks: new Set<string>(), leftOut: new Set<string>(), unknown: new Set<string>() };
  let deletes = false, programs = false;
  const danger = (a: Listed) => { if (a.sideEffect === "destructive") { if (a.id.startsWith("platform.command.")) programs = true; else deletes = true; } };

  for (const step of recipe.steps) {
    const name = stepName(step);
    if (isQuestion(step)) { lists.asks.add(`Waits for your answer: ${name}`); continue; }
    if (o.routine?.allow.length && !stepAllowed([...o.routine.allow], step.action)) { lists.leftOut.add(`${name}: not allowed in this routine`); continue; }
    const a = all.get(step.action);
    if (!a?.sideEffect) { lists.unknown.add(name); continue; }
    const side: SideEffect = a.sideEffect;
    const waits = o.routine?.waits === true && recipe.mode !== "read", beyond = !mayRun(recipe.mode, side);
    if (beyond && !waits) { lists.leftOut.add(`${name}: ${recipe.mode === "read" ? "this recipe only reads" : "this recipe may not send out or delete"}`); continue; }
    if (step.ask && o.routine && !waits) { lists.leftOut.add(`${name}: it asks you first`); continue; }
    if (step.ask || beyond) lists.asks.add(name);
    danger(a);
    const address = addressOf(step, recipe, values);
    if (address) lists.sends.add(address);
    if (step.action.startsWith("recipes.text.")) continue; // only puts words together
    const thing = thingOf(step, recipe, values), words = `${wordsFor(a)}${thing ? `: “${thing}”` : ""}`;
    if (side === "none") lists.reads.add(words);
    else if (side === "external") { if (!address) lists.sends.add(words); }
    else { lists.changes.add(words); if (ONLINE.has(a.id)) lists.sends.add("Runs a program that may use the internet"); }
  }

  if (usesAgent(recipe)) {
    // What the agent is given is a list of patterns; a line for each app says enough, and what goes out or deletes waits for a yes.
    const may = [...listed].filter((a) => a.id !== BOT_TRIGGER && !a.id.startsWith("recipes.") && allowed(recipe.actions, a.id));
    const apps = (...sides: SideEffect[]) => [...new Set(may.filter((a) => sides.includes(a.sideEffect as SideEffect)).map(nameOf))].sort();
    const [looks, edits, out] = [apps("none"), apps("local"), apps("external", "destructive")];
    if (looks.length) lists.reads.add(`Mini’s agent may look in ${joined(looks)}`);
    if (edits.length && recipe.mode !== "read") lists.changes.add(`Mini’s agent may change things in ${joined(edits)}`);
    if (out.length && recipe.mode !== "read") {
      lists.sends.add(`Mini’s agent may send or delete with ${joined(out)}`);
      if (recipe.mode === "ask") lists.asks.add("What Mini’s agent sends out or deletes");
    }
    if (!recipe.actions.length) lists.changes.add("Mini’s agent may use what you allow it in the Agent");
  }
  const goesOut = lists.sends.size > 0;
  if (usesAgent(recipe)) lists.sends.add("Gives its text to the AI model you chose");
  const risk = [programs ? "runs programs" : "", deletes ? "can delete" : "", goesOut ? "uses the internet" : ""].filter(Boolean);
  return { reads: [...lists.reads], changes: [...lists.changes], sends: [...lists.sends], asks: [...lists.asks], leftOut: [...lists.leftOut], unknown: [...lists.unknown], risk: joined(risk) };
}
