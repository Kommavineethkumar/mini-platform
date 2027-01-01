// What a run tried to change and did not: named when the run ends, so a reply that reads as success cannot hide it.
import { stableStringify } from "./stall";
import type { Step, PlanStep, TodoItem } from "./types";
import { ACTIVATE_TOOLS, FIND_TOOLS, READ_ONLY_VIRTUAL, SELF_NOTE_TOOLS } from "./virtual-names";
import { virtualActionId } from "./gate";
import { plainFailure } from "./failureWords";
import { checkedWords } from "./change-held";

/**
 * What the reply ends with when the step limit stopped the run: that it is not finished, and what is still open.
 * `answered`: the model still gave its own account of where things stand, so nothing more is claimed than the limit.
 */
export function stepLimitNote(maxSteps: number, todo: readonly TodoItem[] | undefined, shown = 5, answered = false): string {
  const open = (todo ?? []).filter((t) => t.status !== "done");
  const more = open.length > shown ? `; and ${open.length - shown} more` : "";
  const left = open.length ? ` Still open: ${open.slice(0, shown).map((t) => t.text).join("; ")}${more}.` : "";
  if (answered && !left) return `Stopped: the step limit (${maxSteps}) was reached. Ask me to continue if something is missing.`;
  return `Stopped: the step limit (${maxSteps}) was reached, so this is not finished.${left} Ask me to continue if you want me to keep going.`;
}

/** A result that says the action was started and may still take effect: `settled: false` or `outcome: "unknown"`. */
export function outcomeUnknown(output: unknown): boolean {
  if (!output || typeof output !== "object") return false;
  const o = output as { settled?: unknown; outcome?: unknown };
  return o.settled === false || o.outcome === "unknown";
}

/** The loop's own upkeep (its checklist, goal, notes and tool list) by action id: a refused one changed nothing the person asked for. */
const OWN_UPKEEP: ReadonlySet<string> = new Set([...SELF_NOTE_TOOLS, ...READ_ONLY_VIRTUAL, ACTIVATE_TOOLS, FIND_TOOLS].map(virtualActionId));

/**
 * Unconfirmed changes, except for an exact recorded call that succeeded on a later try.
 * A success with different arguments cannot settle a failed call. If its arguments were not recorded in full,
 * keep its outcome separate rather than guessing. The one exception is a call that was refused for its input and then
 * put right (`putRight`): nothing came of it, and what it was for is done. Read-only and unattempted changes are left out.
 */
export function unresolvedSteps(steps: readonly Step[], readOnly: (action: string) => boolean): Step[] {
  const last = new Map<string | Step, Step>();
  for (const s of steps) {
    if (s.kind !== "tool" || !s.action || s.blocked || s.simulated || readOnly(s.action)) continue;
    if (s.virtual && s.virtual !== "delegate" && s.virtual !== "handoff" && !listNotStarted(s, steps)) continue;
    if (OWN_UPKEEP.has(s.action)) continue;
    if (s.status !== "ok" && s.status !== "denied" && s.status !== "error") continue;
    const partial = s.input === undefined || (s.input as { _truncated?: unknown } | null)?._truncated === true;
    last.set(partial ? s : `${s.action}\0${stableStringify(s.input)}`, s);
  }
  const right = putRight(steps);
  return [...last.values()].filter(s => (s.status !== "ok" || (!s.takenBack && (s.unsettled || s.check))) && !right.has(s));
}

/**
 * A list of changes of which none was even tried, such as one the person said no to: there is no step of its own for any of
 * them, so the list stands for all. Not when one of them was made later after all, by itself or on a new list.
 */
function listNotStarted(s: Step, steps: readonly Step[]): boolean {
  if (s.together?.status !== "none" || s.together.changes.some((c) => c.state !== "not-made")) return false;
  const asked = new Set(s.together.changes.map((c) => c.action));
  return !steps.slice(steps.indexOf(s) + 1).some((x) => x.status === "ok" && !x.takenBack && !!x.action && asked.has(x.action));
}

const NAMES = ["id", "path", "title", "name", "what", "text", "to", "url"];
const namesOf = (s: Step): [string, string][] => {
  const i = s.input && typeof s.input === "object" && !(s.input as { _truncated?: unknown })._truncated ? s.input as Record<string, unknown> : {};
  return NAMES.flatMap((k) => (typeof i[k] === "string" && (i[k] as string).trim() ? [[k, (i[k] as string).trim().toLowerCase()] as [string, string]] : []));
};

