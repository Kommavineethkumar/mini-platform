// "Ideas from what you repeat" (Labs, `labsRecipeIdeas`): from two weeks of Mini's activity log, find what the person does
// again and again themselves (two to four actions in the same order, or one action at about the same time of day) and put it
// as a recipe to look at. Pure: it is given rows and the host's list of actions, and reads, writes and runs nothing.
//
// Whose rows count. The log says who acted, not whether a press was behind it, so only two kinds are certain enough:
//   * the person (`actor.kind: "user"`): what they ran from the bar, a menu or the sidebar;
//   * an app's own view, for the few actions in OWN_PRESS that these apps only do when the person presses for them.
// An agent, an outside agent, another app, a recipe's or a routine's steps, and anything inside a task never count.
//
// What is never looked at: a row's summary and detail. Only its time, its action id, who acted and where are read.
import { saidAt } from "./saidClock";
import { type Category, type InputType, type Mode, type SideEffect, APP_ID, AGENT_APP, localParts } from "./core";

/** A row of the activity log, as much of it as is read here. */
export interface IdeaRow {
  at: number; kind: string; action?: string; appId?: string; result: string; task?: string | null;
  actor?: { kind?: string; appId?: string }; context?: { workspace?: string; project?: string | null } | null;
}

/** An action as the host lists it. `input` is its JSON schema. */
export interface IdeaAction { id: string; appId: string; title: string; sideEffect: SideEffect; input?: unknown }

/** What was found: action ids and counts, nothing else. `minute` (of the day) is only on a "time" idea. */
export interface Idea { id: string; kind: "run" | "time"; actions: string[]; times: number; days: number; minute?: number }

const DAY = 86_400_000;
export const LOOK_BACK_MS = 14 * DAY;
export const MAX_SHOWN = 3;
const MAX_FOUND = 12;
const MAX_STEPS = 4;
/** A pause longer than this ends a run of actions. */
const GAP_MS = 10 * 60_000;
const RUN_DAYS = 3;
const TIME_DAYS = 4;
/** "About the same time": all inside this many minutes. */
const TIME_WINDOW = 45;

/** Actions an app's own view does only when the person presses for them (Notes, Files, Focus), so its rows count too. */
export const OWN_PRESS: readonly { appId: string; action: string }[] = [
  { appId: "dev.mini.notes", action: "notes.create.v1" },
  { appId: "dev.mini.files", action: "files.create.v1" },
  { appId: "dev.mini.focus", action: "focus.session.start.v1" },
];

const STEP_ID = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.v\d+$/;
/** Never offered, whoever did it: passwords and secrets, private tabs, and what is typed into a terminal. */
const SENSITIVE = /password|passkey|passcode|passphrase|credential|incognito|keychain|authenticator|\b(vaults?|logins?|secrets?|tokens?|private|otp|2fa)\b/i;
/** Housekeeping, ways back, and what ends or holds something going on (the shell also does some of these by itself). */
const HOUSEKEEPING = /\.(undo|restore|cancel|complete|pause|resume|alarm|tick|sync|status|wake|forget|fire|progress|prefs|presets|layout|tile|widget)(\.|$)/;
/** `notes.new.v1` only opens the empty note that `notes.create.v1` then keeps; the rest follow the screen or hold typed text. */
const NOT_OFFERED = new Set(["notes.new.v1", "remote.focus.v1", "terminal.input.v1", "terminal.run.v1", "terminal.view.v1", "terminal.clear.v1", "platform.store.set.v1", "platform.store.delete.v1"]);
/** The log does not say whether a tab was private, so of the Browser only the action that always opens a normal tab counts. */
const BROWSER_OK = new Set(["browser.open.v1"]);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** What the action must be given. */
const requiredOf = (input: unknown): string[] => (isObj(input) && Array.isArray(input.required) ? input.required : []).filter((k): k is string => typeof k === "string");
/** An action on one certain thing ("the note with this id") can't be repeated by a person who would have to know its id. */
const NEEDS_ID = /(^ids?|_ids?|[a-z]Ids?|^ref)$/;

/** May this action be a step of an idea at all? */
export function offerable(a: IdeaAction): boolean {
  if (typeof a.id !== "string" || typeof a.title !== "string" || !a.title.trim() || !STEP_ID.test(a.id)) return false;
  if (a.appId === APP_ID || a.appId === AGENT_APP) return false; // the editor does not offer these as steps
  if (a.sideEffect !== "local" && a.sideEffect !== "external") return false; // reads happen by themselves; deletes are not for repeating
  if (NOT_OFFERED.has(a.id) || HOUSEKEEPING.test(a.id.replace(/\.v\d+$/, ""))) return false;
  if (requiredOf(a.input).some((k) => NEEDS_ID.test(k))) return false;
  if (a.appId === "dev.mini.browser" && !BROWSER_OK.has(a.id)) return false;
  return !SENSITIVE.test(`${a.id.replace(/[._-]/g, " ")} ${a.appId.replace(/[._-]/g, " ")} ${a.title}`);
}

