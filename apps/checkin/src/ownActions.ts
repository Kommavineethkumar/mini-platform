// Reading earlier check-ins, and changing, deleting and bringing back one's own, for the agent and the command line. Reading goes
// through `updates()`, so it shows what the person themselves can open here and nothing else. Writing keeps to what the screen
// allows: only a workspace of the person's own, where nobody else has read them (ownEdit.ts, deleteOwn.ts).
import { authorId, isAutomatic, newestFirst } from "./checkinBody";
import { personal, type Context, type Health, type Update } from "./core";
import { dayString } from "./days";
import { deleteOwn, putBackOwn } from "./deleteOwn";
import { boxesOf, changeOwn } from "./ownEdit";
import { pastOwn } from "./pastOwn";
import { matches } from "./recent";
import { healthValues, keep, key, savedHistory, signedIn, updates, type Client } from "./service";

const problem = (message: string, code: "invalid_input" | "not_found" | "conflict" | "forbidden" | "upstream_error" = "invalid_input"): Error => Object.assign(new Error(message), { code });

/** The most the portal sends of a project's updates, and what this app keeps of a person's own. */
const READ_MOST = 200;
const LIST_USUAL = 20, LIST_MOST = 100;
/** The longest text of one check-in in the list. A longer one is cut and says so. */
export const TEXT_MOST = 4000;

export interface ListIn { limit?: number; since?: string; until?: string; query?: string; mine?: boolean }
export interface CheckinRow { id: string; day: string; at: number; author: string; /** Left out when it is not known who is signed in. */ mine?: boolean; health: Health; title?: string; text: string; cut?: true; automatic?: true }
export interface ListOut { checkins: CheckinRow[]; /** How many more fit what was asked. */ more: number; /** Older ones may exist that were not read. */ older?: true; canChange: boolean }

function dayIn(v: unknown, what: "since" | "until"): string | undefined {
  if (v === undefined) return undefined;
  const day = typeof v === "string" ? v.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(`${day}T00:00:00Z`).toJSON()?.slice(0, 10) !== day) throw problem(`"${what}" must be a day like 2026-12-24.`);
  return day;
}

export async function listCheckins(client: Client, c: Context, input: ListIn | undefined): Promise<ListOut> {
  const since = dayIn(input?.since, "since"), until = dayIn(input?.until, "until"), query = typeof input?.query === "string" ? input.query : "";
  if (since && until && since > until) throw problem('"since" must not be after "until".');
  const limit = Math.max(1, Math.min(Math.floor(Number(input?.limit)) || LIST_USUAL, LIST_MOST));
  const shared = !personal(c) && !!c.project;
  const [newest, me] = await Promise.all([updates(client, c, READ_MOST), shared ? signedIn(client).catch(() => null) : null]);
  const first = newestFirst(newest).at(-1), past = !shared && first ? await pastOwn(client, c, first).catch(() => null) : [], feed = [...newest, ...(past ?? [])];
  // Nobody is told that none of them is theirs because it could not be asked who they are.
  if (input?.mine === true && shared && !me) throw problem("Mini could not tell which of these check-ins are yours. Try again, or ask for everyone's.", "upstream_error");
  /** What Mini put together from others is nobody's own check-in, whoever's name it carries. */
  const own = (u: Update) => !isAutomatic(u) && (!shared || (!!me && authorId(u) === me));
  const fits = newestFirst(feed).filter(u => {
    const day = dayString(u.createdAt);
    return (!since || day >= since) && (!until || day <= until) && matches(u, query) && (input?.mine !== true || own(u));
  });
  return {
    checkins: fits.slice(0, limit).map((u): CheckinRow => ({
      id: u.id, day: dayString(u.createdAt), at: u.createdAt, author: u.author?.name ?? "", ...(!shared || me ? { mine: own(u) } : {}), health: u.health,
      ...(u.title ? { title: u.title } : {}), text: u.body.length > TEXT_MOST ? `${u.body.slice(0, TEXT_MOST)}…` : u.body,
      ...(u.body.length > TEXT_MOST ? { cut: true as const } : {}), ...(isAutomatic(u) ? { automatic: true as const } : {}),
    })),
    more: Math.max(0, fits.length - limit), ...(!past || (newest.length >= READ_MOST && !past.length) ? { older: true as const } : {}), canChange: personal(c),
  };
}

// ---------------------------------------------------------------- one's own, in a workspace of one's own

/** How to take a change back, as one of this app's own actions (CONTRACT "Undo from the bar"). */
export interface Undo { action: string; input: Record<string, unknown>; title: string }

/** A short sum of what a check-in says, so an undo can tell whether it was changed since. */
export function markOf(u: Pick<Update, "body" | "health">): string {
  let h = 0x811c9dc5;
  for (const ch of `${u.health}\n${u.body}`) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  return `${h.toString(36)}-${u.body.length}`;
}

function onlyOwn(c: Context, what: string): void {
  if (!personal(c)) throw problem(`Only check-ins in the person’s own workspace can be ${what} here. One posted in a team’s workspace stays as it was posted: post a new one instead.`, "forbidden");
}
function idIn(v: unknown): string {
  if (typeof v !== "string" || !v.trim()) throw problem('"id" must be a check-in’s id from checkin.list.v1.');
  return v.trim();
}
/** The check-in as it reads now, and as `expectedMark` says it did when that is given. */
async function find(client: Client, c: Context, id: string, expectedMark: unknown): Promise<Update> {
  const u = (await updates(client, c)).find(x => x.id === id);
  if (!u && (await pastOwn(client, c, { id: "", createdAt: Date.now() }).catch(() => [])).some(x => x.id === id)) throw problem("That check-in is too old to be changed or deleted: only the newest 200 can be.", "conflict");
  if (!u) throw problem("There is no check-in with that id here. checkin.list.v1 lists them.", "not_found");
  if (expectedMark !== undefined && expectedMark !== markOf(u)) throw problem("That check-in changed since, so it was left as it is.", "conflict");
  return u;
}

