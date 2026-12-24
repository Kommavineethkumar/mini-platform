// Copy an app to another workspace (Labs, docs/design/builder-carry.md). Builder keeps an app in one workspace and cannot see the
// person's others, so it hands the shell a parcel, the shell asks where it goes, and the Builder of that workspace takes it here, in
// the worker, whether or not it is open. A parcel is plain data: the page as it is now and what draws its name and icon. Never the
// chat, the other versions, what people put in the app, or what a team said about it. Pure apart from the storage it is given.
import { appColour, faceOf, faceUrl, type IconChoice, reviveIcon } from "./appIcon";
import { usedActions } from "./app/crossApp";
import type { AppHeader } from "./app/format";
import { commit, MAX_SOURCE_BYTES, reviveHeader, snapshotSha, withApp } from "./app/history";
import { deriveCaps } from "./app/permissions";
import { sanitize } from "./app/sanitize";
import { DEFAULT_BLUEPRINT, draftOf } from "./blueprints";
import { type CarriedFrom, readCarried } from "./carried";
import { MAX_NAME } from "./draftCreate";
import { duplicateName } from "./duplicateName";
import { revive } from "./edit";
import { namingOf, withNaming } from "./naming";
import { type KvLike, withRow } from "./persist";
import type { Draft } from "./types";
import { uniqueId } from "./visual";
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
}

