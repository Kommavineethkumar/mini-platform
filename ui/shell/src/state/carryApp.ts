// Copy an app to another workspace (Labs, docs/design/builder-carry.md), the pure part of the shell's side: what Builder hands over is
// read again here, and the window's choices and words are worked out. Builder may not know which workspaces the person has, so it only
// hands the app over; the window (frame/CarryApp.tsx) asks where it goes. No signals and no requests here.
import type { Context, ContextsTree } from "@mini/types";
import type { ShellApp } from "../api/client";
import { orderedWorkspaces } from "./workspaceStepModel";

export const TAKE = "builder.app.take.v1";
export const COPIES = "builder.app.copies.v1";

/** The app as Builder hands it over (apps/builder/src/core/carry.ts `parcelOf`). */
export interface CarryParcel {
  project: string; name: string; about: string; picture: string; icon?: Record<string, unknown>; header: Record<string, unknown>; html: string;
  number: number; version: string; keeps: boolean; uses: string[]; fromTeam: boolean; shown: boolean;
}
/** A copy that the other workspace has already, as its Builder answers. */
export interface CopyRow { project: string; name: string; number: number; version: string; changed: boolean }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const ACTION = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+\.v\d+$/;
const SHA = /^[0-9a-f]{64}$/;
/** As Builder keeps at most (core/app/history.ts `MAX_SOURCE_BYTES`). The other workspace's Builder measures and cleans the page again. */
export const MAX_PAGE = 96 * 1024;
const MAX_HEADER = 64 * 1024;
const MAX_PICTURE = 256 * 1024;
const sizeOf = (v: unknown): number => { try { return JSON.stringify(v)?.length ?? Infinity; } catch { return Infinity; } };
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 99_999;

/** The parcel, with nothing in it but what is named here; null when any of it is not what it says. */
export function readParcel(v: Record<string, unknown>): CarryParcel | null {
  if (typeof v.project !== "string" || !/^[A-Za-z0-9][A-Za-z0-9:_-]{0,99}$/.test(v.project)) return null;
  if (typeof v.html !== "string" || !v.html.trim() || v.html.length > MAX_PAGE || !isRecord(v.header) || sizeOf(v.header) > MAX_HEADER) return null;
  if (!isNumber(v.number) || typeof v.version !== "string" || !SHA.test(v.version)) return null;
  return {
    project: v.project, name: text(v.name, 40) || "Untitled app", about: text(v.about, 400),
    // Drawn as an image, where nothing in it can run or load anything.
    picture: typeof v.picture === "string" && v.picture.startsWith("data:image/svg+xml,") && v.picture.length <= MAX_PICTURE ? v.picture : "",
    ...(isRecord(v.icon) && sizeOf(v.icon) <= 500 ? { icon: v.icon } : {}), header: v.header, html: v.html, number: v.number, version: v.version,
    keeps: v.keeps === true, fromTeam: v.fromTeam === true, shown: v.shown === true,
    uses: Array.isArray(v.uses) ? [...new Set(v.uses.filter((id): id is string => typeof id === "string" && id.length <= 120 && ACTION.test(id)))].slice(0, 16) : [],
  };
}

/** A workspace the app can go to: its name, and whose it is ("Personal", or the organisation's name). */
export interface CarryPlace { context: Context; name: string; whose: string; team: boolean }
/** Every workspace of the person but the one in front. */
export function carryPlaces(tree: ContextsTree | null | undefined, here: string | undefined): CarryPlace[] {
  return orderedWorkspaces(tree).filter((w) => w.context.workspace !== here).map(({ context, label }) => {
    const org = context.org ? tree?.accounts.find((a) => a.id === context.account)?.orgs.find((o) => o.id === context.org) : undefined;
    return { context, name: label.trim() || "Workspace", whose: context.org ? org?.name || "Team" : "Personal", team: Boolean(context.org) };
  });
}

/** The answer of `builder.app.copies.v1`, newest first. */
export function readCopies(raw: unknown): CopyRow[] {
  const list = isRecord(raw) && Array.isArray(raw.copies) ? raw.copies : [];
  return list.flatMap((c) => (isRecord(c) && typeof c.project === "string" && c.project && isNumber(c.number) && typeof c.version === "string"
    ? [{ project: c.project, name: text(c.name, 80), number: c.number, version: c.version, changed: c.changed === true }] : []));
}

/** What goes along. */
export const goesWords = (p: Pick<CarryParcel, "number">): string[] => [`The app as it is now, version ${p.number}`, "Its name and icon", "What is written in the app itself"];
/** What stays in this workspace. */
export const staysWords = (p: Pick<CarryParcel, "keeps" | "shown">): string[] =>
  [...(p.keeps ? ["What people put in it"] : []), "Your chat with Builder and earlier versions", ...(p.shown ? ["What the team said about it"] : [])];

export const listed = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

type AppRow = Pick<ShellApp, "id" | "enabled" | "manifest">;
/** The apps that this one reads from and that are off, or not there, in the other workspace. One that is not known here either is left out: nothing changes for it. */
export function missingApps(uses: readonly string[], here: Iterable<AppRow>, there: readonly AppRow[]): { name: string; off: boolean }[] {
  const out = new Map<string, { name: string; off: boolean }>();
  for (const app of here) {
    if (!app.manifest.actions?.some((a) => uses.includes(a.id))) continue;
    const other = there.find((a) => a.id === app.id);
    if (!other?.enabled) out.set(app.id, { name: app.manifest.name, off: Boolean(other) });
  }
  return [...out.values()];
}
export function missingWords(missing: readonly { name: string; off: boolean }[], place: string): string {
  if (missing.length === 0) return "";
  const names = listed(missing.map((m) => m.name));
  if (missing.length === 1) return missing[0]?.off ? `It works with ${names}, which is off in ${place}. That part waits until ${names} is on.` : `It works with ${names}, which is not in ${place}. That part waits until ${names} is there.`;
  return `It works with ${names}, which are off or not in ${place}. Those parts wait until they are on.`;
}

/** What is said before the press, the ones that apply. */
export function carryNotes(p: Pick<CarryParcel, "fromTeam">, place: Pick<CarryPlace, "name" | "team"> | undefined, missing: readonly { name: string; off: boolean }[], updating = false): string[] {
  return [
    ...(place?.team && !updating ? [`Only you see it in ${place.name}, until you show it to the team.`] : []),
    ...(p.fromTeam ? ["It started from a teammate’s app, and what they wrote in it goes along."] : []),
    ...(place && missing.length ? [missingWords(missing, place.name)] : []),
  ];
}

/** What is said about the copy that is there already, and whether it can be brought up to this version. */
export function copyWords(copies: readonly CopyRow[], p: Pick<CarryParcel, "version">, place: string): { said: string; same: boolean; changed: string } {
  const latest = copies[0];
  if (!latest) return { said: "", same: false, changed: "" };
  const same = !latest.changed && latest.version === p.version;
  return {
    same,
    said: same ? `${place} has a copy of this version already.` : copies.length > 1 ? `${place} has ${copies.length} copies. The latest is from version ${latest.number}.` : `${place} has a copy from version ${latest.number}.`,
    changed: latest.changed ? "It was changed there since. Your version goes on top, and Undo there brings the changes back." : "",
  };
}
