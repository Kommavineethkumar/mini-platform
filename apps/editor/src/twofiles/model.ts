// Keep a second file in view (Labs, `labsTwoFiles`): the rules, without a view. What is remembered on this device, what is
// said about the kept file, and the smallest edit that turns the text shown into the newest one.

/** What is kept on this device: the edited side's part of the width, and the file kept beside in each workspace, newest first. */
export interface TwoKept { part: number; files: [workspace: string, path: string][] }
/** Workspaces remembered. The one used longest ago goes first. */
export const KEPT_MAX = 20;

export function readTwo(v: unknown): TwoKept {
  const k = (v ?? {}) as { part?: unknown; files?: unknown };
  const files = Array.isArray(k.files) ? k.files.filter((f): f is [string, string] => Array.isArray(f) && typeof f[0] === "string" && typeof f[1] === "string" && f[1] !== "") : [];
  return { part: typeof k.part === "number" && k.part > 0 && k.part < 1 ? k.part : 0.5, files: files.slice(0, KEPT_MAX) };
}
export const fileIn = (k: TwoKept, ws: string): string | null => k.files.find(([w]) => w === ws)?.[1] ?? null;
/** `path` kept in `ws`, or nothing kept there. A draft has no file to come back to, so it is not remembered. */
export function withFile(k: TwoKept, ws: string, path: string | null): TwoKept {
  const rest = k.files.filter(([w]) => w !== ws);
  return { ...k, files: path && !isDraft(path) ? [[ws, path] as [string, string], ...rest].slice(0, KEPT_MAX) : rest };
}
export const isDraft = (path: string): boolean => path.startsWith("draft:");

/** Why the kept file's text can't be shown, or may not be the newest. */
export type Trouble = "gone" | "folder" | "binary" | "taken" | "large" | "unread";

/** The words for it. `had`: its text was read before, so it still shows under the line. */
export function troubleWords(t: Trouble, name: string, had: boolean, why = ""): { title: string; body: string } {
  switch (t) {
    case "gone": return { title: `${name} is not in the folder anymore`, body: had ? "It was deleted, moved or renamed. This is its text as last read." : "It was deleted, moved or renamed. It shows again here if it comes back." };
    case "folder": return { title: `${name} is a folder now`, body: had ? "This is the text of the file as last read." : "Only a file can be kept beside another." };
    case "binary": return { title: `${name} can't be shown as text`, body: "It is not a text file. It may be a picture, a PDF or an archive." };
    case "large": return { title: `${name} is too large to show here`, body: why };
    case "taken": return { title: "Access to the folder was taken back", body: had ? `${name} may have changed since. This is its text as last read.` : `${name} shows here once access comes back.` };
    default: return { title: `${name} could not be read`, body: [why, had ? "This is its text as last read." : ""].filter(Boolean).join(" ") };
  }
}

/** The one stretch that differs between two texts: `from`..`to` of the old one becomes `insert`. Null when they are the same. */
export function difference(old: string, next: string): { from: number; to: number; insert: string } | null {
  if (old === next) return null;
  const max = Math.min(old.length, next.length);
  let head = 0, tail = 0;
  while (head < max && old.charCodeAt(head) === next.charCodeAt(head)) head++;
  while (tail < max - head && old.charCodeAt(old.length - 1 - tail) === next.charCodeAt(next.length - 1 - tail)) tail++;
  return { from: head, to: old.length - tail, insert: next.slice(head, next.length - tail) };
}
