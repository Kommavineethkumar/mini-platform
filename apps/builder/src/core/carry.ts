// Move or copy an app to another workspace (docs/design/builder-carry.md; the steps that only a move has are in carryMove.ts). Builder
// keeps an app in one workspace and cannot see the person's others, so it hands the shell a parcel, the shell asks where it goes, and
// the Builder of that workspace takes it here, in the worker, whether or not it is open. A parcel is plain data: the page as it is now
// and what draws its name and icon. Never the chat, the other versions, what people put in the app, or what a team said about it. Pure
// apart from the storage it is given.
import { appColour, faceOf, faceUrl, type IconChoice, reviveIcon } from "./appIcon";
import { usedActions, usedChanges } from "./app/crossApp";
import type { AppHeader } from "./app/format";
import { commit, MAX_SOURCE_BYTES, reviveHeader, snapshotSha, versionNow, withApp } from "./app/history";
import { packDraft } from "./app/pack";
import { deriveCaps } from "./app/permissions";
import { sanitize } from "./app/sanitize";
import { isTeamKey } from "./app/team";
import { reviveTour, type Tour } from "./app/tour";
import type { Context } from "@mini/types";
import { DEFAULT_BLUEPRINT, draftOf } from "./blueprints";
import { type CarriedFrom, readCarried, readTooks, sameApp, type Took, type TookAt } from "./carried";
import { MAX_NAME } from "./draftCreate";
import { duplicateName } from "./duplicateName";
import { revive } from "./edit";
import { lookOf, namingOf, withNaming } from "./naming";
import type { HeldRows } from "./keptRows";
import { AWAY_KEY, type KvLike, ROWS_KEY, withRow } from "./persist";
import { sentEntry, withSent } from "./published";
import { mayTakeRecords, recordsFor, type TakenRecords } from "./takeRecords";
import { together } from "./teamMerge";
import type { AppDraft, Draft } from "./types";
import { uniqueId } from "./visual";
import { asNew, type Away, awayNow, markOf } from "./away";
import { isGiven } from "./published";
import { projectKey, projectRows, PROJECTS_KEY } from "../widgets";

/** What Builder hands the shell (ui/shell/src/state/carryApp.ts reads it again). */
export interface CarryParcel {
  /** Builder's own id of the app here. */
  project: string;
  name: string;
  about: string;
  /** The icon as an image address, for the shell to draw. */
  picture: string;
  /** What the icon is made of, where it is not all in the page and its header. */
  icon?: IconChoice;
  /** The tour its maker wrote for new people. */
  tour?: Tour;
  header: AppHeader;
  html: string;
  number: number;
  version: string;
  /** The app keeps what people put in it. */
  keeps: boolean;
  /** The actions of other apps that it reads from. */
  uses: string[];
  /** It started from a teammate's app. */
  fromTeam: boolean;
  /** The team sees it now, so there may be comments that stay. Known only while Builder is open. */
  shown: boolean;
  /** The app in another workspace that this one was copied from. The shell looks for it when the person picks that workspace. */
  origin?: Pick<CarriedFrom, "workspace" | "app">;
  /** What this app has taken in from other workspaces, and since when it knows that (`tookOf`). */
  took: TookAt[];
  since: number;
  /** Builder is making a change to it now, so no other version can be put in it yet. */
  busy?: boolean;
  /** A version of it went to other people, or waits with their admin: it can't be moved away from here. */
  given?: boolean;
  /** This person's own Mini has a version of it. */
  inMini?: boolean;
}

/** What the app as it is now has taken in from other workspaces: Undo takes that back, so only what is in its present history counts.
 *  Of a very long history the oldest turns but the first are gone (core/app/history.ts `prune`), and with them maybe what was taken in
 *  then: nothing before `since` counts, on either side, so that an older version is never mistaken for the last one in common. */
export function tookOf(d: Pick<Draft, "app" | "carried">): { took: TookAt[]; since: number } {
  const all = d.app?.turns ?? [], line = all.slice(0, (d.app?.head ?? -1) + 1), [first, second] = line, from = d.carried;
  const since = first && second?.parent && second.parent !== first.sha ? second.at : 0;
  const took = line.flatMap((t): TookAt[] => (t.took ? [{ ...t.took, time: t.at }] : []));
  // A copy made before its turns said so.
  if (from && !all.some((t) => sameApp(t.took, from))) {
    const at = [...line].reverse().find((t) => t.sha === from.version);
    if (at) took.push({ ...from, page: from.version, time: at.at });
  }
  return { took: took.filter((t) => t.time >= since), since };
}

