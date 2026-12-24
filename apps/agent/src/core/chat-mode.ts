// Chat, Work and Vibe: the three ways to work with the Agent a person picks between first. Each is a preset over the two
// settings a chat already has, what the next message does (`InteractionMode`) and how much it asks (`Mode`), so there is no
// third setting to keep in step: the mode on screen is always read back from those two. Plan, Review and the other pairs stay
// where they were, under "More ways to work" in the same menu (docs/DECISIONS.md D94).
import type { InteractionMode, Mode } from "./types";

export type ChatMode = "chat" | "work" | "vibe";
export const CHAT_MODES: readonly ChatMode[] = ["chat", "work", "vibe"];

/** What each preset sets. None of them sets anything a person could not already set by hand. */
export const CHAT_PRESETS: Record<ChatMode, { interactionMode: InteractionMode; mode: Mode }> = {
  chat: { interactionMode: "act", mode: "read" },
  work: { interactionMode: "act", mode: "ask" },
  vibe: { interactionMode: "act", mode: "full" },
};

export const CHAT_MODE_INFO: Record<ChatMode, { label: string; sub: string; icon: string; placeholder: string }> = {
  chat: { label: "Chat", sub: "Answers and looks things up. Changes nothing", icon: "chat", placeholder: "Ask anything; nothing is changed" },
  work: { label: "Work", sub: "Does the job with your apps. Asks before it changes anything", icon: "play", placeholder: "Ask the agent to do something" },
  vibe: { label: "Vibe", sub: "Keeps going in Mini without stopping to ask, when Mini's own setting is Full. Still asks before anything leaves Mini or is deleted", icon: "zap", placeholder: "Say what you want; the agent gets on with it" },
};

/** The preset the two settings add up to, or none (Plan and Review are not presets). */
export function chatModeOf(interactionMode: InteractionMode | undefined, mode: Mode): ChatMode | undefined {
  return CHAT_MODES.find((m) => CHAT_PRESETS[m].interactionMode === (interactionMode ?? "act") && CHAT_PRESETS[m].mode === mode);
}

/** The next preset round, for the shortcut and `/chat`-style commands; a chat outside the presets goes to Work. */
export const nextChatMode = (now: ChatMode | undefined): ChatMode => (now ? CHAT_MODES[(CHAT_MODES.indexOf(now) + 1) % CHAT_MODES.length]! : "work");

/**
 * What a mode shows of the work, not only what it may do: Chat and Vibe are for the answer, so a turn's steps and the
 * checklist start folded to their one live line; Work shows them. A step that waits on the person always shows, and a click wins.
 */
export const foldsWork = (m: ChatMode | undefined): boolean => m === "chat" || m === "vibe";

/** `foldsWork` for a run, by the mode it ran in, so an earlier answer keeps the look it had when the mode changes. */
export const runFoldsWork = (run: { mode: Mode; interactionMode?: InteractionMode }): boolean => foldsWork(chatModeOf(run.interactionMode, run.mode));

const PERMISSION_WORDS: Record<Mode, string> = { ask: "asks first", full: "makes changes in Mini", read: "looks only" };

/** The mode a run ran in, in the words of the Mode menu: "Work", or "Plan, looks only" for a pair that is no preset. */
export function runModeWords(run: { mode: Mode; interactionMode?: InteractionMode }): string {
  const preset = chatModeOf(run.interactionMode, run.mode);
  return preset ? CHAT_MODE_INFO[preset].label : `${run.interactionMode === "review" ? "Review" : "Plan"}, ${PERMISSION_WORDS[run.mode]}`;
}
