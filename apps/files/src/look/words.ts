// Quick look and details (Labs): numbers, dates and facts as words. Pure.
import { formatBytes, relativeTime } from "../core";
import { parentPath } from "../policy";

export interface Fact {
  key: string; label: string; value: string;
  /** A quieter second line. */ sub?: string;
  /** What is copied, when that is not what is shown. */ copy?: string;
}
export interface FactGroup { key: string; title: string; facts: Fact[] }

export const count = (n: number): string => n.toLocaleString("en-US");
export const plural = (n: number, one: string, many = `${one}s`): string => `${count(n)} ${n === 1 ? one : many}`;

/** "1.2 MB", with every byte beside it once that says more. */
export const sizeFact = (bytes: number): Fact => ({ key: "size", label: "Size", value: formatBytes(bytes), ...(bytes >= 1024 ? { sub: plural(bytes, "byte") } : {}), copy: bytes >= 1024 ? `${formatBytes(bytes)} (${plural(bytes, "byte")})` : formatBytes(bytes) });
export const placeWords = (path: string): string => parentPath(path) || "Workspace";

export const known = (at: number | null | undefined): at is number => typeof at === "number" && Number.isFinite(at) && at > 0;
/** "26 Dec 2026, 14:05", in the order used where the person is. */
export const dateWords = (at: number): string => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export function dateFact(key: string, label: string, at: number | null | undefined, now = Date.now()): Fact | undefined {
  if (!known(at)) return undefined;
  const ago = relativeTime(at, now);
  return { key, label, value: dateWords(at), ...(/ago|now|yesterday/.test(ago) ? { sub: ago.replace(/^./, (c) => c.toUpperCase()) } : {}) };
}

const PAPERS: readonly (readonly [string, number, number])[] = [["A3", 297, 420], ["A4", 210, 297], ["A5", 148, 210], ["A6", 105, 148], ["Letter", 215.9, 279.4], ["Legal", 215.9, 355.6], ["Tabloid", 279.4, 431.8]];
/** A page's size, given in points (72 to an inch): "A4, 210 × 297 mm". */
export function paperWords(w: number, h: number): string {
  const mm = (n: number) => (n / 72) * 25.4, a = mm(Math.min(w, h)), b = mm(Math.max(w, h));
  const paper = PAPERS.find(([, x, y]) => Math.abs(a - x) < 2 && Math.abs(b - y) < 2)?.[0];
  const size = `${Math.round(mm(w))} × ${Math.round(mm(h))} mm`;
  return paper ? `${paper}${w > h ? " on its side" : ""}, ${size}` : size;
}

/** "12.2 megapixels", for a picture large enough that it says something. */
export const megapixels = (w: number, h: number): string => { const m = (w * h) / 1e6; return m >= 0.95 ? `${m >= 9.95 ? Math.round(m) : m.toFixed(1)} megapixels` : ""; };

/** All facts as text, a line to each. */
export const factsText = (name: string, groups: readonly FactGroup[]): string => [name, ...groups.flatMap((group) => group.facts.map((fact) => `${fact.label}: ${fact.copy ?? fact.value}`))].join("\n");
