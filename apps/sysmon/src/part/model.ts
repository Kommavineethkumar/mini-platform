// One part of Mini on its own (PartPage.tsx): what a link may ask for, its line through the record, what runs for it now and what
// is known about it. A part goes by its name in the record (timeline/parts.ts), so a stopped one is still found there. Pure.
//
// The record keeps only the largest parts of each moment. A part that is missing from one used less than those, which is not the
// same as nothing: such a time is `away`, and it is never drawn as zero and never counted into what is usual.
import type { Episode } from "../alerts/model";
import { kindOf } from "../alerts/words";
import { appName } from "../core/format";
import type { MetricsDisk, MetricsGroup, MetricsGroupKind, MetricsProcess, MetricsSnapshot } from "../core/types";
import { partName, REST } from "../timeline/parts";
import { recorded, runs, say, usualOf, when } from "../timeline/read";
import { type Gap, midOf, type Slot, type UseRecord } from "../timeline/record";

export interface PartAsk { name: string; at?: number; what?: "mem" | "cpu" }

/** A name as the record writes them: letters, digits and a little punctuation, never an address or markup. */
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._+:()#…-]{0,79}$/u;

/** `{ show: "part", part: "Web pages", what?: "mem" | "cpu", at?: 1700000000000 }`; a fresh object each time, or null. */
export function partAskFrom(params: unknown): PartAsk | null {
  const p = params as { show?: unknown; part?: unknown; at?: unknown; what?: unknown } | null | undefined;
  if (!p || typeof p !== "object" || p.show !== "part" || typeof p.part !== "string") return null;
  const name = p.part.trim(), at = typeof p.at === "number" || typeof p.at === "string" ? Number(p.at) : Number.NaN;
  if (!NAME.test(name) || name === REST) return null;
  return { name, ...(p.what === "mem" || p.what === "cpu" ? { what: p.what } : {}), ...(Number.isFinite(at) && at > 0 ? { at } : {}) };
}

// ---------------------------------------------------------------- its line through the record

/** `why`: written over the time instead of "Nothing recorded". */
export type Hole = Gap & { why?: string };
export const AWAY = "Not among the largest";
/** `share`: how much of the recorded time the part was among the largest. `mem` and `cpu` of a slot are the part's own. */
export interface Line { slots: Slot[]; holes: Hole[]; share: number }

export function lineOf(r: Pick<UseRecord, "slots" | "gaps">, name: string): Line {
  const slots: Slot[] = [], holes: Hole[] = [...r.gaps];
  for (const run of runs(r.slots, r.gaps)) {
    let away: number | null = null, before: Slot | null = null;
    for (const s of run) {
      const p = s.parts.find((x) => x.name === name);
      if (p) {
        if (away !== null) { holes.push({ from: away, to: s.from, closed: false, why: AWAY }); away = null; }
        slots.push({ ...s, mem: p.mem, memTop: p.mem, cpu: p.cpu, cpuTop: p.cpu, disk: null, parts: [] });
      } else away ??= before?.to ?? s.from;
      before = s;
    }
    if (away !== null && before) holes.push({ from: away, to: before.to, closed: false, why: AWAY });
  }
  return { slots, holes: holes.sort((a, b) => a.from - b.from), share: recorded(slots) / Math.max(1, recorded(r.slots)) };
}

/** What is usual for it, in a sentence, for the time it was among the largest. */
export function usualPartWords(line: Line, m: "mem" | "cpu"): string {
  const u = usualOf(line.slots, m);
  if (!line.slots.length) return "The record has nothing about it yet.";
  if (!u) return "Mini learns what is usual once it has recorded a few hours of it.";
  const low = say(u.low, m), high = say(u.high, m), of = m === "mem" ? "of memory" : "of one processor core";
  const much = low === high ? `about ${high} ${of}` : `${low} to ${high} ${of}`;
  return line.share >= 0.9 ? `Usually ${much}.` : `Usually ${much}, at the times it is among Mini's largest parts.`;
}

