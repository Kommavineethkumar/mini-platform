// "From sentence to app" (Labs, Builder setting `labsSentenceApp`, off by default). Hub: portal.html#sentence (CRITIQUE row 2/4/3).
// Builder starts from one sentence. The app is made exactly the way "Draft with Agent" makes it (`planFromPrompt`, or Mini's agent
// through `parseAgentPlan`, then `applyPlan`), so nothing new is generated here and no new call is made. What this file adds is the
// reading: which words of the sentence produced which part of the app (its page, its widget, its alert, each thing it can touch),
// which parts came with the blueprint without being asked for, and which words asked for something Builder cannot make, each with
// a plain reason. Publishing is one review sheet: what it can touch, in the install review's own words, and who gets it, from the
// options Builder really has. Pure: no I/O, so every answer is a plain function of the sentence and the draft.
import { blueprint } from "./blueprints";
import { review, AUTO_GRANTED } from "./capabilities";
import { draftToManifest, hasBot, slugify } from "./generate";
import { agentPrompt, applyPlan, parseAgentPlan, planFromPrompt, SIGNALS, type Plan } from "./scaffold";
import type { Draft } from "./types";

/** The Builder app's own Labs switch (manifest setting `labsSentenceApp`, off by default). */
export const LABS_SENTENCE_APP = "labsSentenceApp";
export const sentenceAppOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[LABS_SENTENCE_APP] === true;

/** The examples under the sentence box (the hub's three). */
export const EXAMPLES: readonly { label: string; text: string }[] = [
  { label: "Timer", text: "A focus timer that logs my sessions and tells me when one ends" },
  { label: "Snippets", text: "A snippet shelf my team can copy from" },
  { label: "Standup bot", text: "A standup bot that asks everyone at 09:30 and posts one summary" },
];

// ---- forming the app: the same path as "Draft with Agent"

/** Ask Mini's agent and get its answer as text (the Builder host's `ask`). */
export type Ask = (prompt: string) => Promise<string>;

export interface Formed {
  sentence: string;
  plan: Plan;
  draft: Draft;
  /** One sentence on who chose the blueprint. */
  note: string;
}

/**
 * Make the app from one sentence. Builder's own reading first; when Mini's agent is there it is asked the very same question
 * "Draft with Agent" asks (read only, dry run), and its answer is checked field by field. Without it, Builder's reading stands.
 */
export async function formApp(sentence: string, current: Pick<Draft, "publisherId" | "publisherName">, ask: Ask | null): Promise<Formed> {
  const words = sentence.trim().replace(/\s+/g, " ").slice(0, 600);
  const base = planFromPrompt(words);
  let plan = base;
  let note = "Builder picked the blueprint from your words, without a model.";
  if (ask) {
    try {
      const fromAgent = parseAgentPlan(await ask(agentPrompt(words)), base);
      if (fromAgent) { plan = fromAgent; note = "Mini's agent picked the blueprint and the words; Builder checked each one."; }
      else note = "The agent's answer was not a plan Builder could use, so Builder picked the blueprint from your words.";
    } catch {
      note = "The agent is not available, so Builder picked the blueprint from your words.";
    }
  }
  return { sentence: words, plan, draft: applyPlan(plan, current), note };
}

// ---- the parts of the app

export type PartKind = "page" | "widget" | "command" | "skill" | "schedule" | "alert" | "bot" | "touch" | "action";

/** One part of the made app that a word can light. `id` is stable for one draft: `page`, `widget:today`, `touch:notify`, `action:focus.session.log.v1`… */
export interface Part {
  id: string;
  kind: PartKind;
  /** What it is, in a few plain words. */
  label: string;
  /** Its title or its reason, when it has one. */
  detail: string;
}

interface ActionDef { id: string; title?: string; description?: string; handler?: string; sideEffect?: string }

