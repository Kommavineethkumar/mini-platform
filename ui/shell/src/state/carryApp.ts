// Move or copy an app to another workspace (docs/design/builder-carry.md), the pure part of the shell's side: what Builder hands over is
// read again here, and the window's choices and words are worked out. Builder may not know which workspaces the person has, so it only
// hands the app over; the window (frame/CarryApp.tsx) asks where it goes. No signals and no requests here.
import type { Context, ContextsTree } from "@mini/types";
import type { ShellApp } from "../api/client";
import { orderedWorkspaces } from "./workspaceStepModel";

export const TAKE = "builder.app.take.v1";
export const COPIES = "builder.app.copies.v1";
export const MOVE = "builder.app.move.v1";

/** The app as Builder hands it over (apps/builder/src/core/carry.ts `parcelOf`). */
export interface CarryParcel {
  project: string; name: string; about: string; picture: string; icon?: Record<string, unknown>; tour?: Record<string, unknown>; header: Record<string, unknown>; html: string;
  number: number; version: string; keeps: boolean; uses: string[]; fromTeam: boolean; shown: boolean;
  /** The app in another workspace that this one was copied from. */
  origin?: { workspace: string; app: string };
  /** What it has taken in from other workspaces. Each of them is told only what came from itself (`knownTo`). */
  took?: Took[]; since?: number;
  /** Builder is making a change to it now. */
  busy?: boolean;
  /** Other people have a version of it from here, or their admin was asked. */
  given?: boolean;
  /** This person's own Mini has a version of it. */
  inMini?: boolean;
}
interface Took { workspace: string; app: string; number: number; version: string; page: string; time: number }
/** What the other workspace has of this app already, as its Builder answers: a copy, or (`source`) the app that this one was copied from.
 *  `changed`: it was changed there since the two were last the same; `news`: this one was, here. `now` and `at` are the version it has now.
 *  `both`: the two sets of changes fit in one page. `newer`: the app as it is there, when only that one was changed. `away`: it was moved
 *  from there, and bringing it to a version brings it back. `inMini`: the person's own Mini has a version of that one. */
export interface CopyRow { project: string; name: string; number: number; version: string; changed: boolean; news?: boolean; now?: number; at?: string; source?: boolean; both?: boolean; newer?: CarryParcel; away?: boolean; inMini?: boolean }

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

const PROJECT = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,99}$/;
const isWorkspace = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200 && !/\s/.test(v);
const isApp = (v: unknown): v is string => typeof v === "string" && PROJECT.test(v);
const isSha = (v: unknown): v is string => typeof v === "string" && SHA.test(v);
function readTook(raw: unknown): Took[] {
  return (Array.isArray(raw) ? raw.slice(-100) : []).flatMap((t) => (isRecord(t) && isWorkspace(t.workspace) && isApp(t.app) && isNumber(t.number) && isSha(t.version) && isSha(t.page) && typeof t.time === "number" && Number.isFinite(t.time)
    ? [{ workspace: t.workspace, app: t.app, number: t.number, version: t.version, page: t.page, time: t.time }] : []));
}

/** The parcel, with nothing in it but what is named here; null when any of it is not what it says. */
export function readParcel(v: Record<string, unknown>): CarryParcel | null {
  if (!isApp(v.project)) return null;
  if (typeof v.html !== "string" || !v.html.trim() || v.html.length > MAX_PAGE || !isRecord(v.header) || sizeOf(v.header) > MAX_HEADER) return null;
  if (!isNumber(v.number) || !isSha(v.version)) return null;
  const origin = isRecord(v.origin) ? v.origin : {}, took = readTook(v.took);
  return {
    project: v.project, name: text(v.name, 40) || "Untitled app", about: text(v.about, 400),
    // Drawn as an image, where nothing in it can run or load anything.
    picture: typeof v.picture === "string" && v.picture.startsWith("data:image/svg+xml,") && v.picture.length <= MAX_PICTURE ? v.picture : "",
    ...(isRecord(v.icon) && sizeOf(v.icon) <= 500 ? { icon: v.icon } : {}), ...(isRecord(v.tour) && sizeOf(v.tour) <= 8000 ? { tour: v.tour } : {}), header: v.header, html: v.html, number: v.number, version: v.version,
    keeps: v.keeps === true, fromTeam: v.fromTeam === true, shown: v.shown === true,
    uses: Array.isArray(v.uses) ? [...new Set(v.uses.filter((id): id is string => typeof id === "string" && id.length <= 120 && ACTION.test(id)))].slice(0, 16) : [],
    ...(isWorkspace(origin.workspace) && isApp(origin.app) ? { origin: { workspace: origin.workspace, app: origin.app } } : {}),
    ...(took.length ? { took } : {}), ...(typeof v.since === "number" && Number.isFinite(v.since) && v.since > 0 ? { since: v.since } : {}), ...(v.busy === true ? { busy: true } : {}),
    ...(v.given === true ? { given: true } : {}), ...(v.inMini === true ? { inMini: true } : {}),
  };
}