const byPerson = (r: IdeaRow): boolean => {
  if (r.kind !== "action.invoke" || r.result !== "ok" || r.task) return false;
  if (r.actor?.kind === "user") return true;
  return r.actor?.kind === "app" && !!r.appId && r.actor.appId === r.appId && OWN_PRESS.some((o) => o.appId === r.appId && o.action === r.action);
};

/** Where the person is: findings of one workspace or project are never shown in another. */
export const placeOf = (c: { workspace?: string; project?: string | null } | null | undefined): string => `${c?.workspace ?? ""}|${c?.project ?? ""}`;

interface Did { at: number; action: string; day: number; minute: number }

/** The calendar day (as a number) and the minute of the day of `ms`, at the offset the device had then. */
export function dayAndMinute(ms: number, tzAt: (ms: number) => number): { day: number; minute: number } {
  const tz = tzAt(ms);
  const p = localParts(ms, tz);
  return { day: Math.floor((ms + tz * 60_000) / DAY), minute: p.h * 60 + p.min };
}

const holds = (long: readonly string[], short: readonly string[]): boolean =>
  long.some((_, i) => i + short.length <= long.length && short.every((a, j) => long[i + j] === a));

function findRuns(did: Did[]): Idea[] {
  const found = new Map<string, { actions: string[]; times: number; days: Set<number>; end: number }>();
  let session: Did[] = [];
  let base = 0;
  const close = () => {
    // The same action several times in a row is one part of the run ("three notes, then a task").
    const line = session.filter((d, i) => i === 0 || session[i - 1]?.action !== d.action);
    for (const [i, first] of line.entries()) for (let n = 2; n <= MAX_STEPS && i + n <= line.length; n++) {
      const actions = line.slice(i, i + n).map((d) => d.action);
      if (new Set(actions).size !== n) break;
      const key = actions.join(">");
      const f = found.get(key) ?? { actions, times: 0, days: new Set<number>(), end: -1 };
      if (base + i <= f.end) continue; // an overlap with itself is not another time
      f.times++; f.days.add(first.day); f.end = base + i + n - 1;
      found.set(key, f);
    }
    base += line.length;
    session = [];
  };
  for (const d of did) {
    if (d.at - (session[session.length - 1]?.at ?? d.at) > GAP_MS) close();
    session.push(d);
  }
  close();
  const all = [...found].filter(([, f]) => f.days.size >= RUN_DAYS)
    .sort(([, a], [, b]) => b.days.size * b.actions.length - a.days.size * a.actions.length || b.times - a.times || b.actions.length - a.actions.length);
  const out: Idea[] = [];
  /** One idea per habit: not also its parts, a longer form of it, what only leads into or out of it, or the same actions in another order. */
  const same = (a: string[], b: string[]) => holds(a, b) || holds(b, a) || a[a.length - 1] === b[0] || b[b.length - 1] === a[0] || (a.length === b.length && b.every((x) => a.includes(x)));
  for (const [key, f] of all) {
    if (out.some((o) => same(o.actions, f.actions))) continue;
    out.push({ id: `run:${key}`, kind: "run", actions: f.actions, times: f.times, days: f.days.size });
  }
  return out;
}

function findTimes(did: Did[]): Idea[] {
  const by = new Map<string, Did[]>();
  for (const d of did) { const l = by.get(d.action); if (l) l.push(d); else by.set(d.action, [d]); }
  const out: Idea[] = [];
  for (const [action, list] of by) {
    let best: { days: Set<number>; after: number[]; start: number } | null = null;
    for (const start of new Set(list.map((d) => d.minute))) {
      const days = new Set<number>();
      const after: number[] = [];
      for (const d of list) {
        const late = (d.minute - start + 1440) % 1440;
        if (late > TIME_WINDOW) continue;
        after.push(late);
        days.add(d.minute < start ? d.day - 1 : d.day); // past midnight still belongs to the evening before
      }
      if (!best || days.size > best.days.size || (days.size === best.days.size && after.length > best.after.length)) best = { days, after, start };
    }
    // Something done all day long is not done "at about 9:00": at least half of it must be inside the window.
    if (!best || best.days.size < TIME_DAYS || best.after.length * 2 < list.length) continue;
    const middle = best.after.sort((a, b) => a - b)[Math.floor(best.after.length / 2)] ?? 0;
    out.push({ id: `time:${action}`, kind: "time", actions: [action], times: best.after.length, days: best.days.size, minute: (Math.round((best.start + middle) / 15) * 15) % 1440 });
  }
  return out.sort((a, b) => b.days - a.days || b.times - a.times);
}

