// The worker's side of "Remind me to check in" (remind.ts): it keeps the reminder with the app's own storage, has the host wake it
// at that time with no window open, and then looks before it speaks. A check-in from today, nothing new since the last one or a
// focus block that runs all keep it quiet. Nothing is written or posted for the person.
import { personal, type Context, type Update } from "./core";
import { lastOwn } from "./leftOff";
import {
  againEntry, buttonId, CARD_ID, cardWords, checkedInToday, HOLD, HOUR, hostEntry, isEarly, MINUTE, offsetFor, placeId, readBook, readWhen, sameDay,
  type Answer, type Book, type Card, type News, type Place, type Reminder, whenWords,
} from "./remind";
import { board, gather, keep, key, readBoard, signedIn, updatesUntil, type Client } from "./service";
import { newTasks, sinceOf } from "./sinceLast";

export interface RemindEnv {
  client: Client; now(): number;
  schedule(op: "set" | "remove", args: Record<string, unknown>): Promise<unknown>;
  notify(op: string, args: Record<string, unknown>): Promise<unknown>;
  /** Whether they said "Not today" for a check-in day of the project (useCheckinDays.ts), or in Schedule that they are away today (away.ts). */
  away?(c: Context, me: string, feed: Update[]): Promise<boolean>;
}

/** The list all windows of a workspace share. It is the person's own: the app's storage on this device. */
export const BOOK = "reminders";
export const bookKey = (c: Pick<Context, "workspace">): string => key({ workspace: c.workspace }, BOOK);
/** Refused, not empty, when the host is in another workspace by now: an empty answer would read as no reminder. */
export async function loadBook(client: Client, c: Pick<Context, "workspace">): Promise<Book> {
  const k = bookKey(c);
  return readBook(client.history ? (await client.history("getMany", { keys: [k], expectedWorkspace: c.workspace })).values?.[k] : await client.get(k));
}
export const changeBook = (client: Client, c: Pick<Context, "workspace">, change: (b: Book) => Book): Promise<void> =>
  keep(client, { workspace: c.workspace }, BOOK, v => change(readBook(v)));

const NOT_ARMED = "Mini could not set the reminder. Allow Check-ins to use schedules on its page in the Library, then try again.";
const NO_CARD = "Mini may not show the reminder yet: allow Check-ins to use notifications on its page in the Library.";
const RETRY_MIN = 15, RETRIES = 3, WAIT_MIN = 10;
const refused = (e: unknown) => /^capability_not|^forbidden$|^denied/.test(String((e as { code?: unknown } | null)?.code ?? ""));

export interface SetOutput { reminder: Reminder; words: string; problem?: string }
export async function setReminder(env: RemindEnv, c: Context, input: { days?: unknown; time?: unknown }): Promise<SetOutput> {
  const when = readWhen(input.days, input.time);
  if (typeof when === "string") throw Object.assign(new Error(when), { code: "invalid_input" });
  const name = personal(c) ? "" : (await board(env.client, c, true).catch(() => null))?.name ?? "";
  const place: Place = { workspace: c.workspace, name, ...(c.account ? { account: c.account } : {}), ...(c.org ? { org: c.org } : {}), ...(c.project ? { project: c.project } : {}) };
  const reminder: Reminder = { id: placeId(c), place, ...when, offset: offsetFor(when, env.now()) };
  const before = (await loadBook(env.client, c)).list.find(r => r.id === reminder.id);
  try { await env.schedule("set", hostEntry(reminder)); } catch { throw new Error(NOT_ARMED); }
  try { await changeBook(env.client, c, b => ({ ...b, offered: true, list: [...b.list.filter(r => r.id !== reminder.id), reminder] })); } catch (e) {
    // The host must not wake for a reminder nobody can see or change.
    await (before ? env.schedule("set", hostEntry(before)) : env.schedule("remove", { id: hostEntry(reminder).id })).catch(() => {});
    throw e;
  }
  // A quiet read by the same permission says whether a card may show, before the first one is missed.
  const problem = await env.notify("dnd", {}).then(() => undefined, e => (refused(e) ? NO_CARD : undefined));
  return { reminder, words: whenWords(reminder), ...(problem ? { problem } : {}) };
}

const entries = (r: Reminder) => [hostEntry(r).id, againEntry(r, 1).id];
export async function removeReminder(env: RemindEnv, c: Context): Promise<{ removed: Reminder | null }> {
  const id = placeId(c), book = await loadBook(env.client, c), removed = book.list.find(r => r.id === id) ?? null;
  if (!removed) return { removed };
  await changeBook(env.client, c, ({ showing, ...b }) => ({ ...b, list: b.list.filter(r => r.id !== id), ...(showing && showing.id !== id ? { showing } : {}) }));
  for (const entry of entries(removed)) await env.schedule("remove", { id: entry }).catch(() => {});
  if (book.showing?.id === id) await takeDown(env);
  return { removed };
}

const takeDown = (env: RemindEnv) => env.notify("activity", { op: "end", id: CARD_ID, dismissAfterMs: 0 }).catch(() => {});

/** How long the focus block that is on still runs; 0 when none does, or when Focus cannot be asked. A paused one has no known end and does not hold the card. */
async function focusLeft(client: Client): Promise<number> {
  try {
    const s = await client.invoke<{ status?: unknown; remainingSeconds?: unknown }>("focus.session.status.v1", {});
    return s?.status === "active" && typeof s.remainingSeconds === "number" && s.remainingSeconds > 0 ? s.remainingSeconds * 1000 : 0;
  } catch { return 0; }
}