/** The app as it is now, or undefined when there is none to copy. */
export async function parcelOf(d: Draft, shown = false, busy = false): Promise<CarryParcel | undefined> {
  if (!d.app || !d.projectId) return undefined;
  const { html, header } = d.app, face = faceOf(d);
  // A colour that comes from the project's id would be another one in the copy, whose id is new.
  const icon: IconChoice = { ...d.icon, ...(!face.drawn && !d.icon?.colour && !appColour(html) ? { colour: face.colour } : {}) };
  return {
    project: d.projectId, name: d.name.trim() || header.name, about: header.description || d.description, picture: faceUrl(face),
    ...(Object.keys(icon).length ? { icon } : {}), ...(d.tour ? { tour: d.tour } : {}), header, html, number: versionNow(d.app), version: await snapshotSha(html),
    keeps: deriveCaps(html, [], []).caps.includes("storage.kv"), uses: [...usedActions(html).ids, ...usedChanges(html).ids], fromTeam: Boolean(d.fromTeam), shown,
    ...(d.carried ? { origin: { workspace: d.carried.workspace, app: d.carried.app } } : {}), ...tookOf(d), ...(busy ? { busy } : {}),
    ...(d.sent?.some(isGiven) ? { given: true } : {}), ...(d.sent?.length ? { inMini: true } : {}),
  };
}

/** One of the apps here, for Mini's own window that copies a whole project (docs/design/projects.md): the parcel, read without Builder being open. */
export async function parcelHere(kv: KvLike, input: { app?: unknown } | null | undefined): Promise<CarryParcel> {
  const id = typeof input?.app === "string" ? input.app : "", known = id !== "" && projectRows(await kv.get(PROJECTS_KEY)).some((r) => r.id === id);
  const kept = known ? await kv.get(projectKey(id)) : null, parcel = kept ? await parcelOf({ ...revive(kept, DEFAULT_BLUEPRINT), projectId: id }) : undefined;
  if (!parcel) throw failed("not_found", "There is no app to copy yet.");
  return parcel;
}

// ---- in the other workspace ----------------------------------------------------------------------------------------

export const TAKE = "builder.app.take.v1";
export const COPIES = "builder.app.copies.v1";
/** Which projects here are copies, so that finding one does not read every app. The copy itself says what it came from. */
export const CARRIED_KEY = "builder:carried:v1";
const MAX_CARRIED = 500;
const MAX_COPIES = 20;

/** What the other app has taken in, as its parcel says; only what came from this workspace. */
interface Known { took?: TookAt[]; since?: number }
export interface TakeInput extends Known {
  from: CarriedFrom; name: string; about?: string; icon?: IconChoice; tour?: Tour; header: AppHeader; html: string;
  /** The app here that gets this as its next version. Left out: a new app. */
  onto?: string;
  /** The app here that the other one says it was copied from: with a copy, the only ones that `onto` may name. */
  origin?: string;
  /** The version (its sha) that `onto` had when the person was asked. */
  at?: string;
  /** Put this together with what was changed here, instead of on top of it. */
  both?: boolean;
  /** Not a copy: the very app, for whoever looks after it now (docs/design/builder-share.md, "Who looks after an app"). It keeps its id,
   *  its version and what its shared records are kept under, so what is sent next is an update for everybody who has it. */
  same?: { id: string; version: string; teamKey?: string };
  /** The press that asks. Asked again with the same one, because the answer was lost, the copy it made is found and no second one is made. */
  token?: string;
  /** The records that go along, for a new app only (takeRecords.ts), and the workspace they are of. */
  records?: { of: Context; tables: { table: string; rows: unknown[] }[] };
}
/** `mark`, for a press with a `token`: the app as it was put here (`markOf`), so that Undo can tell whether anything was done with it since. */
export interface TakeOutput { project: string; name: string; number: number; mark?: string; records?: TakenRecords }
export interface CopyRow {
  project: string; name: string;
  /** The version of the other app that it has, and the sha of that page here. */
  number: number; version: string;
  /** It was changed here since the two were last the same, or that is not known any more. */
  changed: boolean;
  /** The other app was. */
  news: boolean;
  /** The version it is at now, and its sha. */
  now: number; at: string;
  /** Not a copy: the app that the other one was copied from. */
  source?: true;
  /** It was moved away from here. Bringing it to a version brings it back, with its chat and versions. */
  away?: true;
  /** This person's own Mini has a version of it. */
  inMini?: true;
  /** The first row, when both were changed: whether both sets of changes fit in one page. */
  both?: boolean;
  /** The first row, when only this one was changed: the app as it is here, for the other workspace to take. */
  newer?: CarryParcel;
}
export interface CopiesInput extends Known { workspace: string; app: string; origin?: string; version?: string; header?: AppHeader; html?: string }

