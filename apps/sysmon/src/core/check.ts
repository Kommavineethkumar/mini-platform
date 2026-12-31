// "Is Mini taking too much of this computer?" as an answer a recipe can test (`sysmon.check.v1`). Pure: one `host.metrics`
// snapshot in, plain words out.
//
// `host.metrics` measures Mini and nothing else, so the answer is about Mini. Free disk space, free memory and the battery are
// not in it: a limit given for one of those is answered with "not checked", never with "low" and never with "fine".
import type { MetricsSnapshot } from "./types";
import { bytes } from "./format";

export type CheckInput = {
  diskGb?: number; memoryPercent?: number; cachesGb?: number;
  diskFreeGb?: number; memoryFreePercent?: number; batteryPercent?: number;
};
export type Checked = "disk" | "memory" | "caches";
export type Unchecked = Checked | "diskFree" | "memoryFree" | "battery";
export interface CheckResult {
  /** Nothing that was measured is over its limit. False when nothing could be measured. */
  ok: boolean;
  over: { what: Checked; text: string }[];
  count: number;
  /** What was asked for and could not be measured. */
  notChecked: Unchecked[];
  text: string;
}

export const LIMITS = { diskGb: 10, memoryPercent: 50, cachesGb: 2 } as const;
const GB = 1024 ** 3;
const NAMES: Record<Unchecked, string> = {
  disk: "Mini's disk use", memory: "Mini's memory use", caches: "the caches", diskFree: "free disk space", memoryFree: "free memory", battery: "the battery",
};

const invalid = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });
function limit(input: CheckInput, key: keyof CheckInput, usual: number, max: number): number {
  const v = input[key];
  if (v === undefined || v === null) return usual;
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || v > max) throw invalid(`${key} must be a number above 0, at most ${max}.`);
  return v;
}
const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
/** A figure that reads the same as its limit is said to be just over it: "10 GB, over your limit of 10 GB" would look like a mistake. */
const beyond = (said: string, most: string) => (said === most ? "just over" : "over");
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function checkMini(s: Pick<MetricsSnapshot, "totals" | "host" | "disk">, input: CheckInput = {}): CheckResult {
  const diskGb = limit(input, "diskGb", LIMITS.diskGb, 100_000), memoryPercent = limit(input, "memoryPercent", LIMITS.memoryPercent, 100), cachesGb = limit(input, "cachesGb", LIMITS.cachesGb, 100_000);
  const over: CheckResult["over"] = [], fine: string[] = [], notChecked: Unchecked[] = [];

  // The folders are walked in the background: before the first walk ends there is no figure, and 0 bytes would be a lie.
  if (s.disk.scannedAt === null) notChecked.push("disk", "caches");
  else {
    const used = s.disk.totalBytes, caches = s.disk.categories.find((c) => c.id === "caches")?.clearableBytes ?? 0;
    if (used > diskGb * GB) over.push({ what: "disk", text: `Mini uses ${bytes(used)} of disk space, ${beyond(bytes(used), bytes(diskGb * GB))} your limit of ${diskGb} GB.` });
    else fine.push(`${bytes(used)} of disk space`);
    if (caches > cachesGb * GB) over.push({ what: "caches", text: `Caches take ${bytes(caches)}, ${beyond(bytes(caches), bytes(cachesGb * GB))} your limit of ${cachesGb} GB. Mini can make them again: clear them in System Monitor.` });
  }
  const total = s.host.totalMemoryBytes;
  if (!(total > 0)) notChecked.push("memory");
  else {
    const percent = (s.totals.rssBytes / total) * 100;
    const said = `${bytes(s.totals.rssBytes)} of memory (${Math.round(percent)}% of this computer's)`;
    if (percent > memoryPercent) over.push({ what: "memory", text: `Mini uses ${said}, ${beyond(`${Math.round(percent)}`, `${memoryPercent}`)} your limit of ${memoryPercent}%.` });
    else fine.push(said);
  }
  if (input.diskFreeGb != null) notChecked.push("diskFree");
  if (input.memoryFreePercent != null) notChecked.push("memoryFree");
  if (input.batteryPercent != null) notChecked.push("battery");

  const missed = notChecked.map((n) => NAMES[n]);
  const text = [
    ...over.map((o) => o.text),
    ...(over.length ? [] : fine.length ? [`Mini uses ${list(fine)}. That is within your limits.`] : []),
    ...(missed.length ? [`${capital(list(missed))} could not be checked here.`] : []),
  ].join("\n");
  return { ok: over.length === 0 && s.disk.scannedAt !== null && total > 0, over, count: over.length, notChecked, text };
}