async function newsSince(client: Client, c: Context, last: ReturnType<typeof lastOwn>, now: number): Promise<{ news: News; name?: string }> {
  try {
    const mine = await readBoard(client, c, true), since = sinceOf(last, now), { finished } = newTasks(mine, [], since, now);
    const changed = mine.tasks.filter(t => (t.updatedAt ?? 0) > since.at).length;
    if (finished.length || changed) return { news: { finished: finished.length, changed }, name: mine.name };
    // A day of meetings or focus moves no task, and is still something to say.
    const other = (await gather(client, c, now)).items.filter(i => i.source !== "board" && i.bucket === "done").length;
    return { news: { finished: 0, changed: other }, name: mine.name };
  } catch { return { news: null }; }
}

export type RunOutput = { shown: boolean; why?: "gone" | "early" | "missed" | "waits" | "checked_in" | "away" | "nothing_new" | "unread" | "refused"; card?: Card };
/** The host's wake. `again`: an extra one for later the same day (Later, a focus block, another card). */
export async function runReminder(env: RemindEnv, c: Context, input: { id?: unknown; again?: unknown; scheduledFor?: unknown; tries?: unknown }): Promise<RunOutput> {
  const now = env.now(), { client } = env, book = await loadBook(client, c), r = book.list.find(x => x.id === input.id), again = input.again === true;
  if (!r) {
    if (typeof input.id === "string") for (const id of [`remind.${input.id}`, `again.${input.id}`]) await env.schedule("remove", { id: id.slice(0, 64) }).catch(() => {});
    return { shown: false, why: "gone" };
  }
  const askAgain = (minutes: number, tries = 0) => sameDay(now, now + minutes * MINUTE) ? env.schedule("set", againEntry(r, minutes, tries)).catch(() => {}) : Promise.resolve();
  const stop = () => env.schedule("remove", { id: againEntry(r, 1).id }).catch(() => {});
  if (again) await stop();
  else {
    // The host keeps a fixed offset: told again when the clocks change before the next time.
    const offset = offsetFor(r, now);
    if (offset !== r.offset) await env.schedule("set", hostEntry({ ...r, offset })).then(() => changeBook(client, c, b => ({ ...b, list: b.list.map(x => (x.id === r.id ? { ...x, offset } : x)) }))).catch(() => {});
  }
  if (typeof input.scheduledFor === "number" && !sameDay(input.scheduledFor, now)) return { shown: false, why: "missed" };
  if (!again && typeof input.scheduledFor === "number" && isEarly(r, input.scheduledFor)) return { shown: false, why: "early" };
  const other = book.showing;
  if (other && other.id !== r.id && sameDay(other.at, now) && now - other.at < HOLD) { await askAgain(WAIT_MIN); return { shown: false, why: "waits" }; }
  const focus = await focusLeft(client);
  if (focus) { await askAgain(Math.ceil(focus / MINUTE) + 1); return { shown: false, why: "waits" }; }

  let feed: Update[], me: string | "only-me";
  try {
    const id = personal(r.place) || !r.place.project ? "only-me" : await signedIn(client);
    if (!id) throw new Error("Not signed in.");
    me = id;
    feed = await updatesUntil(client, r.place, list => !!lastOwn(list, id));
  } catch {
    const tries = typeof input.tries === "number" ? input.tries : 0;
    if (tries < RETRIES) await askAgain(RETRY_MIN, tries + 1);
    return { shown: false, why: "unread" };
  }
  if (checkedInToday(feed, me, now)) return { shown: false, why: "checked_in" };
  if (me !== "only-me" && await env.away?.(r.place, me, feed).catch(() => false)) return { shown: false, why: "away" };
  const last = lastOwn(feed, me), { news, name } = await newsSince(client, r.place, last, now);
  if (news && !news.finished && !news.changed) return { shown: false, why: "nothing_new" };

  const card = cardWords(name ?? r.place.name, news, last?.createdAt ?? null, now);
  try {
    await env.notify("activity", { op: "start", id: CARD_ID, kind: "generic", ...card, icon: "clock", priority: "high", startedAt: now, staleAt: now + 8 * HOUR, ...(news?.finished ? { compact: { icon: "clock", text: `${news.finished} finished` } } : {}),
      actions: [{ id: buttonId("write", r.place), label: "Write it" }, { id: buttonId("later", r.place), label: "Later" }] });
  } catch { return { shown: false, why: "refused" }; }
  await changeBook(client, c, b => ({ ...b, showing: { id: r.id, at: now } }));
  // An earlier Later for the same reminder has nothing left to ask.
  if (!again) await stop();
  return { shown: true, card };
}

export type AnswerOutput = { place: Place | null; again?: number | null };
/** What the person did with the card. `posted` counts only for the project it was posted to. */
export async function answerReminder(env: RemindEnv, c: Context, answer: Answer): Promise<AnswerOutput> {
  const now = env.now(), book = await loadBook(env.client, c), up = book.showing, r = up && book.list.find(x => x.id === up.id);
  if (answer === "posted") {
    const own = book.list.find(x => x.id === placeId(c));
    if (own) await env.schedule("remove", { id: againEntry(own, 1).id }).catch(() => {});
    if (!up || up.id !== placeId(c)) return { place: null };
  }
  if (!up) return { place: null };
  await takeDown(env);
  await changeBook(env.client, c, ({ showing: _, ...b }) => ({ ...b, ...(answer === "write" && r ? { write: { id: r.id, at: now } } : {}) }));
  if (!r) return { place: null };
  if (answer !== "later") return { place: r.place };
  const at = now + HOUR;
  if (!sameDay(now, at)) return { place: r.place, again: null };
  try { await env.schedule("set", againEntry(r, 60)); } catch { return { place: r.place, again: null }; }
  return { place: r.place, again: at };
}
