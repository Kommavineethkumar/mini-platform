// Every setting a bot's chat record holds, once, with where each one goes. The lists the rest of the app works from
// (what Bot Studio saves, what a pack carries, what a mail thread's or a task's chat takes from its bot, what the chat
// list shows) are read off this table, so a new setting is added here and the compiler says what else must know of it.
import type { Conversation, ConversationSummary } from "./types";

/** Every `bot…` setting of a chat record. `bot` itself (that the chat is a bot at all) is not a setting. */
export type BotField = Exclude<Extract<keyof Conversation, `bot${string}`>, "bot">;

/** Where a bot setting goes besides the bot's own record. */
interface BotFieldUse {
  /** Saved from Bot Studio, and never changed by a run: a run holding an older copy of the bot does not write over it. */
  studio?: true;
  /** Travels in a pack, and an import may change it on an existing bot. */
  pack?: true;
  /** Copied before each run to the chats the bot's mail threads and tasks run in: who the bot is and what it may do. */
  thread?: true;
  /** Copied to a task's chat only. */
  task?: true;
  /** An update that names it with no value removes it (the settings added after the first bots, which had no way to be unset). */
  clears?: true;
  /** Shown in the chat list, so it is part of the bot's summary under the same name. */
  list?: true;
}

const on = true as const;

/**
 * The table. `satisfies` makes it exact: a `bot…` field added to `Conversation` and not listed here does not compile,
 * and neither does a name here that is not a field.
 */
export const BOT_FIELDS = {
  botRole: { studio: on, pack: on, thread: on, list: on },
  botInstructions: { studio: on, pack: on, thread: on },
  botMode: { studio: on, pack: on, thread: on, list: on },
  botModel: { studio: on, pack: on, thread: on, list: on },
  botTriageModel: { studio: on, pack: on, thread: on, list: on },
  botFallbackModel: { studio: on, pack: on, thread: on, clears: on },
  botThinking: { studio: on, pack: on, thread: on, clears: on },
  botPersona: { studio: on, pack: on, thread: on, clears: on, list: on },
  botMaxSteps: { studio: on, pack: on, thread: on, clears: on },
  botTokenBudget: { studio: on, pack: on, thread: on, clears: on },
  // Runs per hour are counted on the bot, so its threads and tasks do not take the limit.
  botMaxRunsPerHour: { studio: on, pack: on, clears: on },
  botCircuitThreshold: { studio: on, pack: on, thread: on, clears: on },
  botAllowedActions: { studio: on, pack: on, thread: on, list: on },
  botSkills: { studio: on, pack: on, thread: on, clears: on },
  // What makes a bot run on its own stays with the bot: a thread or a task never inherits it.
  botScheduleHint: { studio: on, pack: on, list: on },
  botTriggers: { studio: on, pack: on, clears: on },
  botHandoffs: { studio: on, pack: on, clears: on },
  botOutputSchema: { pack: on, clears: on },
  botTestCases: { pack: on, clears: on },
  // Who the bot accepts mail and work from is this workspace's business, so it stays out of packs.
  botMailAllow: { studio: on },
  botWorkRules: { studio: on },
  botTakesWork: {},
  botAcceptsFrom: {},
  botMayAssign: { task: on },
  // What the person agreed to with Start: how it may look around by itself. Theirs alone, so no pack, thread or task carries it.
  botLooks: { studio: on, clears: on, list: on },
  // Written by the engine after each run, never by a person.
  botHealth: { clears: on, list: on },
  // Who the bot is to the person meeting it. A thread or a task reads it from its bot, so there is one copy to edit.
  botIdentity: { studio: on, clears: on, list: on },
} as const satisfies Record<BotField, BotFieldUse>;

type BotFieldWith<U extends keyof BotFieldUse> = {
  [K in BotField]: (typeof BOT_FIELDS)[K] extends Record<U, true> ? K : never;
}[BotField];

/** The settings marked for one use, in the table's order. */
export function botFieldsWith<U extends keyof BotFieldUse>(use: U): readonly BotFieldWith<U>[] {
  const table: Record<string, BotFieldUse> = BOT_FIELDS;
  return (Object.keys(BOT_FIELDS) as BotField[]).filter((k): k is BotFieldWith<U> => table[k]?.[use] === true);
}

/** What Bot Studio saves and a run never changes. */
export const BOT_STUDIO_FIELDS = botFieldsWith("studio");
/** What a pack carries. Never what the engine writes (health, counters). */
export const BOT_PACK_FIELDS = botFieldsWith("pack");
/** What a mail thread's chat takes from its bot before each run. */
export const BOT_THREAD_FIELDS = botFieldsWith("thread");
/** What a task's chat takes from its bot before each run. */
export const BOT_TASK_FIELDS = [...BOT_THREAD_FIELDS, ...botFieldsWith("task")] as const;
/** The settings an update removes when it names them with no value. */
export const BOT_CLEARABLE_FIELDS = botFieldsWith("clears");
/** The settings a bot's row in the chat list carries. Each must be a field of the summary too, which this line checks. */
export const BOT_LIST_FIELDS = botFieldsWith("list") satisfies readonly (keyof ConversationSummary)[];
