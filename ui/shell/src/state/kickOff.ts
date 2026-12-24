// The first day of a project (docs/design/project-starters.md, "Kick off a project"): what it is for, when it should be done, and a first
// meeting with everybody in it. Pure. What was read was written by a teammate, so it is checked, cut, and drawn as text. kickOffStore.ts
// reads and writes it, kickOffTimes.ts finds the times, frame/KickOffDialog.tsx and frame/KickOffCard.tsx show it.
import type { CoreEntry } from "@mini/types/coreRoom";
import { isClosed } from "./wrapUp";

/** The one entry in the project's core room `starters`. Whoever says it again takes its place. */
export const KICK_ID = "kick-off";
export const AIM_MAX = 600;
/** So long is it news on Home, and so long is a project without a word about it a new one. */
export const NEWS_MS = 14 * 86_400_000;
/** With more people than this a time for everybody is hardly found, and an invitation is no small thing. */
export const MEET_MAX = 24;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown): string | null => (typeof v === "string" && DAY.test(v) ? v : null);
/** Words with their lines. `max`: a project may have a longer description already, and that is not cut. */
export const cleanAim = (v: unknown, max = AIM_MAX): string => (typeof v === "string" ? [...v.replace(/\r\n?/g, "\n").replace(/[^\P{C}\n]/gu, "").replace(/\n{3,}/g, "\n\n").trim()].slice(0, max).join("").trim() : "");

// ------------------------------------------------------------------ the project, as the Portal has it

export interface About { aim: string; due: string | null; closed: boolean; madeAt: number }
export function aboutProject(raw: unknown): About | null {
  const p = isObj(raw) && isObj(raw.project) ? raw.project : null;
  return p ? { aim: typeof p.description === "string" ? p.description.replace(/\r\n?/g, "\n").trim() : "", due: day(p.targetDate), closed: isClosed(p.status), madeAt: typeof p.createdAt === "number" ? p.createdAt : 0 } : null;
}
/** Somebody has just made it and nobody has said what it is for. */
export const isBare = (p: About, now: number): boolean => !p.closed && !p.aim && now - p.madeAt < NEWS_MS;

// ------------------------------------------------------------------ what was said

export interface Kick { by: { id: string; name: string }; at: number; aim: string; due: string | null; /** An event in the project's Schedule. */ event: string | null; seq: number }
export const kickValue = (o: { byName: string; aim: string; due: string | null; event: string | null }): Record<string, unknown> => ({ v: 1, byName: line(o.byName, 60), aim: cleanAim(o.aim), due: o.due, event: o.event });
/** Null when there is none, or it says nothing. The Portal records who wrote it. */
export function kickIn(entries: readonly CoreEntry[]): Kick | null {
  const e = entries.find((x) => x.id === KICK_ID), v = e?.value;
  if (!e?.by || !isObj(v) || v.v !== 1) return null;
  const aim = cleanAim(v.aim), due = day(v.due), event = line(v.event, 80) || null;
  return aim || due || event ? { by: { id: e.by, name: line(v.byName, 60) || "A teammate" }, at: e.at, aim, due, event, seq: e.seq } : null;
}
export const isNews = (k: Kick, me: string, now: number): boolean => k.by.id !== me && now - k.at < NEWS_MS;
