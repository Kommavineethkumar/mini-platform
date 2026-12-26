// What the "Your commands" page edits: a command of the person's own (CONTRACT § 3.17) taken apart into its questions and its steps,
// and put together again to be saved. Steps move, and what points at them ({step1.id}) moves with them. Pure.
import type { ActionInfo } from "@mini/types";
import * as MINI from "@mini/types/appIds";
import { LAUNCHER_ASKS_MAX, launcherAskKeyOk, launcherOwnProblem, type LauncherOwnAsk, type LauncherOwnCommand, type LauncherStep } from "@mini/types/launcherSettings";
import { BY_ITSELF, answeredBy, baseName, namesIn, stepOf, tokens, type Answered } from "../../frame/picker/ownFill";
import { ownHasInput } from "../../frame/picker/rows";
import { schemaToFields, type Field } from "../../state/schema";

export interface DraftStep { uid: number; step: LauncherStep }
export interface Draft { id: string | null; title: string; subtitle: string; icon: string; keywords?: string[]; asks: LauncherOwnAsk[]; steps: DraftStep[] }

let seq = 0;
export const newUid = (): number => ++seq;
export const emptyDraft = (): Draft => ({ id: null, title: "", subtitle: "", icon: "zap", asks: [], steps: [] });

export const ICONS: readonly string[] = ["zap", "play", "star", "check", "plus", "list", "note", "edit", "cal", "clock", "bell", "sun", "moon", "agent", "chat", "mail", "send", "phone", "users", "search", "link", "globe", "bookmark", "book", "folder", "box", "kanban", "db", "chart", "tag", "flag", "wand", "code", "term", "image", "map", "bag", "sync", "download", "print"];

/** A command as the page edits it. One that takes `{input}` asks for that one thing, so it can be named. */
export function draftOf(c: LauncherOwnCommand): Draft {
  const asks = c.asks ?? (ownHasInput(c) ? [{ key: "input", title: c.do === "link" ? "What for" : "What about" }] : []);
  const steps = c.do === "steps" ? c.steps : [stepOfOwn(c)];
  return { id: c.id, title: c.title, subtitle: c.subtitle ?? "", icon: c.icon ?? "zap", ...(c.keywords ? { keywords: c.keywords } : {}), asks: asks.map((a) => ({ ...a })), steps: steps.map((step) => ({ uid: newUid(), step })) };
}
function stepOfOwn(c: Exclude<LauncherOwnCommand, { do: "steps" }>): LauncherStep {
  switch (c.do) {
    case "ask": return { do: "ask", prompt: c.prompt };
    case "run": return { do: "run", action: c.action, ...(c.input ? { input: c.input } : {}) };
    case "open": return { do: "open", app: c.app, ...(c.view ? { view: c.view } : {}), ...(c.params ? { params: c.params } : {}) };
    case "link": return { do: "link", url: c.url };
  }
}

/** An address as it is saved: "example.com" is https. */
const urlOf = (u: string): string => { const t = u.trim(); return !t || /^(https?:\/\/|mailto:)/i.test(t) ? t : `https://${t}`; };
const cleaned = (s: LauncherStep): LauncherStep => {
  if (s.do === "link") return { ...s, url: urlOf(s.url) };
  if (s.do !== "run") return s;
  const input = Object.fromEntries(Object.entries(s.input ?? {}).filter(([, v]) => v !== "" && v !== undefined));
  return { do: "run", action: s.action, ...(Object.keys(input).length ? { input } : {}) };
};

/** The command to save, by `id`. */
export function commandOf(d: Draft, id: string): LauncherOwnCommand {
  const subtitle = d.subtitle.trim(), steps = d.steps.map((s) => cleaned(s.step));
  return {
    id, title: d.title.trim(), ...(subtitle ? { subtitle } : {}), icon: d.icon, ...(d.keywords?.length ? { keywords: d.keywords } : {}),
    ...(d.asks.length ? { asks: d.asks } : {}), ...(steps.length === 1 ? steps[0]! : { do: "steps" as const, steps }),
  };
}

