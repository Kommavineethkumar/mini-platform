// Say it, see it (Labs, labs.sayit; docs/design/mini-vision/command.html#chips), the pure model: spoken words become a concrete action
// Mini understood ("Open Notes beside Browser", "Start a 25-minute focus block"), with the parts it filled in as slots the person can
// change, and the step that confirming it would take. Matching is a few word rules against Mini's own command list on this device: no
// model and nothing sent. A plan that would reach another person, spend, delete, send data out or have the Agent send something is
// never a step that runs: it opens the existing review (the bar's own form and confirm, then the host's approval) or a draft.
// The runtime (Voice's words, the bar, running the step) is sayItStore.ts; the bar is frame/SayItBar.tsx.
import { keyWord } from "@mini/kit";

import { enterWord } from "@mini/kit";

export interface SayApp { id: string; name: string }
/** A pane on screen: its view item id, its app and the name Mini shows it under. */
export interface SayPane { id: string; appId: string; name: string }
/** `risky`: the command throws something away (`commandRisky`), so voice never runs it: confirming only opens it in the bar. */
export interface SayCommand { name: string; title: string; keywords: readonly string[]; risky?: boolean }
export interface SayAction {
  id: string;
  title: string;
  appName: string;
  /** Sends data out, deletes, pays, shares or involves the Agent: voice never runs it. */
  risky: boolean;
  /** It needs input the bar's form asks for. */
  needsInput: boolean;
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
}

export type SlotKey = "app" | "beside" | "minutes" | "command" | "action" | "text";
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
}
export type SayPart = { text: string } | { slot: SaySlot };
/** `run`: confirming runs it. `review`: confirming opens the bar's review of it. `draft`: confirming puts it in the Agent's message box. */
export type SayGate = "run" | "review" | "draft";
export type SayKind = "open" | "focus" | "command" | "action" | "agent";
/** A plan's values by slot, and `alts`: the other commands or actions that matched (names, one a line), kept so a changed slot still offers them. */
export type SayArgs = Partial<Record<SlotKey | "alts", string>>;
export interface SayPlan {
  kind: SayKind;
  args: SayArgs;
  /** The slots that were said or picked, not guessed. */
  sure: readonly SlotKey[];
  parts: readonly SayPart[];
  gate: SayGate;
  /** One plain line about something Mini changed or could not do as said. */
  note?: string;
}
export type SayStep =
  | { kind: "open"; appId: string; beside: string | null }
  | { kind: "invoke"; action: string; input: Record<string, unknown>; title: string }
  | { kind: "command"; name: string }
  | { kind: "review"; action: string; title: string }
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

const OPEN_VERBS = new Set(["open", "launch", "show", "bring", "pull", "put", "get"]);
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
      return { ...base, args: { app: app.id, beside: beside?.id ?? "" }, parts, gate: "run" };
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
      return { ...base, parts: [slot("command", c.name, c.title, sure, choices)], gate: c.risky ? "review" : "run" };
    }
    case "action": {
      const a = cat.actions.find((x) => x.id === args.action);
      if (!a) return null;
      const alts = args.alts ? args.alts.split("\n") : [];
      const choices = [a.id, ...alts.filter((n) => n !== a.id)].map((n) => cat.actions.find((x) => x.id === n)).filter((x): x is SayAction => !!x).map((x) => ({ value: x.id, label: actionLabel(x) }));
      return { ...base, parts: [slot("action", a.id, actionLabel(a), sure, choices)], gate: a.risky || a.needsInput ? "review" : "run" };
    }
    case "agent": {
      if (!cat.agent) return null;
      const text = (args.text ?? "").trim();
      if (!text) return null;
      return { ...base, args: { text }, parts: [{ text: "Ask the Agent:" }, slot("text", text, text, sure)], gate: "draft" };
    }
  }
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
  const verb = OPEN_VERBS.has(words[0] ?? "") ? 1 : words[0] === "switch" && words[1] === "to" ? 2 : 0;
  if (verb) {
    let cut = -1;
    let cutLen = 0;
    for (const b of BESIDE) {
      const i = ` ${norm} `.indexOf(` ${b} `);
      if (i >= 0 && (cut < 0 || i < cut)) { cut = i; cutLen = b.length; }
    }
    const head = (cut >= 0 ? norm.slice(0, Math.max(0, cut - 1)) : norm).split(" ").slice(verb);
    const app = appIn(head, cat.apps);
    if (app) {
      const sure: SlotKey[] = ["app"];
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
      return build("open", { app: app.id, beside }, sure, cat, note);
    }
  }

  // Mini's own commands, then the apps' actions, by how well the words name them.
  const said = contentWords(norm);
  const cmds = best(said, cat.commands, (c) => c.title, (c) => c.keywords);
  const acts = best(said, cat.actions, (a) => a.title, (a) => [a.appName]);
  const topCmd = cmds[0] && cmds[0].score >= MATCH_MIN ? cmds[0] : undefined;
  const topAct = acts[0] && acts[0].score >= MATCH_MIN ? acts[0] : undefined;
  if (topCmd && (!topAct || topCmd.score >= topAct.score)) {
    const alts = cmds.slice(0, 4).map((x) => x.item.name).join("\n");
    return build("command", { command: topCmd.item.name, alts }, isSure(cmds) ? ["command"] : [], cat);
  }
  if (topAct) {
    const alts = acts.slice(0, 4).map((x) => x.item.id).join("\n");
    return build("action", { action: topAct.item.id, alts }, isSure(acts) ? ["action"] : [], cat);
  }

  // Nothing in Mini fits: the words can still go to the Agent, as a draft the person sends.
  return build("agent", { text: text.trim().slice(0, SAY_MAX) }, [], cat, "Nothing in Mini matched, so this would go to the Agent.");
}

