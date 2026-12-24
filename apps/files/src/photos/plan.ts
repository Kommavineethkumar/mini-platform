// Go through photos (Labs): what the last press would do, in files and in words. Pure.
import { formatBytes, nextFreeName } from "../core";
import { joinPath, requireLeafName } from "../policy";
import { choiceOf, type Choice, type Choosing } from "./choose";
import { bytesOfPhoto, type FileNow, type Photo } from "./photo";

export type Way = "copy" | "move" | "trash";
export interface Final { way: Way; photos: Photo[]; /** Every file that goes, the ones that belong to a photo right after it. */ files: FileNow[]; to?: string }

export const chosenAs = (state: Choosing, photos: readonly Photo[], choice: Choice): Photo[] => photos.filter((photo) => choiceOf(state, photo) === choice);
export function planFinal(way: Way, state: Choosing, photos: readonly Photo[], to?: string): Final {
  const going = chosenAs(state, photos, way === "trash" ? "leave" : "keep");
  return { way, photos: going, files: going.flatMap(({ path, name, size, mtime, with: along }) => [{ path, name, size, mtime }, ...along]), ...(way === "trash" || to === undefined ? {} : { to }) };
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** What a number of them is called: videos count as photos as long as there is a photo among them. */
export const called = (photos: readonly Pick<Photo, "kind">[]): string => plural(photos.length, photos.length && photos.every((photo) => photo.kind === "video") ? "video" : "photo");
export const weight = (photos: readonly Photo[]): string => formatBytes(photos.reduce((sum, photo) => sum + bytesOfPhoto(photo), 0));

/** The folder offered for the kept ones: inside this one, under a name that is free. */
export const KEPT = "Kept photos";
export const freeFolder = (taken: readonly string[]): string => nextFreeName(KEPT, taken, "dir");
/** The folder a typed name stands for, or why it cannot be one. `there` lists what the open folder holds. */
export function folderFor(folder: string, typed: string, there: readonly { name: string; kind: string }[]): { to: string; exists: boolean } | { problem: string } {
  try {
    const name = requireLeafName(typed), same = there.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
    if (same && same.kind !== "dir") return { problem: "A file here already has this name." };
    return { to: joinPath(folder, same?.name ?? name), exists: !!same };
  } catch (error) { return { problem: error instanceof Error ? error.message : "This name is not allowed." }; }
}

export function buttonWords(final: Pick<Final, "way" | "photos">): string {
  const some = called(final.photos);
  return final.way === "trash" ? `Move ${some} to Trash` : `${final.way === "copy" ? "Copy" : "Move"} ${some}`;
}
/** How a finished job reads, when all of it worked. */
export function doneWords({ way, photos, to = "" }: Final): string {
  const some = called(photos), name = to.slice(to.lastIndexOf("/") + 1);
  return way === "trash" ? `Moved ${some} to Trash.` : `${way === "copy" ? "Copied" : "Moved"} ${some} to “${name}”.`;
}
export const besideWords = (files: number): string => files ? `${plural(files, "file")} that ${files === 1 ? "belongs" : "belong"} to them ${files === 1 ? "goes" : "go"} along (raw versions and short clips).` : "";
export const placeOf = (folder: string): string => folder ? folder.slice(folder.lastIndexOf("/") + 1) : "Workspace";
