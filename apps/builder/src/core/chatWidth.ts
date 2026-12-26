// How wide the person made the chat beside their app. Kept in Builder's own storage, like Start's choices (core/startPrefs.ts):
// an app's page in Mini has no localStorage to write to.

export const CHAT_WIDTH_KEY = "builder:chat-width";
/** Whether the chat is kept open beside the app (App first), and whether Start last found no model: kept the same way, for the same reason. */
export const CHAT_OPEN_KEY = "builder:chat-open";
export const NO_MODEL_KEY = "builder:no-model";
/** The chat column's width on the working screen: where it starts, its limits and one arrow-key step. */
export const THREAD_WIDTH = { start: 360, min: 300, max: 480, step: 20 } as const;
/** The least the app beside the chat is left with: about a phone's width. */
export const STAGE_MIN = 320;

const between = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n)));

/** What storage holds, checked: a width within the limits, or none chosen. */
export function readChatWidth(raw: unknown): number | null {
  return typeof raw === "number" && Number.isFinite(raw) ? between(raw, THREAD_WIDTH.min, THREAD_WIDTH.max) : null;
}

/** The widest the chat can be in a window this wide, so the app beside it keeps some room. */
export const chatRoom = (windowWidth: number): number => between(windowWidth - STAGE_MIN, THREAD_WIDTH.min, THREAD_WIDTH.max);

/** The width to show: the one asked for, or as much of it as fits. */
export const fitChatWidth = (wanted: number, room: number): number => between(wanted, THREAD_WIDTH.min, room);
