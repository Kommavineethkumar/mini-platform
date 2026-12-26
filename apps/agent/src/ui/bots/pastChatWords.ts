// A bot's past chats in words: why a fresh start was refused, and how a filed chat is named and summed up in a list.
import { BOT_PAST_MAX } from "../../core/store";
import type { BotPastChatSummary, StartFreshRefusal } from "../../core/types";

/** Why `name` was not started fresh, with what to do about it where there is something to do. */
export function freshRefusalText(reason: StartFreshRefusal, name: string): string {
  switch (reason) {
    case "not_found": return `${name} no longer exists.`;
    case "not_a_bot": return "Only a bot's chat can be started fresh.";
    case "empty": return `${name}'s chat is empty, so there is nothing to file.`;
    case "running": return `${name} has a run that is going, waiting for you or interrupted. Finish, stop or discard it, then start fresh.`;
    case "unsent": return `A message to ${name} has not been sent yet. Send or discard it, then start fresh.`;
    case "queued": return `Work is queued for ${name}. Let it run or remove it from Tasks, then start fresh.`;
    case "deleting": return `${name} is being deleted.`;
    case "full": return `${name} already keeps ${BOT_PAST_MAX} past chats, the most a bot may keep. Delete one from its profile, then start fresh.`;
  }
}

const day = (at: number): string => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The days a filed chat ran over: one day, or its first and last. */
export function pastChatDays(p: Pick<BotPastChatSummary, "startedAt" | "endedAt">): string {
  const from = day(p.startedAt);
  const to = day(p.endedAt);
  return from === to ? from : `${from} to ${to}`;
}

/** What a filed chat is called: the first thing the person wrote in it, or its days when they wrote nothing. */
export const pastChatTitle = (p: BotPastChatSummary): string => {
  const title = p.title.trim();
  // The store keeps the first 80 characters: a title that long was cut there, often in the middle of a word.
  return title.length >= 80 ? `${title.replace(/\s+\S*$/, "")}…` : title || `Chat from ${pastChatDays(p)}`;
};

/** A filed transcript counts run entries, including those without a written reply. */
export const pastChatLine = (p: BotPastChatSummary): string =>
  [count(p.messages, "message", "messages"), count(p.runs, "run", "runs"), pastChatDays(p)].join(" · ");