/**
 * The refused calls a later one of the same action made good: refused for their input, or answered with "nothing changed",
 * so nothing came of them, and followed by one that went through for the same thing (every name both of them give is the same, and they share one). It has to come from
 * a later turn of the model: of two events called "Dentist" asked for side by side, the refused one was not made.
 */
export function putRight(steps: readonly Step[]): Set<Step> {
  const out = new Set<Step>();
  const same = (a: Step, b: Step) => {
    const other = new Map(namesOf(b)), shared = namesOf(a).filter(([k]) => other.has(k));
    return shared.length > 0 && shared.every(([k, v]) => other.get(k) === v);
  };
  steps.forEach((ok, at) => {
    if (ok.kind !== "tool" || ok.status !== "ok" || ok.unsettled || ok.check || ok.simulated || ok.blocked || ok.takenBack) return;
    let seen = false; // the model has had the refusal in front of it
    for (let i = at - 1; i >= 0; i--) {
      const s = steps[i];
      if (s.kind === "model") seen = true;
      if (s.action !== ok.action || !same(s, ok)) continue;
      // An earlier success of the same name used up what came before it.
      if (s.status === "ok" && s.check?.state !== "nothing") break;
      if (seen && (s.malformed || s.check?.state === "nothing")) out.add(s);
    }
  });
  return out;
}

const UNKNOWN = "(outcome unknown)";

/** Labels of a change that ran and did not come out as asked (core/change-held.ts): each kind has its own sentence. */
const CHECKED: readonly [RegExp, string][] = [
  [/ \(nothing changed(?:: .*)?\)$/, "Nothing changed"],
  [/ \(only partly done(?:: .*)?\)$/, "Only partly done"],
  [/ \(saved differently(?:: .*)?\)$/, "Saved differently from what was asked"],
  [/ \(not confirmed\)$/, "Not confirmed"],
];
const checkedAs = (label: string) => CHECKED.find(([re]) => re.test(label))?.[1];

const REASON_MAX = 240;

/** Why a step failed, as one short line: the error the action gave, with its whitespace collapsed. Empty when it gave none. */
function failureReason(s: Step): string {
  const line = plainFailure(s.error).replace(/\s+/g, " ").replace(/\.$/, "").trim();
  return line.length > REASON_MAX ? `${line.slice(0, REASON_MAX).trimEnd()}…` : line;
}

/** One label per step, for the person's notice and for a parent agent's report: `Send mail (denied)`, `Close tabs (failed: why)`. */
export function unresolvedLabels(steps: readonly Step[]): string[] {
  return steps.map((s) => {
    if (s.status === "denied") return `${s.title} (${s.error === "The request expired before anyone answered." ? "no answer in time" : "denied"})`;
    if (s.status === "ok") return s.check && !s.unsettled ? `${s.title} (${checkedWords(s.check)})` : `${s.title} ${UNKNOWN}`;
    const why = failureReason(s);
    return why ? `${s.title} (failed: ${why})` : `${s.title} (failed)`;
  });
}

/** The labels as sentences: what did not happen, then what may or may not have. Empty when there is nothing to say. */
export function unresolvedSentences(labels: readonly string[], lead: string, shown = 5): string {
  // The same thing tried again reads once with its count: "Send mail (denied), 3 times".
  const counted = (all: string[]) => [...all.reduce((m, l) => m.set(l, (m.get(l) ?? 0) + 1), new Map<string, number>())].map(([l, n]) => (n > 1 ? `${l}, ${n} times` : l));
  const list = (raw: string[]) => listOf(counted(raw));
  const listOf = (all: string[]) => `${all.slice(0, shown).join(all.some((l) => / times$/.test(l)) ? "; " : ", ")}${all.length > shown ? ` and ${all.length - shown} more` : ""}.`;
  const unknown = labels.filter((l) => l.endsWith(UNKNOWN));
  const failed = labels.filter((l) => !l.endsWith(UNKNOWN) && !checkedAs(l));
  // The sentence says which kind it is, so the label keeps only the title and the reason.
  const checked = CHECKED.map(([re, words]) => [words, labels.filter((l) => checkedAs(l) === words).map((l) => l.replace(re, (m) => (m.includes(": ") ? ` (${m.slice(m.indexOf(": ") + 2)}` : "")))] as const);
  return [failed.length ? `${lead}: ${list(failed)}` : "", ...checked.map(([words, ls]) => (ls.length ? `${words}: ${list(ls)}` : "")), unknown.length ? `Not confirmed, it may still take effect: ${list(unknown)}` : ""].filter(Boolean).join(" ");
}

