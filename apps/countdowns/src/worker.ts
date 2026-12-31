import type { LauncherAnswer, WidgetData } from "@mini/types";
import { type DatesInput, type DatesList, datesInRange, datesRefused, mayReadDates, parseDatesInput } from "@mini/sdk/dates";
import { linkedItems, mineKey, whoAsksLinked, type LinkedItem } from "@mini/sdk/linked";
import { offerData, type OffersData } from "@mini/sdk/offerData";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import type { HistoryActions } from "@mini/sdk/history";
import { isStill, leftAs } from "@mini/sdk/undo";
import { allFields, findByName, fromStore, MANY, MAX, newCountdown, problem, restarted, rowOf, rowsOf, sameKey, stepTicked, toStore, tooOld, withFields, type Countdown, type Fields, type Row } from "./core";
import { dateText, localDay } from "./days";
import { countdownDates } from "./forSchedule";
import { GONE, HERE, past, type Deleted } from "./past";
import { choicesOf, findScreen, nextWidget, oneWidget } from "./glances";

/** How to take a change back: one of these actions with its input. The view's toast runs it too. */
export interface Undo { action: string; input: Record<string, unknown>; title: string }
export interface Changed { countdown: Row; undo: Undo; /** This change in its history, for Undo and Redo (@mini/past). */ version?: string }
/** What a call that adds answers: `already` when it was there, and nothing was added. */
export type Added = Omit<Changed, "undo"> & { undo: Undo | null; already?: true };
interface Which { id?: string; name?: string }

export type Actions = {
  "countdowns.list.v1": { input: Record<string, never>; output: { today: string; countdowns: Row[]; /** How many deleted ones can still be brought back. */ deleted: number } };
  "countdowns.add.v1": { input: Fields & { text?: string }; output: Added };
  "countdowns.add.many.v1": { input: { countdowns: Fields[] }; output: { added: Row[]; /** Names of those that were there, and were left as they are. */ already: string[]; undo: Undo | null; versions: string[] } };
  "countdowns.update.v1": { input: Fields & { id: string; expected?: Record<string, unknown> }; output: Changed };
  "countdowns.restart.v1": { input: Which & { on?: string; note?: string }; output: Changed };
  "countdowns.step.tick.v1": { input: Which & { step: string; done?: boolean }; output: Changed };
  "countdowns.delete.v1": { input: Which; output: { deleted: { id: string; name: string }; undo: Undo; version?: string } };
  "countdowns.deleted.v1": { input: Record<string, never>; output: { deleted: Gone[] } };
  "countdowns.restore.v1": { input: Which; output: Changed };
  "countdowns.dates.list.v1": { input: DatesInput; output: DatesList };
  "countdowns.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "countdowns.widget.next.v1": { input: Record<string, never>; output: WidgetData };
  "countdowns.widget.one.v1": { input: { countdown?: string }; output: WidgetData };
  "countdowns.widget.choices.v1": { input: { countdown?: string; find?: string }; output: ReturnType<typeof choicesOf> };
  "countdowns.launcher.find.v1": { input: { query?: string }; output: LauncherAnswer };
} & { [K in keyof HistoryActions<"countdowns">]: { input: Parameters<HistoryActions<"countdowns">[K]>[0]; output: Awaited<ReturnType<HistoryActions<"countdowns">[K]>> } };

/** One that was deleted, as a person is told of it. */
export interface Gone { id: string; name: string; when: string }