export const failed = (code: string, message: string) => Object.assign(new Error(message), { code });
const oneLine = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Only the person, through Mini's own window. An app or an agent could otherwise put a page of its choosing among the person's apps, or read which of them are copies. */
export function personOnly(actor: { kind?: unknown } | null | undefined): void {
  if (actor?.kind !== "user") throw failed("forbidden", "Only you can take an app to another workspace, from Mini's own menus.");
}

export interface Note { workspace: string; app: string; project: string; token?: string }
export const readNotes = (raw: unknown): Note[] => (Array.isArray(raw) ? raw : []).filter((n): n is Note =>
  !!n && typeof n === "object" && typeof n.workspace === "string" && typeof n.app === "string" && typeof n.project === "string");

/** The version that an app here and one of another workspace had in common last: the last time that either took in the other's, unless
 *  Undo took that back. `page` is its sha as this app has it. Undefined when neither side knows. */
interface Shared { changed: boolean; news: boolean; page: string; time: number }
function sharedOf(here: Draft & { app: AppDraft }, project: string, peer: { workspace?: unknown; app?: unknown }, version: unknown, known: { took?: unknown; since?: unknown }): Shared | undefined {
  const mine = tookOf(here), now = here.app.turns[here.app.head]?.sha, since = Math.max(mine.since, typeof known.since === "number" ? known.since : 0);
  const all: Shared[] = [
    ...mine.took.filter((t) => sameApp(t, peer)).map((t) => ({ changed: now !== t.page, news: version !== t.version, page: t.page, time: t.time })),
    ...readTooks(known.took).filter((t) => t.app === project).map((t) => ({ changed: now !== t.version, news: version !== t.page, page: t.version, time: t.time })),
  ].filter((x) => x.time >= since);
  return all.length ? all.reduce((a, b) => (b.time >= a.time ? b : a)) : undefined;
}
/** The page with what was changed on both sides, or undefined when there is none. */
function bothOf(app: AppDraft, shared: Shared | undefined, theirs: { header: AppHeader; html: string }): { header: AppHeader; html: string } | undefined {
  const put = shared && together(app, shared.page, theirs);
  return typeof put === "object" ? put.page : undefined;
}
/** A page from the other workspace, cleaned, with what it may use read from the page itself; undefined when it is too big. */
function cleanPage(read: AppHeader, raw: string): { header: AppHeader; html: string } | undefined {
  const html = raw.length > MAX_SOURCE_BYTES ? null : sanitize(raw).html;
  if (html === null || new TextEncoder().encode(html).length > MAX_SOURCE_BYTES) return undefined;
  return { html, header: { ...read, name: oneLine(read.name, 80), description: oneLine(read.description, 400), icon: read.icon.slice(0, 40), permissions: deriveCaps(html, [], []).caps } };
}