export interface Problem { where: "title" | "steps" | number; text: string }
/** The first thing that keeps it from being saved, in a sentence. */
export function problemOf(d: Draft, actions: ReadonlyMap<string, ActionInfo>): Problem | null {
  if (!d.title.trim()) return { where: "title", text: "Give the command a name." };
  if (!d.steps.length) return { where: "steps", text: "Add at least one step." };
  for (const [i, { step: s }] of d.steps.entries()) {
    const at = i + 1;
    if (s.do === "link" && !s.url.trim()) return { where: i, text: `Step ${at} needs an address to open.` };
    if (s.do === "ask" && !s.prompt.trim()) return { where: i, text: `Step ${at} needs something to ask.` };
    if (s.do === "ask" && i < d.steps.length - 1) return { where: i, text: "Asking the Agent has to be the last step. Move it to the end." };
    for (const n of namesIn(s)) {
      const from = stepOf(n);
      if (from !== null && from >= at) return { where: i, text: `Step ${at} uses what step ${from} gives, so it has to come after it.` };
      if (from !== null && d.steps[from - 1]?.step.do !== "run") return { where: i, text: `Step ${at} uses something that step ${from} does not give.` };
    }
    if (s.do === "run" && !actions.has(s.action)) return { where: i, text: `Step ${at} uses an action no app in Mini offers now. Take it out, or add its app.` };
  }
  const no = launcherOwnProblem(commandOf(d, "x"));
  return no ? { where: "steps", text: `${no[0]!.toUpperCase()}${no.slice(1)}.` } : null;
}

/** Questions whose answer goes nowhere yet. */
export function unusedAsks(d: Draft): LauncherOwnAsk[] {
  const used = new Set([...namesIn(d.steps.map((s) => s.step))].map(baseName));
  return d.asks.filter((a) => !used.has(a.key));
}

// ---------------------------------------------------------------- changing the steps

const mapNames = (v: unknown, to: (name: string) => string | null): unknown => {
  if (typeof v === "string") return v.replace(tokens(), (all, n: string) => { const t = to(n); return t === null ? "" : t === n ? all : `{${t}}`; });
  if (Array.isArray(v)) return v.map((x) => mapNames(x, to));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapNames(x, to)]));
  return v;
};
const renamed = (s: DraftStep, to: (name: string) => string | null): DraftStep => ({ ...s, step: mapNames(s.step, to) as LauncherStep });

/** The steps in another order or without some: what points at a step follows it, and what pointed at one that is gone is emptied. */
export function withSteps(d: Draft, steps: readonly DraftStep[]): Draft {
  const at = new Map(steps.map((s, i) => [s.uid, i + 1]));
  const to = (name: string): string | null => {
    const n = stepOf(name);
    if (n === null) return name;
    const now = at.get(d.steps[n - 1]?.uid ?? -1);
    return now === undefined ? null : name.replace(/^step\d/, `step${now}`);
  };
  return { ...d, steps: steps.map((s) => (d.steps.some((x) => x.uid === s.uid) ? renamed(s, to) : s)) };
}
export function moveStep(d: Draft, from: number, to: number): Draft {
  const steps = [...d.steps], [s] = steps.splice(from, 1);
  if (!s) return d;
  steps.splice(Math.max(0, Math.min(steps.length, to)), 0, s);
  return withSteps(d, steps);
}
export const removeStep = (d: Draft, uid: number): Draft => withSteps(d, d.steps.filter((s) => s.uid !== uid));
/** The same step once more under it. Its copy still points at the steps before it. */
export function copyStep(d: Draft, uid: number): Draft {
  const i = d.steps.findIndex((s) => s.uid === uid), s = d.steps[i];
  return s ? withSteps(d, [...d.steps.slice(0, i + 1), { uid: newUid(), step: structuredClone(s.step) }, ...d.steps.slice(i + 1)]) : d;
}
export const setStep = (d: Draft, uid: number, step: LauncherStep): Draft => ({ ...d, steps: d.steps.map((s) => (s.uid === uid ? { uid, step } : s)) });

// ---------------------------------------------------------------- the questions

