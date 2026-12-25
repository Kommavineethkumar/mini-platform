// "Set up by talking" (Labs, Builder setting `labsSetupTalk`, off by default). After a design post (devlooper's "Set up with
// Agent"): instead of a form, Builder asks one thing at a time in a short conversation, and a card beside it fills in field by
// field as you answer. Every field on the card can be changed by hand at any time, and nothing touches the project until the
// person presses Create app. The first answer is read the same way "Draft with Agent" reads a sentence (`planFromPrompt`, or
// Mini's agent through `parseAgentPlan`), so the agent only picks among Builder's blueprints and words; it never writes code or
// permissions. Pure: no I/O, so every step is a plain function of the talk so far.
import { BLUEPRINTS, blueprint, MAKER_UNSAID } from "./blueprints";
import { parseHosts } from "./edit";
import { slugify } from "./generate";
import { applyPlan, widgetTitlesFor, type Plan } from "./scaffold";
import type { Draft, SurfaceId } from "./types";
import { isReservedId, surfaceTitle } from "./validate";

/** The Builder app's own Labs switch (manifest setting `labsSetupTalk`, off by default). */
export const LABS_SETUP_TALK = "labsSetupTalk";
export const setupTalkOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[LABS_SETUP_TALK] === true;

/** The questions, in the order Builder asks them. `hosts` is asked only when the blueprint reaches the network. */
export type StepId = "what" | "name" | "surfaces" | "hosts" | "publisher";
const ORDER: readonly StepId[] = ["what", "name", "surfaces", "hosts", "publisher"];

export interface Line {
  who: "builder" | "you";
  text: string;
}

export interface Talk {
  /** What Builder will make. Null until the first question ("what should it do?") is answered. */
  plan: Plan | null;
  publisherId: string;
  publisherName: string;
  /** The questions that have an answer, from the conversation or from the card. */
  answered: StepId[];
  /** The conversation so far. */
  lines: Line[];
}

/** One answer Builder offers under its question, as a chip. `value` is what pressing it says. */
export interface Offer {
  label: string;
  value: string;
}

export interface Question {
  step: StepId;
  text: string;
  offers: Offer[];
  /** What the text box under the question says while it is empty. */
  placeholder: string;
}

const EXAMPLES: readonly string[] = [
  "Track our release checklist on the Dashboard",
  "Check that status.example.com is up every few minutes",
  "Rank this sprint's tickets by impact",
];

