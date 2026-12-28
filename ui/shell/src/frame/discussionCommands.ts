// Shared items in the command bar: "Discuss <title>", "Hand <title> to a teammate…", "Ask for a look at <title>…" and "Copy link to
// <title>" for the pane in front when it shows something its team can open too, and "Discussions" for the list of the workspace's.
// commands.ts lists these with the other rows of the moment and hands the first four names to `runDiscussionCommand`. Run by name when
// they do not apply, they do nothing.
import { activeTeamScope, openDiscussion, openDiscussionList, yoursIn } from "../state/itemDiscussions";
import { inboxTeam } from "../state/inbox";
import { chooseApp } from "../state/inboxApps";
import { isMadeApp } from "../state/inboxAppsLogic";
import { chooseWords } from "../state/inboxAppsWords";
import { follow, followable, followed } from "../state/recordFollows";
import { copyItemLink, linkOf } from "../state/itemLinks";
import { sharedInfoOf, sharedViews, type SharedView } from "../state/sharedItems";
import { appById, focused, paletteOpen } from "../state/store";
import { hasDiscussions, nobodyIn } from "../state/teamSize";

export const DISCUSS = "discuss.item";
export const HAND_OVER = "discuss.handOver";
export const LOOK = "discuss.look";
export const COPY_LINK = "discuss.copyLink";
/** What the made app in front sends to the inbox (state/inboxApps.ts). */
export const APP_SENDS = "discuss.appSends";
/** What is new on the made app's record in front, to the inbox (state/recordFollows.ts). */
export const FOLLOW = "discuss.follow";
export const DISCUSSION_NAMES: readonly string[] = [DISCUSS, HAND_OVER, LOOK, COPY_LINK, APP_SENDS, FOLLOW];

/** What a pane shows, when its team can open it too and there is somebody in the team. */
export function shareable(itemId: string | undefined): SharedView | null {
  const v = itemId ? sharedViews.value.get(itemId) : undefined;
  return v && !nobodyIn(v.scope) ? v : null;
}
/** The same, when its team can discuss it. Comments that are there already can be read by somebody alone too. */
export function discussable(itemId: string | undefined): SharedView | null {
  const v = itemId ? sharedViews.value.get(itemId) : undefined, info = v && sharedInfoOf(v);
  return v && info?.available && (info.comments || !nobodyIn(v.scope)) ? v : null;
}
/** The same, to talk about it here: not while its app has its own place for that and nobody has written here yet. */
export function talkable(itemId: string | undefined): SharedView | null {
  const v = discussable(itemId);
  return v && (v.discussion !== "handOver" || sharedInfoOf(v).comments) ? v : null;
}
/** The same, when it can be given to somebody: they may write there, and somebody else is there. */
export function handable(itemId: string | undefined): SharedView | null {
  const v = discussable(itemId);
  return v?.scope.capabilities.canWrite && !nobodyIn(v.scope) ? v : null;
}
const front = () => discussable(focused.value?.id);
/** The same, when it is a record somebody can hear about: also for one who may only look. */
const toHear = (): SharedView | null => { const v = shareable(focused.value?.id); return v && followable(v) ? v : null; };
/** The app in front, when somebody here made it and there is a team to hear from. */
const madeInFront = () => { const app = focused.value && isMadeApp(focused.value.appId) ? appById.value.get(focused.value.appId) : undefined; return app && inboxTeam.value ? app : null; };
const toHand = () => handable(focused.value?.id);
/** The same, for a link: someone who may only look can pass an item on too. */
const linkable = (): SharedView | null => { const v = shareable(focused.value?.id); return v && linkOf(v) ? v : null; };

