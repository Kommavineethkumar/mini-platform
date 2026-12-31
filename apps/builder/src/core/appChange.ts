// `builder.apps.list.v1` and `builder.app.change.v1`: what Mini's Agent can do about an app that is made already. It finds the app
// and leaves the change it was asked for with it, as `builder.draft.create.v1` leaves the words for a new one: when the person opens
// the app in Builder the words are in the box, and Builder makes the change once they send them. Nothing is built, installed, shared
// or published from here (DECISIONS D31), and the version people use stays as it is. Runs headless in the worker, so it imports only
// the storage names. Pure apart from the storage it is given.
import { changeKey, type KvLike } from "./persist";
import type { Draft, SentVersion } from "./types";
import { madeRows, projectKey, projectRows, PROJECTS_KEY, type ProjectRow } from "../widgets";

export const APPS_LIST = "builder.apps.list.v1";
export const APP_CHANGE = "builder.app.change.v1";
/** The most a waiting change may hold: a few asks in a row, still something a person reads before they send it. */
export const MAX_CHANGE = 4000;
export const MAX_LISTED = 20;

const invalid = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });
const oneLine = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const asWritten = (v: unknown) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/\n{3,}/g, "\n\n").trim() : "");

type Kept = Partial<Pick<Draft, "id" | "name" | "description" | "app" | "sent">>;
const keptOf = (raw: unknown): Kept => (raw && typeof raw === "object" ? (raw as Kept) : {});
const waitingOf = (raw: unknown): string => (raw && typeof raw === "object" ? asWritten((raw as { text?: unknown }).text) : "");

export interface AppRow {
  draftId: string;
  name: string;
  about?: string;
  /** The version on screen in Builder, 1 for the first. 0: nothing is made yet. */
  version: number;
  /** A version of it is in this Mini, shared or saved as a file. */
  published: boolean;
  /** Builder has changes that people who use it do not have yet. */
  unpublishedChanges: boolean;
  /** A change that waits for the person to read and send. */
  waitingChange?: string;
}

function rowOf(p: ProjectRow, raw: unknown, waiting: string): AppRow {
  const d = keptOf(raw);
  const turns = Array.isArray(d.app?.turns) ? d.app.turns : [];
  const head = typeof d.app?.head === "number" ? d.app.head : turns.length - 1;
  const live = (Array.isArray(d.sent) ? d.sent : []).find((x: SentVersion | null) => Array.isArray(x?.out) && x.out.some((to) => to !== "asked"));
  const now = turns[head];
  const about = oneLine(d.app?.header?.description ?? d.description, 200);
  return {
    draftId: p.id, name: p.name.trim() || "Untitled app", ...(about ? { about } : {}),
    version: d.app ? now?.n ?? head + 1 : 0, published: Boolean(live),
    unpublishedChanges: Boolean(live && now && (live.sha ? live.sha !== now.sha : live.turn !== now.id)),
    ...(waiting ? { waitingChange: waiting } : {}),
  };
}

/** The person's apps in Builder, last changed first. */
export async function listApps(kv: KvLike, input: { find?: unknown } | null | undefined): Promise<{ apps: AppRow[]; more: number }> {
  const find = oneLine(input?.find, 100).toLowerCase();
  const all = madeRows(projectRows(await kv.get(PROJECTS_KEY))).filter((p) => !find || p.name.toLowerCase().includes(find));
  const apps: AppRow[] = [];
  // One at a time: a draft can be most of a megabyte, and the worker has little memory.
  for (const p of all.slice(0, MAX_LISTED)) apps.push(rowOf(p, await kv.get(projectKey(p.id)), waitingOf(await kv.get(changeKey(p.id)))));
  return { apps, more: Math.max(0, all.length - MAX_LISTED) };
}

/** The app `wanted` names: its draft id, its id in Mini, or its name when only one app has it. */
export async function findApp(kv: KvLike, wanted: string): Promise<{ row: ProjectRow; draft: Kept }> {
  const rows = projectRows(await kv.get(PROJECTS_KEY));
  const read = async (row: ProjectRow) => ({ row, draft: keptOf(await kv.get(projectKey(row.id))) });
  const byId = rows.find((r) => r.id === wanted);
  if (byId) return read(byId);
  const named = rows.filter((r) => r.name.trim().toLowerCase() === wanted.toLowerCase());
  if (named.length > 1) throw invalid(`There are ${named.length} apps called "${wanted}" in Builder. Use the draftId of the right one, from ${APPS_LIST}.`);
  if (named[0]) return read(named[0]);
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(wanted)) {
    for (const row of rows) { const got = await read(row); if (got.draft.id === wanted) return got; }
  }
  throw invalid(`Builder has no app called "${wanted}" in this workspace. ${APPS_LIST} lists the ones it has. An app that was made in another workspace is changed there, and one from someone else is changed by the person who made it.`);
}

export interface AppChangeOutput { draftId: string; name: string; published: boolean; waitingChange: string; next: string }

/** Keeps the change with the app it is for. A second one before the person sent the first goes under it. */
export async function keepChange(kv: KvLike, input: { app?: unknown; change?: unknown } | null | undefined, now = Date.now()): Promise<AppChangeOutput> {
  const wanted = oneLine(input?.app, 100);
  const change = asWritten(input?.change);
  if (!wanted) throw invalid("Say which app to change.");
  if (!change) throw invalid("Say what to change.");
  const { row, draft } = await findApp(kv, wanted);
  if (!draft.app) throw invalid(`"${row.name}" is not made yet: it waits in Builder for the person to press Make it. Put everything in one sentence with builder.draft.create.v1 instead.`);
  const before = waitingOf(await kv.get(changeKey(row.id)));
  const text = before && before !== change ? `${before}\n\n${change}` : change;
  if (text.length > MAX_CHANGE) throw invalid(`That is more than ${MAX_CHANGE} characters for one change. Ask for less at once.`);
  await kv.set(changeKey(row.id), { text, at: now });
  const published = rowOf(row, draft, "").published;
  return {
    draftId: row.id, name: row.name, published, waitingChange: text,
    next: `Nothing has changed yet. The person opens "${row.name}" in Builder (under Your apps, or Change in Builder in the menu of the app itself), reads the words in the box and sends them; Builder then makes the change.${published ? " Everyone goes on using the version they have until the person presses Publish, or Share for the people it is shared with." : ""}`,
  };
}