/**
 * The changes a run made that went through, one label per kind with a count: `Write a note (2)`. Reads, the loop's own
 * tools, simulated steps and steps with an unknown outcome are left out; a step with no recorded risk counts as a
 * read, so nothing is claimed that was not classified as a change.
 */
export function changesMade(steps: readonly Step[]): string[] {
  const counts = new Map<string, number>();
  for (const s of steps) {
    if (s.kind !== "tool" || s.status !== "ok" || s.virtual || s.simulated || s.blocked || s.unsettled || s.takenBack || s.check?.state === "nothing") continue;
    if (!s.risk || s.risk === "read") continue;
    counts.set(s.title, (counts.get(s.title) ?? 0) + 1);
  }
  return [...counts].map(([title, n]) => (n > 1 ? `${title} (${n})` : title));
}

/** What a sub-agent already changed, as the sentence its parent reads so the same change is not made twice. */
export function changesMadeSentence(steps: readonly Step[], shown = 5): string {
  const made = changesMade(steps);
  if (!made.length) return "";
  return `Already done by the sub-agent, do not repeat: ${made.slice(0, shown).join(", ")}${made.length > shown ? ` and ${made.length - shown} more` : ""}.`;
}

/** The notice a run ends with when some of its changes did not happen, or may not have, in the person's words. */
export function unresolvedNotice(labels: readonly string[], shown = 5): string {
  return `${unresolvedSentences(labels.map((l) => l.replace(/ \(denied\)$/, " (not allowed)")), "This was not done", shown)} If the answer says otherwise, go by this.`;
}

/** A run's words with that notice under them, for whoever gets only the words: another app, `mini ask`, a bot's report, memory. */
export const withNotice = (run: { unresolved?: string[] }, text: string): string => (run.unresolved?.length && text ? `${text}\n\n${unresolvedNotice(run.unresolved)}` : text);

/** How the note to a model that stopped with checklist items still under way begins. */
export const OPEN_WORK = "You stopped, but your checklist still shows work under way";

/** What a model is told when its reply ends while its own checklist has items in progress. */
export function openWorkNote(items: readonly string[], shown = 3): string {
  const more = items.length > shown ? ` (and ${items.length - shown} more)` : "";
  return `${OPEN_WORK}: ${items.slice(0, shown).join("; ")}${more}. Nothing happens after your reply ends, so do not promise to do it later. Either carry on now with a tool call, or mark each item done or blocked (with the reason) and give a final answer that says where things stand.`;
}

/** How the note to a model that ended its reply by announcing an action begins. */
export const PROMISED = "Your reply ended by saying what you were about to do";

/** How the note to a model that stopped with checklist items it never got to begins. */
export const OPEN_ITEMS = "You stopped, but your checklist still has open items";

/** What a model is told when its reply ends while its own checklist has items nobody has started. */
export function openItemsNote(items: readonly string[], shown = 5): string {
  const more = items.length > shown ? ` (and ${items.length - shown} more)` : "";
  return `${OPEN_ITEMS}: ${items.slice(0, shown).join("; ")}${more}. If they are part of what was asked, carry on now with a tool call. If one is not needed after all, or needs the person, mark it done or blocked (with the reason) and give a final answer that says where things stand.`;
}

/** What a model is told when its reply ends while commands it started in the background are still running. */
export function stillRunningNote(tasks: readonly { taskId: string; command: string }[]): string {
  return `Still running in the background: ${tasks.map((t) => `${t.taskId} (${t.command.slice(0, 120)})`).join("; ")}. Nobody reads the result once your reply ends. If the answer depends on it, wait for it now with task_wait. If it is meant to keep running (a server, a watcher), say in your final answer that it is, and how to stop it. Otherwise stop it with task_kill.`;
}

/** What a model is told after its reply was cut off at the length limit: the words before this stay as they are. */
export function carryOnNote(said: boolean): string {
  return said
    ? "Your reply was cut off at its length limit. Go on from the very next character, as if nothing had happened: do not repeat, sum up or introduce anything. The person sees both parts as one answer."
    : "Your reply reached its length limit before you said anything. Give the answer now, and keep it short.";
}

/** A tool call in the markup some models are trained on, closed at the very end of the reply. */
const WRITTEN_CALL = /<((?:\w+:)?(?:function_calls|tool_call|invoke))\b[^>]*>(?:(?!<\1\b)[\s\S])*<\/\1>\s*$/;

/**
 * Where a reply starts writing out a tool call instead of making it, or -1. Only a call that ends the reply counts, and none
 * in a code block: an answer may explain the markup. What it asks for is never run, since the text may be quoted from a page.
 */