/** What the Builder of `workspace` is told of what the two apps had in common: only what came from there. */
export function knownTo(p: Pick<CarryParcel, "took" | "since">, workspace: string): { took: Took[]; since?: number } {
  return { took: (p.took ?? []).filter((t) => t.workspace === workspace), ...(p.since ? { since: p.since } : {}) };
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

/** The answer of `builder.app.copies.v1`: the app it was copied from, then the copies, newest first. */
export function readCopies(raw: unknown): CopyRow[] {
  const list = isRecord(raw) && Array.isArray(raw.copies) ? raw.copies : [];
  return list.flatMap((c): CopyRow[] => {
    if (!isRecord(c) || typeof c.project !== "string" || !c.project || !isNumber(c.number) || typeof c.version !== "string") return [];
    const newer = isRecord(c.newer) ? readParcel(c.newer) : null;
    return [{
      project: c.project, name: text(c.name, 80), number: c.number, version: c.version, changed: c.changed === true, ...(typeof c.news === "boolean" ? { news: c.news } : {}),
      ...(isNumber(c.now) ? { now: c.now } : {}), ...(isSha(c.at) ? { at: c.at } : {}), ...(c.source === true ? { source: true } : {}), ...(c.both === true ? { both: true } : {}), ...(c.away === true ? { away: true } : {}), ...(c.inMini === true ? { inMini: true } : {}), ...(newer && newer.project === c.project ? { newer } : {}),
    }];
  });
}

/** What goes along. */
export const goesWords = (p: Pick<CarryParcel, "number">): string[] => [`The app as it is now, version ${p.number}`, "Its name and icon", "What is written in the app itself"];
/** What comes here, when this app is brought to the version there. */
export const comesWords = (p: Pick<CarryParcel, "number">, place: string): string[] => [`The app as it is in ${place}, version ${p.number}`, "Its name and icon", "What is written in the app itself"];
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

/** What the press does: put both sets of changes in one version there, bring the app there to this version, bring this one to the version there, or make one more copy. */
export type How = "both" | "bring" | "fetch" | "another";
export interface Choice { how: How; label: string; press: string; sub?: string }

/** What is said about the app that is there already, and what can be done with it: the first choice is the one Mini would make. Nothing where there is none. */
export function copyChoices(rows: readonly CopyRow[], p: Pick<CarryParcel, "version" | "number">, place: string): { said: string; choices: Choice[] } {
  const row = rows[0];
  if (!row) return { said: "", choices: [] };
  const { source, changed } = row, news = row.news ?? row.version !== p.version;
  const again: Choice = { how: "another", label: "Make another copy", press: "Make another copy" };
  if (!changed && !news && !row.away) return { said: source ? `${place} has this version already, in the app this was copied from.` : `${place} has a copy of this version already.`, choices: [again] };
  if (row.away) return {
    said: `${place} still keeps the app this was moved from, with your chat and earlier versions.`,
    choices: [{ how: "bring", label: "Bring that one back, at this version", press: "Bring it back there" }, { ...again, press: `Copy to ${place}` }],
  };
  const copies = rows.filter((r) => !r.source).length;
  const bring: Choice = {
    how: "bring", label: source ? "Bring that app to this version" : `Bring that copy to version ${p.number}`, press: source ? "Bring it to this version" : `Bring it to version ${p.number}`,
    ...(changed ? { sub: "It was changed there since. Your version goes on top, and Undo there brings the changes back." } : {}),
  };
  const copy: Choice = { ...again, press: `Copy to ${place}` };
  if (row.newer) return {
    said: `${source ? `The app this was copied from was changed in ${place}` : `The copy in ${place} was changed`}, and nothing is new here.`,
    choices: [{ how: "fetch", label: `Bring this app to version ${row.newer.number} of ${place}’s`, press: `Bring this app to version ${row.newer.number}`, sub: "Undo here goes back to what you have now." }, bring, copy],
  };
  return {
    said: source ? `${place} has the app this was copied from.` : copies > 1 ? `${place} has ${copies} copies. The latest is from version ${row.number}.` : `${place} has a copy from version ${row.number}.`,
    choices: [
      ...(changed && row.both ? [{ how: "both" as const, label: "Put both together", press: "Put both together", sub: "One new version there, with what was changed there and here. Try it there before you use it: Mini can’t check that both changes work well together." }] : []),
      bring, copy,
    ],
  };
}

/** The app there that has this very version, so that a move adds nothing to it and only puts this one away. */
export const sameThere = (rows: readonly CopyRow[], p: Pick<CarryParcel, "version">): CopyRow | undefined => {
  const row = rows[0];
  return row && !row.away && !row.changed && !(row.news ?? row.version !== p.version) ? row : undefined;
};
/**
 * Why this app can only be copied to `place`, or nothing when it can move. What other people have from here stays where they get it, and
 * what an organisation holds stays with it. `onto`: the app there that would take this one's place.
 */
export function copyOnly(p: Pick<CarryParcel, "given" | "shown" | "inMini">, from: { name: string; org?: string }, place: { name: string; mayMove: boolean }, onto?: Pick<CopyRow, "inMini">): string {
  if (p.shown) return `${from.name} sees this app here, so it can only be copied. Stop showing it to the team first to move it.`;
  if (p.given) return "Other people have this app from here, so it can only be copied. They go on getting your changes from here.";
  if (!place.mayMove) return `Moving would take it out of ${from.org ?? from.name}, so it can only be copied to ${place.name}.`;
  return p.inMini && onto?.inMini ? "You have both of these apps in your Mini, so this one can’t take the other’s place. Make another copy to move it." : "";
}
/** What a move does beside the copy. */
export const moveWords = (p: Pick<CarryParcel, "inMini">, same: boolean, place: string): string[] => [
  `${same ? `${place} has this version already, so moving adds nothing there. ` : ""}Moving puts the app away here. You can bring it back later from Start in Builder.`,
  ...(p.inMini ? ["The version in your Mini stays, with what is in it. Your next one is published from there."] : []),
];
