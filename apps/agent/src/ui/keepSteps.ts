// "Keep steps as a recipe…" in an answer's ⋯ menu: what a finished run did with ordinary app actions becomes a step
// recipe, which does the same each time without a model. Recipes opens it in its editor, filled in and unsaved; saving, checking
// and every ask at a run are Recipes' own, so nothing that was allowed in this chat goes with it.
//
// Pure up to `keepSteps`. Only what is certain is changed: a value a step before had just given is joined to that step, words
// typed in the message become an answer the recipe asks for, and a day the message calls today becomes that word. Everything
// else stays as it was. Whatever would run differently from what was seen here is not offered at all (`stepsRecipe` → undefined).
import { runMayShare } from "../core/run-card";
import { looksSecret } from "../core/memory/safety";
import type { ActionInfo, Conversation, Run, Step } from "../core/types";
import { openView, toastError } from "./common";
import type { Controller } from "./controller";

export const KEEP_STEPS_LABEL = "Keep steps as a recipe…";
/** Recipes keeps the recipe with this; without it there is no Recipes here to open. */
const SAVE = "recipes.save.v1";
const RECIPES = "dev.mini.recipes", AGENT = "dev.mini.agent";
/** What Recipes takes (apps/recipes/src/core.ts `validateRecipe`). */
const MAX_STEPS = 10, MAX_INPUTS = 8, TITLE_MAX = 80, DEFAULT_MAX = 2000, TEXT_MAX = 20_000;
/** A longer run is a job, not a chore, and the store may have cut its texts (core/store.ts `storableRun`). */
const RUN_MAX = 60;
const STEP_ID = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.v\d+$/;

/** What a run did that no step can do: in web pages, in the terminal, or by another agent. */
export type LeftOut = "pages" | "terminal" | "helper";
export interface KeptInput { name: string; label: string; type: "text" | "url"; default: string; required: true; multiline?: true }
export interface KeptSteps {
  title: string;
  inputs: KeptInput[];
  steps: { action: string; input: Record<string, unknown> }[];
  left: LeftOut[];
  /** The steps (from 1) whose words the agent wrote: they are the same at every run. */
  wrote: number[];
}
type Listed = Pick<ActionInfo, "id" | "appId" | "sideEffect" | "input">;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const cut = (v: unknown): boolean => isObj(v) && v._truncated === true;
const FAIL = Symbol("cannot be kept");

const TERMINAL = /^(?:terminal\.|platform\.(?:command|project|git)\.)/;
/** Presses and typing inside a page: they point at a part of the page as it was then. */
const IN_PAGE = /^browser\.(?:click|type|fill|fill_form|press|select|prompt|checks|media|agent_storage)\./;
const MODEL = /^platform\.(?:model|text)\./;
const OPENS_PAGE = /^browser\.(?:open|navigate|search|tab\.new)\.v\d+$/;
const READS_PAGE = /^browser\.(?!bookmarks?\.|history\.|tabs\.)/;
/** Listed as reaching outside, though all they bring back is an answer. */
const LOOKS = /^(?:platform\.web\.fetch|browser\.search|platform\.model\.ask|platform\.text\.shorten)\./;
/** Takes something back: it names the one time it was done. */
const TAKES_BACK = /\.(?:undo|restore)\.v\d+$/;
/** What the agent or Mini fills in for the one call. */
const ONE_CALL = /^(?:expected[A-Z]\w*|kinFrom|kinPage|runId|idempotencyKey|tzOffsetMinutes|trackRecent|byteBudget)$/;
const ONE_TIME = /hash$|^revision|^undo|token$/i;
const SECRET_KEY = /pass(?:word|phrase|code)|secret|(?:access|api|auth|bearer|refresh)[_-]?(?:token|key)|^token$|authorization|cookie|credential/i;
const LONG_KEY = /text|content|body|markdown|html|message|notes|description|comment/i;
/** The fields that hold a person's own words. */
const WORDS_KEY = /^(?:title|name|text|content|body|markdown|query|q|subject|message|label|description|summary|notes?|location|place|person|who)$/;
/** One plain word that says what kind of thing to make, not what to call it. */
const KIND_WORD = /^(?:notes?|tasks?|to-?dos?|events?|files?|folders?|lists?|boards?|page|reminders?|today|tomorrow)$/i;
const ID_KEY = /^id$|Id$|_id$/;
const DAY = /(?<!\d)(\d{4}-\d{2}-\d{2})(?!\d|-\d|T\S*?(?:Z|[+-]\d{2}:?\d{2}))/g;