/** Every part of the app, in the order the preview shows them: what you see, then what it does, then what it can touch. */
export function partsOfApp(d: Draft): Part[] {
  const m = draftToManifest(d) as {
    views?: { title?: string }[]; actions?: ActionDef[]; widgets?: { id: string; title?: string; action?: string }[];
    skills?: string; background?: { triggers?: { schedule?: { every?: string } }[] }; topbar?: { activities?: { id: string; title?: string }[] };
  };
  const out: Part[] = [];
  const widgetActions = new Set((m.widgets ?? []).map((w) => w.action));
  const actions = m.actions ?? [];
  const alerts = m.topbar?.activities ?? [];
  if (alerts.length) for (const a of alerts) out.push({ id: `alert:${a.id}`, kind: "alert", label: "Top bar alert", detail: a.title ?? "" });
  if (m.views?.length) out.push({ id: "page", kind: "page", label: "Its page", detail: m.views[0]?.title ?? d.name });
  for (const w of m.widgets ?? []) out.push({ id: `widget:${w.id}`, kind: "widget", label: "Dashboard widget", detail: w.title ?? "" });
  for (const a of actions) if (a.handler === "ui") out.push({ id: `command:${a.id}`, kind: "command", label: "Command palette action", detail: a.title ?? a.id });
  const every = m.background?.triggers?.find((t) => t.schedule?.every)?.schedule?.every;
  if (m.background?.triggers?.length) out.push({ id: "schedule", kind: "schedule", label: "Runs on a schedule", detail: every ? `Every ${every.replace(/m$/, " minutes").replace(/h$/, " hours")}, while Mini is open` : "While Mini is open" });
  if (m.skills) out.push({ id: "skill", kind: "skill", label: "Agent skill", detail: "Steps Mini's agent can follow, asking before each action" });
  if (hasBot(d)) out.push({ id: "bot", kind: "bot", label: "Bot pack", detail: "A persona, triggers and handoffs your team can set up" });
  for (const a of actions) if (a.handler !== "ui" && !widgetActions.has(a.id)) out.push({ id: `action:${a.id}`, kind: "action", label: a.title ?? a.id, detail: a.description ?? "" });
  for (const c of d.capabilities) out.push({ id: `touch:${c.id}`, kind: "touch", label: review(c).sentence, detail: c.reason.trim() });
  return out;
}

// ---- which words made which part

/** A phrase of the sentence: the parts it produced, or why Builder could not make what it asks for. */
export interface Phrase {
  start: number;
  end: number;
  text: string;
  /** Part ids this phrase lit. Empty when Builder could not make it. */
  parts: string[];
  /** Why nothing was made for it, in a plain sentence. Present only when `parts` is empty. */
  missing?: string;
}

export interface Reading {
  parts: Part[];
  phrases: Phrase[];
  /** Parts no word asked for: they came with the blueprint. */
  unasked: string[];
}

type Picker = (parts: Part[], ctx: Ctx, said: string) => string[];
interface Ctx { blueprint: string; title: string; text: string }
interface Rule {
  words: RegExp;
  parts: Picker;
  /** Why it could not be made, when `parts` finds nothing. Null: the words were too vague to say, so they are left unlit. */
  missing: ((ctx: Ctx, text: string) => string) | null;
}

const ofKind = (...kinds: PartKind[]): Picker => (ps) => ps.filter((p) => kinds.includes(p.kind)).map((p) => p.id);
const touch = (...ids: string[]): Picker => (ps) => ps.filter((p) => ids.some((id) => p.id === `touch:${id}`)).map((p) => p.id);
const actionsWhere = (test: RegExp): Picker => (ps) => ps.filter((p) => p.kind === "action" && test.test(p.id)).map((p) => p.id);
const both = (...picks: Picker[]): Picker => (ps, ctx, said) => [...new Set(picks.flatMap((f) => f(ps, ctx, said)))];
/**
 * The actions that keep something. When the words name what ("logs my sessions"), only the actions about that; otherwise every one.
 */