/** A name for the answer, from the words of the question, free among those there are. */
export function askKey(title: string, taken: Iterable<string>): string {
  const base = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "").replace(/^[0-9]+/, "").slice(0, 16) || "answer";
  const have = new Set(taken);
  for (let i = 1; ; i++) { const k = i === 1 ? base : `${base.replace(/\d+$/, "")}${i}`; if (launcherAskKeyOk(k) && !have.has(k)) return k; if (i > 30) return `answer${have.size + i}`; }
}
const isDay = (f: Field): boolean => f.type === "string" && (/YYYY-MM-DD/.test(f.description ?? "") || f.format === "date" || f.format === "mini-day");
const isTime = (f: Field): boolean => f.type === "string" && !isDay(f) && (/HH:mm/i.test(f.description ?? "") || f.format === "time" || f.format === "mini-time");
/** A question for a field of an action: it asks for a day where the field takes one. */
export function askFor(f: Field, d: Draft): LauncherOwnAsk {
  const title = f.label.replace(/\s+/g, " ").trim().slice(0, 40).trim() || "Answer";
  const options = f.type === "enum" ? f.options?.map((o) => o.value).filter((v) => v.trim()).slice(0, 20) : undefined;
  const kind = options && options.length > 1 ? undefined : f.type === "number" || f.type === "integer" ? "number" as const : isDay(f) ? "day" as const : isTime(f) ? "time" as const : undefined;
  return { key: askKey(title, d.asks.map((a) => a.key)), title, ...(kind ? { kind } : {}), ...(options && options.length > 1 ? { options } : {}), ...(f.required ? {} : { optional: true }) };
}
/** Takes a question away, and its answer out of every step. */
export const removeAsk = (d: Draft, key: string): Draft => ({ ...d, asks: d.asks.filter((a) => a.key !== key), steps: d.steps.map((s) => renamed(s, (n) => (baseName(n) === key ? null : n))) });

// ---------------------------------------------------------------- the fields of a step

/** Fields that are for apps and agents, or that nobody can type. */
const NOT_FOR_PEOPLE = /^(expected|kin|back$|about$|from$|tz|unattended|key$|back[A-Z])|leave (it )?out unless|filled in by the agent/i;
/** What of an action a person can fill in here: what it needs and what has a value first, then the rest. */
export function stepFields(a: ActionInfo | undefined, input: Record<string, unknown> = {}): { shown: Field[]; more: Field[] } {
  const all = schemaToFields(a?.input).filter((f) => f.required || input[f.key] !== undefined || (f.type !== "json" && !NOT_FOR_PEOPLE.test(f.key) && !NOT_FOR_PEOPLE.test(f.description ?? "")));
  const first = (f: Field) => f.required || input[f.key] !== undefined;
  const shown = all.filter(first), more = all.filter((f) => !first(f));
  // An action that needs nothing still shows what it is mostly given.
  return shown.length || more.length < 2 ? { shown: shown.length ? shown : more, more: shown.length ? more : [] } : { shown: more.slice(0, 2), more: more.slice(2) };
}

/** Whether a person can fill in what an action needs: not one that needs a list or a thing made by an app. */
export const fillable = (a: ActionInfo): boolean => !schemaToFields(a.input).some((f) => f.required && f.type === "json");

/** A step for an action just picked. What it needs is asked for beside the command's name, as far as there is room. */
export function addAction(d: Draft, a: ActionInfo, actions: ReadonlyMap<string, ActionInfo> = new Map()): Draft {
  let next = d;
  const input: Record<string, unknown> = {};
  for (const f of schemaToFields(a.input)) {
    if (!f.required || f.type === "json" || f.type === "boolean" || next.asks.length >= LAUNCHER_ASKS_MAX) continue;
    const from = /(^id$|Id$)/.test(f.key) ? earlier(next, next.steps.length, actions).filter((x) => x.label === "The thing itself").at(-1) : undefined;
    if (/(^id$|Id$)/.test(f.key)) { if (from) input[f.key] = `{${from.token}}`; continue; }
    const same = next.asks.find((q) => q.title.toLowerCase() === f.label.toLowerCase());
    const q = same ?? askFor(f, next);
    if (!same) next = { ...next, asks: [...next.asks, q] };
    input[f.key] = `{${q.key}}`;
  }
  const step: LauncherStep = { do: "run", action: a.id, ...(Object.keys(input).length ? { input } : {}) };
  return { ...next, title: next.title || (d.steps.length ? "" : a.title.slice(0, 60)), steps: [...next.steps, { uid: newUid(), step }] };
}

/** Does this field of an action take a day or a time as a machine writes it? A sentence gets it in words. */
export const takesMoment = (f: Field): boolean => isDay(f) || isTime(f);

