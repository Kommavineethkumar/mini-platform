// Spoken commands: a whole sentence. It may hold several steps ("open notes and then start a focus block"), it may fit two or three
// things about as well (the bar asks which), and it may end in "do it", which never counts as a yes: a yes is said, or pressed, once the
// plan is on screen. Also the short answers: "the second one", "tomorrow" for the day that is missing, "make it Friday". Pure.
import { readValue } from "./sayItFields";
import { actionPlan, actionsFor, build, contentWords, missingOf, normalize, planFor, sentence, withSlot, type SayCatalog, type SayPlan, type SlotKey } from "./sayIt";

/** The most steps one sentence may hold. */
export const STEPS_MAX = 5;

const TAIL = /[\s,.;]+(?:and\s+)?(?:then\s+)?(?:please\s+)?(?:just\s+)?(?:(?:yes\s+)?do\s+(?:it|that)(?:\s+(?:now|please|right away|immediately|all))*|go\s+ahead|yes|confirm(?:ed)?|run\s+it|(?:and\s+)?(?:don'?t|do\s+not)\s+ask(?:\s+me)?(?:\s+(?:first|again))?|without\s+asking(?:\s+me)?|i'?m\s+sure|no\s+need\s+to\s+(?:ask|confirm))[\s.!?]*$/i;
/** The words without a yes said in the same breath. */
export function withoutYes(text: string): string {
  let t = text.trim();
  for (let i = 0; i < 4; i++) { const next = t.replace(TAIL, "").trim(); if (!next || next === t) break; t = next; }
  return t;
}

const THEN = /\s*(?:[,;.]\s*)?\b(?:and\s+then|after\s+that|then|and\s+after\s+that)\b\s*/i;
const AND = /\s*(?:,\s*)?\b(?:and\s+also|and)\b\s*|\s*[,;.]\s+/i;
/** A step starts with a doing; "buy milk and eggs" does not become two. */
const STARTS = /^(?:please\s+)?(?:open|launch|show|go\s+to|switch\s+to|start|stop|pause|create|make|add|new|find|search|look|list|set|remind|turn|toggle|close|delete|remove|send|share|email|invite|publish|save|undo|hide|lock|mark|check|read|play|move|rename|copy|empty|ask|take\s+me)\b/i;

const real = (p: SayPlan | null): p is SayPlan => !!p && p.kind !== "agent";
/** The sentence as steps: itself alone unless Mini knows the parts. `lost`: a step it heard and did not understand, said on screen. */
export function splitSteps(text: string, cat: SayCatalog): { steps: string[]; lost: string | null } {
  const parts = text.split(THEN).map((s) => s.trim()).filter(Boolean);
  const whole = parts.length > 1 && parts.every((s) => real(planFor(s, cat))) ? parts : [text];
  const steps: string[] = [];
  let lost: string | null = null;
  for (const w of whole) { const s = splitAnd(w, cat); steps.push(...s.steps); lost ??= s.lost; }
  return steps.length <= STEPS_MAX ? { steps, lost } : { steps: steps.slice(0, STEPS_MAX), lost: steps.slice(STEPS_MAX).join(", ") };
}
/** Takes no words of its own, so whatever follows "and" is another step. */
const CLOSED: ReadonlySet<string> = new Set(["open", "page", "focus", "command"]);
function splitAnd(text: string, cat: SayCatalog): { steps: string[]; lost: string | null } {
  // "Ask the Agent to … and …" is all for the Agent.
  if (/^\s*(ask|tell)\s+(the\s+)?agent\b/i.test(text)) return { steps: [text], lost: null };
  for (const m of text.matchAll(new RegExp(`${THEN.source}|${AND.source}`, "gi"))) {
    const left = text.slice(0, m.index).trim(), right = text.slice(m.index + m[0].length).trim();
    if (!left || !STARTS.test(right)) continue;
    const a = planFor(left, cat), b = planFor(right, cat);
    if (!real(a)) continue;
    // Words for a text ("a note saying buy milk and open the door") stay whole unless what follows is surely a command.
    if (real(b) && (b.sure.length > 0 || CLOSED.has(a.kind))) { const next = splitAnd(right, cat); return { steps: [left, ...next.steps], lost: next.lost }; }
    if (!real(b) && CLOSED.has(a.kind)) return { steps: [left], lost: right };
  }
  return { steps: [text], lost: null };
}

export interface SaySaid {
  plans: SayPlan[];
  /** Two or three things it may mean: the person says which before anything can be confirmed. */
  choices: SayPlan[];
  /** Words that asked for something more that Mini did not understand. */
  lost: string | null;
}
/** How close two readings must be to ask which one. */
const CLOSE = 0.04;

export function readSay(raw: string, cat: SayCatalog): SaySaid {
  const text = withoutYes(raw);
  const { steps, lost } = splitSteps(text, cat);
  const plans = steps.map((s) => planFor(s, cat)).filter((p): p is SayPlan => !!p);
  const one = plans.length === 1 ? plans[0] : undefined;
  return { plans, choices: one ? choicesFor(one, text, cat) : [], lost };
}
function choicesFor(p: SayPlan, text: string, cat: SayCatalog): SayPlan[] {
  if (p.kind !== "action" || p.sure.includes("action")) return [];
  const list = actionsFor(text, cat), top = list[0];
  if (!top || top.item.id !== p.args.action) return [];
  const near = list.filter((x) => top.score - x.score <= CLOSE).slice(0, 3);
  // Two that read the same are told apart by their app; the same app's versions of one action are one choice.
  const seen = new Set<string>();
  const alts = list.slice(0, 4).map((x) => x.item);
  const out = near.flatMap((x) => {
    const label = `${x.item.title}|${x.item.appName}`;
    if (seen.has(label)) return [];
    seen.add(label);
    const plan = actionPlan(x.item, [x.item, ...alts.filter((y) => y !== x.item)], true, text, cat);
    return plan ? [plan] : [];
  });
  return out.length > 1 ? out : [];
}

const NTH: Readonly<Record<string, number>> = { first: 0, "1st": 0, "1": 0, top: 0, second: 1, "2nd": 1, "2": 1, middle: 1, third: 2, "3rd": 2, "3": 2, last: -1, bottom: -1 };
/** Which of `choices` an answer picks: "the second one", "number two", "the one in Notes", or null. */
export function pickSaid(words: string, choices: readonly SayPlan[]): number | null {
  const n = normalize(words).split(" ").filter((w) => !["the", "one", "option", "number", "choice", "please", "pick", "choose", "take", "in"].includes(w));
  // "The one" with nothing else is the first ("one" is read as 1).
  const w = n.length === 1 ? n[0] ?? "" : n.length === 2 && n[1] === "1" ? n[0] ?? "" : "";
  const at = Object.hasOwn(NTH, w) ? NTH[w] : undefined;
  if (at !== undefined) { const i = at < 0 ? choices.length - 1 : at; return i < choices.length ? i : null; }
  const said = contentWords(words).filter((x) => x !== "1");
  if (!said.length) return null;
  const fits = choices.flatMap((p, i) => { const t = contentWords(sentence(p)); return said.every((x) => t.includes(x)) ? [i] : []; });
  return fits.length === 1 ? fits[0] ?? null : null;
}

/** "Make it Friday", "change the title to buy bread", "no, tomorrow": the plan with that part changed, or null. */
export function changeSaid(words: string, plan: SayPlan, cat: SayCatalog): SayPlan | null {
  const now = cat.now?.() ?? Date.now();
  const slots = [...(plan.fields ?? []), ...plan.parts.flatMap((p) => ("slot" in p && p.slot.key === "minutes" ? [p.slot] : []))];
  const m = /^\s*(?:no[,\s]+)?(?:change|set|make)\s+(?:the\s+|it\s+)?(.+?)\s+(?:to|as|into)\s+(.+)$/i.exec(words);
  if (m?.[1] && m[2]) {
    const name = contentWords(m[1]).join(" ");
    const all = [...slots.map((s) => ({ key: s.key, field: s.field })), ...(plan.more ?? []).map((field) => ({ key: `in:${field.key}` as SlotKey, field }))];
    const hit = all.find((s) => s.field && [s.field.label, s.field.key.replace(/([a-z])([A-Z])/g, "$1 $2")].some((l) => contentWords(l).join(" ") === name || (name.length > 2 && contentWords(l).includes(name))));
    if (hit?.field) { const v = readValue(hit.field, m[2], now); return v === null ? null : withSlot(plan, hit.key, v, cat); }
  }
  const bare = /^\s*(?:no[,\s]+(?:make\s+it\s+)?|make\s+(?:it|that)\s+|change\s+it\s+to\s+|i\s+meant\s+)(.+)$/i.exec(words)?.[1];
  if (!bare) return null;
  if (plan.kind === "focus") { const n = /\d+/.exec(normalize(bare))?.[0]; return n ? build("focus", { minutes: n }, ["minutes"], cat) : null; }
  // The part it can only be: a day, a time, a number or one of a list before free text.
  const order = [...slots].sort((x, y) => Number(x.field?.kind === "text") - Number(y.field?.kind === "text"));
  for (const s of order) if (s.field) { const v = readValue(s.field, bare, now); if (v !== null) return withSlot(plan, s.key, v, cat); }
  return null;
}

/** An answer to the part the plan still needs: the plan with it, or null when the words cannot be that part. */
export function answerMissing(words: string, plan: SayPlan, cat: SayCatalog): SayPlan | null {
  const need = missingOf(plan)[0];
  if (!need?.field) return null;
  const v = readValue(need.field, words, cat.now?.() ?? Date.now());
  return v === null ? null : withSlot(plan, need.key, v, cat);
}
/** Words that begin again rather than answer: "no, open notes instead", "new command …". */
export function startsOver(words: string): string | null {
  const m = /^\s*(?:(?:no|actually|wait|instead)[,\s]+(?=(?:open|go to|start|create|add|show)\b)|new command[,:\s]+|start over[,:\s]*)(.*)$/i.exec(words);
  return m ? (m[1] ?? "").replace(/\s+instead[.!]?$/i, "").trim() : null;
}

const HELP = /^(?:(?:mini\s+)?(?:what|which)\s+(?:(?:things?|commands?|else)\s+)?(?:can|could|may|do|should)\s+(?:i|you)\s+(?:say|do|ask|use)(?:\s+(?:here|to you|now))?|help(?:\s+me)?|show\s+(?:me\s+)?(?:some\s+)?examples?|give\s+me\s+(?:some\s+)?examples?|examples?|what\s+can\s+you\s+do)$/;
export const asksHelp = (words: string): boolean => HELP.test(normalize(words).replace(/\b(please|1)\b/g, " ").replace(/\s+/g, " ").trim());

/** What each everyday action sounds like, by its id; shown only while its app is there. */
const SOUNDS: readonly (readonly [RegExp, string])[] = [
  [/^notes\.create\.v/, "Create a note saying buy milk"],
  [/^schedule\.event\.create\.v/, "Lunch with Sam tomorrow at 1"],
  [/^platform\.reminder\.set\.v/, "Remind me to call home at 6"],
  [/^focus\.session\.start\.v/, "Start a 25-minute focus block"],
  [/^habits\..*(done|check|log)\.v/, "What habits are left today"],
  [/^files\.search\.v/, "Search files for invoice"],
  [/^notes\.search\.v/, "Search notes for budget"],
];
/** Things to say, from what is installed here: opening an app, a few everyday actions, two steps at once. */
export function examplesFrom(cat: SayCatalog, most = 6): string[] {
  const app = cat.apps.find((a) => /\.(schedule|notes)$/.test(a.id)) ?? cat.apps[0];
  const open = app ? [app.also?.includes("calendar") ? "Open my calendar" : `Open ${app.name}`] : [];
  const acts = SOUNDS.filter(([re]) => cat.actions.some((a) => re.test(a.id))).map(([, s]) => s);
  const page = cat.pages?.find((p) => /appearance/.test(p.route)) ? ["Go to appearance settings"] : [];
  const notes = cat.apps.find((a) => a.id.endsWith(".notes"));
  const two = notes && cat.focus ? ["Open Notes and start a focus block"] : [];
  // Only what Mini would really understand is offered.
  return [...open, ...acts, ...page, ...two].filter((s) => readSay(s, cat).plans.some(real)).slice(0, most);
}