/**
 * What the person repeats, best first. `now` closes the two weeks, `tzAt` gives the device's offset (minutes east of UTC) at a
 * time, `place` is where they are now, and only actions in `actions` can come back.
 */
export function findIdeas(rows: readonly IdeaRow[], o: { now: number; tzAt: (ms: number) => number; place: string; actions: readonly IdeaAction[] }): Idea[] {
  const known = new Set(o.actions.filter(offerable).map((a) => a.id));
  const did: Did[] = [];
  for (const r of rows) {
    if (!r || !Number.isFinite(r.at) || r.at > o.now || r.at < o.now - LOOK_BACK_MS) continue;
    if (!byPerson(r) || !r.action || !known.has(r.action) || placeOf(r.context) !== o.place) continue;
    did.push({ at: r.at, action: r.action, ...dayAndMinute(r.at, o.tzAt) });
  }
  did.sort((a, b) => a.at - b.at);
  const runs = findRuns(did);
  const times = findTimes(did).filter((t) => !runs.some((r) => holds(r.actions, t.actions)));
  return [...runs, ...times].sort((a, b) => b.days - a.days || b.actions.length - a.actions.length || b.times - a.times).slice(0, MAX_FOUND);
}

/** The ideas to show: every action still there and fit to offer, not put away, and not already a recipe. At most three. */
export function toShow(ideas: readonly Idea[], o: { actions: readonly IdeaAction[]; skipped: readonly string[]; recipes: Parameters<typeof hasRecipe>[1] }): Idea[] {
  const known = new Set(o.actions.filter(offerable).map((a) => a.id));
  return ideas.filter((i) => i.actions.every((a) => known.has(a)) && !o.skipped.includes(i.id) && !hasRecipe(i, o.recipes)).slice(0, MAX_SHOWN);
}

/** Does a recipe already do these steps in this order? A ready-made one counts only when it does nothing else besides. */
export const hasRecipe = (i: Pick<Idea, "actions">, recipes: readonly { builtin?: boolean; steps: readonly { action: string }[] }[]): boolean =>
  recipes.some((r) => holds(r.steps.map((s) => s.action), i.actions) && (!r.builtin || r.steps.length === i.actions.length));

// ---------------------------------------------------------------- what is kept on this device

export interface KeptIdeas { day: number; place: string; ideas: Idea[]; skipped: string[]; open: boolean }
const MAX_SKIPPED = 100;

/** What was kept, or as much of it as makes sense. */
export function readKept(v: unknown): KeptIdeas {
  const k = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof KeptIdeas, unknown>>;
  const count = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n > 0;
  const ideas = (Array.isArray(k.ideas) ? k.ideas : []).filter((i: unknown): i is Idea => {
    const x = i as Partial<Idea> | null;
    return !!x && typeof x.id === "string" && Array.isArray(x.actions) && x.actions.every((a) => typeof a === "string" && STEP_ID.test(a)) && count(x.times) && count(x.days)
      && (x.kind === "run" ? x.actions.length >= 2 && x.actions.length <= MAX_STEPS : x.kind === "time" && x.actions.length === 1 && typeof x.minute === "number" && x.minute >= 0 && x.minute < 1440);
  }).slice(0, MAX_FOUND);
  return {
    day: typeof k.day === "number" ? k.day : -1, place: typeof k.place === "string" ? k.place : "", ideas,
    skipped: (Array.isArray(k.skipped) ? k.skipped : []).filter((s): s is string => typeof s === "string").slice(-MAX_SKIPPED),
    open: k.open === true,
  };
}

export const withSkip = (k: KeptIdeas, id: string, skip: boolean): KeptIdeas => {
  const rest = k.skipped.filter((s) => s !== id);
  return { ...k, skipped: skip ? [...rest, id].slice(-MAX_SKIPPED) : rest };
};

// ---------------------------------------------------------------- in words

