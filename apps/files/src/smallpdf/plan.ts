// Make a PDF smaller (Labs): the wishes a person can have, what the copies are called, and what is said about it all. Pure.
import { nextFreeName } from "../core";
import { whichPages } from "../pdfpages/deck";
import type { Kind } from "./pixels/crunch";
import { MEGABYTE, plural, roughly } from "../sendready/plan";
import type { Weights } from "./pdf/tidy";

export type Way = "screen" | "form" | "same";
export interface Want { way: Way; /** For a form: each copy, or each part of one, stays under this many bytes. */ limit: number; /** Where one file can't get there: the smallest that can be read, or several files. */ split: boolean }
export const wantKey = ({ way, limit, split }: Want): string => (way === "form" ? `form ${limit} ${split}` : way);
export const WAYS: readonly { way: Way; label: string; sub: string }[] = [
  { way: "screen", label: "For reading on a screen", sub: "Text stays sharp. Photos are as large as a screen can show." },
  { way: "form", label: "For a form, under a size", sub: "As good as it can be under the size you choose." },
  { way: "same", label: "Same quality, tidier", sub: "Nothing you can see changes. Only what the file does not need goes." },
];
export const SIZES = ["1", "2", "5", "10"] as const;
export const MOST_PDFS = 20;
export const megabytes = (bytes: number): string => `${(bytes / MEGABYTE).toLocaleString("en-US", { maximumFractionDigits: 2 })} MB`;

/** What one wish comes to for one PDF. */
export type Plan =
  | { kind: "made"; size: number; /** The page that loses the most, counted from 0. */ worst?: number; /** Pages that become black and white. */ ink: number[]; /** Nothing that can be seen changes. */ same: boolean;
      /** One file can't get under the size: this is the smallest that can still be read. */ over?: boolean; /** It takes so many files to get there. */ files?: number; /** They are what is made. */ parts?: boolean }
  | { kind: "small"; /** It is under the size already. */ fits: boolean };

/** Less than this is no reason for a second file. */
export const worthIt = (before: number, after: number): boolean => after < before * 0.97 && before - after > 10_000;

const stem = (name: string) => name.slice(name.lastIndexOf("/") + 1).replace(/\.pdf$/i, "") || "PDF";
/** "Contract (smaller).pdf", or its parts: "Contract (smaller, 1 of 2).pdf". */
export const smallerName = (path: string, part?: { at: number; of: number }): string => `${stem(path)} (smaller${part ? `, ${part.at} of ${part.of}` : ""}).pdf`;
export const freeName = (name: string, taken: readonly string[]): string => nextFreeName(name, taken);

// ---- where the weight is ----

export interface Found { kind: Kind | undefined; /** Pages it is on, counted from 0. */ pages: readonly number[]; bytes: number; /** It covers a page. */ full: boolean; /** Dots to the inch where it is drawn largest. */ dots?: number; left?: string }
export interface Line { icon: string; line: string; more?: string }

/** The largest of what the file is made of, in words. */
export function heavy(weights: Weights, found: readonly Found[], pages: number): Line[] {
  const { all } = weights, lines: (Line & { bytes: number })[] = [], much = (bytes: number, share: number, least: number) => bytes >= all * share && bytes >= least;
  const of = (bytes: number) => { const [a, b] = [roughly(bytes), roughly(all)]; return a === b || bytes >= all * 0.97 ? `nearly all of the ${b}` : a.split(" ")[1] === b.split(" ")[1] ? `${a.split(" ")[0]} of the ${b}` : `${a} of the ${b}`; };
  if (much(weights.pictures, 0.1, 20_000)) {
    const on = new Set(found.flatMap((one) => [...one.pages])), weigh = (is: (one: Found) => boolean) => found.reduce((n, one) => n + (is(one) ? one.bytes : 0), 0), total = Math.max(1, weigh(() => true));
    const scans = weigh((one) => one.full && one.kind !== "photo") > total * 0.8, photos = weigh((one) => one.kind === "photo") > total * 0.6;
    const where = pages === 1 ? "" : on.size === pages ? " on every page" : ` on ${plural(on.size, "page")}`;
    const line = scans ? `${on.size === 1 ? "The scanned page is" : `${on.size} scanned pages are`} ${of(weights.pictures)}` : `${photos ? "Photos" : "Pictures"}${where} are ${of(weights.pictures)}`;
    const print = found.filter((one) => one.left === "print colours"), packed = found.filter((one) => one.left === "already packed" || one.left === "odd"), stays = [...print, ...packed].reduce((n, one) => n + one.bytes, 0);
    const why = stays > total * 0.05 ? `${roughly(stays)} of it stays as it is, ${stays - print.reduce((n, one) => n + one.bytes, 0) < stays / 2 ? "in colours meant for a printer" : "packed in a way Files leaves alone"}.` : undefined;
    const fine = found.reduce((n, one) => n + (one.dots ?? 0) * one.bytes, 0) / total, dots = scans && !why && fine >= 240 ? `They have ${Math.round(fine / 10) * 10} dots to the inch. Print is just as easy to read with 200.` : undefined;
    lines.push({ icon: "image", line, ...(why ?? dots ? { more: why ?? dots } : {}), bytes: weights.pictures });
  }
  if (much(weights.left, 0.05, 40_000)) lines.push(weights.older
    ? { icon: "history", line: `An older version is still in the file, ${roughly(weights.left)}`, more: "What was changed or taken out can still be found there. The copy leaves it behind.", bytes: weights.left }
    : { icon: "trash", line: `${roughly(weights.left)} is left over and used by nothing`, more: "The copy leaves it behind.", bytes: weights.left });
  if (much(weights.fonts, 0.08, 60_000)) lines.push({ icon: "doc", line: `Fonts are ${of(weights.fonts)}`, more: weights.whole ? `${weights.whole === 1 ? "One is" : `${weights.whole} are`} inside in full. They stay, so the text looks the same everywhere.` : "They stay, so the text looks the same everywhere.", bytes: weights.fonts });
  if (much(weights.tucked, 0.03, 20_000)) lines.push({ icon: "box", line: `Files tucked inside are ${of(weights.tucked)}`, more: "They stay in the copy.", bytes: weights.tucked });
  if (much(weights.drawing, 0.2, 60_000)) lines.push({ icon: "list", line: `Text and drawings are ${of(weights.drawing)}`, more: "They stay as they are, only packed better.", bytes: weights.drawing });
  return lines.sort((a, b) => b.bytes - a.bytes).slice(0, 4).map(({ bytes: _, ...line }) => line);
}

/** What a person should know before they send the copy instead. */
export function notes({ signed, archive, plan, pages }: { signed: boolean; archive: boolean; plan: Plan | undefined; pages: number }): string[] {
  if (plan?.kind !== "made") return [];
  const ink = plan.ink.map((page) => page + 1), split = plan.parts;
  return [
    ...(ink.length ? [`${pages === 1 ? "The page becomes" : ink.length === pages ? "All pages become" : `${whichPages(ink).replace(/^p/, "P")} ${ink.length === 1 ? "becomes" : "become"}`} black and white to fit. A stamp or a signature loses its colour.`] : []),
    ...(signed ? ["It is signed digitally. The copy shows the signature but no longer proves it, so keep the original."] : []),
    ...(archive && !plan.same ? ["It is made for an archive (PDF/A). The copy is not."] : []),
    ...(split ? ["Each part has its own pages, links and bookmarks. Files tucked inside stay with the original."] : []),
  ];
}
