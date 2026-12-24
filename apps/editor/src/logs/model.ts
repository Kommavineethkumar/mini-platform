// Whether text is a log, and how the log view writes sizes and counts. No imports beyond ./parse.
import { logness, readLine } from "./parse";

/** Do most of the lines at the start of this text begin with a time or a level? A list of JSON records counts when they have both a time and a level or a message. */
export function looksLikeLog(text: string, name: string): boolean {
  const lines = text.slice(0, 40_000).split(/\r?\n/).slice(0, 200);
  if (text.length > 40_000) lines.pop();
  const full = lines.filter((l) => l.trim());
  if (full.length < 3) return false;
  if (/\.(?:jsonl|ndjson)$/i.test(name)) return full.filter((l) => { const s = readLine(l); return !!s && s.time >= 0 && (s.level > 0 || !!s.message); }).length > full.length * 0.7;
  return full.filter((l) => (readLine(l)?.time ?? -1) >= 0).length >= 3 && logness(full) > 0.6;
}
export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const [n, unit] = bytes < 1048576 ? [bytes / 1024, "KB"] : bytes < 1073741824 ? [bytes / 1048576, "MB"] : [bytes / 1073741824, "GB"];
  return `${n < 10 ? n.toFixed(1).replace(/\.0$/, "") : Math.round(n)} ${unit}`;
}
export const count = (n: number): string => n.toLocaleString("en-US");
export const plural = (n: number, one: string, many = `${one}s`): string => `${count(n)} ${n === 1 ? one : many}`;