type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };
/** Always a command, so a person can give it a key of their own in Settings. */
export const DISCUSSION_COMMANDS: Record<string, () => void> = { openDiscussions: openDiscussionList };
export const DISCUSSION_PALETTE_COMMANDS: Row[] = [{
  name: "openDiscussions", title: "Discussions",
  // What waits in "Yours" is said here, and nowhere louder.
  get sub() {
    const scope = activeTeamScope.value, n = scope ? yoursIn(scope).fresh : 0;
    return n ? `${n} of yours ${n === 1 ? "has" : "have"} new comments` : "What your team is talking about here, and what was decided";
  },
  keywords: ["discussions", "comments", "threads", "talk", "team", "unread", "handed", "with me", "decisions", "decided", "agreed", "yours", "tell me", "new comments"], icon: "chat", available: () => hasDiscussions.value,
}];

export function discussionPaletteCommands(): Row[] {
  const v = front(), l = linkable();
  const words = (v ?? l)?.title.toLowerCase().split(/\s+/) ?? [];
  const link = l ? [{ name: COPY_LINK, title: `Copy link to ${l.title}`, sub: "Send it to a teammate, who opens the same thing", keywords: ["copy", "link", "url", "share", "send", ...words], icon: "link", available: () => !!linkable() }] : [];
  const made = madeInFront(), sends = made ? [{ name: APP_SENDS, title: chooseWords(made.manifest.name), sub: "To your inbox: only what is for you, everything, or nothing", keywords: ["inbox", "notifications", "mute", "quiet", "updates", "everything", "nothing", "bell", "send", "app"], icon: "bell", available: () => !!madeInFront() }] : [];
  const h = toHear(), on = !!h && followed(h);
  const hear = h ? [{
    name: FOLLOW, title: on ? `Stop telling me what is new in ${h.title}` : `Tell me what is new in ${h.title}`, sub: on ? "Its changes no longer come to your inbox" : "What teammates change and say comes to your inbox",
    keywords: ["follow", "unfollow", "watch", "subscribe", "notify", "tell me", "changes", "inbox", "bell", ...h.title.toLowerCase().split(/\s+/)], icon: "bell", available: () => !!toHear(),
  }] : [];
  if (!v) return [...hear, ...link, ...sends];
  return [
    ...(talkable(focused.value?.id) ? [{ name: DISCUSS, title: `Discuss ${v.title}`, sub: "Open its comments beside it", keywords: ["discuss", "comment", "comments", "talk", "mention", ...words], icon: "chat", available: () => !!talkable(focused.value?.id) }] : []),
    ...(toHand() ? [{
      name: HAND_OVER, title: `Hand ${v.title} to a teammate…`, sub: "Pick someone, who gets a notification",
      keywords: ["hand", "hand over", "give", "pass", "assign", "teammate", ...words], icon: "users", available: () => !!toHand(),
    }, {
      name: LOOK, title: `Ask for a look at ${v.title}…`, sub: "See who says it looks good and who has not looked",
      keywords: ["ask", "look", "review", "check", "approve", "approval", "sign off", "sign-off", "feedback", "teammate", ...words], icon: "eye", available: () => !!toHand(),
    }] : []),
    ...hear, ...link, ...sends,
  ];
}

/** Run one of the names above. True when it did something. */
export function runDiscussionCommand(name: string): boolean {
  if (name === COPY_LINK) {
    const l = linkable();
    if (!l) return false;
    paletteOpen.value = false;
    void copyItemLink(l);
    return true;
  }
  if (name === APP_SENDS) {
    const made = madeInFront(), team = inboxTeam.value;
    if (!made || !team) return false;
    paletteOpen.value = false;
    chooseApp({ account: team.account, org: team.org, app: made.id, name: made.manifest.name });
    return true;
  }
  if (name === FOLLOW) {
    const h = toHear();
    if (!h) return false;
    paletteOpen.value = false;
    void follow(h, !followed(h));
    return true;
  }
  const v = front();
  if (!v || !DISCUSSION_NAMES.includes(name) || ((name === HAND_OVER || name === LOOK) && !toHand()) || (name === DISCUSS && !talkable(focused.value?.id))) return false;
  paletteOpen.value = false;
  openDiscussion(v, name === HAND_OVER ? { hand: true } : name === LOOK ? { look: true } : {});
  return true;
}
