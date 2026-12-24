// Pictures ready to send (Labs): which files count, what the copies are called, and what it all comes to in words. Pure.
import { formatBytes, nextFreeName } from "../core";
import { parentPath } from "../policy";
import type { Made, OutKind, Want, Way } from "./make";

/** GIFs and drawings made of text (SVG) are not photos and stay out. */
const PICTURE = /\.(jpe?g|jfif|png|webp|hei[cf]|avif|bmp)$/i;
export const canBeReady = (item: { path: string; kind: string }): boolean => item.kind === "file" && PICTURE.test(item.path);

export const READY_FOLDER = "Ready to send";
/** The most pictures at one go. */
export const MOST_PICTURES = 200;

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const ENDINGS: Record<OutKind, { ending: string; also: RegExp }> = { jpeg: { ending: "jpg", also: /\.(jpe?g|jfif)$/i }, png: { ending: "png", also: /\.png$/i }, webp: { ending: "webp", also: /\.webp$/i } };
/** The copy's name: the picture's own, with the ending of what it became. Alone beside the original it says what it is. */
export function copyName(path: string, kind: OutKind, alone: boolean): string {
  const name = leaf(path), { ending, also } = ENDINGS[kind], own = also.exec(name)?.[0], stem = name.replace(own ? also : PICTURE, "") || "Picture";
  return `${stem}${alone ? " ready to send" : ""}${own ?? `.${ending}`}`;
}

/** Where the copies go: beside the pictures, or in the folder that holds all of theirs. */
export function besideAll(paths: readonly string[]): string {
  const [first = [], ...rest] = paths.map((path) => parentPath(path).split("/").filter(Boolean));
  let same = first.length;
  for (const other of rest) { let i = 0; while (i < same && first[i] === other[i]) i++; same = i; }
  return first.slice(0, same).join("/");
}
export const freeName = (name: string, taken: readonly string[], kind = "file"): string => nextFreeName(name, taken, kind);

/** Two wishes that make the same copy have the same key. */
export const wantKey = (want: Want): string => JSON.stringify([want.way, want.way === "form" ? want.limit : 0, want.keepDate, want.way === "private" ? "" : want.kind, want.way === "private" ? 0 : want.longest ?? 0]);

export const MEGABYTE = 1_000_000;
/** The limit somebody typed, as a number of bytes: between 50 KB and 100 MB. */
export const limitOf = (megabytes: number | null): number | undefined => megabytes !== null && megabytes >= 0.05 && megabytes <= 100 ? Math.round(megabytes * MEGABYTE) : undefined;

export type Outcome = { made: Pick<Made, "kind" | "w" | "h" | "how" | "note"> & { size: number } } | { problem: string };
export interface Counted { copies: number; before: number; after: number; same: number; left: number; waiting: number }
/** What is known so far: `waiting` pictures have no copy worked out yet and are in neither number. */
export function countUp(all: readonly { size: number; outcome?: Outcome }[]): Counted {
  const sum: Counted = { copies: 0, before: 0, after: 0, same: 0, left: 0, waiting: 0 };
  for (const { size, outcome } of all) {
    if (!outcome) { sum.waiting++; continue; }
    if ("problem" in outcome) { sum.left++; continue; }
    sum.copies++; sum.before += size; sum.after += outcome.made.size;
    if (outcome.made.how === "same") sum.same++;
  }
  return sum;
}

/** "24 MB": whole numbers from ten on, so the two sizes read at a glance. */
export const roughly = (bytes: number): string => {
  const words = formatBytes(bytes), [, number = "", unit = ""] = /^([\d.,]+)\s*(.+)$/.exec(words) ?? [];
  return Number(number) >= 10 ? `${Math.round(Number(number))} ${unit}` : words;
};
export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** What became of one picture, in a few words. Nothing when the sizes say it all. `was` is its longest side before. */
export function becameWords({ how, w, h, note }: Extract<Outcome, { made: unknown }>["made"], way: Way, was = 0): string {
  if (how === "same") return "Small and private already, copied as it is";
  if (how === "private") return way === "private" ? "Not one dot changed" : "Small enough, so not one dot changed";
  return note ?? (way !== "form" ? "" : Math.max(w, h) < was ? "Made smaller to fit" : "Still full size");
}

export const WAYS: readonly { way: Way; label: string; sub: string }[] = [
  { way: "message", label: "For a message", sub: "Quick to send, and sharp on a phone or a screen." },
  { way: "form", label: "For a form, under a size", sub: "The best picture that fits under the size you choose." },
  { way: "private", label: "Full size, private", sub: "Nothing about the picture changes. Only what it says about you is taken out." },
];