const usesNet = (bp: string) => blueprint(bp).draft.capabilities.some((c) => c.id === "net.fetch");
const list = (xs: readonly string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
/** One line of plain text: control characters become spaces, runs of space become one, cut to `max`. */
const clean = (s: string, max: number) => Array.from(s, (c) => { const n = c.charCodeAt(0); return n < 32 || n === 127 ? " " : c; }).join("").replace(/\s+/g, " ").trim().slice(0, max);
const surfaceWords = (ss: readonly SurfaceId[]) => list(ss.map(surfaceTitle)) || "nowhere yet";
/** Mini's own publisher ("mini", as in its apps' manifests) is never one the talk sets. */
const MINI_PUBLISHER = /^(dev-)?mini$/;
const keepPublisher = (id: string, name: string) => /^[a-z0-9-]{2,30}$/.test(id) && !MINI_PUBLISHER.test(id) && name.trim() !== "" && !isReservedId(id);

/** A fresh talk. The publisher starts as the project's own (not Mini's). */
export function startTalk(current: Pick<Draft, "publisherId" | "publisherName">): Talk {
  const keep = keepPublisher(current.publisherId, current.publisherName);
  const t: Talk = { plan: null, publisherId: keep ? current.publisherId : "acme", publisherName: keep ? current.publisherName : MAKER_UNSAID, answered: [], lines: [] };
  return { ...t, lines: [{ who: "builder", text: question(t)?.text ?? "" }] };
}

/** The questions this talk asks, given what it is making so far. */
export function steps(t: Pick<Talk, "plan">): StepId[] {
  return ORDER.filter((s) => s !== "hosts" || (t.plan !== null && usesNet(t.plan.blueprint)));
}

/** The next question without an answer, or null when everything is in. */
export function nextStep(t: Talk): StepId | null {
  return steps(t).find((s) => !t.answered.includes(s)) ?? null;
}

/** "2 of 5": how much of the card is filled in. */
export function progress(t: Talk): { done: number; of: number } {
  const all = steps(t);
  return { done: all.filter((s) => t.answered.includes(s)).length, of: all.length };
}

/** Builder's next question, with the answers it offers. Null when everything is in. */
export function question(t: Talk): Question | null {
  const step = nextStep(t);
  const p = t.plan;
  if (!step) return null;
  if (step === "what" || !p) {
    return { step: "what", text: "Let's set up your new app. What should it do? One sentence is enough, and I'll pick where it starts from.", offers: EXAMPLES.map((e) => ({ label: e, value: e })), placeholder: "Describe the app…" };
  }
  const b = blueprint(p.blueprint);
  if (step === "name") return { step, text: `What should it be called? I'd go with "${p.name}".`, offers: [{ label: `Use "${p.name}"`, value: p.name }], placeholder: "Type a name…" };
  if (step === "surfaces") {
    const offers: Offer[] = [{ label: `Keep: ${surfaceWords(p.surfaces)}`, value: p.surfaces.join(" ") }];
    for (const s of b.offers) if (!p.surfaces.includes(s)) offers.push({ label: `Also ${surfaceTitle(s)}`, value: [...p.surfaces, s].join(" ") });
    if (b.offers.includes("main") && p.surfaces.length > 1) offers.push({ label: `Only ${surfaceTitle("main")}`, value: "main" });
    return { step, text: `Where should it show up? ${b.title} can be ${surfaceWords(b.offers)}.`, offers, placeholder: "Say which…" };
  }
  if (step === "hosts") {
    const offers: Offer[] = p.hosts.length ? [{ label: `Only ${list(p.hosts)}`, value: p.hosts.join(" ") }] : [];
    offers.push({ label: "None yet", value: "" });
    return { step, text: "Which sites should it check? It may reach only the ones you list, and you can add more later.", offers, placeholder: "status.example.com, api.example.com" };
  }
  return { step, text: `Who publishes it? I'll put “${t.publisherName}” unless you say otherwise.`, offers: [{ label: `Keep ${t.publisherName}`, value: t.publisherName }], placeholder: "Your name or your team's…" };
}

/** What Builder says once an answer is in, then the next question (or that it is ready). */
function reply(t: Talk, said: string): Talk {
  const q = question(t);
  const ready = "Everything is in. Check the card, change anything on it, then press Create app.";
  const text = q ? `${said} ${q.text}` : `${said} ${ready}`;
  return { ...t, lines: [...t.lines, { who: "builder", text: text.trim() }] };
}

const mark = (t: Talk, s: StepId): StepId[] => (t.answered.includes(s) ? t.answered : [...t.answered, s]);
const you = (t: Talk, text: string): Talk => ({ ...t, lines: [...t.lines, { who: "you", text: clean(text, 600) || "(nothing)" }] });

/** The plan with another blueprint: its own surfaces, the hosts only when it reaches the network. */
export function withBlueprint(p: Plan, id: string): Plan {
  const b = blueprint(BLUEPRINTS.some((x) => x.id === id) ? id : p.blueprint);
  if (b.id === p.blueprint) return p;
  const surfaces = [...b.surfaces];
  return { ...p, blueprint: b.id, surfaces, widgetTitles: surfaces.includes("widget") ? widgetTitlesFor(b.id, p.name) : {}, hosts: usesNet(b.id) ? p.hosts : [], why: "you picked it" };
}

function withName(p: Plan, name: string): Plan {
  const n = clean(name, 40) || p.name;
  return { ...p, name: n, widgetTitles: p.surfaces.includes("widget") ? widgetTitlesFor(p.blueprint, n) : {} };
}

/** Surfaces from words: chip values are ids, typed answers may say "widget", "skill", "command"… Only what the blueprint offers. */
export function surfacesFrom(text: string, bp: string): SurfaceId[] {
  const b = blueprint(bp);
  const words = text.toLowerCase();
  const said = (s: SurfaceId) => new RegExp(`\\b${s === "main" ? "(main|view|page|pane)" : `${s}s?`}\\b`).test(words) || words.includes(surfaceTitle(s).toLowerCase());
  return b.offers.filter(said);
}

function withSurfaces(p: Plan, surfaces: SurfaceId[]): Plan {
  const b = blueprint(p.blueprint);
  const ss = b.offers.filter((s) => surfaces.includes(s));
  const next = ss.length ? ss : p.surfaces;
  return { ...p, surfaces: next, widgetTitles: next.includes("widget") ? widgetTitlesFor(p.blueprint, p.name) : {} };
}

/** Hosts from words: plain domain names only, at most eight. */
export function hostsFrom(text: string): string[] {
  return parseHosts(text.replace(/https?:\/\//gi, " ").replace(/[,;]/g, " ")).map((h) => h.split("/")[0] ?? h).filter((h) => /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(h)).slice(0, 8);
}

/**
 * The first answer: what the app should do, and the plan read from it (Builder's own or the agent's, already checked). Answering
 * it again starts the card over from the new plan.
 */
export function answerWhat(t: Talk, said: string, plan: Plan): Talk {
  const next: Talk = { ...you(t, said), plan, answered: ["what"] };
  const b = blueprint(plan.blueprint);
  return reply(next, `I'd start from ${b.title}, because ${plan.why}.`);
}

/** An answer to the current question, typed or pressed. The first question goes through `answerWhat` instead. */
export function answer(t: Talk, said: string): Talk {
  const step = nextStep(t);
  const p = t.plan;
  if (!step || step === "what" || !p) return t;
  const heard = you(t, said);
  const text = clean(said, 600);
  if (step === "name") {
    const plan = withName(p, text);
    return reply({ ...heard, plan, answered: mark(t, "name") }, `${plan.name} it is.`);
  }
  if (step === "surfaces") {
    const plan = withSurfaces(p, surfacesFrom(text, p.blueprint));
    return reply({ ...heard, plan, answered: mark(t, "surfaces") }, `It shows up as ${surfaceWords(plan.surfaces)}.`);
  }
  if (step === "hosts") {
    const hosts = hostsFrom(text);
    const plan = { ...p, hosts };
    return reply({ ...heard, plan, answered: mark(t, "hosts") }, hosts.length ? `It may reach ${list(hosts)}.` : "No sites yet; you can list them in Compose.");
  }
  const named = withPublisher(heard, text);
  return reply({ ...named, answered: mark(t, "publisher") }, named.publisherName === MAKER_UNSAID ? `It will say “${MAKER_UNSAID}”.` : `${named.publisherName} publishes it.`);
}

function withPublisher(t: Talk, name: string): Talk {
  const n = clean(name, 60);
  if (!n || n === t.publisherName) return t;
  const id = slugify(n).slice(0, 30).replace(/-+$/g, "");
  return { ...t, publisherName: n, publisherId: keepPublisher(id, n) ? id : t.publisherId };
}

/** A field changed by hand on the card. It counts as that question's answer; if it was the one being asked, Builder moves on. */
export type Edit =
  | { field: "blueprint"; value: string }
  | { field: "description"; value: string }
  | { field: "name"; value: string }
  | { field: "surfaces"; value: SurfaceId[] }
  | { field: "hosts"; value: string }
  | { field: "publisher"; value: string };

export function edit(t: Talk, e: Edit): Talk {
  const p = t.plan;
  if (!p) return t;
  const asking = nextStep(t);
  let next: Talk = t;
  let step: StepId;
  if (e.field === "blueprint") { next = { ...t, plan: withBlueprint(p, e.value) }; step = "what"; }
  else if (e.field === "description") { const d = clean(e.value, 300); next = { ...t, plan: { ...p, description: d || p.description } }; step = "what"; }
  else if (e.field === "name") { next = { ...t, plan: withName(p, e.value) }; step = "name"; }
  else if (e.field === "surfaces") { next = { ...t, plan: withSurfaces(p, e.value) }; step = "surfaces"; }
  else if (e.field === "hosts") { next = { ...t, plan: { ...p, hosts: hostsFrom(e.value) } }; step = "hosts"; }
  else { next = withPublisher(t, e.value); step = "publisher"; }
  next = { ...next, answered: mark(next, step) };
  // A blueprint without the network drops the hosts question; one with it may add it back unanswered.
  next = { ...next, answered: next.answered.filter((s) => steps(next).includes(s)) };
  return asking !== null && asking !== "what" && nextStep(next) !== asking ? reply(next, "Got it from the card.") : next;
}

/** One row of the card beside the conversation. */
export interface Row {
  field: "blueprint" | "description" | "name" | "surfaces" | "hosts" | "publisher";
  label: string;
  value: string;
  filled: boolean;
}

export function rows(t: Talk): Row[] {
  const p = t.plan;
  const has = (s: StepId) => t.answered.includes(s);
  const out: Row[] = [
    { field: "description", label: "What it does", value: p?.description ?? "", filled: has("what") },
    { field: "blueprint", label: "Starts from", value: p ? blueprint(p.blueprint).title : "", filled: has("what") },
    { field: "name", label: "Name", value: p?.name ?? "", filled: has("name") },
    { field: "surfaces", label: "Shows up as", value: p ? surfaceWords(p.surfaces) : "", filled: has("surfaces") },
  ];
  if (p && usesNet(p.blueprint)) out.push({ field: "hosts", label: "Sites it may reach", value: p.hosts.length ? list(p.hosts) : "none yet", filled: has("hosts") });
  out.push({ field: "publisher", label: "Publisher", value: t.publisherName, filled: has("publisher") });
  return out;
}

/** The permissions the app will ask for, by id: the blueprint's own. The talk never adds one. */
export function permissions(t: Talk): string[] {
  return t.plan ? blueprint(t.plan.blueprint).draft.capabilities.map((c) => c.id) : [];
}

/** The draft the talk makes, built the same way as an applied "Draft with Agent" plan. Null until the first answer. */
export function draftFrom(t: Talk): Draft | null {
  return t.plan ? applyPlan(t.plan, { publisherId: t.publisherId, publisherName: t.publisherName }) : null;
}