/** What this workspace has of an app from another one: the app it was copied from, then its copies, the newest first. */
export async function copiesOf(kv: KvLike, input: Partial<Record<keyof CopiesInput, unknown>> | null | undefined): Promise<{ copies: CopyRow[] }> {
  const notes = readNotes(await kv.get(CARRIED_KEY)).filter((n) => sameApp(n, input)).reverse().slice(0, MAX_COPIES).map((n) => n.project);
  const origin = typeof input?.origin === "string" ? input.origin : "", ids = [...new Set([...(origin ? [origin] : []), ...notes])];
  if (ids.length === 0) return { copies: [] };
  const rows = new Map(projectRows(await kv.get(PROJECTS_KEY)).map((r) => [r.id, r]));
  // The app it was copied from, when it was moved away: only that one, so that a move back finds its chat and versions again.
  const gone = origin && !rows.has(origin) ? (await awayNow(kv)).find((a) => a.app === origin && !a.back) : undefined;
  if (gone) rows.set(origin, gone.row);
  const copies: CopyRow[] = [];
  // One at a time: a draft can be most of a megabyte, and the worker has little memory.
  for (const project of ids) {
    const row = rows.get(project), kept = row && (await kv.get(projectKey(project))), draft = kept ? revive(kept, DEFAULT_BLUEPRINT) : undefined;
    const app = draft?.app, at = app?.turns[app.head]?.sha, source = project === origin;
    if (!row || !draft || !app || !at || !(source || sameApp(draft.carried, input))) continue;
    const here = { ...draft, app, projectId: project }, shared = sharedOf(here, project, input ?? {}, input?.version, input ?? {}), same = at === input?.version;
    const changed = same ? false : shared ? shared.changed : source || at !== draft.carried?.version, news = !same && (shared?.news ?? true);
    const last = tookOf(draft).took.filter((t) => sameApp(t, input)).pop() ?? draft.carried;
    copies.push({
      project, name: row.name, number: last?.number ?? versionNow(app), version: draft.carried?.version ?? at, changed, news, now: versionNow(app), at, ...(source ? { source } : {}), ...(source && gone ? { away: true as const } : {}), ...(draft.sent?.length ? { inMini: true as const } : {}),
      // Worked out for the one that the window asks about.
      ...(!copies.length && changed && news ? { both: fits(app, shared, input) } : {}),
      ...(!copies.length && changed && !news && shared ? { newer: await parcelOf(here) } : {}),
    });
  }
  return { copies };
}
function fits(app: AppDraft, shared: Shared | undefined, input: { header?: unknown; html?: unknown } | null | undefined): boolean {
  const read = reviveHeader(input?.header), page = read && typeof input?.html === "string" ? cleanPage(read, input.html) : undefined;
  return Boolean(page && bothOf(app, shared, page));
}

/** The app with this id here, when there is one. One at a time, as in `copiesOf`. */
async function madeHere(kv: KvLike, list: unknown, id: string): Promise<(Draft & { app: AppDraft; projectId: string }) | undefined> {
  for (const { id: project } of projectRows(list)) {
    const kept = await kv.get(projectKey(project));
    if (!kept || typeof kept !== "object" || (kept as { id?: unknown }).id !== id) continue;
    const draft = revive(kept, DEFAULT_BLUEPRINT);
    if (draft.app) return { ...draft, app: draft.app, projectId: project };
  }
  return undefined;
}
interface Same { id: string; version: string; teamKey?: string }
function readSame(raw: unknown): Same | undefined {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof Same, unknown>>;
  if (typeof s.id !== "string" || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(s.id) || s.id.length > 100 || typeof s.version !== "string" || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(s.version)) return undefined;
  return { id: s.id, version: s.version, ...(isTeamKey(s.teamKey) ? { teamKey: s.teamKey } : {}) };
}
const partsOf = (v: string) => v.split(".", 3).map((n) => Number.parseInt(n, 10) || 0);
const olderThan = (a: string, b: string) => { const x = partsOf(a), y = partsOf(b), i = x.findIndex((n, at) => n !== y[at]); return i >= 0 && x[i] < y[i]; };

/** The very app in this Builder, at the version people have. Undefined when the one here is that far already, or further: it is opened as it is. */
async function carriedOn(here: (Draft & { app: AppDraft; projectId: string }) | undefined, same: Same, page: { header: AppHeader; html: string }, look: { name: string; about: string; icon?: IconChoice; tour?: Tour }, now: number): Promise<(Draft & { projectId: string }) | undefined> {
  if (here && !olderThan(here.version, same.version)) return undefined;
  const { header, html } = page, icon = { ...(look.icon ? { icon: look.icon } : {}), ...(look.tour ? { tour: look.tour } : {}) };
  const app = await commit(here?.app, {
    html, header, status: "done", at: now, ask: `Go on with ${look.name}, version ${same.version}.`,
    say: `This is the app that people have. Change what you like, then share it: everyone who has ${look.name} gets that as an update, and their records stay.`,
  });
  const base: Draft = here ?? { ...draftOf(DEFAULT_BLUEPRINT), id: same.id };
  const draft = { ...withApp({ ...base, name: look.name, version: same.version, ...(look.about ? { description: look.about } : {}), ...icon, ...(same.teamKey ? { teamKey: same.teamKey } : {}) }, app), projectId: here?.projectId ?? uniqueId() };
  // What people have is this version, so the next one that is sent gets the number after it.
  const turn = draft.app?.turns[draft.app.head]?.id;
  return turn ? { ...draft, sent: withSent(here?.sent, { ...await sentEntry(draft, turn, undefined, now), out: ["shared"] }) } : draft;
}