/** The last time it is in the record. */
export function lastWords(line: Line, now: number): string {
  const s = line.slots[line.slots.length - 1];
  return s ? `It was last among Mini's largest parts ${/^\d/.test(when(midOf(s), now)) ? "at " : ""}${when(midOf(s), now)}, with ${say(s.mem, "mem")} of memory.` : "The record has nothing about it.";
}

// ---------------------------------------------------------------- now

export interface Running { kind: MetricsGroupKind; appId: string | null; cpu: number; mem: number; procs: (MetricsProcess & { kind: MetricsGroupKind })[]; count: number }
/** What runs for it right now: more than one group can have the same name (two helpers of one app). */
export function runningOf(snap: Pick<MetricsSnapshot, "groups">, name: string): Running | null {
  const groups = snap.groups.filter((g) => partName(g.id) === name), first = groups[0];
  if (!first) return null;
  const sum = (f: (g: MetricsGroup) => number) => groups.reduce((n, g) => n + f(g), 0);
  return {
    kind: first.kind, appId: first.appId, cpu: sum((g) => g.cpu), mem: sum((g) => g.rssBytes), count: sum((g) => g.processes),
    procs: groups.flatMap((g) => g.procs.map((p) => ({ ...p, kind: g.kind }))).sort((a, b) => b.rssBytes - a.rssBytes),
  };
}

export const kindFor = (run: Running | null, name: string): MetricsGroupKind => run?.kind ?? kindOf(name);
export const isKnown = (line: Line, run: Running | null, past: readonly Episode[]): boolean => run !== null || line.slots.length > 0 || past.length > 0;
export const pastOf = (episodes: readonly Episode[], name: string): Episode[] => episodes.filter((e) => e.part === name && e.what !== "disk").reverse();

/** What one process does, as a person would say it. Its own name stands beside it. */
export function processWords(p: Pick<MetricsProcess, "name" | "role"> & { kind: MetricsGroupKind }): string {
  if (p.kind === "host") return "Mini itself";
  if (p.kind === "webview") return p.role === "network" ? "Loads pages from the internet" : p.role === "gpu" ? "Draws pages on the screen" : p.role === "page" ? "Runs apps and pages you have open" : "Helps to show pages";
  if (p.kind === "terminal") return p.role === "shell" ? "The shell of a terminal" : "What you run in terminals, together";
  if (p.kind === "engine") return p.role === "main" ? "The browser itself" : "A tab, or a helper of the browser";
  if (p.kind === "service") return p.role === "main" ? "The helper itself" : "Started by the helper";
  return "A program Mini started";
}

// ---------------------------------------------------------------- on disk

/** The folder that belongs to parts of this kind. Mini counts it for all of them together, and that is said. */
const FOLDER: Partial<Record<MetricsGroupKind, { id: string; whose: string; free: string }>> = {
  engine: { id: "engines", whose: "all browsers for Mini together", free: "To free disk space, remove a browser you do not use. You can download it again." },
  service: { id: "services", whose: "all helpers of apps together", free: "To free disk space, remove an app you do not use." },
};
export function folderOf(disk: MetricsDisk, kind: MetricsGroupKind): { id: string; bytes: number; whose: string; free: string } | null {
  const f = FOLDER[kind], c = disk.scannedAt ? disk.categories.find((x) => x.id === f?.id) : undefined;
  return f && c && c.bytes > 0 ? { ...f, bytes: c.bytes } : null;
}
/** The parts that run now and keep things in a folder: the way from the space map to their pages. */
export function partsOfFolder(snap: Pick<MetricsSnapshot, "groups"> | null, folder: string): string[] {
  const kind = Object.entries(FOLDER).find(([, f]) => f.id === folder)?.[0];
  return kind ? [...new Set((snap?.groups ?? []).filter((g) => g.kind === kind).map((g) => partName(g.id)))] : [];
}

export const appOf = (run: Running | null): { id: string; name: string } | null => (run?.appId ? { id: run.appId, name: appName(run.appId) } : null);
