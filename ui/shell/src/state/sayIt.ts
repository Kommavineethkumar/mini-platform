// Spoken commands, the pure model: spoken words become a concrete action Mini understood ("Open Notes beside Browser", "Create a note:
// buy milk"), with the parts it filled in as slots the person can change, and the step that confirming it would take. Matching is word
// rules against Mini's own lists (apps, pages, commands, every app's actions) on this device: no model and nothing sent.
// A plan that would reach another person, spend, delete or share is never a step a voice can run: `stepOf` only ever gives `review`
// for it, and `pressedStepOf`, which the store calls for a press on the question alone, gives the real one.
// Several steps in one sentence and two or three readings of it are sayItRead.ts; what an action needs is sayItFields.ts; what asks
// first is sayItRisk.ts; the runtime is sayItStore.ts; the bar is frame/SayItBar.tsx.
import { enterWord } from "@mini/kit";
import { type ActionPreview, fillPreview } from "@mini/types/actionPreview";
import { DOINGS, canon, canonAll, inputOf, readFields, valueSaid, type SayField } from "./sayItFields";
import type { SayRisk } from "./sayItRisk";
import { slips, slipsAllowed } from "./words";

/** `also`: everyday words and nicknames people open it by ("calendar" for Schedule). */
export interface SayApp { id: string; name: string; also?: readonly string[] }
/** A pane on screen: its view item id, its app and the name Mini shows it under. */
export interface SayPane { id: string; appId: string; name: string }
/** `risky`: the command throws something away (`commandRisky`), so voice never runs it: confirming only opens it in the bar. */
export interface SayCommand { name: string; title: string; keywords: readonly string[]; risky?: boolean; risk?: SayRisk | null }
/** A page of Mini or a row in Settings. */
export interface SayPage { route: string; row?: string; name: string; words: readonly string[] }
export interface SayAction {
  id: string;
  title: string;
  appName: string;
  /** Sends data out, deletes, pays, shares or involves the Agent: voice never runs it. */
  risky: boolean;
  /** It needs input the bar's form asks for. */
  needsInput: boolean;
  /** What it can be given, when it was read from its schema (sayItFields.ts). Without it only the bar's form can ask. */
  fields?: readonly SayField[];
  risk?: SayRisk | null;
  /** It changes nothing: it may run after a beat. */
  reads?: boolean;
  preview?: ActionPreview | null;
}
/** What the words are matched against: Mini's own lists, read when the bar opens. */
export interface SayCatalog {
  apps: readonly SayApp[];
  panes: readonly SayPane[];
  commands: readonly SayCommand[];
  actions: readonly SayAction[];
  /** The Focus app's start action is there (`focus.session.start.v1`). */
  focus: boolean;
  /** An Agent is installed. */
  agent: boolean;
  pages?: readonly SayPage[];
  /** Things looked up for a field that takes an id, by `action/field`. */
  found?: Readonly<Record<string, readonly SayChoice[]>>;
  /** A sentence the launcher already reads whole ("lunch with Sam tomorrow at 1"): the action and its input. */
  quick?(text: string): { action: string; input: Readonly<Record<string, unknown>> } | null;
  now?(): number;
}

export type SlotKey = "app" | "beside" | "minutes" | "command" | "action" | "text" | "page" | `in:${string}`;
export interface SayChoice { value: string; label: string }
export interface SaySlot {
  key: SlotKey;
  value: string;
  /** How the value reads in the sentence. */
  label: string;
  /** Said (or picked by the person), as opposed to a guess Mini made: a guess is drawn wavy. */
  heard: boolean;
  /** What it can be changed to; empty for free text. */
  choices: readonly SayChoice[];
  /** For a part of an action: its field, and whether it still has to be said. */
  field?: SayField;
  missing?: boolean;
}
export type SayPart = { text: string } | { slot: SaySlot };
/** `run`: confirming runs it. `review`: confirming opens the bar's review of it. `draft`: confirming puts it in the Agent's message box. */
export type SayGate = "run" | "review" | "draft";
export type SayKind = "open" | "page" | "focus" | "command" | "action" | "agent";
/** A plan's values by slot, and `alts`: the other commands or actions that matched (names, one a line), kept so a changed slot still offers them. */
export type SayArgs = Partial<Record<SlotKey | "alts" | "want", string>>;
export interface SayPlan {
  kind: SayKind;
  args: SayArgs;
  /** The slots that were said or picked, not guessed. */
  sure: readonly SlotKey[];
  parts: readonly SayPart[];
  gate: SayGate;
  /** One plain line about something Mini changed or could not do as said. */
  note?: string;
  /** The parts of an action, in the order they are asked for. */
  fields?: readonly SaySlot[];
  /** Parts it could also be given. */
  more?: readonly SayField[];
  /** Why it asks first, for a plan that does. */
  risk?: SayRisk;
  /** It only opens or looks at something and every word of it was heard: it runs after a beat, with Cancel (sayItStore.ts). */
  calm?: boolean;
  /** Only the command bar's own form can ask for what it needs. */
  form?: boolean;
}
export type SayStep =
  | { kind: "page"; route: string; row?: string }
  | { kind: "open"; appId: string; beside: string | null }
  | { kind: "invoke"; action: string; input: Record<string, unknown>; title: string }
  | { kind: "command"; name: string }
  | { kind: "review"; action: string; title: string; form?: boolean }
  | { kind: "draft"; text: string };

