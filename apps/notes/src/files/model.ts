// A file carried over from Files into a note (Labs, core switch `labs.filedrag`): how the note keeps it, and where it goes. Pure.
// A picture is written as a pasted one is, by the path it has already, so there is no second copy. Any other file is an ordinary
// Markdown link, `[Budget.xlsx](Reports/Budget.xlsx)`: its name and its place in the workspace, readable in any other program.
import type { CarriedFile } from "@mini/sdk/fileDrop";
import { carriedPath } from "@mini/sdk/fileDrop";
import type { Edit } from "../insert/rules";
import { pictureLink, pictureName, picturePath, placePictures } from "../pictures/model";

/** The first name reads as a website: `example.com`, and so do `acme.inc/plan.md` and `README.md`. */
const LIKE_A_SITE = /^(?:[\p{L}\p{N}_-]+\.)+\p{L}{2,}(?:\/|$)/u;
/** A file's address in a note. One that could be read as a web address begins with "./", which says it is a place here. */
const fileAddress = (path: string): string => {
  const at = path.replace(/[\s%()<>[\]#?"`|]/g, (c) => (c === "(" ? "%28" : c === ")" ? "%29" : encodeURIComponent(c)));
  return /^[^/]*:/.test(at) || LIKE_A_SITE.test(at) ? `./${at}` : at;
};
const fileWords = (name: string): string => name.replace(/([\\[\]])/g, "").trim() || "File";
/** The Markdown for a file. */
export const fileLink = ({ path, name }: Pick<CarriedFile, "path" | "name">): string => `[${fileWords(name)}](${fileAddress(path)})`;

/** The workspace path a link's address names when it is written as `fileLink` writes one, else null: so `[Shop](example.com/cart)` is no file. */
export function linkedFile(url: unknown): string | null {
  if (typeof url !== "string") return null;
  let path: string;
  try { path = decodeURIComponent(url).replace(/^\.\//, ""); } catch { return null; }
  return carriedPath(path) && path.split("/").every((p) => !p.startsWith(".")) && url === fileAddress(path) ? path : null;
}

/** A picture's address, in the same way. One name alone ends as a picture does, and no website does. */
const siteOfPicture = (url: string): boolean => url.includes("/") && LIKE_A_SITE.test(url);

/** The edit that puts `files` at `at`: pictures side by side, then the other files, one to a line. `pictures`: notes show pictures (Labs, Pictures in notes). */
export function placeFiles(text: string, at: number, files: readonly CarriedFile[], pictures: boolean): Edit {
  const shown = pictures ? files.filter((f) => f.kind === "picture" && picturePath(f.path)) : [], rest = files.filter((f) => !shown.includes(f));
  const pics = shown.map((f) => pictureLink(pictureName(f.path), siteOfPicture(f.path) ? `./${f.path}` : f.path)), links = rest.map(fileLink);
  const inLine = placePictures(text, at, [...pics, ...links]);
  // In a line of a list, a quote or a table they stay in that line.
  if (!inLine.insert.includes("\n")) return inLine;
  const list = links.length > 1 ? links.map((l) => `- ${l}`) : links, lines = pics.length && list.length ? [...pics, "", ...list] : [...pics, ...list];
  const [only] = rest;
  if (!only || text.slice(0, at).trim()) return placePictures(text, at, lines);
  // A link at the very top would be the note's title, address and all, and a title goes further than the note does. So it goes
  // under the title there is, and a note with none gets the file's name for one.
  const first = /\S[^\n]*/.exec(text);
  return first ? placePictures(text, first.index + first[0].trimEnd().length, lines) : placePictures(text, at, [rest.length > 1 ? "Files" : only.name, "", ...lines]);
}

/** What the toast says once they are in. */
export const addedWords = (files: readonly CarriedFile[]): string =>
  files.length > 1 ? `${files.length} files added to this note` : files[0]?.kind === "picture" ? "Picture added to this note" : "File added to this note";

/** Why the open note cannot take files now, in the words Mini shows, or null when it can. */
export function fileRefusal(s: { trash: boolean; open: boolean; shared: boolean; readOnly: boolean; conflict: boolean; locked: boolean; full: string | null }): string | null {
  if (s.trash) return "This note is in Trash. Restore it, then add the file.";
  if (!s.open) return "Open a note first, then add the file.";
  // The link would tell everyone where the file is on this person's computer, and open nothing on theirs.
  if (s.shared) return "Other people read this note, so your file was not added to it.";
  if (s.readOnly) return "This note is view only, so the file was not added.";
  if (s.conflict) return "This note has two versions. Choose one, then add the file.";
  if (s.locked) return "This note is being deleted, so the file was not added.";
  return s.full;
}

/** Code in the line, which stays as written, or a link or picture. */
const CODE_OR_LINK = /(`+)[^\n]*?\1|(!?)\[([^\]\n]*)\]\(([^)\s]+)\)/g;
/**
 * The text for other people to read (a page for the organisation, a brief, a board): a link to a file is its name alone, since where a
 * file is on this computer is the person's own business. A picture out of the Pictures folder goes on as it did. Lines keep their numbers.
 * Only what `fileLink` and `pictureLink` write is touched, also with other words for its name: never a web link, code, or `[1](note)`.
 */
export function withoutFilePlaces(text: string): string {
  if (!text.includes("](")) return text;
  let fence = "";
  return text.split("\n").map((line) => {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && (!fence || mark.startsWith(fence))) { fence = fence ? "" : mark; return line; }
    return fence ? line : line.replace(CODE_OR_LINK, (all: string, code?: string, picture?: string, label = "", url = "") => {
      if (code) return all;
      if (picture) { const path = siteOfPicture(url) ? null : picturePath(url); return path && !path.startsWith("Pictures/") ? label.trim() || pictureName(path) : all; }
      const path = linkedFile(url);
      // One bare word is a file only when the link says its name.
      return path && (/[/.]/.test(path) || label === fileWords(path)) ? label.trim() || path.slice(path.lastIndexOf("/") + 1) : all;
    });
  }).join("\n");
}