/** Every value inside, with the way to it. `listed`: it is one of several in a list. */
function* leaves(v: unknown, path: string[] = [], listed = false): Generator<{ value: unknown; path: string[]; listed: boolean }> {
  if (Array.isArray(v)) for (const [i, x] of v.entries()) yield* leaves(x, [...path, String(i)], true);
  else if (isObj(v)) { for (const [k, x] of Object.entries(v)) if (path.length || k !== "undo") yield* leaves(x, [...path, k], listed); }
  else yield { value: v, path, listed };
}
const keyOf = (path: readonly string[]): string => [...path].reverse().find((p) => !/^\d+$/.test(p)) ?? "";
/** A value nobody would write by chance twice: an address, an id, or a whole text. */
const tells = (v: string, key: string): boolean => !/^\d{4}-\d{2}-\d{2}$/.test(v)
  && ((ID_KEY.test(key) && v.length > 1) || /^https?:\/\/\S+$/.test(v) || v.trim().length >= 40 || (!/\s/.test(v) && v.length >= 6 && /[\d/_]/.test(v)));
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordsIn = (text: string, words: string): RegExpExecArray | null => new RegExp(`(?<![\\p{L}\\p{N}])${escaped(words)}(?![\\p{L}\\p{N}])`, "iu").exec(text);