const values = async (ctx: WorkerCtx, prefix: string): Promise<unknown[]> => (await ctx.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit: 1000 })).entries.map((e) => e.value);
const readAll = async (ctx: WorkerCtx): Promise<Countdown[]> => (await values(ctx, HERE)).flatMap((v) => fromStore(v) ?? []);
/** `kept`: how it was stored, to bring it back as it was. */
async function readGone(ctx: WorkerCtx): Promise<{ day: string; countdown: Countdown; kept: unknown }[]> {
  return (await values(ctx, GONE)).flatMap((v) => { const d = v as Deleted | null, countdown = fromStore(d?.countdown); return countdown && typeof d?.day === "string" ? [{ day: d.day, countdown, kept: d.countdown }] : []; });
}
/** Asked by an assistant. The same asked for twice is there once then; a person who types it twice gets two. */
const assists = (ctx: WorkerCtx): boolean => !!ctx.task || ctx.actor?.kind === "agent" || ctx.actor?.kind === "external";
/** Pictures that no countdown has any more, kept or deleted, and that no Undo on screen can ask for: they go. */
const PHOTO = "photo:", PHOTO_KEEP_MS = 7 * 86_400_000;
async function sweep(ctx: WorkerCtx): Promise<void> {
  const { keys } = await ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix: PHOTO });
  if (!keys.length) return;
  // As they are stored: a countdown that cannot be read here has its picture still, and one that says nothing at all may have any of them.
  const all = [...(await values(ctx, HERE)), ...(await values(ctx, GONE)).map((d) => (d as Deleted | null)?.countdown), ...(await past.states(ctx, HERE))];
  if (all.some((c) => typeof c !== "object" || c === null)) return;
  const used = new Set(all.map((c) => PHOTO + (c as Partial<Countdown>).photo));
  const gone = keys.filter((k) => !used.has(k) && Date.now() - Number.parseInt(k.slice(PHOTO.length, PHOTO.length + 8), 36) > PHOTO_KEEP_MS).slice(0, 100);
  if (gone.length) await ctx.cap("storage.kv", "deleteMany", { keys: gone });
}
const newId = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

async function one(ctx: WorkerCtx, i: Which | undefined): Promise<Countdown> {
  const all = await readAll(ctx);
  if (!i?.id) return findByName(all, i?.name ?? "");
  const hit = all.find((c) => c.id === i.id);
  if (!hit) throw problem("That countdown is not here any more.", "not_found");
  return hit;
}
/** What was changed, and the way back: only what this changed goes back, so that what is changed later stays. */
function changed(was: Countdown, c: Countdown, version: string): Changed {
  const now = allFields(c), before = allFields(was);
  const only = (f: typeof now) => Object.fromEntries(Object.entries(f).filter(([k]) => JSON.stringify(now[k as keyof Fields]) !== JSON.stringify(before[k as keyof Fields])));
  return { countdown: rowOf(c, Date.now()), ...(version ? { version } : {}), undo: { action: "countdowns.update.v1", input: { id: c.id, ...only(before), expected: leftAs(only(now)) }, title: `Change “${was.name}” back` } };
}
/** `stored`: how one that comes back was kept. Writes it over what is stored, with what it was in its history. `was` is what this change was made from: somebody quicker is never written over. */
async function put(ctx: WorkerCtx, was: Countdown | null, c: Countdown | null, stored?: unknown): Promise<string> {
  const key = HERE + (c ?? was)?.id, raw = (await ctx.cap<{ value: unknown }>("storage.kv", "get", { key })).value ?? null;
  if (JSON.stringify(fromStore(raw)) !== JSON.stringify(was)) throw problem("This was changed somewhere else just now. Try again.", "conflict");
  return (await past.change(ctx, [{ key, was: raw, now: stored ?? (was && c ? toStore(raw, was, c) : c) }])).versions[0] ?? "";
}
/** Changes one as it is now. When something else was quicker it is read again and changed as it is by then, so neither is lost. */
async function change(ctx: WorkerCtx, which: Which | undefined, make: (was: Countdown) => Countdown): Promise<{ was: Countdown; c: Countdown; version: string }> {
  for (let tries = 1, i = which; ; tries++) {
    const was = await one(ctx, i), c = make(was);
    try { return { was, c, version: await put(ctx, was, c) }; } catch (e) { if ((e as { code?: string }).code !== "conflict" || tries === 5) throw e; i = { id: was.id }; }
  }
}
const remove = (c: Countdown): Undo => ({ action: "countdowns.delete.v1", input: { id: c.id }, title: `Remove “${c.name}” again` });
const room = (n: number): void => { if (n >= MAX) throw problem(`There is room for ${MAX} countdowns. Delete one that has passed first.`); };