export function writtenCallAt(text: string): number {
  const at = WRITTEN_CALL.exec(text)?.index ?? -1;
  return at >= 0 && (text.slice(0, at).match(/^\s*```/gm)?.length ?? 0) % 2 === 0 ? at : -1;
}

/** What a model is told when its reply ends in a tool call it only wrote out. */
export const WRITTEN_CALL_NOTE =
  "Your reply ended with a tool call written as text, so nothing ran. If you still need it, call the tool itself. If not, give your answer without the markup.";

/** The same, when the reply made other calls too: those ran, this one did not. */
export const WRITTEN_BESIDE_NOTE =
  "Your last reply also wrote out a tool call as text. That one did not run; the others did. If you still need it, call the tool itself.";

/** How many times its step limit a run may go on for by itself (`RunOptions.goOn`), and the most steps of any run. */
export const GO_ON_TIMES = 4;
const MOST_STEPS = 200;

/** The next step limit of a run that got on with its checklist since the last one, or nothing when it has to stop there. */
export function nextLimit(limit: number, first: number, todo: readonly (TodoItem | PlanStep)[] | undefined, doneBefore: number): number | undefined {
  const next = Math.min(limit + first, first * GO_ON_TIMES, MOST_STEPS);
  const done = doneItems(todo);
  return next > limit && done > doneBefore && done < (todo?.length ?? 0) ? next : undefined;
}
export const doneItems = (todo: readonly (TodoItem | PlanStep)[] | undefined): number => (todo ?? []).filter((t) => t.status === "done").length;

/** From this many tool calls left on, the model is told how many there are. */
export const FEW_STEPS = 3;
/** A run shorter than this is too short for the warning to mean anything. */
const SHORT_RUN = 10;

/** What a model is told as its step limit comes near, so that the last calls go to what matters. */
export function stepsLeftNote(left: number, maxSteps: number): string {
  if (maxSteps < SHORT_RUN || left > FEW_STEPS || left <= 0) return "";
  return `${left} tool call${left === 1 ? "" : "s"} left in this run. Use ${left === 1 ? "it" : "them"} for what matters most, and leave things in a state that can be picked up later.`;
}

/** What a model is told once the step limit is reached: one reply, no more tools. */
export function lastWordsNote(maxSteps: number): string {
  return `You have used all ${maxSteps} tool calls of this run, so no tool will run any more. Write your final answer now: what is done, what you found, and what is still open. Do not say that you will do anything next.`;
}

/** What a model is told once Mini has stopped a run that was going in circles: one reply, no more tools. */
export function stuckWordsNote(reason: string): string {
  return `${reason} Mini has stopped the work here, so no tool will run any more. Write your final answer now: what is done, what did not work and why, and what the person could do or decide. Do not say that you will do anything next.`;
}

/**
 * What the person reads at the end of such a run. `title` puts an action's name in place of its id. `answered`: the model
 * still gave its own account, so they are only told why it ended.
 */
export function stuckNote(reason: string, title: (action: string) => string | undefined, answered = false): string {
  const why = reason.replace(/The same call to (\S+) failed .*$/, (_all, id: string) => `The same step (${title(id) ?? id}) kept failing.`);
  return `Stopped: ${why}${answered ? "" : " Tell me how you want to proceed."}`;
}

const INTENT = /^(?:ok(?:ay)?[,.]?\s+|sure[,.]?\s+|now\s+|first[,.]?\s+|next[,.]?\s+)*(?:let me|i['’]ll|i will|i am going to|i['’]m going to|i['’]m now going to|i need to|i['’]ll now)\b(?!\s+(?:not|never|no longer|always)\b)/i;
const TO_THE_PERSON = /^(?:let me know|i['’]ll (?:be|wait|need)|i will (?:be|wait|need))\b/i;

/** What Mini does later by itself, once a step has set it: a word to the person at a time, or when something happens. */
const LATER = /^(?:ok(?:ay)?[,.]?\s+|and\s+)*(?:i['’]ll|i will|i am going to|i['’]m going to)\s+(?:also\s+|then\s+)?(?:remind|tell|notify|ping|nudge|alert|wake|message)\s+you\b|^(?:i['’]ll|i will)\s+(?:also\s+|then\s+)?let you know\b/i;
const SETS_LATER = /\.(?:reminder\.(?:set|list)|routine\.(?:create|update|resume|list))\./;

/**
 * True when a reply's last sentence announces something the model is about to do ("Let me do that now.") instead of
 * reporting what happened. Nothing runs after a reply ends, so such a reply is a promise nobody keeps. A question, or
 * a sentence addressed to the person ("Let me know…", "I'll wait…"), is not one.
 * Nor is "I'll remind you at ten" once a step of this run (`steps`) set or read that reminder: Mini keeps that one.
 */
export function promisesAction(text: string, steps: readonly Step[] = []): boolean {
  const trimmed = text.trim();
  if (!trimmed || /\?\s*$/.test(trimmed)) return false;
  const sentences = trimmed.split(/(?<=[.!:…])\s+|\n+/).map((part) => part.trim()).filter(Boolean);
  const last = sentences[sentences.length - 1] ?? "";
  if (LATER.test(last) && steps.some((s) => s.status === "ok" && !s.simulated && !s.blocked && !s.takenBack && SETS_LATER.test(s.action ?? ""))) return false;
  return INTENT.test(last) && !TO_THE_PERSON.test(last);
}

/** What a model is told when its reply ends on an announced action with no tool call behind it. */
export function promiseNote(): string {
  return `${PROMISED}, but you made no tool call, so nothing happened. Nothing runs after your reply ends. Make the tool call now, or, if you cannot, give a final answer that says plainly what was not done and why.`;
}

const CHANGED = "(?:added|created|saved|sent|deleted|removed|moved|renamed|scheduled|booked|updated|set|marked|put|cancelled|canceled)";
const I_DID = new RegExp(`(?:^|[.!\\n]\\s*)(?:done[.!:, —-]+)?i(?:['’]ve| have)?(?: just| now| also)? ${CHANGED}\\b[^.!?\\n]*`, "gi");
const PLACES = ["calendar", "reminder", "reminders", "to-do", "todo", "board", "inbox", "shopping list"];

/**
 * True when a reply says in the first person that it changed something in one of the person's apps ("I've added it to your
 * calendar"). English only, and only with the app or a place in it named: "I've put the totals below" is about the reply.
 */
export function claimsChange(text: string, apps: readonly string[]): boolean {
  const places = [...PLACES, ...apps.map((a) => a.toLowerCase()).filter((a) => a.length > 2)];
  return (text.replace(/```[\s\S]*?```/g, "").match(I_DID) ?? []).some((said) => {
    const low = said.toLowerCase();
    return places.some((p) => new RegExp(`\\b(?:to|in|from|on|your|a|the)\\b[^.]*\\b${p.replace(/[^a-z0-9 -]/g, ".")}\\b`).test(low));
  });
}

/** What a model is told when its reply reports a change and the run made none. */
export function claimNote(): string {
  return "Your reply says that you changed something, but no tool call in this chat did, so nothing changed. Make the call now, or give a final answer that says plainly what was not done.";
}

const NOT = /\b(?:not|no longer|nothing|none|never|cannot|only|already|instead|unable|fail(?:ed|s)?|skipped|left out|except|however|but|different(?:ly)?|un\w+ed)\b|n['’]t\b/i;
const ENGLISH = /\b(?:the|is|was|and|your|to|it|done|have|you)\b/i;

/**
 * Whether a reply says in any way that something did not go as asked. Only a plain English "all done" counts as silence: a
 * reply in another language cannot be told from here, and gets the notice alone.
 */
export const ownsUp = (text: string): boolean => NOT.test(text) || !ENGLISH.test(text) || /[?？؟]\s*$/u.test(text);

/** What a model is told when its reply passes over a change that came out other than asked. */
export function overclaimNote(steps: readonly Step[]): string {
  // This is said to the model in Mini's name. What an app answered stands under its own call, marked as the app's, and is left out here.
  const bare = steps.map((s): Step => ({ ...s, ...(s.status === "error" ? { error: undefined } : {}), ...(s.check ? { check: { state: s.check.state } } : {}) }));
  return `Your reply does not match what the apps answered. ${unresolvedSentences(unresolvedLabels(bare), "Not done")} Put it right now with a tool call, or give your final answer again with what really happened.`;
}

/**
 * What a step says when a stop reached it while it waited for approval (core/loop.ts `execTool`). The halted card
 * (ui/halted.ts) tells the three apart by these exact sentences: a request still open, an approval the host said it had not
 * run, and one it did not say about.
 */
export const STOP_WAITING = "Stopped while waiting for approval: unless the request is withdrawn, someone may still approve it and the action run.";
export const STOP_APPROVED_NOT_RUN = "Stopped after it was approved, before it ran. Mini did not run it.";
export const STOP_APPROVED_UNKNOWN = "Stopped after it was approved. Mini could not tell whether it ran, so it may have. Check before running it again.";
