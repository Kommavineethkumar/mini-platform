// A bot's profile in words: who it is, what it can do, what makes it run and how it is doing. Every line is read from
// the bot's own record (its settings, its triggers, its health) or from the routines Recipes lists for it; nothing here
// guesses. Pure, so it is tested without a DOM.
import { ago } from "@mini/kit";
import type { BotTrigger, Conversation } from "../../core/types";
import { type BotActivityView, type BotRoutine, botStanding, botStateLine, configOf, scopeLabel } from "../bot";

export interface BotProfile {
  name: string;
  /** The line under the name: the bot's tagline, or its role when it has none. */
  tagline: string;
  about?: string;
  /** What it may do: how freely it acts, where it works, the skills it uses. */
  can: string[];
  /** What starts a run without the person asking. */
  runs: string[];
  /** How it is doing: its state now (the line its chat shows), then what its health record counts. */
  doing: string[];
}

const NAMELESS = "This bot";
const ROLELESS = "Assistant";
const ON_MESSAGE = "Only when you message it.";
const ALL_OFF = `${ON_MESSAGE} What would run it by itself is switched off.`;

const MODE_WORDS: Record<ReturnType<typeof configOf>["mode"], string> = {
  read: "Looks and reports. It never changes anything.",
  ask: "Asks you before it changes anything.",
  full: "Acts without asking first.",
};

/** "a", "a and b", "a, b and c". */
function listed(words: readonly string[]): string {
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0] ?? "";
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** One trigger as a line a person reads: when it fires, in the words its own record gives. */
export function triggerWords(t: Pick<BotTrigger, "kind" | "label" | "scheduleHint" | "timeZone" | "eventTopic">): string {
  const topic = t.eventTopic?.trim();
  if (t.kind === "schedule") {
    const hint = t.scheduleHint?.trim();
    const zone = t.timeZone?.trim();
    if (hint) return zone ? `${capital(hint)} (${zone})` : capital(hint);
    const label = t.label.trim();
    return label ? `On a schedule: ${label}` : "On a schedule";
  }
  if (t.kind === "event") return topic ? `When the event ${topic} happens` : "When an app sends it an event";
  if (t.kind === "webhook") return topic ? `When its webhook is called with ${topic}` : "When its webhook is called";
  if (t.kind === "heartbeat") return "On a regular check-in";
  return "When it is mentioned";
}

function whatRunsIt(conv: Conversation, routines: readonly BotRoutine[]): string[] {
  const triggers = conv.botTriggers ?? [];
  const on = [
    ...triggers.filter((t) => t.enabled).map(triggerWords),
    ...routines.filter((r) => r.enabled).map((r) => r.describe?.trim() || r.label.trim()).filter(Boolean),
  ];
  // Two that read the same are said once: the profile says when the bot runs, not how many things make it.
  if (on.length) return [...new Set(on)];
  return triggers.length || routines.length ? [ALL_OFF] : [ON_MESSAGE];
}

function health(conv: Conversation, now: number): string[] {
  const h = conv.botHealth;
  if (!h || h.totalRuns <= 0) return [];
  const out = [`${h.totalRuns} ${h.totalRuns === 1 ? "run" : "runs"} so far: ${h.successRuns} finished, ${h.failedRuns} failed.`];
  if (h.circuitOpen) out.push(h.circuitReason?.trim() ? `It stopped itself: ${h.circuitReason.trim()}.` : "It stopped itself after too many failures in a row.");
  else if (h.consecutiveFailures === 1) out.push("The last run failed.");
  else if (h.consecutiveFailures > 1) out.push(`The last ${h.consecutiveFailures} runs failed.`);
  if (h.lastRunAt) out.push(`Last ran ${ago(h.lastRunAt, now).toLowerCase()}.`);
  return out;
}

/**
 * The profile of one bot. `routines` are the bot's own (Recipes lists them only for the bot whose chat is open; a
 * profile opened from somewhere else shows its triggers alone rather than routines it has not read).
 */
export function botProfile(s: BotActivityView, conv: Conversation, o: { routines?: readonly BotRoutine[]; now?: number } = {}): BotProfile {
  const now = o.now ?? Date.now();
  const cfg = configOf(conv);
  const about = conv.botIdentity?.about?.trim();
  const skills = cfg.skills ?? [];
  return {
    name: conv.title.trim() || NAMELESS,
    tagline: conv.botIdentity?.tagline?.trim() || conv.botRole?.trim() || ROLELESS,
    ...(about ? { about } : {}),
    can: [
      MODE_WORDS[cfg.mode],
      `Works in ${cfg.scopes.length ? listed(cfg.scopes.map(scopeLabel)) : "any app"}.`,
      ...(skills.length ? [`Uses the ${skills.length === 1 ? "skill" : "skills"} ${listed(skills)}.`] : []),
    ],
    runs: whatRunsIt(conv, o.routines ?? []),
    doing: [botStateLine(botStanding(s, conv, now)), ...health(conv, now)],
  };
}
