// Shared items' discussions in the command bar: "Discuss <title>" and "Hand <title> to a teammate…" for the pane in front when it
// shows something its team can open too, and "Discussions" for the list of the workspace's. commands.ts lists these with the other
// rows of the moment and hands the first two names to `runDiscussionCommand`. Run by name when they do not apply, they do nothing.
import { activeTeamScope, openDiscussion, openDiscussionList } from "../state/itemDiscussions";
import { sharedInfoOf, sharedViews, type SharedView } from "../state/sharedItems";
import { focused, paletteOpen } from "../state/store";

export const DISCUSS = "discuss.item";
export const HAND_OVER = "discuss.handOver";
export const DISCUSSION_NAMES: readonly string[] = [DISCUSS, HAND_OVER];

/** What the pane in front shows, when its team can discuss it. */
export function discussable(itemId: string | undefined): SharedView | null {
  const v = itemId ? sharedViews.value.get(itemId) : undefined;
  return v && sharedInfoOf(v).available ? v : null;
}
const front = () => discussable(focused.value?.id);

type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };
/** Always a command, so a person can give it a key of their own in Settings. */
export const DISCUSSION_COMMANDS: Record<string, () => void> = { openDiscussions: openDiscussionList };
export const DISCUSSION_PALETTE_COMMANDS: Row[] = [{
  name: "openDiscussions", title: "Discussions", sub: "What your team is talking about in this workspace",
  keywords: ["discussions", "comments", "threads", "talk", "team", "unread", "handed", "with me"], icon: "chat", available: () => !!activeTeamScope.value,
}];

export function discussionPaletteCommands(): Row[] {
  const v = front();
  if (!v) return [];
  const words = v.title.toLowerCase().split(/\s+/);
  return [
    { name: DISCUSS, title: `Discuss ${v.title}`, sub: "Open its comments beside it", keywords: ["discuss", "comment", "comments", "talk", "mention", ...words], icon: "chat", available: () => !!front() },
    ...(v.scope.capabilities.canWrite ? [{
      name: HAND_OVER, title: `Hand ${v.title} to a teammate…`, sub: "Pick someone, who gets a notification",
      keywords: ["hand", "hand over", "give", "pass", "assign", "teammate", ...words], icon: "users", available: () => !!front()?.scope.capabilities.canWrite,
    }] : []),
  ];
}

/** Run one of the two names above. True when it did something. */
export function runDiscussionCommand(name: string): boolean {
  const v = front();
  if (!v || !DISCUSSION_NAMES.includes(name) || (name === HAND_OVER && !v.scope.capabilities.canWrite)) return false;
  paletteOpen.value = false;
  openDiscussion(v, name === HAND_OVER ? { hand: true } : {});
  return true;
}
