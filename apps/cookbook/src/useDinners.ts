// The dinners of the team workspace or project in front (dinners.ts has the rules), and every change to them. In a personal
// workspace nothing is opened.
import { type CollabScope, mini } from "@mini/sdk";
import { useMemo } from "preact/hooks";
import { type DishOut, dishOut } from "./answers";
import { call, type Done, type WeekPlan } from "./api";
import { dayInWords } from "./days";
import {
  cookKey, dayFull, type Dinner, dinnerKey, DINNERS, DINNERS_MAX, dinnerProblem, type DinnersEntry, dinnersOut, type DinnersOp, type DinnersValue, type DinnerValue, type NewDinner, lostOps, mine, neededOf, type PlannedWeek, planOps,
  readDinners, removeOps, roomFor, type SharedDish, shoppedKey, stateOf, toShare,
} from "./dinners";
import { oneLine, readDish } from "./dish";
import { DAY_MAX } from "./plan";
import { counted, neededText } from "./sentences";
import { myName, type Person, same } from "./shared";
import { needsOf } from "./shopping";
import type { SharedShopping } from "./useSharedList";
import { problem, roomError, useTeamRoom } from "./useTeamRoom";

export interface SharedDinners {
  /** The workspace's or project's name. */
  place: string;
  /** Null until the Portal, or what this device kept, has answered. */
  plan: Omit<WeekPlan, "open" | "cook"> | null;
  live: boolean;
  offline: boolean;
  unreachable: boolean;
  /** The dish of a dinner, and which day it is for. Null when that dinner is not there, or not any more. */
  dish: (dinner: string, servings?: number) => { dish: DishOut; date: string; short: boolean } | null;
  /** Puts dinners of the person's own week on this one, and answers with the way back. */
  take: (meals: readonly { date: string; name: string; dish: string | null; servings: number | null }[]) => Promise<() => Promise<void>>;
  /** Keeps the dish of a dinner among the person's own. */
  keep: (dinner: string) => Promise<Done>;
}

const GONE = "That is not on the shared week any more.";
const CHANGED = "It was changed again since, so it was left as it is.";
const newId = (): string => crypto.randomUUID().replaceAll("-", "").slice(0, 14);
const plain = (e: unknown): Error => roomError(e, "week");

/** One of the person's own dishes, as others may see it. */
async function ownDish(id: string): Promise<SharedDish> {
  const dish = readDish(await mini.kv.get<unknown>(`dish:${id}`));
  if (!dish) throw problem("That dish is not here any more.", "not_found");
  const shared = toShare(dish);
  if (!shared) throw problem(`${dish.name} is too long to share. Write its name down instead.`);
  return shared;
}
const wholeDish = (id: string, d: SharedDish) => ({ v: 1 as const, id, tags: [], at: 0, name: d.name, serves: d.serves, ingredients: d.ingredients, steps: d.steps, ...(d.minutes ? { minutes: d.minutes } : {}), ...(d.source ? { source: d.source } : {}) });

