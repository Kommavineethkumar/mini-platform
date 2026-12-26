// Telling a teammate about something in a team's notes. A room only reaches people who have Notes open, so once a comment that
// names someone (comments/) is saved, its writer's Mini posts one short message with a true mention to an open channel of the
// note's own; the portal puts it in that person's inbox. The channel's title is words a person can read, because the inbox shows
// it as it is: "Asha mentioned you in comments on the note “Launch plan”". It is not the note's own discussion (`mini.shared`,
// titled `comments:…`), which stays as people left it. The message ends in a link that opens the note at that comment.
// Pure; useNotices.ts sends.
import { mentionToken, segments } from "@mini/sdk/conversations";
import { userAddress, type Address, type CollabScope } from "@mini/types";
import { shortHash } from "@mini/types/itemDiscussion";
import { itemLink } from "@mini/types/itemLink";
import { drawn, nameOf, type Author } from "../comments/model";

export const NOTES_APP = "dev.mini.notes";
/** The most of somebody's words a notice carries: a line or two, the rest is one press away. */
export const NOTICE_CHARS = 200;
/** How often one notice can be sent again after the portal refused it. */
export const NOTICE_TRIES = 8;
const TITLE_CHARS = 60, QUOTE_CHARS = 60;

/** One notice, made once: a retry sends the same words to the same channel. */
export interface Notice {
  /** What it is about, the same on every device and after a restart: the message's id is made from it. */
  seed: string;
  people: Author[];
  channel: string;
  body: string;
  /** What is saved while they were not told, where it is not what `missedText` is given. */
  what?: string;
}

/**
 * The message's own id: sending a notice twice (a retry, a second window, a restart) is one message to the portal. The portal
 * keeps an id it refused as used on this device, so a new try after a refusal takes the next one.
 */
export function noticeId(seed: string, tries = 0): string {
  const text = `notes-notice ${tries} ${seed}`;
  const hex = [...`${shortHash(text)}${shortHash(`${text} `)}`].map((c) => (parseInt(c, 36) % 16).toString(16)).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${"89ab"[parseInt(hex.charAt(16), 16) % 4]}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const cut = (s: string, n: number): string => { const all = [...s]; return all.length > n ? `${all.slice(0, n - 1).join("").trimEnd()}…` : s; };
/** The portal reads `@Name`, `@email` and `@{id}` as mentions too. Only a person picked from the list is told. */
const unmention = (s: string): string => s.replace(/@\{/g, "{").replace(/(^|[^\p{L}\p{N}])@+/gu, "$1");
/** Words on one line that name nobody and hide nothing, cut to `most` letters. */
export const plain = (s: string, most: number): string => cut(unmention(drawn(s).replace(/\s+/g, " ")).trim(), most);

/** `comments on the note “Launch plan”`: the channel, and so what the inbox says after "mentioned you in". */
export const channelFor = (what: string, noteTitle: string): string => `${what} “${plain(noteTitle, TITLE_CHARS) || "Untitled"}”`;

/** Where a link leads inside a note: `<note>#<part>`. A note's own id holds no `#`; `partOf` looks at the last one. */
export const partKey = (note: string, part: string): string => `${note}#${part}`;
export function partOf(key: string): { note: string; part: string } | null {
  const at = key.lastIndexOf("#");
  return at > 0 && at < key.length - 1 ? { note: key.slice(0, at), part: key.slice(at + 1) } : null;
}

/** The link as text, to the place in the note, or to the note alone when that has no room; "" when neither can be named. */
export function linkTo(scope: Pick<CollabScope, "workspaceId" | "projectId">, note: string, part: string): string {
  const at = { app: NOTES_APP, workspace: scope.workspaceId, ...(scope.projectId ? { project: scope.projectId } : {}) };
  return itemLink({ ...at, key: partKey(note, part) }) ?? itemLink({ ...at, key: note }) ?? "";
}

/** What was written, short, with `people` as true mentions and nobody else named: never short of a person. */
export function wordsNaming(text: string, people: readonly Author[]): string {
  const all = new Set<Address>(people.flatMap((p) => userAddress(p.id) ?? [])), told = new Set<Address>(), out: string[] = [];
  let left = NOTICE_CHARS;
  for (const s of segments(text)) {
    if (left <= 0) break;
    if ("mention" in s) {
      if (!all.has(s.mention)) continue;
      out.push(mentionToken(s.mention)); told.add(s.mention); left -= 12;
      continue;
    }
    const words = cut(unmention(drawn(s.text).replace(/\s+/g, " ")), left);
    out.push(words); left -= [...words].length;
  }
  return [out.join("").trim(), ...[...all].filter((a) => !told.has(a)).map(mentionToken)].filter(Boolean).join(" ");
}

/** `On “the red balloon”: @Asha is it paid for?` and, on a line of its own, the link. */
export const bodyOf = (about: string, words: string, link: string): string => {
  const on = plain(about, QUOTE_CHARS);
  return `${on ? `On “${on}”: ` : ""}${words}${link ? `\n${link}` : ""}`;
};

/** Who was not told, for the line that says so: `Asha`, `Asha and Ben`, `4 people`. */
export function namesOf(people: readonly Author[]): { who: string; many: boolean } {
  const all = [...new Map(people.map((p) => [p.id, nameOf(p)])).values()];
  return { who: all.length > 2 ? `${all.length} people` : all.join(" and "), many: all.length > 1 };
}
/** `what`: "Your comment", or for several "3 comments". */
export function missedText(notices: readonly Notice[], one: string, several: string): string {
  const { who, many } = namesOf(notices.flatMap((n) => n.people));
  return notices.length > 1 ? `${notices.length} ${several} are saved, but ${who} ${many ? "were" : "was"} not told about them.` : `${notices[0]?.what ?? one} is saved, but ${who} ${many ? "were" : "was"} not told about it.`;
}
