// The words of recordings.
import { TIME_MAX, SIZE_MAX, type Why } from "./record";
const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;

/** 0:07, 12:30, 1:02:05. */
export const clock = (seconds: number): string => {
  const s = Math.floor(Math.max(0, seconds)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
};
/** The same for a screen reader and for a sentence: "1 minute 5 seconds". */
export const spoken = (seconds: number): string => {
  const s = Math.floor(Math.max(0, seconds)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return [h ? plural(h, "hour") : "", m ? plural(m, "minute") : "", s % 60 || (!h && !m) ? plural(s % 60, "second") : ""].filter(Boolean).join(" ");
};
export const sizeWords = (chars: number): string => (chars < 1000 ? "under 1 KB" : chars < 1_000_000 ? `${Math.round(chars / 1000)} KB` : `${(chars / 1_000_000).toFixed(1)} MB`);

export const STOPPED: Record<Exclude<Why, "stopped">, string> = {
  ended: "Recording stopped because the session ended.",
  closed: "Recording stopped because its pane closed.",
  time: `Recording stopped at the limit of ${TIME_MAX / 60_000} minutes.`,
  size: `Recording stopped at the limit of ${SIZE_MAX / 1_000_000} MB of output.`,
};
/** What a person should know before a recording leaves this computer. */
export const coveredWords = (n: number): string =>
  `${n === 0 ? "Nothing in it looked like a secret, so nothing is covered." : n === 1 ? "1 value that looks like a secret is covered." : `${n.toLocaleString()} values that look like secrets are covered.`} This check can miss some, so look through the recording before you share it.`;

const pad = (n: number) => String(n).padStart(2, "0");
export function fileName(name: string, at: number): string {
  const d = new Date(at), base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "terminal";
  return `${base}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.cast`;
}