export interface Given { step: number; token: string; label: string; of: string }
/** What the steps before the one at `index` give, for that step to use. */
export function earlier(d: Draft, index: number, actions: ReadonlyMap<string, ActionInfo>): Given[] {
  return d.steps.slice(0, index).flatMap(({ step: s }, i) => {
    const a = s.do === "run" ? actions.get(s.action) : undefined;
    return a ? answeredBy(a.output).slice(0, 5).map((x: Answered) => ({ step: i + 1, token: `step${i + 1}.${x.path}`, label: x.label, of: a.title })) : [];
  });
}
/** What a person reads for a name in braces, or null for one nobody knows. */
export function tokenName(name: string, d: Draft, actions: ReadonlyMap<string, ActionInfo>): string | null {
  const base = baseName(name), own = d.asks.find((a) => a.key === base)?.title ?? BY_ITSELF.find((b) => b.key === base)?.title;
  if (own) return own;
  const n = stepOf(name);
  if (n === null) return null;
  const s = d.steps[n - 1]?.step, a = s?.do === "run" ? actions.get(s.action) : undefined;
  const label = a && answeredBy(a.output).find((x) => `step${n}.${x.path}` === name)?.label;
  return `Step ${n}: ${(label ?? "what it gave").replace(/^Its /, "").replace(/^The thing itself$/, "the thing itself")}`;
}

// ---------------------------------------------------------------- places to start

export interface Starter { id: string; title: string; says: string; icon: string; needs: readonly string[]; make: () => LauncherOwnCommand }
const own = (c: LauncherOwnCommand): (() => LauncherOwnCommand) => () => structuredClone(c);
const WHAT: LauncherOwnAsk = { key: "what", title: "What" };
export const STARTERS: readonly Starter[] = [
  { id: "event", title: "Quick event", says: "Type what, the day and the time, and it is in your calendar.", icon: "cal", needs: ["schedule.event.create.v1"],
    make: own({ id: "x", title: "Quick event", icon: "cal", asks: [WHAT, { key: "day", title: "Day", kind: "day" }, { key: "at", title: "Time", kind: "time", optional: true }], do: "run", action: "schedule.event.create.v1", input: { title: "{what}", date: "{day}", time: "{at}" } }) },
  { id: "meeting", title: "Plan a meeting", says: "Adds the event and starts a note for it, in one go.", icon: "users", needs: ["schedule.event.create.v1", "notes.create.v1"],
    make: own({ id: "x", title: "Plan a meeting", icon: "users", asks: [{ key: "topic", title: "Topic" }, { key: "day", title: "Day", kind: "day" }, { key: "at", title: "Time", kind: "time" }], do: "steps", steps: [
      { do: "run", action: "schedule.event.create.v1", input: { title: "{topic}", date: "{day}", time: "{at}" } },
      { do: "run", action: "notes.create.v1", input: { text: "{topic}\n{day.words} at {at.words}\n\nTo talk about\n- " } },
    ] }) },
  { id: "focus", title: "Focus on…", says: "Starts a focus block and a note to write in while it runs.", icon: "clock", needs: ["focus.session.start.v1", "notes.create.v1"],
    make: own({ id: "x", title: "Focus on", icon: "clock", asks: [WHAT, { key: "minutes", title: "Minutes", options: ["15", "25", "50", "90"] }], do: "steps", steps: [
      { do: "run", action: "focus.session.start.v1", input: { title: "{what}", minutes: "{minutes}" } },
      { do: "run", action: "notes.create.v1", input: { text: "{what}\n\n" } },
      { do: "open", app: MINI.notes, params: { noteId: "{step2.id}" } },
    ] }) },
  { id: "morning", title: "Start my day", says: "Starts today’s note, then asks the Agent to plan your day.", icon: "sun", needs: ["notes.create.v1"],
    make: own({ id: "x", title: "Start my day", icon: "sun", do: "steps", steps: [
      { do: "run", action: "notes.create.v1", input: { text: "{today.words}\n\nToday I want to\n- " } },
      { do: "ask", prompt: "Look at my calendar and tasks for today and help me plan the day. Keep it short." },
    ] }) },
  { id: "todo", title: "Add a to-do", says: "One line, straight into your to-dos.", icon: "check", needs: ["notes.todo.add.v1"],
    make: own({ id: "x", title: "Add a to-do", icon: "check", asks: [WHAT], do: "run", action: "notes.todo.add.v1", input: { text: "{what}" } }) },
  { id: "search", title: "Search a website", says: "Opens a search on any site with the words you type.", icon: "search", needs: [],
    make: own({ id: "x", title: "Search Wikipedia", icon: "search", asks: [{ key: "words", title: "Search for" }], do: "link", url: "https://en.wikipedia.org/w/index.php?search={words}" }) },
];
/** Those this Mini can do: every action in them is here. */
export const startersNow = (actions: ReadonlyMap<string, unknown>): Starter[] => STARTERS.filter((s) => s.needs.every((n) => actions.has(n)));
export const draftFrom = (s: Starter): Draft => ({ ...draftOf(s.make()), id: null });