export default defineWorker<Actions & OffersData>({
  ...past.actions("countdowns"),
  async "countdowns.list.v1"(_input, ctx) {
    const now = Date.now(), today = localDay(now), [all, gone] = await Promise.all([readAll(ctx), readGone(ctx)]);
    return { today, countdowns: rowsOf(all, now), deleted: gone.filter((d) => !tooOld(d.day, today)).length };
  },
  async "countdowns.add.v1"(input, ctx) {
    const now = Date.now(), c = newCountdown(newId(), input ?? {}, localDay(now)), all = await readAll(ctx);
    const there = assists(ctx) ? all.find((x) => JSON.stringify(allFields(x)) === JSON.stringify(allFields(c))) : undefined;
    if (there) return { countdown: rowOf(there, now), already: true, undo: null };
    room(all.length);
    const version = await put(ctx, null, c);
    return { countdown: rowOf(c, now), version, undo: remove(c) };
  },
  /** All of them or none, in one step that one Undo takes back. Those that are there already stay as they are. */
  async "countdowns.add.many.v1"(input, ctx) {
    const given = input?.countdowns, now = Date.now(), today = localDay(now);
    if (!Array.isArray(given) || !given.length) throw problem("Give the countdowns as a list, each with its name and date.");
    if (given.length > MANY) throw problem(`Up to ${MANY} countdowns go in at once. Give fewer, and the rest after that.`);
    const all = await readAll(ctx), there = new Set(all.map((c) => sameKey(c, today))), already: string[] = [], fresh: Countdown[] = [];
    given.forEach((f, n) => {
      let c: Countdown;
      try { c = newCountdown(newId(), { ...f }, today); } catch (e) { throw problem(`${typeof f?.name === "string" && f.name.trim() ? `“${f.name.trim().slice(0, 60)}”` : `Number ${n + 1}`}: ${(e as Error).message}`); }
      const key = sameKey(c, today);
      if (there.has(key)) already.push(c.name); else { there.add(key); fresh.push(c); }
    });
    if (all.length + fresh.length > MAX) throw problem(all.length < MAX ? `There is room for ${MAX - all.length} more. Choose fewer, or delete some that have passed first.` : `There is room for ${MAX} countdowns. Delete one that has passed first.`);
    if (!fresh.length) return { added: [], already, undo: null, versions: [] };
    const { versions } = await past.change(ctx, fresh.map((c) => ({ key: HERE + c.id, was: null, now: c })));
    return { added: fresh.map((c) => rowOf(c, now)), already, versions, undo: { action: "countdowns.history.restore.v1", input: { undo: versions }, title: `Remove ${fresh.length === 1 ? `“${fresh[0]?.name}”` : `these ${fresh.length} countdowns`} again` } };
  },
  async "countdowns.update.v1"(input, ctx) {
    const { id, expected, ...fields } = input ?? {};
    if (!id) throw problem("Say which countdown to change, by its id.");
    const given = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    const { was, c, version } = await change(ctx, { id }, (now) => {
      if (!isStill(expected, allFields(now))) throw problem(`“${now.name}” was changed again since, so it was left as it is.`, "conflict");
      return withFields(now, given);
    });
    if (c.photo !== was.photo) await sweep(ctx);
    return changed(was, c, version);
  },
  async "countdowns.restart.v1"(input, ctx) {
    const { was, c, version } = await change(ctx, input, (now) => restarted(now, input?.on, input?.note, Date.now()));
    return changed(was, c, version);
  },
  async "countdowns.step.tick.v1"(input, ctx) {
    const { was, c, version } = await change(ctx, input, (now) => stepTicked(now, input?.step, input?.done !== false));
    return changed(was, c, version);
  },
  async "countdowns.delete.v1"(input, ctx) {
    const c = await one(ctx, input), today = localDay(Date.now()), old = (await readGone(ctx)).filter((d) => tooOld(d.day, today));
    const version = await put(ctx, c, null);
    if (old.length) await ctx.cap("storage.kv", "deleteMany", { keys: old.map((d) => GONE + d.countdown.id) });
    if (c.photo || old.some((d) => d.countdown.photo)) await sweep(ctx);
    return { deleted: { id: c.id, name: c.name }, version, undo: { action: "countdowns.restore.v1", input: { id: c.id }, title: `Bring back “${c.name}”` } };
  },
  async "countdowns.deleted.v1"(_input, ctx) {
    const today = localDay(Date.now()), all = (await readGone(ctx)).filter((d) => !tooOld(d.day, today)).sort((a, b) => b.day.localeCompare(a.day) || a.countdown.name.localeCompare(b.countdown.name));
    return { deleted: all.map(({ day, countdown: { id, name } }) => ({ id, name, when: `Deleted ${day === today ? "today" : dateText(day, today)}` })) };
  },
  async "countdowns.restore.v1"(input, ctx) {
    const today = localDay(Date.now()), bin = (await readGone(ctx)).filter((d) => !tooOld(d.day, today)), gone = bin.map((d) => d.countdown);
    const c = input?.id ? gone.find((x) => x.id === input.id) : findByName(gone, input?.name ?? "");
    if (!c) throw problem("That countdown was deleted too long ago to bring back.", "not_found");
    room((await readAll(ctx)).length);
    const version = await put(ctx, null, c, bin.find((d) => d.countdown === c)?.kept);
    return { countdown: rowOf(c, Date.now()), version, undo: remove(c) };
  },
  async "countdowns.dates.list.v1"(input, ctx) {
    if (!mayReadDates(ctx.actor, ctx.task)) throw datesRefused();
    const range = parseDatesInput(input), now = Date.now();
    return { icon: "clock", dates: datesInRange(countdownDates(rowsOf(await readAll(ctx), now), localDay(now), range.to), range) };
  },
  async "countdowns.linked.items.v1"(input, ctx) {
    whoAsksLinked(ctx.actor, ctx.task);
    const now = Date.now(), today = localDay(now);
    return linkedItems(input, rowsOf(await readAll(ctx), now).map((r) => ({ key: mineKey(r.id), title: r.name, kind: "Countdown", detail: dateText(r.day, today),
      state: { label: r.unit ? `${r.count} ${r.unit}` : r.count, tone: r.group === "coming" ? "progress" as const : "neutral" as const } })));
  },
  "countdowns.widget.next.v1": async (_input, ctx) => nextWidget(rowsOf(await readAll(ctx), Date.now())),
  async "countdowns.widget.one.v1"(input, ctx) {
    const now = Date.now(), rows = rowsOf(await readAll(ctx), now), hit = input?.countdown ? rows.find((r) => r.id === input.countdown) : undefined;
    const w = oneWidget(hit ?? rows.find((r) => r.group === "coming"), !!hit, localDay(now), now, rows.length > 0);
    return input?.countdown && !hit ? { ...w, chosen: { gone: "countdown" } } : w;
  },
  "countdowns.widget.choices.v1": async (input, ctx) => choicesOf(rowsOf(await readAll(ctx), Date.now()), String(input?.find ?? "")),
  "countdowns.launcher.find.v1": async (input, ctx) => findScreen(rowsOf(await readAll(ctx), Date.now()), String(input?.query ?? "")),

  // What other apps may show once the person says yes (manifest `sharedData`): no notes and no steps.
  ...offerData({
    async coming(ctx) {
      return rowsOf(await readAll(ctx), Date.now()).filter((r) => r.group === "coming").map((r) => ({ name: r.name, date: r.day, days: r.days, left: r.unit ? `${r.count} ${r.unit}` : r.count }));
    },
  }),
});
