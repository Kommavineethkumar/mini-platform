// What each kind on the disk space map is, in a sentence, and what clearing a kind of cache means. The folders themselves are
// described in core/folderAdvice.ts, as in the Disk card. Pure.
import type { Advice } from "../core/advice";
import { folderAdvice } from "../core/folderAdvice";
import type { Part } from "./model";
import type { IconName } from "@mini/kit";

const KINDS: Record<string, string> = {
  "data/saved": "What you wrote and what your apps saved, all in one place.",
  "data/files": "Files that you or Mini put in the folders Mini made for you.",
  "data/copies": "Copies Mini makes before it changes something large, so it can go back. The oldest go by themselves.",
  "data/voice": "What you downloaded for speaking to Mini and hearing it. Remove one you do not use in Voice.",
  "data/tools": "What Mini downloaded to run some apps and your projects.",
  "data/updates": "A new version of Mini, kept until it is in use.",
  "data/other": "Your settings, your pictures and other small things Mini needs.",
  "browser/profile": "Your sign-ins, your history and what the browser remembers for you.",
  "browser/sites": "What websites keep on this computer, so they work offline or open where you left them.",
  "browser/addons": "What your browser add-ons are made of.",
  "browser/private": "What private windows use while they are open. It goes when you close them.",
  "caches/pages": "Copies of the pages, pictures and videos you opened.",
  "caches/scripts": "The code of pages, prepared so it starts faster.",
  "caches/graphics": "Drawing work kept so pages move smoothly.",
  "caches/downloads": "A download of a browser that stopped or is still going. Mini goes on with it or removes it.",
  "logs/mini": "Notes Mini writes about its own work. They help when something goes wrong.",
  "logs/browser": "Notes the browsers write about their own work.",
  "logs/helpers": "Notes that the helpers of your apps write about their work.",
};

const ICONS: Record<string, IconName> = {
  engines: "globe", caches: "layers", browser: "window", data: "db", apps: "grid", services: "gear", logs: "doc",
  "data/saved": "note", "data/files": "folder", "data/copies": "history", "data/voice": "mic", "data/tools": "term", "data/updates": "update", "data/other": "sliders",
  "browser/profile": "key", "browser/sites": "globe", "browser/addons": "puzzle", "browser/private": "eyeoff",
  "caches/pages": "copy", "caches/scripts": "code", "caches/graphics": "image", "caches/downloads": "download",
};
/** The picture beside a part's name; one this version does not know has its folder's. */
export const iconOf = (p: Part): IconName => ICONS[p.id] ?? ICONS[p.folder] ?? "box";

/** For a folder, what the Disk card says of it. For a kind, its own sentence, with the way its folder has to make it smaller. */
export function aboutPart(part: Part): Advice | null {
  if (part.id === part.folder) {
    const a = folderAdvice(part.id);
    // The Disk card names its own button here; on this page it is Free up space.
    return a && part.id === "caches" ? { ...a, help: part.freeable > 0 ? "Mini builds them again as you browse, so you can clear them." : "Mini builds them again as you browse. None can be cleared while they are in use." } : a;
  }
  if (!Object.hasOwn(KINDS, part.id)) return null;
  return { what: KINDS[part.id], help: part.id === "browser/profile" ? folderAdvice("browser")?.help ?? "" : part.freeable > 0 ? `Mini can clear this. ${CLEARING[part.id.slice(part.folder.length + 1)]?.after ?? ""}`.trim() : "", ...(part.id === "browser/profile" ? { go: folderAdvice("browser")?.go } : {}) };
}

/** On the review step: what it is, and what a person will notice after clearing it. */
export const CLEARING: Record<string, { what: string; after: string }> = {
  pages: { what: KINDS["caches/pages"], after: "Pages then load from the web again, so the first visit is a little slower." },
  scripts: { what: KINDS["caches/scripts"], after: "Mini then prepares it again the next time you open a page." },
  graphics: { what: KINDS["caches/graphics"], after: "It is then made again while you browse." },
};
/** An older Mini tells no kinds apart. */
export const CLEARING_ALL = { what: "Copies Mini keeps so pages open faster.", after: "Mini builds them again as you browse, so the first visits are a little slower." };

/** What clearing never touches. */
export const KEPT = ["Sign-ins, passwords and bookmarks", "History and what websites keep", "Notes, chats, files and settings"];