/** Undefined in a personal workspace. `from`: the first of the seven days on screen. */
export function useDinners(team: CollabScope | undefined, shopping: SharedShopping | undefined, from: string, today: string): SharedDinners | undefined {
  const { room, rs, unopened } = useTeamRoom<DinnersValue>(DINNERS, team?.key, dinnerProblem);
  const entries = rs.entries as readonly DinnersEntry[], meId = team?.self?.id ?? "", known = !!room && rs.status !== "loading";
  const dinners = useMemo(() => (known ? readDinners(entries) : []), [known, entries]);
  const week = useMemo((): PlannedWeek | null => (known ? dinnersOut(dinners, from, meId, today) : null), [known, dinners, from, meId, today]);
  if (!team?.self) return undefined;
  const me: Person = { id: meId, name: myName(team.self.name) };

  const all = (): readonly DinnersEntry[] => { if (!room) throw problem("The shared week is still opening. Try again in a moment."); return room.entries() as readonly DinnersEntry[]; };
  const send = async (ops: DinnersOp[]): Promise<void> => { if (!room || !ops.length) return; try { await room.batch(ops); } catch (e) { throw plain(e); } };
  const now = (id: string): Dinner => { const d = readDinners(all()).find((x) => x.id === id); if (!d) throw problem(GONE, "not_found"); return d; };
  const valueAt = (id: string): DinnersValue | undefined => room?.get(id)?.value;
  /** Several new dinners in one go. Dinners from long ago make room for them. */
  const add = async (fresh: NewDinner[]): Promise<{ ids: string[]; back: () => Promise<void> }> => {
    const have = readDinners(all()), old = roomFor(have, fresh.length, today);
    if (!old) throw problem(`The shared week holds up to ${DINNERS_MAX} dinners. Take some off first.`, "conflict");
    for (const date of new Set(fresh.map((d) => d.date))) if (dayFull(have, date, fresh.filter((d) => d.date === date).length)) throw problem(`A day holds up to ${DAY_MAX} entries.`, "conflict");
    const made = fresh.map((d) => ({ id: newId(), d }));
    await send([...lostOps(all()), ...removeOps(all(), old), ...made.flatMap(({ id, d }) => planOps(id, d))]);
    return { ids: made.map((m) => m.id), back: () => send(removeOps(all(), new Set(made.map((m) => m.id)))) };
  };

  return {
    place: team.label.project ?? team.label.workspace, live: rs.status === "live", offline: rs.status === "offline", unreachable: unopened,
    dish(id, servings) {
      const d = dinners.find((x) => x.id === id);
      return d?.dish ? { dish: dishOut(wholeDish(id, d.dish), servings ?? d.serves), date: d.date, short: !!d.dish.short } : null;
    },
    async take(meals) {
      const fresh = await Promise.all(meals.map(async (m, i): Promise<NewDinner> => {
        const dish = m.dish ? await ownDish(m.dish) : undefined;
        return { date: m.date, at: Date.now() + i, name: m.name, ...(dish ? { serves: m.servings ?? dish.serves, dish } : {}) };
      }));
      return (await add(fresh)).back;
    },
    async keep(id) {
      const { dish } = now(id);
      if (!dish) throw problem(GONE, "not_found");
      const { name, serves, minutes, ingredients, steps, source } = dish, r = await call("cookbook.dish.add.v1", { name, serves, ingredients, steps, ...(minutes ? { minutes } : {}), ...(source ? { source } : {}) });
      return { message: `${r.dish.name} is in your dishes now.`, undo: r.undo };
    },
    plan: week && {
      week,
      mayWrite: !!room && !rs.readOnly && rs.status !== "access-removed" && rs.status !== "closed",
      async plan(date, what) {
        const dish = "dish" in what ? await ownDish(what.dish) : undefined, name = dish?.name ?? ("text" in what ? oneLine(what.text) : ""), serves = dish && (("dish" in what ? what.servings : undefined) ?? dish.serves);
        if (!name) throw problem("Say what to plan: a dish, or text like “Leftovers”.");
        const { back } = await add([{ date, at: Date.now(), name, ...(dish ? { serves, dish } : {}) }]);
        return { message: `Planned ${name}${serves ? ` for ${serves}` : ""}, ${dayInWords(date, today)}.${dish?.short ? " Its steps are too long to share, so only the ingredients went along." : ""}`, undo: back };
      },
      async change(m, to) {
        now(m.id);
        const key = dinnerKey(m.id), was = valueAt(key) as DinnerValue, moves = to.date !== undefined && to.date !== was.date;
        if (moves && dayFull(readDinners(all()), to.date ?? "")) throw problem(`A day holds up to ${DAY_MAX} entries.`, "conflict");
        // A moved dinner goes to the end of its new day.
        const made: DinnerValue = { ...was, ...(moves ? { date: to.date ?? was.date, at: Date.now() } : {}), ...(to.servings ? { serves: to.servings } : {}) };
        await send([{ op: "set", id: key, value: made, base: was }]);
        return {
          message: moves ? `Moved ${m.name} to ${dayInWords(made.date, today)}.` : `${m.name} is now for ${made.serves}.`,
          undo: async () => { const cur = valueAt(key); if (!same(cur, made)) throw problem(CHANGED, "conflict"); await send([{ op: "set", id: key, value: was, base: cur }]); },
        };
      },
      async remove(m) {
        now(m.id);
        const gone = removeOps(all(), new Set([m.id])).flatMap((o): DinnersOp[] => { const value = valueAt(o.id); return value ? [{ op: "set", id: o.id, value }] : []; });
        await send(gone.map((o) => ({ op: "del", id: o.id })));
        return { message: `Took ${m.name} off ${dayInWords(m.date, today)}.`, undo: () => send(gone) };
      },
      async takeOn(m, on) {
        const d = now(m.id), key = cookKey(m.id, meId), say = (yes: boolean): Promise<void> => send([yes ? { op: "set", id: key, value: { name: me.name } } : { op: "del", id: key }]);
        if (mine(d, meId) !== on) await say(on);
        return { message: on ? `You cook ${d.name}, ${dayInWords(d.date, today)}.` : `You do not cook ${d.name} any more.`, undo: () => say(!on) };
      },
      async needs() {
        const { items } = await call("cookbook.basics.get.v1", {}), days = dinners.filter((d) => d.date >= week.from && d.date <= week.to && d.dish).sort((a, b) => (a.date === b.date ? a.at - b.at : a.date < b.date ? -1 : 1));
        const leftOut = days.filter((d) => stateOf(d) === "new").flatMap((d) => (d.dish ? needsOf(d.dish, d.serves ?? d.dish.serves, {}, {}, items).leftOut : []));
        return { meals: days.map((d) => neededOf(d, today)), leftOut: [...new Set(leftOut)] };
      },
      async shop(ids) {
        if (!shopping) throw problem("The shared list is still opening. Try again in a moment.");
        const { items } = await call("cookbook.basics.get.v1", {}), chosen = ids.map(now).filter((d) => stateOf(d) !== "nothing");
        const each = chosen.map((d) => ({ d, src: `meal:${d.id}`, serves: d.serves ?? 1, ...needsOf(d.dish ?? { name: d.name, serves: 1, ingredients: [] }, d.serves ?? 1, { src: `meal:${d.id}`, day: d.date }, {}, items) }));
        const { put, back } = await shopping.bring(each.flatMap((e) => e.needs), each.map((e) => e.src));
        // On the list first: a mark without the things would say they are there.
        try { await send(each.map((e) => ({ op: "set", id: shoppedKey(e.d.id), value: { serves: e.serves } }))); } catch (e) { await back(); throw e; }
        return {
          message: neededText(put, chosen.map((d) => d.name), [], [...new Set(each.flatMap((e) => e.leftOut))]) || `There is nothing to buy for ${counted(chosen.length, "dish", "dishes")}.`,
          undo: async () => { await back(); await send(each.map((e) => (e.d.shopped === undefined ? { op: "del", id: shoppedKey(e.d.id) } : { op: "set", id: shoppedKey(e.d.id), value: { serves: e.d.shopped } }))); },
        };
      },
    },
  };
}