/** The app as it is now, or undefined when there is none to copy. */
export async function parcelOf(d: Draft, shown = false): Promise<CarryParcel | undefined> {
  if (!d.app || !d.projectId) return undefined;
  const { html, header, head } = d.app, face = faceOf(d);
  // A colour that comes from the project's id would be another one in the copy, whose id is new.
  const icon: IconChoice = { ...d.icon, ...(!face.drawn && !d.icon?.colour && !appColour(html) ? { colour: face.colour } : {}) };
  return {
    project: d.projectId, name: d.name.trim() || header.name, about: header.description || d.description, picture: faceUrl(face),
    ...(Object.keys(icon).length ? { icon } : {}), header, html, number: head + 1, version: await snapshotSha(html),
    keeps: deriveCaps(html, [], []).caps.includes("storage.kv"), uses: usedActions(html).ids, fromTeam: Boolean(d.fromTeam), shown,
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

export interface TakeInput { from: CarriedFrom; name: string; about?: string; icon?: IconChoice; header: AppHeader; html: string; /** The copy to bring up to this version. Left out: a new app. */ onto?: string }
export interface TakeOutput { project: string; name: string; number: number }
export interface CopyRow { project: string; name: string; /** The version of the app it was copied from. */ number: number; version: string; changed: boolean }

const failed = (code: string, message: string) => Object.assign(new Error(message), { code });
const oneLine = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Only the person, through Mini's own window. An app or an agent could otherwise put a page of its choosing among the person's apps, or read which of them are copies. */
export function personOnly(actor: { kind?: unknown } | null | undefined): void {
  if (actor?.kind !== "user") throw failed("forbidden", "Only you can copy an app to another workspace, from Mini's own menus.");
}

interface Note { workspace: string; app: string; project: string }
const readNotes = (raw: unknown): Note[] => (Array.isArray(raw) ? raw : []).filter((n): n is Note =>
  !!n && typeof n === "object" && typeof n.workspace === "string" && typeof n.app === "string" && typeof n.project === "string");

/** The copies of one app that this workspace has, the newest first. */
export async function copiesOf(kv: KvLike, input: { workspace?: unknown; app?: unknown } | null | undefined): Promise<{ copies: CopyRow[] }> {
  const notes = readNotes(await kv.get(CARRIED_KEY)).filter((n) => n.workspace === input?.workspace && n.app === input?.app).reverse().slice(0, MAX_COPIES);
  if (notes.length === 0) return { copies: [] };
  const rows = new Map(projectRows(await kv.get(PROJECTS_KEY)).map((r) => [r.id, r]));
  const copies: CopyRow[] = [];
  // One at a time: a draft can be most of a megabyte, and the worker has little memory.
  for (const { project } of notes) {
    const row = rows.get(project), raw = row && ((await kv.get(projectKey(project))) as Partial<Draft> | null);
    const from = readCarried(raw?.carried), app = raw?.app;
    if (!row || !from || !app || from.workspace !== input?.workspace || from.app !== input?.app) continue;
    copies.push({ project, name: row.name, number: from.number, version: from.version, changed: app.turns?.[app.head]?.sha !== from.version });
  }
  return { copies };
}

/** Storage that writes several values together or not at all (`storage.kv` `setMany`), so that nothing is half made. */
export interface KvAll extends KvLike { setAll(entries: Record<string, unknown>): Promise<void> }

/** Keep the app as one of this workspace's own, or as the next version of the copy that `onto` names. */
export async function takeApp(kv: KvAll, raw: unknown, now = Date.now()): Promise<TakeOutput> {
  const input = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof TakeInput, unknown>>;
  const from = readCarried(input.from), read = reviveHeader(input.header);
  if (!from || !read || typeof input.html !== "string" || !input.html.trim()) throw failed("invalid_input", "This app could not be read, so nothing was copied.");
  const html = input.html.length > MAX_SOURCE_BYTES ? null : sanitize(input.html).html;
  if (html === null || new TextEncoder().encode(html).length > MAX_SOURCE_BYTES) throw failed("invalid_input", "This app is too big to copy.");
  const about = oneLine(input.about, 400);
  const header: AppHeader = { ...read, name: oneLine(read.name, 80), description: oneLine(read.description, 400), icon: read.icon.slice(0, 40), permissions: deriveCaps(html, [], []).caps };
  const name = oneLine(input.name, MAX_NAME) || header.name.slice(0, MAX_NAME) || "Untitled app", icon = reviveIcon(input.icon);
  const list = await kv.get(PROJECTS_KEY), notes = readNotes(await kv.get(CARRIED_KEY));
  const taken = (but?: string) => projectRows(list).filter((r) => r.id !== but).map((r) => r.name);
  const has = (names: readonly string[]) => names.some((n) => n.trim().toLowerCase() === name.toLowerCase());
  const carried: CarriedFrom = { ...from, version: await snapshotSha(html) };

  let draft: Draft & { projectId: string };
  if (input.onto !== undefined) {
    const onto = typeof input.onto === "string" ? input.onto : "", kept = onto && projectRows(list).some((r) => r.id === onto) ? await kv.get(projectKey(onto)) : null;
    const copy = kept ? revive(kept, DEFAULT_BLUEPRINT) : null;
    if (!copy?.app || copy.carried?.workspace !== from.workspace || copy.carried.app !== from.app) throw failed("not_found", "That copy is not there any more. Close this and start again.");
    // The copy keeps a name of its own while another app there has this one.
    const next = withNaming(copy, { name: has(taken(onto)) ? copy.name : name, ...(icon ? { icon } : {}) });
    const was = namingOf(copy), is = namingOf(next), renamed = JSON.stringify(was) !== JSON.stringify(is);
    const app = await commit(copy.app, {
      html, header, status: "done", at: now, ask: `Bring this copy to version ${from.number} of ${name}.`, say: "Done. Undo goes back to what was here before.",
      ...(renamed ? { naming: { from: was, to: is } } : {}),
    });
    draft = { ...withApp(next, app), projectId: onto, carried };
  } else {
    const projectId = uniqueId();
    const app = await commit(undefined, { html, header, status: "done", at: now, ask: `Start from ${name}, version ${from.number}, in another workspace.`, say: "This is a copy. Change what you like: the app it came from stays as it is." });
    draft = {
      ...withApp({
        ...draftOf(DEFAULT_BLUEPRINT), id: `com.acme.project${projectId.replace(/[^a-z0-9]/gi, "").toLowerCase()}`,
        name: has(taken()) ? duplicateName(name, taken()) : name, ...(about ? { description: about } : {}), ...(icon ? { icon } : {}),
      }, app),
      projectId, carried,
    };
  }
  try {
    await kv.setAll({
      [projectKey(draft.projectId)]: draft,
      [CARRIED_KEY]: [...notes.filter((n) => n.project !== draft.projectId), { workspace: from.workspace, app: from.app, project: draft.projectId }].slice(-MAX_CARRIED),
      [PROJECTS_KEY]: withRow(list, draft, now),
    });
  } catch (e) {
    throw failed("internal", `The copy could not be saved, so nothing was added there. ${e instanceof Error ? e.message : "Try again in a moment."}`);
  }
  return { project: draft.projectId, name: draft.name, number: (draft.app?.head ?? 0) + 1 };
}
