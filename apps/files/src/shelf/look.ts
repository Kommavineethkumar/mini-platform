// What is new to this person among the shared files (Labs, `labsShelf`), and the words for it. Pure: no SDK, no page.
// These marks are kept on this device (device.ts) and never sent. That somebody opened a file is told apart from them: opened.ts.
import type { Need } from "./asks";
import { looked, plural, type Marks, type SharedFile, TOKEN } from "./shelf";

/** "Mark all as seen" earns its place once opening the files one by one is no longer quick. */
export const MARK_ALL_FROM = 4;

/** A teammate's word for a file: the id of a share, or nothing. Never a path or a name. */
export const shareKeyOf = (key: unknown): string | undefined => typeof key === "string" && TOKEN.test(key) ? key : undefined;

/** Shared or updated by somebody else since this person last opened it. */
export const isNews = (file: SharedFile, marks: Marks, me: string | undefined): boolean => file.by.id !== me && looked(file, marks) < file.version;
/** Somebody else's request, still open, that was not on this person's screen before. */
export const isNewNeed = (need: Need, asked: Readonly<Record<string, number>>): boolean => !need.mine && !need.files.length && asked[need.ask.id] === undefined;

/** "2 new shared files and 1 new request for a file"; empty when there is nothing new. */
export const newsWords = (files: number, requests: number): string =>
  [files ? plural(files, "new shared file") : "", requests ? plural(requests, "new request for a file", "new requests for a file") : ""].filter(Boolean).join(" and ");

/** Take over what was looked at, and drop what is no longer there. `all` is left out while the list may not be complete. */
export function note(kept: Record<string, number>, now: Iterable<readonly [string, number]>, all?: ReadonlySet<string>): void {
  for (const [id, value] of now) kept[id] = value;
  if (all) for (const id of Object.keys(kept)) if (!all.has(id)) delete kept[id];
}

interface Talk { comments: number; unread: number; resolved: boolean }
/** The words on the button that opens the discussion: "Discuss", "Discuss · 3, 1 new", "Discuss · 3, resolved". */
export const discussWords = ({ comments, unread, resolved }: Talk): string =>
  comments ? `Discuss · ${comments.toLocaleString("en-US")}${unread ? `, ${unread.toLocaleString("en-US")} new` : resolved ? ", resolved" : ""}` : "Discuss";
/** The same for a screen reader, with what the numbers count. It starts with the word on screen. */
export const discussLabel = (file: string, { comments, unread, resolved }: Talk): string =>
  `Discuss ${file}${comments ? `, ${plural(comments, "comment")}${unread ? `, ${unread.toLocaleString("en-US")} new` : ""}${resolved ? ", resolved" : ""}` : ""}`;