/** Titles that do not read as something a person does. */
const SAID: Record<string, string> = { "browser.open.v1": "open a page in Browser", "focus.session.start.v1": "start a focus block" };
const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Create a note" as part of a sentence: "create a note". A name in capitals ("PDF to text") stays. */
export function doing(id: string, actions: readonly IdeaAction[]): string {
  const said = SAID[id];
  if (said) return said;
  const t = clip((actions.find((a) => a.id === id)?.title ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().replace(/[.…]+$/, ""), 60);
  return /^\p{Lu}(\p{Ll}|\s)/u.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t;
}
const joined = (i: Idea, actions: readonly IdeaAction[]) => i.actions.map((a) => doing(a, actions)).join(", then ");
const clock = (m: number) => saidAt(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);

export function ideaWords(i: Idea, actions: readonly IdeaAction[]): { line: string; how: string } {
  // A routine leaves out a step that asks first (one that sends data out), so it is only suggested for the others.
  const alone = actions.find((a) => a.id === i.actions[0])?.sideEffect === "local";
  return i.kind === "time"
    ? { line: `You often ${joined(i, actions)} at about ${clock(i.minute ?? 0)}`, how: `On ${i.days} days in the last two weeks${alone ? ". Once saved, you can make it a routine for that time." : ""}` }
    : { line: `You often ${joined(i, actions)}`, how: `${i.times} times in the last two weeks` };
}

// ---------------------------------------------------------------- the recipe it would be

interface DraftInput { name: string; label: string; type: InputType; required: boolean; options?: string[]; optionsText: string }
/** The editor's form (ui/Editor.tsx `RecipeForm`), filled in. */
export interface IdeaForm {
  title: string; description: string; icon: string; category: Category; mode: Mode; prompt: string; picked: string[];
  inputs: DraftInput[]; steps: { action: string; label: string; input: string; ask?: boolean }[];
}
/** What the editor says above the form: what a run will ask for, what is left to fill in, and which steps ask first. */
export interface IdeaNote { asks: string[]; fill: string[]; confirm: number[] }

const MAX_INPUTS = 8;
const CATEGORY: Record<string, Category> = { "dev.mini.notes": "notes", "dev.mini.browser": "browser", "dev.mini.teamboard": "team", "dev.mini.terminal": "developer", "dev.mini.editor": "developer" };
const wordsOf = (name: string) => upper(name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase());

/**
 * The form for an idea. Nothing from the log is in it: each step gets only what its action must be given. Text is asked for at
 * each run, as an input of the recipe; anything else (a number, a list) is marked in the step for the person to fill in.
 */
export function ideaForm(idea: Idea, actions: readonly IdeaAction[]): { form: IdeaForm; note: IdeaNote } {
  const inputs: DraftInput[] = [];
  const note: IdeaNote = { asks: [], fill: [], confirm: [] };
  const steps = idea.actions.map((id, n) => {
    const a = actions.find((x) => x.id === id);
    const schema = isObj(a?.input) ? a.input : {};
    const props = isObj(schema.properties) ? schema.properties : {};
    const input: Record<string, unknown> = {};
    for (const key of requiredOf(schema)) {
      const p = isObj(props[key]) ? props[key] : {};
      const options = Array.isArray(p.enum) && p.enum.every((o) => typeof o === "string" && o.trim() && !o.includes(",")) ? (p.enum as string[]).slice(0, 20) : undefined;
      if (p.type !== "string" || inputs.length >= MAX_INPUTS) {
        input[key] = `Fill in: ${wordsOf(key).toLowerCase()}`;
        note.fill.push(`${wordsOf(key)} in step ${n + 1}`);
        continue;
      }
      const stem = key.replace(/[^a-zA-Z0-9_]/g, "").replace(/^[^a-zA-Z]+/, "").replace(/^[A-Z]/, (c) => c.toLowerCase()).slice(0, 24) || "input";
      let name = stem;
      for (let k = 2; inputs.some((i) => i.name === name); k++) name = `${stem}${k}`;
      const label = idea.actions.length > 1 ? clip(`${wordsOf(key)} for step ${n + 1}, ${doing(id, actions)}`, 60) : wordsOf(key);
      inputs.push({ name, label, required: true, type: options?.length ? "choice" : /^(url|href)$/i.test(key) ? "url" : /^(path|file)$/i.test(key) ? "path" : "text", ...(options?.length ? { options } : {}), optionsText: (options ?? []).join(", ") });
      input[key] = `{{${name}}}`;
      note.asks.push(label);
    }
    const ask = a?.sideEffect !== "local";
    if (ask) note.confirm.push(n + 1);
    return { action: id, label: clip(upper(doing(id, actions)), 60), input: JSON.stringify(input, null, 2), ...(ask ? { ask: true } : {}) };
  });
  const kinds = new Set(idea.actions.map((id) => CATEGORY[actions.find((a) => a.id === id)?.appId ?? ""] ?? "other"));
  return {
    form: {
      title: clip(upper(joined(idea, actions)), 80), description: "", icon: "wand", category: (kinds.size === 1 ? [...kinds][0] : undefined) ?? "other",
      // Steps that send data out only run in Full; each of them asks first, on every run.
      mode: note.confirm.length ? "full" : "ask", prompt: "", picked: [...idea.actions], inputs, steps,
    },
    note,
  };
}
