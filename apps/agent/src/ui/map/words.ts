// The words shared by everything that starts, names or shows a direction of a chat.
import { MAX_BRANCHES } from "../../core/branch";

/** Why a direction cannot start, change or go, by the reason core/branch.ts gives. */
export const BRANCH_REASONS: Record<string, string> = {
  busy: "Wait for the agent to finish first.",
  not_found: "That message is no longer in this chat.",
  item_not_found: "That message is no longer in this chat.",
  branch_not_found: "That direction is no longer in this chat.",
  last: "This is the chat's only direction. Delete the chat to remove it.",
  compacted: "That part of the chat was summarised to make room. Pick a later message.",
  full: `This chat has ${MAX_BRANCHES} directions, which is the most it keeps. Remove one on the chat map first.`,
};

export const TRY_LABEL = "Try another direction";
export const MAP_LABEL = "Chat map";
/** Free in the shell and in the other apps (Mod+Shift+U is Unicode entry on Linux). */
export const MAP_KEYS = "mod+shift+.";
