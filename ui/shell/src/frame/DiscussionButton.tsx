// The count beside a pane's name when what it shows has a discussion: a speech bubble, how many comments, and the accent while
// some are unread. Nothing shows until somebody has written; Discuss in View options starts one.
import { Icon } from "@mini/kit";
import { discussionSheet, openDiscussion, talkScope } from "../state/itemDiscussions";
import { countLabel } from "../state/itemDiscussionsLogic";
import { sharedInfoOf } from "../state/sharedItems";
import { discussable } from "./discussionCommands";
import "./discussionButton.css";

export function DiscussionButton({ itemId }: { itemId: string }) {
  const v = discussable(itemId);
  const info = v && sharedInfoOf(v);
  if (!v || !info?.comments) return null;
  const s = discussionSheet.value;
  const open = s?.mode === "item" && s.item.scope.key === talkScope(v).key && s.item.appId === v.appId && s.item.key === v.key;
  const label = countLabel(info);
  return (
    <button type="button" class="ph-talk" data-unread={info.unread ? "" : undefined} aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => { if (open) discussionSheet.value = null; else openDiscussion(v); }}>
      <Icon name="chat" size={14} /><span>{info.comments > 99 ? "99+" : info.comments}</span>
    </button>
  );
}