const WORDS_MOST = 10_000;
export interface UpdateIn { id: string; done?: string; next?: string; blockers?: string; health?: Health; expectedMark?: string }
export async function updateOwn(client: Client, c: Context, input: UpdateIn): Promise<{ checkin: Update; undo?: Undo }> {
  onlyOwn(c, "changed");
  const id = idIn(input?.id), { health } = input;
  if (health !== undefined && !healthValues.includes(health)) throw problem('"health" must be on_track, at_risk or off_track.');
  const given: Partial<Record<"done" | "next" | "blockers", string>> = {};
  for (const part of ["done", "next", "blockers"] as const) {
    const text = input[part];
    if (text === undefined) continue;
    if (typeof text !== "string" || text.length > WORDS_MOST) throw problem(`"${part}" must be text of at most ${WORDS_MOST} characters.`);
    given[part] = text;
  }
  if (health === undefined && !Object.keys(given).length) throw problem("Nothing to change: pass done, next, blockers or health.");
  const was = await find(client, c, id, input.expectedMark), before = boxesOf(was.body);
  if (!before) throw problem("This one was not written with the check-in form, so its text can’t be changed.", "conflict");
  const words = { ...before, ...given };
  if (![words.done, words.next, words.blockers].some(text => text.trim())) throw problem("A check-in needs some words. To take it away, use checkin.delete.v1.");
  const checkin = await changeOwn(client, c, was, words, health ?? was.health);
  if (checkin.body === was.body && checkin.health === was.health) return { checkin };
  return { checkin, undo: { action: "checkin.update.v1", input: { id, ...before, health: was.health, expectedMark: markOf(checkin) }, title: "Put the check-in back as it was" } };
}

/** What was deleted by an action waits here, so it can come back. */
export const DELETED = "deleted";
const KEEP_DAYS = 30, KEEP_MOST = 20;
interface Gone { on: number; update: Update }
function goneIn(value: unknown, now: number): Gone[] {
  if (!Array.isArray(value)) return [];
  return value.filter((g): g is Gone => {
    if (!g || !Number.isFinite(g.on) || now - g.on > KEEP_DAYS * 86_400_000) return false;
    try { return savedHistory([g.update]).length === 1; } catch { return false; }
  });
}

const GONE_UNREAD = "The check-ins deleted before could not be read. Nothing was changed, and what was kept is still there. An update of Check-ins, or a backup, may bring them back.";
/** The deleted ones as a change writes them: `change` gets those that can be read, and one that cannot be stays with them. */
function changeGone(value: unknown, now: number, change: (gone: Gone[]) => Gone[]): unknown[] {
  if (value !== undefined && value !== null && !Array.isArray(value)) throw problem(GONE_UNREAD, "conflict");
  const rows: unknown[] = Array.isArray(value) ? value : [], gone = goneIn(rows, now), read = new Set<unknown>(gone);
  const over = (r: unknown): boolean => { const on = (r as Partial<Gone> | null)?.on; return typeof on === "number" && now - on > KEEP_DAYS * 86_400_000; };
  return [...change(gone), ...rows.filter(r => r !== null && !read.has(r) && !over(r))];
}

export async function deleteCheckin(client: Client, c: Context, input: { id: string; expectedMark?: string }, now = Date.now()): Promise<{ deleted: true; id: string; undo: Undo }> {
  onlyOwn(c, "deleted");
  const id = idIn(input?.id), was = await find(client, c, id, input.expectedMark);
  // Kept first: whatever goes wrong after this, its words are in one place or the other.
  await keep(client, c, DELETED, v => changeGone(v, now, gone => [{ on: now, update: was } satisfies Gone, ...gone.filter(g => g.update.id !== id)].slice(0, KEEP_MOST)))
    .catch((e: unknown) => { throw e instanceof Error && e.message === GONE_UNREAD ? e : problem("Mini could not keep a copy to bring back, so nothing was deleted. Try again.", "conflict"); });
  await deleteOwn(client, c, was);
  return { deleted: true, id, undo: { action: "checkin.restore.v1", input: { id }, title: "Bring the check-in back" } };
}

export async function restoreCheckin(client: Client, c: Context, input: { id: string }, now = Date.now()): Promise<{ checkin: Update; undo: Undo }> {
  onlyOwn(c, "brought back");
  const id = idIn(input?.id);
  if ((await updates(client, c)).some(u => u.id === id)) throw problem("That check-in is in the list already.", "conflict");
  const was = goneIn(await client.get(key(c, DELETED)), now).find(g => g.update.id === id)?.update;
  if (!was) throw problem(`There is no deleted check-in with that id. One can be brought back for ${KEEP_DAYS} days.`, "not_found");
  await putBackOwn(client, c, was);
  // It is back; a copy that could not be cleared goes with the next delete.
  await keep(client, c, DELETED, v => changeGone(v, now, gone => gone.filter(g => g.update.id !== id))).catch(() => {});
  return { checkin: was, undo: { action: "checkin.delete.v1", input: { id, expectedMark: markOf(was) }, title: "Delete the check-in again" } };
}