/** The person's own words, whole, in their message. */
function typed(prompt: string, v: string): boolean {
  if (v.trim() !== v || v.length < 2 || v.length > prompt.length || KIND_WORD.test(v)) return false;
  const at = wordsIn(prompt, v);
  if (!at) return false;
  // One small word could be any word of the message, unless it is in quotes there.
  return !/^\p{Ll}+$/u.test(v) || (/["'“‘«]/.test(prompt.charAt(at.index - 1)) && /["'”’»]/.test(prompt.charAt(at.index + v.length)));
}

const dayOf = (ms: number, tz: number): string => new Date(ms + tz * 60_000).toISOString().slice(0, 10);
/** The days the message names by a word, as they were when the run did its work. None for a run that went past midnight. */
function daysSaid(run: Pick<Run, "prompt" | "startedAt" | "endedAt">, tz: number): Map<string, string> {
  const out = new Map<string, string>();
  if (dayOf(run.startedAt, tz) !== dayOf(run.endedAt ?? run.startedAt, tz)) return out;
  for (const [word, days] of [["today", 0], ["tomorrow", 1], ["yesterday", -1]] as const) if (wordsIn(run.prompt, word)) out.set(dayOf(run.startedAt + days * 86_400_000, tz), `{{${word}}}`);
  return out;
}

const readable = (key: string): string => { const w = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase(); return w.charAt(0).toUpperCase() + w.slice(1); };

type Origin = { step: number; path: string } | "unsure";

/** The recipe a finished run's steps make, or undefined when they would not do again what they did. `tz`: minutes east of UTC. */
export function stepsRecipe(run: Run, actions: readonly Listed[], tz: number): KeptSteps | undefined {
  if (run.status !== "done" || run.dryRun || run.ephemeral || run.parentRunId || run.resultsHeld || run.guard || run.steps.length > RUN_MAX || !run.prompt?.trim() || !runMayShare(run)) return undefined;
  const known = new Map(actions.map((a) => [a.id, a]));
  const left = new Set<LeftOut>(), did: { step: Step; info: Listed }[] = [];
  for (const s of run.steps) {
    if (s.kind === "model" || s.simulated || s.blocked || (s.status !== "ok" && !s.unsettled)) continue;
    if (s.kind === "agent") { if (s.action === "local_agent.plan") continue; return undefined; }
    if (s.summary === "Kept at the border" || s.unsettled) return undefined;
    if (s.virtual === "delegate" || s.virtual === "handoff") { left.add("helper"); continue; }
    if (s.virtual || s.virtualKind || !s.action) continue;
    const info = known.get(s.action);
    // The Agent's own tools: its notes to itself change nothing outside this chat; a message or a task it gave does.
    if (!info) { if (/^agent\.(?:mail\.send|task\.assign|send)\./.test(s.action)) left.add("helper"); else if (/^agent\.bash|^agent\.bg/.test(s.action)) left.add("terminal"); else if (!s.action.startsWith("agent.")) return undefined; continue; }
    if (TAKES_BACK.test(s.action) || !STEP_ID.test(s.action)) return undefined;
    did.push({ step: s, info });
  }

  const nth = (i: number) => did[i] as (typeof did)[number];
  const barred = ({ info }: (typeof did)[number]): LeftOut | "model" | undefined => TERMINAL.test(info.id) ? "terminal" : IN_PAGE.test(info.id) ? "pages" : MODEL.test(info.id) ? "model" : info.appId === AGENT || info.appId === RECIPES ? "helper" : undefined;
  const looks = (i: number): boolean => {
    const { info } = nth(i);
    return info.sideEffect === "none" || LOOKS.test(info.id)
      // A page opened to be read, not for the person to have open.
      || (OPENS_PAGE.test(info.id) && did.slice(i + 1).some((d) => d.info.sideEffect === "none" && READS_PAGE.test(d.info.id)));
  };

  // Where each value was seen first: given by a step (which later steps may join), or already there (they may not).
  const from = new Map<string, Origin | null>(), numbers = new Set<number>();
  did.forEach(({ step, info }, i) => {
    for (const { value } of leaves(step.input)) if (typeof value === "string" && !from.has(value)) from.set(value, null);
    const found = new Map<string, { path: string[]; listed: boolean }[]>();
    for (const { value, path, listed } of leaves(step.output)) {
      if (typeof value === "string" && value) { if (!from.has(value)) found.set(value, [...(found.get(value) ?? []), { path, listed }]); }
      else if (typeof value === "number" && info.sideEffect !== "none" && ID_KEY.test(keyOf(path))) numbers.add(value);
    }
    for (const [value, at] of found) {
      const plain = at.filter((a) => !a.listed && a.path.length > 0 && a.path.every((p) => /^\w+$/.test(p))).sort((a, b) => a.path.length - b.path.length);
      const [first, second] = plain;
      if (!tells(value, keyOf(at[0]?.path ?? []))) from.set(value, null);
      // The same thing said at two depths of one answer (`id`, `note.id`) is one thing. Two beside each other are not.
      else if (first && first.path.length !== second?.path.length) from.set(value, { step: i, path: first.path.join(".") });
      // One picked from a list stays that one. One the run had just made can't: it would be the old one next time.
      else from.set(value, looks(i) ? null : "unsure");
    }
  });
  const origins = [...from].filter((e): e is [string, Origin] => e[1] !== null).sort((a, b) => b[0].length - a[0].length);
  const days = daysSaid(run, tz);

  /** A step's input as a template, the steps it uses, and whether the agent wrote words in it. `ask`: makes an answer the recipe asks for. */
  const build = (i: number, ask: (value: string, key: string) => string | undefined): { input: Record<string, unknown>; uses: Set<number>; wrote: boolean } | typeof FAIL => {
    const { step, info } = nth(i), uses = new Set<number>();
    const schema = isObj(info.input) ? info.input : {}, props = isObj(schema.properties) ? schema.properties : {};
    const required = Array.isArray(schema.required) ? schema.required : [];
    let wrote = false, failed = cut(step.input) || (step.input !== undefined && !isObj(step.input));
    const join = (o: Origin): string => { if (o === "unsure") { failed = true; return ""; } uses.add(o.step); return `{{steps.@${o.step}.output.${o.path}}}`; };
    const text = (v: string, key: string, top: boolean): string => {
      const prop = isObj(props[key]) ? props[key] : {};
      const own = from.get(v);
      if (own && (own === "unsure" || own.step < i)) return join(own);
      // A tab of that one time.
      if (key === "tabId" && info.id.startsWith("browser.")) failed = true;
      if (v.includes("{{") || v.includes("[redacted]") || v.length > TEXT_MAX || SECRET_KEY.test(key) || looksSecret(v)) { failed = true; return v; }
      if (top && Array.isArray(prop.enum)) return v;
      if (top && (WORDS_KEY.test(key) || (/^url$/i.test(key) && /^https?:\/\/\S+$/.test(v))) && typed(run.prompt, v)) return ask(v, key) ?? v;
      let out = v, asked = false;
      if (top && /^(?:text|content|markdown|body)$/.test(key)) {
        // A note's first line is its title.
        const [, mark = "", head = ""] = /^(#{1,3} )?([^\n]+)\n/.exec(v) ?? [];
        if (head && typed(run.prompt, head)) { const as = ask(head, "title"); if (as) { out = `${mark}${as}${v.slice(mark.length + head.length)}`; asked = true; } }
      }
      for (const [value, o] of origins) {
        if (o !== "unsure" && o.step >= i) continue;
        if (value.length < 6 || !out.includes(value)) continue;
        out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}_-])${escaped(value)}(?![\\p{L}\\p{N}_-])`, "gu"), () => join(o));
      }
      out = out.replace(DAY, (day) => days.get(day) ?? day);
      const rest = asked ? out.slice(out.indexOf("\n")) : out;
      if ((LONG_KEY.test(key) || v.length > 80) && /\S\s+\S/.test(rest.replace(/\{\{[^}]*\}\}/g, ""))) wrote = true;
      return out;
    };
    const fill = (v: unknown, key: string, depth: number): unknown => {
      if (typeof v === "string") return text(v, key, depth === 1);
      if (typeof v === "number" && ID_KEY.test(key) && numbers.has(v)) failed = true;
      if (Array.isArray(v)) return v.map((x) => fill(x, key, depth + 1));
      if (isObj(v)) return Object.fromEntries(Object.entries(v).flatMap(([k, x]) => {
        if (ONE_CALL.test(k) && !(depth === 0 && required.includes(k))) return [];
        if (ONE_CALL.test(k) || (depth === 0 && ONE_TIME.test(k))) failed = true;
        return [[k, fill(x, k, depth + 1)]];
      }));
      return v;
    };
    const input = fill(step.input ?? {}, "", 0) as Record<string, unknown>;
    return failed ? FAIL : { input, uses, wrote };
  };

  // What changed something stays, and the look-ups it used.
  const keep = new Set<number>(), todo: number[] = [];
  did.forEach((d, i) => {
    if (looks(i)) return;
    const out = barred(d);
    if (!out) todo.push(i); else if (out !== "model") left.add(out);
  });
  if (!todo.length) return undefined;
  for (let i = todo.pop(); i !== undefined; i = todo.pop()) {
    if (keep.has(i)) continue;
    const made = barred(nth(i)) ? FAIL : build(i, (v) => v);
    if (made === FAIL) return undefined;
    keep.add(i);
    todo.push(...made.uses);
    // A page is read where it was opened; not after something was pressed in it.
    if (nth(i).info.sideEffect === "none" && READS_PAGE.test(nth(i).info.id)) {
      let at = i - 1;
      while (at >= 0 && !OPENS_PAGE.test(nth(at).info.id)) { if (IN_PAGE.test(nth(at).info.id)) return undefined; at--; }
      if (at >= 0) todo.push(at);
    }
  }
  if (keep.size > MAX_STEPS) return undefined;

  const order = [...keep].sort((a, b) => a - b), inputs: KeptInput[] = [], wrote: number[] = [];
  const steps = order.map((i, n) => {
    const props = isObj(nth(i).info.input) && isObj(nth(i).info.input.properties) ? nth(i).info.input.properties : {};
    const ask = (value: string, key: string): string | undefined => {
      const same = inputs.find((x) => x.default === value);
      if (same) return `{{${same.name}}}`;
      if (inputs.length >= MAX_INPUTS || value.length > DEFAULT_MAX) return undefined;
      let name = key.toLowerCase();
      for (let k = 2; inputs.some((x) => x.name === name); k++) name = `${key.toLowerCase()}${k}`;
      const p = props[key], said = isObj(p) && typeof p.title === "string" && p.title.trim() ? p.title.trim() : readable(key);
      const label = (inputs.some((x) => x.label === said) ? `${said.slice(0, 45)} for step ${n + 1}` : said).slice(0, 60);
      inputs.push({ name, label, type: /^url$/i.test(key) ? "url" : "text", default: value, required: true, ...(value.includes("\n") ? { multiline: true as const } : {}) });
      return `{{${name}}}`;
    };
    const made = build(i, ask) as Exclude<ReturnType<typeof build>, typeof FAIL>;
    if (made.wrote) wrote.push(n + 1);
    const input = JSON.parse(JSON.stringify(made.input).replace(/\{\{steps\.@(\d+)\./g, (_, at: string) => `{{steps.${order.indexOf(Number(at))}.`)) as Record<string, unknown>;
    return { action: nth(i).info.id, input };
  });
  const title = (run.title || run.prompt).replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
  return { title: looksSecret(title) ? "" : title, inputs, steps, left: [...left], wrote };
}

/** The run with the answers the store had put aside for their length. Undefined when one a later step may need is gone. */
export async function withWholeAnswers(run: Run, read: (ref: string) => Promise<unknown>, actions: readonly Listed[]): Promise<Run | undefined> {
  const steps: Step[] = [];
  for (const s of run.steps) {
    if (s.kind !== "tool" || !cut(s.output)) { steps.push(s); continue; }
    const doc = s.outputRef?.startsWith("out:") ? await read(s.outputRef).catch(() => undefined) : undefined;
    let output: unknown;
    if (isObj(doc) && typeof doc.text === "string" && doc.truncated !== true) try { output = JSON.parse(doc.text); } catch { /* a page's words, not an answer */ }
    if (output === undefined && s.status === "ok" && actions.find((a) => a.id === s.action)?.sideEffect !== "none") return undefined;
    steps.push({ ...s, output });
  }
  return { ...run, steps };
}

/** Recipes' editor with the draft in it (apps/recipes/src/fromRun.ts reads it and trusts none of it). */
export const stepsView = (draft: KeptSteps) => ({ app: RECIPES, view: "main", slot: "pane", params: { fromRun: { ...draft } } }) as const;

/** What the row does, or undefined when it is not offered: Recipes is not here, or the steps can't be kept. */
export function keepSteps(c: Controller, chat: Pick<Conversation, "worktree">, run: Run, tz = -new Date(run.startedAt).getTimezoneOffset()): (() => Promise<void>) | undefined {
  const actions = c.state.actions ?? [];
  // A worktree thread worked in a folder of its own, which a recipe does not.
  if (chat.worktree || !actions.some((a) => a.id === SAVE) || !stepsRecipe(run, actions, tz)) return undefined;
  return async () => {
    const whole = await withWholeAnswers(run, (ref) => c.store.kv.get(ref), actions);
    const draft = whole && stepsRecipe(whole, actions, tz);
    if (!draft) { toastError(c, "These steps can’t be kept as a recipe: part of what they found is not kept any more, or can’t be used again."); return; }
    openView(c, stepsView(draft));
  };
}
