// The channel a shared item's discussion lives in (docs/design/collaboration-framework.md, "Discussions"): an open channel in the
// item's workspace or project, found by its title. This is the one place that writes and reads such a title, and the words shown
// instead of it: nobody is ever shown `comments:` or an app's id.
//
//   comments:<app id>:<key>      the item's own key, when the title fits what the Portal keeps
//   comments:<app id>:~<hash>    otherwise: `~` always means "a hash of the key", so a key that itself starts with `~` is hashed too
import { parseSharedKey } from "./sharedItem";

const PREFIX = "comments:";
const CANVAS_PREFIX = "canvas:";
/** The most the Portal keeps of a conversation's title. */
export const DISCUSSION_TITLE_MAX = 200;

const APP_ID = /^[A-Za-z0-9._-]{1,128}$/;

/** A short stable name for a string: 106 bits, the same in every teammate's Mini. It tells items apart; it protects nothing. */
export function shortHash(text: string): string {
  const one = (seed: number): string => {
    let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, "0");
  };
  return one(0) + one(0x9e3779b9);
}

/** The title of an item's channel. The same item always gives the same one. */
export function discussionTitle(appId: string, key: string): string {
  const plain = `${PREFIX}${appId}:${key}`;
  return key.startsWith("~") || plain.length > DISCUSSION_TITLE_MAX ? `${PREFIX}${appId}:~${shortHash(key)}` : plain;
}

/** An item's id in the index of discussions (the shell's `items` room). */
export const discussionEntryId = (appId: string, key: string): string => shortHash(`${appId}\u0000${key}`);

export interface DiscussionRef {
  appId: string;
  /** The item's key, or null when the title holds only its hash. */
  key: string | null;
}

/** The item a channel's title names, or null when the channel is no item's discussion. A teammate may have written the title. */
export function parseDiscussionTitle(title: unknown): DiscussionRef | null {
  if (typeof title !== "string" || title.length > DISCUSSION_TITLE_MAX || !title.startsWith(PREFIX)) return null;
  const rest = title.slice(PREFIX.length);
  const cut = rest.indexOf(":");
  if (cut < 1) return null;
  const appId = rest.slice(0, cut), key = rest.slice(cut + 1);
  if (!APP_ID.test(appId)) return null;
  if (key.startsWith("~")) return /^~[0-9a-z]{1,64}$/.test(key) ? { appId, key: null } : null;
  return parseSharedKey(key) === key ? { appId, key } : null;
}

/** A name for an app that is not here to give its own: the last part of its id, as words. */
export function appWords(appId: string): string {
  const words = appId.slice(appId.lastIndexOf(".") + 1).replace(/[-_]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "an app";
}

type AppNames = (appId: string) => string | undefined;

/**
 * What to call a channel whose title is written for Mini and not for people, or null for any other title. `appName` answers
 * an app's own name where it is known.
 */
export function conversationWords(title: unknown, appName?: AppNames): string | null {
  if (typeof title !== "string") return null;
  if (title.startsWith(CANVAS_PREFIX)) return "Canvas chat";
  if (!title.startsWith(PREFIX)) return null;
  const ref = parseDiscussionTitle(title);
  return ref ? `Discussion in ${appName?.(ref.appId)?.trim() || appWords(ref.appId)}` : "Discussion";
}

/** The same inside a sentence: "Priya mentioned you in a discussion in Canvas". */
export function conversationPhrase(title: unknown, appName?: AppNames): string | null {
  const words = conversationWords(title, appName);
  return words === null ? null : words.startsWith("Discussion") ? `a d${words.slice(1)}` : "the canvas chat";
}