const keeping: Picker = (ps, _ctx, said) => {
  const all = ps.filter((p) => p.kind === "action" && /\.(log|save|add|done|set)\b/.test(p.id));
  const what = said.toLowerCase().split(/\s+/).slice(1).map((w) => w.replace(/[^a-z]/g, "").replace(/s$/, "")).filter((w) => w.length > 2);
  const named = all.filter((p) => what.some((w) => p.id.toLowerCase().includes(w)));
  return (named.length ? named : all).map((p) => p.id);
};
/** The first kind that the app has: its page, else its skill, else its bot. Where the app "is". */
const home: Picker = (ps) => { for (const k of ["page", "skill", "bot"] as PartKind[]) { const hit = ps.find((p) => p.kind === k); if (hit) return [hit.id]; } return []; };
const never: Picker = () => [];

/**
 * The rules, strongest first. A phrase an earlier rule claimed is not read again. Each rule lights parts that exist in the made
 * app; when none do, it says plainly why Builder could not make it (or, for vague words, leaves them unlit).
 */
const RULES: readonly Rule[] = [
  {
    words: /\b(?:tells? (?:me|us|you)|lets? (?:me|us) know|notif(?:y|ies|ications?)|alerts? (?:me|us)|alerts?|reminds? (?:me|us)|warns? (?:me|us))\b(?:\s+(?:when|if)(?:\s+[\w'-]+){1,4})?/gi,
    parts: both(touch("notify"), ofKind("alert")),
    missing: (c) => `${c.title} has no way to tell you something, and Builder does not add one on its own.`,
  },
  {
    words: /\b(?:posts?|sends?|e-?mails?|messages?|texts?|tweets?)\b(?:\s+(?:one|a|an|the|my|our|to|in|it))?(?:\s+[#\w-]+)?/gi,
    parts: never,
    missing: () => "Builder has no blueprint that posts or sends messages, so nothing was made for this.",
  },
  {
    words: /\basks?\s+(?:everyone|the team|people|each person|my team|our team)\b/gi,
    parts: never,
    missing: () => "A Builder app runs for whoever installs it; it cannot ask other people things.",
  },
  {
    words: /\b(?:every\s+(?:\d+\s+|few\s+|other\s+)?(?:minutes?|hours?|days?|mornings?|weekdays?|weeks?)|at\s+\d{1,2}(?:[:.]\d{2})?(?:\s*(?:am|pm))?|daily|hourly|weekly|each (?:morning|day|week)|on a schedule|in the background)\b/gi,
    parts: both(ofKind("schedule"), touch("schedule")),
    missing: (c) => `Only the Endpoint watchdog runs on a schedule, and this app starts from ${c.title}, so no schedule was made.`,
  },
  {
    words: /\b(?:on (?:the|my|our) dashboard|dashboard|widgets?|tiles?)\b/gi,
    parts: ofKind("widget"),
    missing: (c) => `${c.title} has no Dashboard widget, so none was made.`,
  },
  {
    words: /\b(?:logs?|records?|keeps?|saves?|remembers?|stores?|tracks?)\b(?:\s+(?:my|our|your|the|its|each|every|all|a|an))?(?:\s+(?!and\b|that\b|when\b|then\b|so\b)[\w-]+)?/gi,
    parts: both(touch("storage.kv"), keeping),
    missing: (c) => `${c.title} keeps nothing, so nothing was made for this.`,
  },
  {
    words: /\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi,
    parts: touch("net.fetch"),
    missing: (c, t) => `${c.title} does not reach the internet, so ${t.replace(/^https?:\/\//i, "")} is not used.`,
  },
  {
    words: /\b(?:checks?|monitors?|pings?|watch(?:es)?)\b(?:\s+(?:that|if|whether|my|our|the))?(?:\s+[\w-]+)?/gi,
    parts: both(actionsWhere(/\.check\./), touch("net.fetch")),
    missing: null,
  },
  {
    words: /\b(?:cop(?:y|ies)(?:\s+from)?|clipboard|paste)\b/gi,
    parts: ofKind("command"),
    missing: (c) => `${c.title} has no copy action, so none was made.`,
  },
  {
    words: /\b(?:command palette|palette|shortcuts?|commands?)\b/gi,
    parts: ofKind("command"),
    missing: (c) => `${c.title} adds nothing to the command palette.`,
  },
  {
    words: /\b(?:files?|folders?|markdown)\b/gi,
    parts: touch("host.fs"),
    missing: (c) => `${c.title} does not write files, so none are written.`,
  },
  {
    words: /\b(?:rank(?:s|ing)?|prioriti[sz]e[sd]?|triage|scores?)\b/gi,
    parts: actionsWhere(/\.(score|save)\./),
    missing: null,
  },
  {
    words: /\b(?:bots?|persona|hand-?offs?)\b/gi,
    parts: ofKind("bot"),
    missing: (c) => `${c.title} has no bot pack, so none was made.`,
  },
  {
    words: /\b(?:the agent|agent|skills?)\b/gi,
    parts: ofKind("skill"),
    missing: (c) => `${c.title} has no agent skill switched on.`,
  },
  {
    words: /\b(?:my team|our team|the team|teammates?|colleagues?|everyone)\b/gi,
    parts: never,
    missing: () => "Who gets the app is chosen when you publish; the app itself does not reach other people.",
  },
  {
    words: /\b(?:camera|photos?|pictures?|microphone|voice|location|maps?|gps)\b/gi,
    parts: never,
    missing: () => "Builder's blueprints do not use the camera, the microphone or where you are.",
  },
  {
    words: /\b(?:pays?|payments?|buys?|purchases?|invoices?)\b/gi,
    parts: never,
    missing: () => "Builder does not make apps that move money.",
  },
  {
    words: /\b(?:ai|summari[sz]es?|summary|summaries|translates?)\b/gi,
    parts: never,
    missing: () => "Builder's blueprints do not write text with an AI model, so nothing was made for this.",
  },
];

/** Read the sentence against the app it made. The same sentence and draft always give the same reading. */
export function readSentence(sentence: string, d: Draft, plan: Pick<Plan, "blueprint" | "name">): Reading {
  const parts = partsOfApp(d);
  const ctx: Ctx = { blueprint: plan.blueprint, title: blueprint(plan.blueprint).title, text: sentence };
  const phrases: Phrase[] = [];
  const free = (s: number, e: number) => !phrases.some((p) => s < p.end && e > p.start);
  const claim = (start: number, text: string, lit: string[], missing: string | null) => {
    const t = text.replace(/\s+$/, "");
    const end = start + t.length;
    if (!t || !free(start, end)) return;
    if (lit.length) phrases.push({ start, end, text: t, parts: lit });
    else if (missing) phrases.push({ start, end, text: t, parts: [], missing });
  };
  for (const r of RULES) {
    const re = new RegExp(r.words.source, "gi");
    for (const m of sentence.matchAll(re)) {
      const lit = r.parts(parts, ctx, m[0]);
      claim(m.index ?? 0, m[0], lit, lit.length ? null : r.missing ? r.missing(ctx, m[0]) : null);
    }
  }
  // The app's name, and the words that chose its blueprint, made where the app lives: its page (or its skill, for a pack).
  const where = home(parts, ctx, "");
  const name = plan.name.trim();
  if (name && where.length) {
    const at = sentence.toLowerCase().indexOf(name.toLowerCase());
    // Claim the name's words that no rule took, in runs: "Snippet shelf" from "Snippet shelf my team".
    if (at >= 0) {
      let run: { start: number; end: number } | null = null;
      const flush = () => { if (run) claim(run.start, sentence.slice(run.start, run.end), where, null); run = null; };
      for (const w of sentence.slice(at, at + name.length).matchAll(/\S+/g)) {
        const s = at + (w.index ?? 0), e = s + w[0].length;
        if (!free(s, e)) { flush(); continue; }
        run = run ? { start: run.start, end: e } : { start: s, end: e };
      }
      flush();
    }
  }
  const signal = SIGNALS.find((s) => s.id === plan.blueprint);
  if (signal && where.length) for (const m of sentence.matchAll(new RegExp(signal.words.source, "gi"))) claim(m.index ?? 0, m[0], where, null);
  phrases.sort((a, b) => a.start - b.start);
  const lit = new Set(phrases.flatMap((p) => p.parts));
  return { parts, phrases, unasked: parts.filter((p) => !lit.has(p.id)).map((p) => p.id) };
}

/** The sentence cut into plain text and phrases, in order, for drawing. `phrase` is an index into `reading.phrases`. */
export function segments(sentence: string, phrases: readonly Phrase[]): { text: string; phrase?: number }[] {
  const out: { text: string; phrase?: number }[] = [];
  let at = 0;
  phrases.forEach((p, i) => {
    if (p.start > at) out.push({ text: sentence.slice(at, p.start) });
    out.push({ text: sentence.slice(p.start, p.end), phrase: i });
    at = p.end;
  });
  if (at < sentence.length) out.push({ text: sentence.slice(at) });
  return out;
}

/** The phrases that lit a part: hover a part and these light. */
export const phrasesFor = (r: Reading, partId: string): number[] => r.phrases.flatMap((p, i) => (p.parts.includes(partId) ? [i] : []));

/** The phrases Builder could not make, each with its reason. */
export const couldNotMake = (r: Reading): Phrase[] => r.phrases.filter((p) => p.parts.length === 0);

/** "logs my sessions" lights this part: a short line for a screen reader on each part. */
export function litBy(r: Reading, partId: string): string {
  const said = r.phrases.filter((p) => p.parts.includes(partId)).map((p) => `“${p.text}”`);
  return said.length ? `From ${said.join(" and ")}` : "Came with the blueprint";
}

// ---- the review sheet

/** One thing the app can touch, as the install review will say it. */
export interface TouchLine {
  id: string;
  sentence: string;
  reason: string;
  /** Mini asks the person at install (it is not granted without a prompt). */
  asks: boolean;
  sensitive: boolean;
}

export function touchLines(d: Draft): TouchLine[] {
  return d.capabilities.map((c) => {
    const r = review(c);
    return { id: c.id, sentence: r.sentence, reason: c.reason.trim(), asks: !AUTO_GRANTED.includes(c.id), sensitive: r.sensitive };
  });
}

export type Audience = "me" | "project" | "workspace" | "org";

export interface AudienceOption {
  id: Audience;
  label: string;
  available: boolean;
  /** Who approves, or why Builder cannot publish there, in one sentence. */
  why: string;
}

/**
 * Who can get the app, from what Builder can really do today. Builder's own publish for a code project is Ship: it writes the app's
 * folder into your workspace, or hands you a .zip. A team project's apps go through the Workshop (a template, a fixture run, then a
 * maintainer's approval), and a workspace or the whole organisation is Library › Publish's, after the app is built.
 */
export function audiences(d: Pick<Draft, "name">, out: { folder: string | null }): AudienceOption[] {
  const name = d.name.trim() || "the app";
  const me = out.folder
    ? `No one needs to approve it. Submit opens ${name} in Builder and writes its folder to ${out.folder}/ in your workspace, where you build and install it. Nothing leaves this device.`
    : `No one needs to approve it. Submit opens ${name} in Builder and saves it as ${slugify(d.name)}.zip, which you build and install. Nothing leaves this device.`;
  return [
    { id: "me", label: "Just me", available: true, why: me },
    { id: "project", label: "My project", available: false, why: "Builder cannot send this here: a team project's apps go through Builder › Workshop, which runs them on fixture data before a project maintainer approves them." },
    { id: "workspace", label: "A workspace", available: false, why: "Builder cannot send this here: once the app is built, Library › Publish in Mini lists it for a workspace, and a workspace admin approves it." },
    { id: "org", label: "Whole org", available: false, why: "Builder cannot send this here: once the app is built, Library › Publish in Mini lists it for the organisation, and an org admin or approver approves it." },
  ];
}

/** The folder Ship would write the app into: `exports/<slug>`. */
export const exportFolder = (d: Pick<Draft, "name">) => `exports/${slugify(d.name)}`;

/** The phrase with exactly these words, any case. */
export const findPhrase = (r: Reading, words: string): Phrase | undefined => r.phrases.find((p) => p.text.toLowerCase() === words.toLowerCase());