/** Storage that writes several values together or not at all (`storage.kv` `setMany`), so that nothing is half made. */
export interface KvAll extends KvLike { setAll(entries: Record<string, unknown>): Promise<void>; delete?(key: string): Promise<unknown> }

/** Keep the app as one of this workspace's own, or as the next version of the app that `onto` names. `here`: the workspace this is. */
export async function takeApp(kv: KvAll, raw: unknown, now = Date.now(), here?: Context): Promise<TakeOutput> {
  const input = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof TakeInput, unknown>>;
  const from = readCarried(input.from), read = reviveHeader(input.header);
  if (!from || !read || typeof input.html !== "string" || !input.html.trim()) throw failed("invalid_input", "This app could not be read, so nothing was copied.");
  const page = cleanPage(read, input.html);
  if (!page) throw failed("invalid_input", "This app is too big to copy.");
  const { html, header } = page, about = oneLine(input.about, 400);
  const along = input.records === undefined ? undefined : takeRecords(html, input, here);
  const name = oneLine(input.name, MAX_NAME) || header.name.slice(0, MAX_NAME) || "Untitled app", icon = reviveIcon(input.icon), tour = reviveTour(input.tour);
  const list = await kv.get(PROJECTS_KEY), notes = readNotes(await kv.get(CARRIED_KEY)), token = typeof input.token === "string" && input.token ? input.token.slice(0, 60) : undefined;
  const before = token && notes.find((n) => n.token === token && projectRows(list).some((r) => r.id === n.project));
  if (before) {
    const d = revive(await kv.get(projectKey(before.project)), DEFAULT_BLUEPRINT);
    return { project: before.project, name: d.name, number: (d.app?.head ?? 0) + 1, mark: await markOf(d) };
  }
  const taken = (but?: string) => projectRows(list).filter((r) => r.id !== but).map((r) => r.name);
  const has = (names: readonly string[]) => names.some((n) => n.trim().toLowerCase() === name.toLowerCase());
  const sha = await snapshotSha(html), carried: CarriedFrom = { ...from, version: sha }, took = { from: { ...from, page: sha } satisfies Took, page: html };

  let draft: Draft & { projectId: string }, away: Away[] | undefined;
  if (input.same !== undefined) {
    const same = readSame(input.same);
    if (!same) throw failed("invalid_input", "This app could not be read, so nothing was opened.");
    const here = await madeHere(kv, list, same.id), on = await carriedOn(here, same, page, { name, about, icon, tour }, now);
    if (!on) return { project: here?.projectId ?? "", name: here?.name ?? name, number: (here?.app.head ?? 0) + 1 };
    draft = on;
  } else if (input.onto !== undefined) {
    const onto = typeof input.onto === "string" ? input.onto : "", listed = projectRows(list).some((r) => r.id === onto), all = listed ? [] : await awayNow(kv), gone = all.find((a) => a.app === onto && !a.back);
    const kept = onto && (listed || gone) ? await kv.get(projectKey(onto)) : null, found = kept ? revive(kept, DEFAULT_BLUEPRINT) : null;
    // It comes back from where it was put. What was published went along with the move, and comes back only with another one.
    const copy = found && gone?.was ? asNew(found, uniqueId()) : found;
    if (gone) away = all.flatMap((a) => (a !== gone ? [a] : token ? [{ ...a, back: token }] : []));
    // Only a copy of that very app, or the app it was copied from.
    const isCopy = sameApp(copy?.carried, from);
    if (!copy?.app || !(isCopy || onto === input.origin)) throw failed("not_found", `That ${onto === input.origin ? "app" : "copy"} is not there any more. Close this and start again.`);
    const here = { ...copy, app: copy.app }, changedNow = () => failed("conflict", `${copy.name} was changed just now, so nothing was added. Close this and start again.`);
    if (input.at !== undefined && input.at !== here.app.turns[here.app.head]?.sha) throw changedNow();
    const shared = input.both === true ? sharedOf(here, onto, from, from.version, input) : undefined, both = input.both === true ? bothOf(here.app, shared, page) : undefined;
    if (input.both === true && !both) throw changedNow();
    // A name or an icon that was given here since stays when both are put together. An app keeps a name of its own while another one
    // here has this one, and "Tally copy" does not rename the Tally that it came from.
    const own = both && here.app.turns.slice(0, here.app.head + 1).some((t) => t.naming && t.at > (shared?.time ?? 0));
    const keeps = own || has(taken(onto)) || name.replace(/ copy(?: \d+)?$/, "") === copy.name;
    const asked = own ? copy : withNaming(copy, { name: keeps ? copy.name : name, ...(icon ? { icon } : {}) }), renamed = lookOf(asked) !== lookOf(copy), next = renamed ? asked : copy;
    const merged = both && sanitize(both.html).html;
    const app = await commit(copy.app, {
      ...(both && merged !== undefined ? { html: merged, header: { ...both.header, ...(own ? {} : { name: header.name }), permissions: deriveCaps(merged, [], []).caps } } : { html, header }), status: "done", at: now, took,
      ask: both ? `Put together what was changed here and version ${from.number} of ${name} from another workspace.` : `Bring this ${isCopy ? "copy" : "app"} to version ${from.number} of ${name}${isCopy ? "" : " from another workspace"}.`,
      say: both ? "This version has both: what was changed here and what came from there. Try it before you use it. Undo goes back to what was here before." : "Done. Undo goes back to what was here before.",
      ...(renamed ? { naming: { from: namingOf(copy), to: namingOf(next) } } : {}),
    });
    draft = { ...withApp(next, app), projectId: onto, ...(isCopy ? { carried } : {}) };
  } else {
    const projectId = uniqueId();
    const app = await commit(undefined, { html, header, status: "done", at: now, took, ask: `Start from ${name}, version ${from.number}, in another workspace.`, say: "This is a copy. Change what you like: the app it came from stays as it is." });
    draft = {
      ...withApp({
        ...draftOf(DEFAULT_BLUEPRINT), id: `com.acme.project${projectId.replace(/[^a-z0-9]/gi, "").toLowerCase()}`,
        name: has(taken()) ? duplicateName(name, taken()) : name, ...(about ? { description: about } : {}), ...(icon ? { icon } : {}), ...(tour ? { tour } : {}),
      }, app),
      projectId, carried,
    };
  }
  const rows = `${ROWS_KEY}${draft.projectId}`, parts = along?.held?.parts ?? [];
  try {
    // The records first, and what names them together with the app: a copy that broke off is no copy with half of its records.
    for (const [n, part] of parts.entries()) await kv.set(`${rows}:${n}`, part);
    await kv.setAll({
      ...(along?.held ? { [rows]: along.held.kept } : {}),
      [projectKey(draft.projectId)]: packDraft(draft),
      ...(draft.carried === carried ? { [CARRIED_KEY]: [...notes.filter((n) => n.project !== draft.projectId), { workspace: from.workspace, app: from.app, project: draft.projectId, ...(token && input.onto === undefined ? { token } : {}) }].slice(-MAX_CARRIED) } : {}),
      ...(away ? { [AWAY_KEY]: away } : {}),
      [PROJECTS_KEY]: withRow(list, draft, now),
    });
  } catch (e) {
    for (const n of parts.keys()) await (kv.delete ? kv.delete(`${rows}:${n}`) : kv.set(`${rows}:${n}`, null)).catch(() => {});
    throw failed("internal", `The copy could not be saved, so nothing was added there. ${e instanceof Error ? e.message : "Try again in a moment."}`);
  }
  return { project: draft.projectId, name: draft.name, number: (draft.app?.head ?? 0) + 1, ...(token ? { mark: await markOf(revive(packDraft(draft), DEFAULT_BLUEPRINT)) } : {}), ...(along ? { records: along.taken } : {}) };
}

/** The records as they wait beside the copy. Only a new app gets some: one that people use has its own. */
function takeRecords(html: string, input: Partial<Record<keyof TakeInput, unknown>>, here: Context | undefined): { held: HeldRows | null; taken: TakenRecords } {
  const { of, tables } = (input.records && typeof input.records === "object" ? input.records : {}) as { of?: unknown; tables?: unknown };
  if (input.same !== undefined || input.onto !== undefined || !Array.isArray(tables)) throw failed("invalid_input", "Records go along only with a new copy, so nothing was copied.");
  const may = mayTakeRecords(of, here);
  if (!may.ok) throw failed("forbidden", "These records stay in the organisation they are from, so nothing was copied.");
  const got = recordsFor(html, tables, `copy-${uniqueId().replace(/[^\w-]/g, "")}`, may.near);
  if (!got) throw failed("too_large", "These records are too much to take along, so nothing was copied. Copy the app without them, and bring them in there from a spreadsheet.");
  return got;
}
