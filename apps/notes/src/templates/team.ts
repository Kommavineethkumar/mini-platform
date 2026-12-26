// Templates a team shares (labs, with "Your own templates"): what is shared, and what an entry from a teammate must look like to
// be read. Pure; the room itself is useTeamTemplates.ts's.
//
//   <id>   one template: its name, its text, who shared it and when
//
// They are in a room of their own beside the team's notes, `note-templates`, in the notes' own workspace or project and with its
// permissions. The room "notes" holds notes and nothing else, so an older Notes knows nothing of them. A note started from one is
// an ordinary note with no tie to it: renaming or removing a template changes no note.
import { drawn, nameOf } from "../comments/model";
import { MAX_NAME, type Template } from "./model";

export const TEAM_ROOM = "note-templates";
export const MOST_SHARED = 50;
/** As large as an entry of a room can be. */
export const MOST_BYTES = 64 * 1024;

export interface Sharer { id: string; name: string }
export interface SharedValue { v: 1; name: string; text: string; by: Sharer; at: number }
export interface TeamTemplate extends SharedValue { id: string }

const ID = /^[a-z0-9]{8,24}$/;
export const newSharedId = (): string => crypto.randomUUID().replace(/-/g, "").slice(0, 16);
/** A name as it is kept: one line, with nothing in it that hides or turns the words around it. */
export const cleanName = (name: string): string => drawn(name).replace(/\s+/g, " ").trim().slice(0, MAX_NAME).trim();

const isRec = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** Why this cannot be read as the entry `id`, or null. The room's own check, for what goes out as for what comes in. */
export function problemWith(id: string, value: unknown): string | null {
  if (!ID.test(id)) return "not a template's name";
  if (!isRec(value) || value.v !== 1) return "not a template";
  if (typeof value.name !== "string" || !value.name || cleanName(value.name) !== value.name) return `a name is 1 to ${MAX_NAME} characters on one line`;
  if (typeof value.text !== "string" || !value.text.trim() || value.text.length > MOST_BYTES) return "no text, or too much of it";
  const { by, at } = value;
  if (!isRec(by) || typeof by.id !== "string" || !by.id || by.id.length > 256 || typeof by.name !== "string" || by.name.length > 400) return "not who shared it";
  return typeof at === "number" && Number.isFinite(at) && at > 0 && at < 8.64e15 ? null : "not when it was shared";
}

/** What the team shares, by name, so that everyone finds one in the same place. */
export const teamList = (entries: readonly { id: string; value: unknown }[]): TeamTemplate[] =>
  entries.flatMap((e) => (problemWith(e.id, e.value) === null ? [{ ...(e.value as SharedValue), id: e.id }] : [])).sort((a, b) => a.name.localeCompare(b.name) || a.at - b.at || (a.id < b.id ? -1 : 1));

export const fits = (value: SharedValue): boolean => new TextEncoder().encode(JSON.stringify(value)).length <= MOST_BYTES - 512;
export const hasSame = (list: readonly TeamTemplate[], t: Pick<Template, "name" | "text">): boolean => list.some((x) => x.text === t.text && x.name.toLowerCase() === cleanName(t.name).toLowerCase());
export const sharer = (t: TeamTemplate, me: string): string => (t.by.id === me ? "you" : nameOf(t.by));

export const OFFLINE = "You are offline. Share, rename or remove a team template when you are back.";
export const TOO_LONG = "This template is too long to share. Take some of it out first.";
export const FULL = `Your team has ${MOST_SHARED} templates, which is the most there can be. Remove one first.`;
export const HAS_IT = "Your team has this template already.";
