// The Bots page's roster, in words: one card per bot with the state its avatar draws, a status line (what it is
// working on, what it needs, when it runs next, or when it was last active), the last thing it said, and the order the
// cards come in. Every line is read from the bot's own record; nothing here guesses. Pure, so it is tested without a DOM.
import { type BotAvatarState, ago } from "@mini/kit";
import { previewScheduleRuns } from "../../core/bot-engine";
import type { Conversation } from "../../core/types";
import { type BotActivityView, type BotStanding, botStanding, botStateLine, whenText } from "../bot";
import { botByline, botName } from "./Thread";

/** The longest a card's preview of the bot's last words gets. */
export const ROSTER_SAID_MAX = 140;

/** One bot on the roster. */
export interface RosterBot {
  id: string;
  name: string;
  /** The line under its name: its tagline, or else its role. */
  byline: string;
  state: BotAvatarState;
  /** What it is working on, what it needs, when it runs next, or when it was last active. */
  status: string;
  /** The last thing it said, on one line; empty when it has said nothing. */
  said: string;
  /** When something last happened in its chat; absent for a bot nothing has happened to. */
  activeAt?: number;
  conv: Conversation;
}

/**
 * The last thing the bot wrote, on one line and cut to what a card holds. Only its own words: what the person typed
 * and what a trigger sent it are not the bot speaking, and neither are its tool calls or its reasoning.
 */
export function lastSaid(conv: Pick<Conversation, "history">): string {
  const history = conv.history ?? [];
  for (const m of [...history].reverse()) {
    if (m.role !== "assistant") continue;
    const parts = typeof m.content === "string" ? [m.content] : m.content.map((b) => (b.type === "text" ? b.text : ""));
    const text = parts.join(" ").replace(/\s+/g, " ").trim();
    if (text) return text.length > ROSTER_SAID_MAX ? `${text.slice(0, ROSTER_SAID_MAX - 1).trimEnd()}…` : text;
  }
  return "";
}

/**
 * When something last happened in the bot's chat: its last run, or the last message in it, whichever is later. Editing
 * its settings is not activity, so the record's own "updated" time is not used.
 */
export function lastActiveAt(conv: Pick<Conversation, "items" | "botHealth">): number | undefined {
  const items = conv.items ?? [];
  const at = Math.max(conv.botHealth?.lastRunAt ?? 0, items[items.length - 1]?.at ?? 0);
  return at > 0 ? at : undefined;
}

/** The soonest time a schedule that is switched on fires; absent when it has none, or none whose words can be read as a time. */
export function nextRunAt(conv: Pick<Conversation, "botTriggers">, now = Date.now()): number | undefined {
  const times = (conv.botTriggers ?? [])
    .filter((t) => t.enabled && t.kind === "schedule")
    .map((t) => previewScheduleRuns(t.scheduleHint, t.timeZone || undefined, now, 1)[0])
    .filter((t): t is number => typeof t === "number");
  return times.length ? Math.min(...times) : undefined;
}

/**
 * The card's status line. What is happening now comes first, in the words the bot's chat uses. A bot at rest says when
 * it runs next, or else when it was last active, or that it has never run.
 */
function statusLine(st: BotStanding, conv: Conversation, activeAt: number | undefined, now: number): string {
  if (st.state !== "idle") return botStateLine(st);
  const next = nextRunAt(conv, now);
  if (next !== undefined) return `Next run ${whenText(next, now)}`;
  if (activeAt !== undefined) return `Last active ${ago(activeAt, now).toLowerCase()}`;
  return botStateLine(st);
}

/** Which group a card is in: needs the person, working, in trouble, everything else, then put away. */
function rank(b: RosterBot): number {
  if (b.state === "needs-you") return 0;
  if (b.state === "working" || b.state === "thinking") return 1;
  if (b.state === "trouble") return 2;
  return b.conv.archived ? 4 : 3;
}

/** One card per bot among `convs`; a bot's mail threads and task chats are its work, not bots of their own. */
function cards(s: BotActivityView, convs: readonly Conversation[], now: number): RosterBot[] {
  return convs
    .filter((c) => c.bot && !c.mailOf && !c.workOf)
    .map((conv): RosterBot => {
      const st = botStanding(s, conv, now);
      const activeAt = lastActiveAt(conv);
      return { id: conv.id, name: botName(conv), byline: botByline(conv), state: st.state, status: statusLine(st, conv, activeAt, now), said: lastSaid(conv), ...(activeAt !== undefined ? { activeAt } : {}), conv };
    });
}

/** The most recently active first; a bot nothing has happened to comes after those, newest made first. */
const byRecent = (a: RosterBot, b: RosterBot) => (b.activeAt ?? 0) - (a.activeAt ?? 0) || b.conv.createdAt - a.conv.createdAt || a.name.localeCompare(b.name);

/**
 * The roster: every bot among `convs`, the ones that need the person first, then the ones working, then the ones in
 * trouble, then the rest, with bots put away last. Within a group the most recently active comes first.
 */
export function botRoster(s: BotActivityView, convs: readonly Conversation[], now = Date.now()): RosterBot[] {
  return cards(s, convs, now).sort((a, b) => rank(a) - rank(b) || byRecent(a, b));
}

/** The bots a person can pick to talk to, the most recently active first whatever state each is in; a bot put away is left out. */
export function recentBots(s: BotActivityView, convs: readonly Conversation[], now = Date.now()): RosterBot[] {
  return cards(s, convs, now).filter((b) => !b.conv.archived).sort(byRecent);
}