export const FOCUS_START = "focus.session.start.v1";
export const FOCUS_MIN = 15;
export const FOCUS_MAX = 180;
export const FOCUS_DEFAULT = 25;
const FOCUS_CHOICES = [15, 25, 30, 45, 60, 90];
/** The longest words the bar reads (Voice publishes at most 400 characters). */
export const SAY_MAX = 400;

// ---------------------------------------------------------------- words

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** Lower case, punctuation gone, number words as digits ("twenty five" → "25", "half an hour" → "30 minute"). */
export function normalize(text: string): string {
  const base = text.slice(0, SAY_MAX).toLowerCase().replace(/[‘’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const t = base.replace(/\bhalf an hour\b/g, "30 minute").replace(/\ban hour and a half\b/g, "90 minute").replace(/\ban hour\b/g, "60 minute").replace(/\bquarter of an hour\b/g, "15 minute");
  const out: string[] = [];
  const w = t.split(" ").filter(Boolean);
  for (let i = 0; i < w.length; i++) {
    const word = w[i] ?? "";
    const tens = TENS[word];
    if (tens !== undefined) {
      const u = UNITS[w[i + 1] ?? ""];
      if (u !== undefined && u > 0 && u < 10) { out.push(String(tens + u)); i++; } else out.push(String(tens));
      continue;
    }
    const u = UNITS[word];
    out.push(u !== undefined ? String(u) : word);
  }
  return out.join(" ");
}

const STOP = new Set(["a", "an", "the", "to", "of", "in", "on", "for", "and", "please", "mini", "my", "me", "it", "this", "that", "with", "can", "you", "could", "would", "i", "want", "let", "lets", "s", "now", "up", "some", "from", "into", "at", "by", "is", "be", "just"]);
const stem = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
/** The words that carry meaning, stemmed. */
export function contentWords(text: string): string[] {
  return normalize(text).split(" ").filter((w) => w && !STOP.has(w)).map(stem);
}

// ---------------------------------------------------------------- yes and no

const CONFIRM = new Set(["do it", "yes do it", "ok do it", "okay do it", "do that", "go ahead", "yes go ahead", "go", "run it", "yes run it", "yes", "yep", "yeah", "confirm", "yes please", "please do", "sure", "ok", "okay", "do it now"]);
const CANCEL = new Set(["cancel", "never mind", "nevermind", "stop", "no", "nope", "forget it", "dont", "dont do it", "no thanks", "cancel that"]);
/** Live words that may still turn into "do it" or "cancel": the plan on screen stays while they come. */
export function mayAnswer(text: string): boolean {
  const t = normalize(text).replace(/\b(please|mini)\b/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return true;
  for (const a of [...CONFIRM, ...CANCEL]) if (a.startsWith(t)) return true;
  return false;
}

/** A whole utterance that confirms or cancels the plan on screen; anything longer is a new command. */
export function answerOf(text: string): "confirm" | "cancel" | null {
  const t = normalize(text).replace(/\b(please|mini|thanks|thank you)\b/g, " ").replace(/\s+/g, " ").trim();
  if (CONFIRM.has(t)) return "confirm";
  if (CANCEL.has(t)) return "cancel";
  return null;
}

// ---------------------------------------------------------------- matching

interface Scored<T> { item: T; score: number }

/** How well `said` names something called `title` (with `extra` words that also count): 0 to 1. */
export function nameScore(said: readonly string[], title: string, extra: readonly string[] = []): number {
  if (!said.length) return 0;
  const t = contentWords(title);
  if (!t.length) return 0;
  const all = new Set([...t, ...extra.flatMap((k) => contentWords(k))]);
  const s = new Set(said);
  const explained = [...s].filter((w) => all.has(w)).length;
  if (!explained) return 0;
  const named = t.filter((w) => s.has(w)).length;
  return 0.6 * (explained / s.size) + 0.4 * (named / t.length);
}

/** The least a best match must score; the near ones offered beside it may score less. */
const MATCH_MIN = 0.45;
const ALT_MIN = 0.2;
/** A match counts as heard, not guessed, at this score and this far ahead of the next one. */
const MATCH_SURE = 0.7;
const MATCH_MARGIN = 0.1;

function best<T>(said: readonly string[], items: readonly T[], title: (x: T) => string, extra: (x: T) => readonly string[]): Scored<T>[] {
  return items.map((item) => ({ item, score: nameScore(said, title(item), extra(item)) }))
    .filter((x) => x.score >= ALT_MIN)
    .sort((a, b) => b.score - a.score);
}
const isSure = <T>(list: readonly Scored<T>[]) => !!list[0] && list[0].score >= MATCH_SURE && (!list[1] || list[0].score - list[1].score >= MATCH_MARGIN);

/** The app a stretch of words names: every word of its name said, the longest name winning ("System Monitor" over "Monitor"). */
function appIn(words: readonly string[], apps: readonly SayApp[]): SayApp | null {
  return appNamed(words, apps)?.app ?? null;
}
/** The app some words name, and whether Mini had to guess at it: its name, then a nickname, then either with a letter wrong. */
export function appNamed(words: readonly string[], apps: readonly SayApp[]): { app: SayApp; guess: boolean; nick?: boolean } | null {
  const exact = appByName(words, apps);
  if (exact) return { app: exact, guess: false };
  const heard = words.filter((w) => w && !STOP.has(w) && w !== "app"), said = heard.map(stem);
  if (!said.length) return null;
  const all = said.join(" ");
  // A nickname has to be all that was said ("my calendar"), so "open the car park note" does not open Vehicles.
  const nick = apps.filter((a) => a.also?.some((n) => contentWords(n).join(" ") === all));
  if (nick[0]) return { app: nick[0], guess: nick.length > 1, nick: true };
  for (const a of apps) {
    const names = [a.name, ...(a.also ?? [])].map((n) => normalize(n).split(" ").filter((w) => !STOP.has(w))).filter((n) => n.length === heard.length);
    if (names.some((n) => n.every((w, i) => { const s = heard[i] ?? ""; return s === w || (slipsAllowed(s.length) > 0 && s[0] === w[0] && slips(s, w, slipsAllowed(s.length)) <= slipsAllowed(s.length)); }))) return { app: a, guess: true };
  }
  return null;
}
function appByName(words: readonly string[], apps: readonly SayApp[]): SayApp | null {
  const said = new Set(words.map(stem));
  let hit: SayApp | null = null;
  let len = 0;
  for (const a of apps) {
    const name = contentWords(a.name);
    const tail = stem(a.id.split(".").pop() ?? "");
    const ok = (name.length > 0 && name.every((w) => said.has(w))) || (tail.length > 2 && said.has(tail));
    if (ok && name.join(" ").length > len) { hit = a; len = name.join(" ").length; }
  }
  return hit;
}

/** How close two actions must be for the bar to ask which one (sayItRead.ts); further apart, a good first match is what was said. */
export const CLOSE = 0.04;
const isSureAction = (list: readonly Scored<SayAction>[]) => !!list[0] && list[0].score >= MATCH_SURE && (!list[1] || list[0].score - list[1].score > CLOSE);

const OPEN_VERBS = new Set(["open", "launch", "show", "bring", "pull", "put", "get"]);
/** How many words the asking-to-open takes at the start: "open", "go to", "take me to", "switch to". */
function openWords(w: readonly string[]): number {
  if (OPEN_VERBS.has(w[0] ?? "")) return w[1] === "up" ? 2 : 1;
  if ((w[0] === "go" || w[0] === "switch" || w[0] === "jump" || w[0] === "over") && w[1] === "to") return 2;
  if (w[0] === "go" && w[1] === "back" && w[2] === "to") return 3;
  if ((w[0] === "take" || w[0] === "bring") && w[1] === "me" && w[2] === "to") return 3;
  return 0;
}
const BESIDE = ["beside", "next to", "alongside", "by the side of", "with"];
const SIDEWAYS = /\b(on the (right|left)|to the (right|left)|on the side|to the side|side by side|split)\b/;

// ---------------------------------------------------------------- building plans

const minutesLabel = (m: number) => `${m}-minute`;

function slot(key: SlotKey, value: string, label: string, sure: readonly SlotKey[], choices: readonly SayChoice[] = []): { slot: SaySlot } {
  return { slot: { key, value, label, heard: sure.includes(key), choices } };
}

/** The plan for `kind` with `args`, its sentence parts drawn from the catalog. Null when the args name nothing that is there. */
export function build(kind: SayKind, args: SayArgs, sure: readonly SlotKey[], cat: SayCatalog, note?: string): SayPlan | null {
  const base = { kind, args, sure, ...(note ? { note } : {}) };
  switch (kind) {
    case "open": {
      const app = cat.apps.find((a) => a.id === args.app);
      if (!app) return null;
      const beside = cat.panes.find((p) => p.id === args.beside) ?? null;
      const appChoices = cat.apps.map((a) => ({ value: a.id, label: a.name }));
      const besideChoices = [{ value: "", label: "where it usually opens" }, ...cat.panes.map((p) => ({ value: p.id, label: `beside ${p.name}` }))];
      const parts: SayPart[] = [{ text: "Open" }, slot("app", app.id, app.name, sure, appChoices)];
      if (cat.panes.length) parts.push(slot("beside", beside?.id ?? "", beside ? `beside ${beside.name}` : "where it usually opens", sure, besideChoices));
      const calm = sure.includes("app") && (!beside || sure.includes("beside")) && !note;
      return { ...base, args: { app: app.id, beside: beside?.id ?? "" }, parts, gate: "run", ...(calm ? { calm } : {}) };
    }
    case "page": {
      const page = cat.pages?.find((x) => pageKey(x) === args.page);
      if (!page) return null;
      return { ...base, parts: [{ text: "Go to" }, slot("page", pageKey(page), page.name, sure, choicesOf(cat.pages ?? [], args, pageKey, (x) => x.name))], gate: "run", ...(sure.includes("page") && !note ? { calm: true } : {}) };
    }
    case "focus": {
      if (!cat.focus) return null;
      const m = Math.round(Number(args.minutes ?? FOCUS_DEFAULT));
      const minutes = Number.isFinite(m) ? Math.max(FOCUS_MIN, Math.min(FOCUS_MAX, m)) : FOCUS_DEFAULT;
      const opts = [...new Set([...FOCUS_CHOICES, minutes])].sort((a, b) => a - b).map((x) => ({ value: String(x), label: minutesLabel(x) }));
      const parts: SayPart[] = [{ text: "Start a" }, slot("minutes", String(minutes), minutesLabel(minutes), sure, opts), { text: "focus block" }];
      return { ...base, args: { minutes: String(minutes) }, parts, gate: "run" };
    }
    case "command": {
      const c = cat.commands.find((x) => x.name === args.command);
      if (!c) return null;
      const alts = args.alts ? args.alts.split("\n") : [];
      const choices = [c.name, ...alts.filter((n) => n !== c.name)].map((n) => cat.commands.find((x) => x.name === n)).filter((x): x is SayCommand => !!x).map((x) => ({ value: x.name, label: x.title }));
      return { ...base, parts: [slot("command", c.name, c.title, sure, choices)], gate: c.risky || c.risk ? "review" : "run", ...(c.risk ? { risk: c.risk } : {}) };
    }
    case "action": {
      const a = cat.actions.find((x) => x.id === args.action);
      if (!a) return null;
      const choices = choicesOf(cat.actions, args, (x) => x.id, actionLabel, a);
      const risky = a.risky || !!a.risk;
      const fields = (a.fields ?? []).map((f) => (f.kind === "thing" ? { ...f, options: cat.found?.[`${a.id}/${f.key}`] ?? f.options } : f));
      // Something it cannot do without that has no field here: only the bar's form can ask.
      const form = a.fields ? fields.some((f) => f.required && f.kind === "form") : a.needsInput;
      const shown = fields.filter((f) => f.required || args[`in:${f.key}`] !== undefined);
      const slots = form ? [] : shown.map((f): SaySlot => {
        const key = `in:${f.key}` as const, value = args[key] ?? "";
        const choices = f.kind === "yesno" ? [{ value: "true", label: "Yes" }, { value: "false", label: "No" }] : f.options ?? [];
        return { key, value, label: valueSaid(f, value), heard: sure.includes(key), choices, field: f, ...(f.required && !value ? { missing: true } : {}) };
      });
      const calm = !!a.reads && !risky && !form && sure.includes("action") && slots.every((x) => !x.missing && x.heard) && !note;
      return {
        ...base, parts: [slot("action", a.id, actionLabel(a), sure, choices)], gate: risky || form ? "review" : "run",
        ...(slots.length ? { fields: slots } : {}), ...(form ? { form } : { more: fields.filter((f) => !f.quiet && !shown.includes(f)) }),
        ...(risky ? { risk: a.risk ?? { kind: "other", why: "Mini cannot be sure this can be taken back.", yes: "Yes, go ahead" } } : {}), ...(calm ? { calm } : {}),
      };
    }
    case "agent": {
      if (!cat.agent) return null;
      const text = (args.text ?? "").trim();
      if (!text) return null;
      return { ...base, args: { text }, parts: [{ text: "Ask the Agent:" }, slot("text", text, text, sure)], gate: "draft" };
    }
  }
}

export const pageKey = (p: SayPage): string => (p.row ? `${p.route}#${p.row}` : p.route);
/** What a matched thing can be changed to: itself first, then the near ones. */
function choicesOf<T>(all: readonly T[], args: SayArgs, id: (x: T) => string, label: (x: T) => string, first?: T): SayChoice[] {
  const ids = [...(first ? [id(first)] : []), ...(args.alts ? args.alts.split("\n") : [])];
  return [...new Set(ids)].flatMap((n) => { const x = all.find((y) => id(y) === n); return x ? [{ value: id(x), label: label(x) }] : []; });
}

const actionLabel = (a: SayAction) => (a.appName && !contentWords(a.title).some((w) => contentWords(a.appName).includes(w)) ? `${a.appName}: ${a.title}` : a.title);

/** Read the words as a plan, or null when nothing in Mini fits and there is no Agent to ask. */
export function planFor(text: string, cat: SayCatalog): SayPlan | null {
  const norm = normalize(text);
  if (!norm) return null;
  const words = norm.split(" ");

  // "Ask the Agent …": always a draft in the Agent's message box, whatever follows.
  const ask = /^(ask|tell) (the )?agent( to)? (.+)$/.exec(norm);
  if (ask && cat.agent) return build("agent", { text: cleanAsk(text) }, ["text"], cat);

  // A focus block.
  if (cat.focus && (/\bpomodoro\b/.test(norm) || (/\bfocus\b/.test(norm) && /\b(block|session|timer|start|begin|minute|minutes|hour|hours)\b/.test(norm)))) {
    const m = /\b(\d{1,3}) ?(minute|minutes|min|mins)\b/.exec(norm);
    const h = /\b(\d) ?(hour|hours)\b/.exec(norm);
    const said = m ? Number(m[1]) : h ? Number(h[1]) * 60 : null;
    const minutes = said ?? FOCUS_DEFAULT;
    const clamped = Math.max(FOCUS_MIN, Math.min(FOCUS_MAX, minutes));
    const note = said !== null && clamped !== said ? `Focus blocks run ${FOCUS_MIN} to ${FOCUS_MAX} minutes, so Mini picked ${clamped}.` : undefined;
    return build("focus", { minutes: String(clamped) }, said !== null && clamped === said ? ["minutes"] : [], cat, note);
  }

  // "Open <app> [beside <pane>]".
  const verb = openWords(words);
  if (verb) {
    let cut = -1;
    let cutLen = 0;
    for (const b of BESIDE) {
      const i = ` ${norm} `.indexOf(` ${b} `);
      if (i >= 0 && (cut < 0 || i < cut)) { cut = i; cutLen = b.length; }
    }
    const head = (cut >= 0 ? norm.slice(0, Math.max(0, cut - 1)) : norm).split(" ").slice(verb);
    const named = appNamed(head, cat.apps);
    // "open settings", "go to the privacy page": a page whose name was said whole, unless an app has it.
    const page = !named || named.guess ? pageNamed(head, cat.pages ?? []) : null;
    if (page) return build("page", { page: pageKey(page.item), alts: page.alts.map(pageKey).join("\n") }, page.sure ? ["page"] : [], cat);
    // "Open a new note": more was said than the app's name and an action has the rest, so the action is meant.
    const extra = named && !named.nick ? head.map(stem).filter((w) => !STOP.has(w) && !["app", "new", "window"].includes(w) && !contentWords(named.app.name).includes(w) && !SIDE_WORDS.has(w)) : [];
    const app = named && !(extra.length > 0 && !named.guess && actionsFor(text, cat)[0] && (actionsFor(text, cat)[0]?.score ?? 0) >= 0.85) ? named.app : null;
    if (app) {
      const sure: SlotKey[] = named?.guess ? [] : ["app"];
      let beside = "";
      let note: string | undefined;
      if (cut >= 0) {
        const tail = norm.slice(cut + cutLen).trim().split(" ");
        const there = appIn(tail, cat.apps.filter((a) => cat.panes.some((p) => p.appId === a.id)));
        const pane = there ? cat.panes.find((p) => p.appId === there.id) : undefined;
        if (pane) { beside = pane.id; sure.push("beside"); }
        else note = "Mini did not find that pane on screen; pick where it opens.";
      } else if (SIDEWAYS.test(norm) && cat.panes.length) {
        beside = cat.panes.at(-1)?.id ?? "";
      }
      const lost = extra.length && !named?.guess && cut < 0 && !SIDEWAYS.test(norm) ? `Mini only understood “open ${app.name}” here.` : undefined;
      return build("open", { app: app.id, beside }, sure, cat, note ?? lost);
    }
  }

  // A sentence the launcher reads whole: a reminder, an event, a task, with its day and time.
  const quick = cat.quick?.(text);
  const qa = quick && cat.actions.find((a) => a.id === quick.action);
  if (quick && qa?.fields) {
    const args: SayArgs = { action: qa.id }, sure: SlotKey[] = ["action"];
    for (const f of qa.fields) {
      const v = quick.input[f.key];
      if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") continue;
      const key = `in:${f.key}` as const;
      args[key] = f.kind === "moment" ? localOf(v) : String(v);
      sure.push(key);
    }
    return build("action", args, sure, cat);
  }

  // Mini's own commands, then the apps' actions, by how well the words name them.
  // "Turn the sidebar off" is what the list calls "Toggle sidebar".
  const turned = norm.replace(/\b(?:turn|switch) (?:on|off) (.+)$/, "toggle $1").replace(/\b(?:turn|switch) (.+) (?:on|off)$/, "toggle $1");
  const cmds = best(contentWords(turned), cat.commands, (c) => c.title, (c) => c.keywords);
  const acts = actionsFor(text, cat);
  const topCmd = cmds[0] && cmds[0].score >= MATCH_MIN ? cmds[0] : undefined;
  const topAct = acts[0] && acts[0].score >= MATCH_MIN ? acts[0] : undefined;
  if (topCmd && (!topAct || topCmd.score >= topAct.score)) return commandPlan(topCmd.item, cmds.slice(0, 4).map((x) => x.item), isSure(cmds), cat);
  if (topAct) return actionPlan(topAct.item, acts.slice(0, 4).map((x) => x.item), isSureAction(acts), text, cat);
  const place = pageNamed(words, cat.pages ?? []);
  if (place?.sure) return build("page", { page: pageKey(place.item) }, ["page"], cat);

  // Nothing in Mini fits: the words can still go to the Agent, as a draft the person sends.
  return build("agent", { text: text.trim().slice(0, SAY_MAX) }, [], cat, "Nothing in Mini matched, so this would go to the Agent.");
}

const SIDE_WORDS = new Set(["right", "left", "side", "split", "here", "there", "again"]);
const localOf = (v: string | number | boolean): string => {
  const d = new Date(typeof v === "number" ? v : String(v));
  if (!Number.isFinite(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

export function commandPlan(c: SayCommand, alts: readonly SayCommand[], sure: boolean, cat: SayCatalog): SayPlan | null {
  return build("command", { command: c.name, alts: alts.map((x) => x.name).join("\n") }, sure ? ["command"] : [], cat);
}
/** The plan for one action, with what `text` gives its fields. */
export function actionPlan(a: SayAction, alts: readonly SayAction[], sure: boolean, text: string, cat: SayCatalog): SayPlan | null {
  const args: SayArgs = { action: a.id, alts: alts.map((x) => x.id).join("\n") }, said: SlotKey[] = sure ? ["action"] : [];
  if (a.fields?.length) {
    const fields = a.fields.map((f) => (f.kind === "thing" ? { ...f, options: cat.found?.[`${a.id}/${f.key}`] } : f));
    const { values, want } = readFields(text, { ...a, fields }, cat.now?.() ?? Date.now());
    // "Add a task to the board" says where, not what: a text of only the app's or the action's own names is still to be asked for.
    const own = wordsKnown(a).extra;
    for (const f of a.fields) {
      if (f.kind !== "text" || !/^(?:to |in |on )?(?:the|my|our) /i.test(values[f.key] ?? "")) continue;
      if (canonAll(contentWords(values[f.key] ?? "")).every((w) => own.has(w))) delete values[f.key];
    }
    for (const [k, v] of Object.entries(values)) { args[`in:${k}`] = v; said.push(`in:${k}`); }
    if (want) args.want = want;
  }
  return build("action", args, said, cat);
}

/** Words in a title nobody says. */
const DULL: ReadonlySet<string> = new Set(["workspace", "mini", "one", "own", "new"]);
interface Known { title: string[]; extra: Set<string>; verb: string | undefined }
const known = new WeakMap<SayAction, Known>();
function wordsKnown(a: SayAction): Known {
  let k = known.get(a);
  if (!k) {
    const app = new Set(canonAll(contentWords(a.appName))), title = canonAll(contentWords(a.title));
    // The app's own name in a title ("Create a team board task") need not be said.
    const own = title.filter((w) => !app.has(w) && !DULL.has(w) && !/^\d+$/.test(w));
    k = { title: own.some((w) => !DOINGS.has(w)) ? own : title, extra: new Set([...title, ...app]), verb: title.find((w) => DOINGS.has(w)) };
    known.set(a, k);
  }
  return k;
}
/** Every app's actions the words may mean, best first. An action that takes text does not lose by the text being long. */
export function actionsFor(text: string, cat: SayCatalog): Scored<SayAction>[] {
  const said = canonAll(contentWords(text.replace(/^\s*(?:please|can you|could you|i want to)\s+/i, "")));
  if (!said.length) return [];
  const set = new Set(said), doing = said.slice(0, 2).find((w) => DOINGS.has(w));
  const out: Scored<SayAction>[] = [];
  for (const a of cat.actions) {
    const k = wordsKnown(a);
    if (!k.title.length) continue;
    const takes = !!a.fields?.some((f) => f.main || f.who || (f.required && f.kind === "thing"));
    const near = takes ? new Set(said.slice(0, k.title.length + 3)) : set;
    const weight = (w: string) => (DOINGS.has(w) ? 1 : 2);
    let all = 0, hit = 0;
    for (const w of new Set(k.title)) { all += weight(w); if (near.has(w)) hit += weight(w); }
    if (!hit) continue;
    let explained = 0;
    for (const w of set) if (k.extra.has(w)) explained++;
    const named = hit / all, told = explained / set.size;
    // Taking text is no reason to take any words: the thing it is about has to be said, near the start, with little in between.
    if (takes && named < 0.6) continue;
    let score = takes ? 0.85 * named + 0.15 * told : 0.4 * named + 0.6 * told;
    if (takes) {
      if (told < 1) score += 0.05;
      const last = Math.max(...k.title.map((w) => said.indexOf(w)));
      score -= 0.06 * said.slice(0, last).filter((w) => !k.extra.has(w)).length;
      // "Add to a note" is only for words that say what to add it to.
      if (/^\w+ (?:something )?to (?:a|an|the|my)\b/i.test(a.title) && !/\bto (?:a|an|the|my)\b/i.test(text)) score -= 0.1;
    }
    if (doing && !k.verb && doing !== "show" && doing !== "search" && doing !== "open") score *= 0.6;
    // Another doing than the one said ("delete the note" is not "Create a note").
    if (doing && k.verb && doing !== k.verb) score *= (doing === "show" || doing === "search") && (k.verb === "show" || k.verb === "search") ? 0.9 : 0.5;
    if (score >= ALT_MIN) out.push({ item: a, score });
  }
  // The same words fit: the one whose app was named, then the shorter title.
  return out.map((x) => ({ ...x, score: contentWords(x.item.appName).every((w) => said.includes(canon(w))) && x.item.appName ? Math.min(1, x.score + 0.05) : x.score }))
    .sort((x, y) => y.score - x.score || x.item.title.length - y.item.title.length);
}

/** The page some words name: every word of its name (or of a word it goes by) said, and little else. */
function pageNamed(words: readonly string[], pages: readonly SayPage[]): { item: SayPage; alts: SayPage[]; sure: boolean } | null {
  const said = contentWords(words.join(" ")).filter((w) => w !== "page" && w !== "screen" && w !== "go" && w !== "take");
  if (!said.length) return null;
  const list = pages.flatMap((item) => {
    const score = Math.max(...[item.name, ...item.words].map((n) => { const w = contentWords(n).filter((x) => said.length === 1 || x !== "setting"), s = said.filter((x) => said.length === 1 || x !== "setting"); return w.length && s.length ? (s.filter((x) => w.includes(x)).length / s.length) * 0.6 + (w.filter((x) => s.includes(x)).length / w.length) * 0.4 : 0; }));
    return score >= 0.8 ? [{ item, score }] : [];
  }).sort((a, b) => b.score - a.score);
  const top = list[0];
  return top ? { item: top.item, alts: list.slice(0, 4).map((x) => x.item), sure: top.score >= 0.95 } : null;
}

/** The words after "ask the agent (to)", as said (case kept). */
function cleanAsk(text: string): string {
  const m = /^\s*(ask|tell)\s+(the\s+)?agent[\s,:]*(to\s+)?/i.exec(text);
  return (m ? text.slice(m[0].length) : text).trim().slice(0, SAY_MAX);
}

/** The person changed a slot: the plan with it, the slot now counted as theirs. Unknown values leave the plan as it was. */
export function withSlot(plan: SayPlan, key: SlotKey, value: string, cat: SayCatalog): SayPlan {
  const sure = plan.sure.includes(key) ? plan.sure : [...plan.sure, key];
  const args: SayArgs = { ...plan.args, [key]: value };
  // Another action takes other parts: what both know by the same name stays.
  if (key === "action") {
    const a = cat.actions.find((x) => x.id === value);
    if (a) for (const k of Object.keys(args)) if (k.startsWith("in:") && !a.fields?.some((f) => `in:${f.key}` === k)) delete args[k as SlotKey];
  }
  const next = build(plan.kind, args, sure, cat);
  return next ?? plan;
}

/** The plan as one sentence: "Open Notes beside Browser". */
export function sentence(plan: SayPlan): string {
  const s = plan.parts.map((p) => ("text" in p ? p.text : p.slot.label)).join(" ");
  if (plan.kind === "agent") return s;
  const said = plan.fields?.filter((f) => f.value).map((f) => f.label).join(", ");
  return said ? `${s}: ${said}` : s.replace(/ where it usually opens$/, "");
}

/** What confirming does. */
export function stepOf(plan: SayPlan, cat: SayCatalog): SayStep | null {
  const a = plan.args;
  switch (plan.kind) {
    case "open": return a.app ? { kind: "open", appId: a.app, beside: a.beside || null } : null;
    case "page": { const g = cat.pages?.find((x) => pageKey(x) === a.page); return g ? { kind: "page", route: g.route, ...(g.row ? { row: g.row } : {}) } : null; }
    case "focus": return { kind: "invoke", action: FOCUS_START, input: { minutes: Number(a.minutes ?? FOCUS_DEFAULT) }, title: sentence(plan) };
    case "command": {
      const c = cat.commands.find((x) => x.name === a.command);
      if (!c) return null;
      // Read from the catalog, not only from the plan, so a command that throws something away is reviewed however the plan was drawn.
      return c.risky || c.risk || plan.gate !== "run" ? { kind: "review", action: c.name, title: c.title } : { kind: "command", name: c.name };
    }
    case "action": {
      const act = cat.actions.find((x) => x.id === a.action);
      if (!act) return null;
      const again = build("action", a, plan.sure, cat);
      if (act.risky || act.risk || plan.gate !== "run" || !again || again.gate !== "run") return { kind: "review", action: act.id, title: act.title, ...(again?.form ? { form: true } : {}) };
      if (missingOf(again).length) return null;
      return { kind: "invoke", action: act.id, input: inputFor(act, a), title: act.title };
    }
    case "agent": return a.text ? { kind: "draft", text: a.text } : null;
  }
}

const inputFor = (act: SayAction, a: SayArgs): Record<string, unknown> => inputOf(act.fields ?? [], Object.fromEntries((act.fields ?? []).map((f) => [f.key, a[`in:${f.key}`]]))).input;

/** The parts that still have to be said, or do not fit what the action takes. */
export function missingOf(plan: SayPlan): SaySlot[] {
  const fields = plan.fields ?? [];
  const bad = new Set(inputOf(fields.flatMap((s) => (s.field ? [s.field] : [])), Object.fromEntries(fields.map((s) => [s.field?.key ?? "", s.value]))).wrong);
  return fields.filter((s) => s.missing || bad.has(s.field?.key ?? "") || (s.field?.kind === "thing" && !!s.value && !!s.choices.length && !s.choices.some((c) => c.value === s.value)));
}

/** The question a plan that asks first puts: exactly what will happen, to whom, with every value the action will be given. */
export interface SayCheck {
  title: string;
  risk: SayRisk;
  app: string;
  lines: readonly { label: string; value: string; who?: boolean }[];
  /** What the press runs: settled when the question was put, so nothing said or changed after can alter it. */
  step: Extract<SayStep, { kind: "invoke" } | { kind: "command" }>;
}
/**
 * The question for a plan that asks first, or null when it has none to put (it does not ask, a part is missing, or only the bar's form
 * can ask). The only way to the real step of such a plan; the store runs it for a press on the question and nothing else.
 */
export function checkOf(plan: SayPlan, cat: SayCatalog): SayCheck | null {
  if (plan.gate !== "review" || plan.form || missingOf(plan).length) return null;
  const other: SayRisk = { kind: "other", why: "Mini cannot be sure this can be taken back.", yes: "Yes, go ahead" };
  if (plan.kind === "command") {
    const c = cat.commands.find((x) => x.name === plan.args.command);
    return c ? { title: c.title, risk: c.risk ?? { kind: "delete", why: "This throws something away, and it may not come back.", yes: "Yes, go ahead" }, app: "Mini", lines: [], step: { kind: "command", name: c.name } } : null;
  }
  const act = plan.kind === "action" ? cat.actions.find((x) => x.id === plan.args.action) : undefined;
  if (!act) return null;
  const input = inputFor(act, plan.args);
  const filled = act.preview ? fillPreview(act.preview, Object.fromEntries((plan.fields ?? []).map((s) => [s.field?.key ?? "", s.label]))) : null;
  const lines = (plan.fields ?? []).filter((s) => s.value).map((s) => ({ label: s.field?.label ?? "", value: s.label, ...(s.field?.who ? { who: true } : {}) }));
  return {
    title: filled?.complete ? filled.text : act.title, risk: act.risk ?? other, app: act.appName,
    lines: [...lines.filter((l) => l.who), ...lines.filter((l) => !l.who)],
    step: { kind: "invoke", action: act.id, input, title: act.title },
  };
}

/** The line under the plan: what confirming will and will not do. */
export function gateLine(plan: SayPlan): string {
  const need = missingOf(plan)[0];
  if (need) return need.value ? `Mini cannot use that for “${need.field?.label ?? ""}”. Say it another way or change it.` : `Mini still needs “${need.field?.label ?? ""}”. Say it or type it.`;
  switch (plan.gate) {
    case "run": return `Nothing runs until you say “do it” or press ${enterWord()}.`;
    case "review": return plan.form ? "Voice alone never runs this: confirming opens its form in the command bar." : "Voice alone never runs this. You see exactly what will happen first, and only a press goes ahead.";
    case "draft": return "Confirming puts these words in the Agent's message box. Nothing is sent until you send it there.";
  }
}

/** The confirm button's words. */
export function confirmLabel(plan: SayPlan): string {
  return plan.gate === "run" ? "Do it" : plan.gate === "review" ? (plan.form ? "Open the form" : "Check it first") : "Put in the Agent's box";
}

// ---------------------------------------------------------------- risk

const RISKY_KINDS = new Set(["send", "pay", "delete", "share", "install", "credential", "connect", "guest"]);
/** An action voice never runs: data out, deleting, paying, sharing, or the Agent's own actions (it could send something). */
export function actionRisky(a: { id: string; sideEffect?: string; card?: { kind?: string; cost?: { money?: unknown; dataOut?: boolean } } }): boolean {
  if (a.sideEffect === "external" || a.sideEffect === "destructive") return true;
  if (a.card?.kind && RISKY_KINDS.has(a.card.kind)) return true;
  if (a.card?.cost?.money || a.card?.cost?.dataOut) return true;
  return a.id.startsWith("agent.");
}

const RISKY_WORDS = new Set(["delete", "discard"]);
/** A command of Mini's own that voice never runs: it throws something away (a bin for its icon, or deleting among its search words). */
export function commandRisky(c: { icon?: string; keywords: readonly string[] }): boolean {
  return c.icon === "trash" || c.keywords.some((k) => RISKY_WORDS.has(k));
}

/** The action's input has required fields the bar's form would ask for. */
export function actionNeedsInput(input: unknown): boolean {
  const req = input && typeof input === "object" ? (input as { required?: unknown }).required : undefined;
  return Array.isArray(req) && req.length > 0;
}