/** The words after "ask the agent (to)", as said (case kept). */
function cleanAsk(text: string): string {
  const m = /^\s*(ask|tell)\s+(the\s+)?agent[\s,:]*(to\s+)?/i.exec(text);
  return (m ? text.slice(m[0].length) : text).trim().slice(0, SAY_MAX);
}

/** The person changed a slot: the plan with it, the slot now counted as theirs. Unknown values leave the plan as it was. */
export function withSlot(plan: SayPlan, key: SlotKey, value: string, cat: SayCatalog): SayPlan {
  const sure = plan.sure.includes(key) ? plan.sure : [...plan.sure, key];
  const next = build(plan.kind, { ...plan.args, [key]: value }, sure, cat);
  return next ?? plan;
}

/** The plan as one sentence: "Open Notes beside Browser". */
export function sentence(plan: SayPlan): string {
  const s = plan.parts.map((p) => ("text" in p ? p.text : p.slot.label)).join(" ");
  return plan.kind === "agent" ? s : s.replace(/ where it usually opens$/, "");
}

/** What confirming does. */
export function stepOf(plan: SayPlan, cat: SayCatalog): SayStep | null {
  const a = plan.args;
  switch (plan.kind) {
    case "open": return a.app ? { kind: "open", appId: a.app, beside: a.beside || null } : null;
    case "focus": return { kind: "invoke", action: FOCUS_START, input: { minutes: Number(a.minutes ?? FOCUS_DEFAULT) }, title: sentence(plan) };
    case "command": {
      const c = cat.commands.find((x) => x.name === a.command);
      if (!c) return null;
      // Read from the catalog, not only from the plan, so a command that throws something away is reviewed however the plan was drawn.
      return c.risky || plan.gate !== "run" ? { kind: "review", action: c.name, title: c.title } : { kind: "command", name: c.name };
    }
    case "action": {
      const act = cat.actions.find((x) => x.id === a.action);
      if (!act) return null;
      return plan.gate === "run" ? { kind: "invoke", action: act.id, input: {}, title: act.title } : { kind: "review", action: act.id, title: act.title };
    }
    case "agent": return a.text ? { kind: "draft", text: a.text } : null;
  }
}

/** The line under the plan: what confirming will and will not do. */
export function gateLine(plan: SayPlan): string {
  switch (plan.gate) {
    case "run": return `Nothing runs until you say “do it” or press ${enterWord()}.`;
    case "review": return "Voice alone never runs this: confirming opens it in the bar to review, and the usual approval still asks.";
    case "draft": return "Confirming puts these words in the Agent's message box. Nothing is sent until you send it there.";
  }
}

/** The confirm button's words. */
export function confirmLabel(plan: SayPlan): string {
  return plan.gate === "run" ? "Do it" : plan.gate === "review" ? "Review in the bar" : "Put in the Agent's box";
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
