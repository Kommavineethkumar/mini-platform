// What is read from a team's room was written by someone else: their words, cleaned for a screen, and whose entry it says it is.
import type { CollabRoom } from "@mini/sdk";

export const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
/** At most `most` characters, never half of one. */
const cut = (text: string, most: number): string => (text.length <= most ? text : text.slice(0, /[\uD800-\uDBFF]/.test(text.charAt(most - 1)) ? most - 1 : most).trimEnd());
/** Someone's words on one line, with nothing in them that a screen cannot show. */
export const line = (v: unknown, most: number): string => (typeof v === "string" ? cut(v.replace(/[\p{Cc}\u2028\u2029\s]+/gu, " ").trim(), most) : "");
/** Someone's words, with their own line breaks. */
export const words = (v: unknown, most: number): string =>
  typeof v === "string" ? cut(v.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n]+/gu, " ").replace(/\n{3,}/g, "\n\n").trim(), most) : "";

/** Whose entry an id says it is: every id ends with the account that wrote it. */
export const ownerOf = (id: string): string => id.slice(id.lastIndexOf("~") + 1);
/** A new id's own part. */
export const newId = (): string => [...globalThis.crypto.getRandomValues(new Uint8Array(9))].map((b) => b.toString(36).padStart(2, "0")).join("");

/** A team app's key as part of a room's name. */
export const slugOf = (key: string): string => (key.split("~")[1] ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "app";
/** Takes everything out of a room. */
export async function clearRoom(room: Pick<CollabRoom<never, never>, "batch"> & { entries(): readonly { id: string }[] }): Promise<void> {
  const all = room.entries();
  if (all.length) await room.batch(all.map((e) => ({ op: "del" as const, id: e.id })));
}

/** A part of an app that someone means: what it is called, and where it is in the page. */
export interface TeamPart { label: string; path: string; /** All its words, for whoever selected it here; the team gets none of this. */ words?: string }
export function readPart(raw: unknown): TeamPart | undefined {
  if (!isRecord(raw) || typeof raw.path !== "string" || !raw.path || raw.path.length > 600) return undefined;
  const label = line(raw.label, 80);
  return label ? { label, path: raw.path } : undefined;
}
