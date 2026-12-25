// The dishes the team workspace or project in front keeps together (teamDishes.ts has the rules), and every change to them. In a
// personal workspace nothing is opened.
import { type CollabScope, mini } from "@mini/sdk";
import { useMemo } from "preact/hooks";
import { type DishOut, dishOut } from "./answers";
import { call, type Done } from "./api";
import { type SharedDish, toShare } from "./dinners";
import { type Dish, readDish } from "./dish";
import { counted, listed } from "./sentences";
import { myName, type Person, same } from "./shared";
import { lostWishes, readTeamDishes, TEAM_DISHES, TEAM_DISHES_MAX, type TeamDish, teamDishKey, teamDishProblem, type TeamEntry, type TeamOp, type TeamRow, type TeamValue, wishKey } from "./teamDishes";
import { told } from "./told";
import { asRead, CHANGED, justGone, placeName, problem, putBack, roomError, undoError, useTeamRoom } from "./useTeamRoom";

export interface TeamDishes {
  /** The workspace's or project's name. */
  place: string;
  /** Null until the Portal, or what this device kept, has answered. */
  dishes: readonly TeamDish[] | null;
  me: string;
  mayWrite: boolean;
  live: boolean;
  offline: boolean;
  unreachable: boolean;
  /** A dish of the team as it reads, for as many as asked. */
  dish: (id: string, servings?: number) => DishOut | null;
  /** The dish itself, for a dinner. */
  value: (id: string) => SharedDish | null;
  /** Which of them is this dish of the person's own. */
  of: (own: string) => string | undefined;
  /** Shares the person's own dishes. One they shared before takes the place of its older version. */
  share: (own: readonly string[]) => Promise<Done>;
  wish: (dish: Pick<TeamRow, "id" | "name">, on: boolean) => Promise<Done>;
  takeOff: (dish: Pick<TeamRow, "id" | "name">) => Promise<Done>;
}

const newId = (): string => crypto.randomUUID().replaceAll("-", "").slice(0, 14);
export const GONE_DISH = "That is not among the shared dishes any more.";
const HIDDEN_STEPS = "Its steps are too long to share, so only the ingredients went along.";

/** One of the person's own dishes, as others may see it. */
export async function ownDish(id: string): Promise<SharedDish> {
  const dish = readDish(await mini.kv.get<unknown>(`dish:${id}`));
  if (!dish) throw problem("That dish is not here any more.", "not_found");
  const shared = toShare(dish);
  if (!shared) throw problem(`${dish.name} is too long to share. Write its name down instead.`);
  return shared;
}
/** A shared dish as the pages read one: without notes and tags. */
export const wholeDish = (id: string, d: SharedDish): Dish => ({ v: 1, id, tags: [], at: 0, name: d.name, serves: d.serves, ingredients: d.ingredients, steps: d.steps, ...(d.minutes ? { minutes: d.minutes } : {}), ...(d.source ? { source: d.source } : {}) });
/** Keeps a shared dish among the person's own. */
export async function keepDish({ name, serves, minutes, ingredients, steps, source }: SharedDish): Promise<Done> {
  const r = await call("cookbook.dish.add.v1", { name, serves, ingredients, steps, ...(minutes ? { minutes } : {}), ...(source ? { source } : {}) });
  return { message: `${r.dish.name} is in your dishes now.`, undo: r.undo };
}

/** What Mini calls the shared dish at `key` (TeamDish.tsx). */
const shownKey = (key: string): string => `dish:${key.slice(2)}`;
/** It is no longer shared: Mini lets go of its name in what it keeps for the team. */
const tookBack = (key: string): void => { mini.shared?.gone?.(shownKey(key)); };

/** Undefined in a personal workspace. */
export function useTeamDishes(team: CollabScope | undefined): TeamDishes | undefined {
  const { room, rs, unopened } = useTeamRoom<TeamValue>(TEAM_DISHES, team?.key, teamDishProblem);
  const entries = rs.entries as readonly TeamEntry[], known = !!room && rs.status !== "loading";
  const dishes = useMemo(() => (known ? readTeamDishes(entries) : null), [known, entries]);
  if (!team?.self) return undefined;
  const me: Person = { id: team.self.id, name: myName(team.self.name) };

  const all = (): readonly TeamEntry[] => { if (!room) throw problem("The shared dishes are still opening. Try again in a moment."); return room.entries() as readonly TeamEntry[]; };
  const plain = (e: unknown): Error => roomError(e, "cookbook");
  const send = async (ops: TeamOp[]): Promise<void> => { if (!room || !ops.length) return; try { await room.batch(ops); } catch (e) { throw plain(e); } };
  const valueAt = (id: string): TeamValue | undefined => room?.get(id)?.value;
  const find = (id: string): TeamDish | undefined => dishes?.find((d) => d.id === id);

  return {
    place: placeName(team), dishes, me: me.id, live: rs.status === "live", offline: rs.status === "offline", unreachable: unopened,
    mayWrite: !!room && !rs.readOnly && rs.status !== "access-removed" && rs.status !== "closed",
    dish(id, servings) { const d = find(id); return d ? dishOut(wholeDish(id, d.dish), servings) : null; },
    value: (id) => find(id)?.dish ?? null,
    of: (own) => dishes?.find((d) => d.who.id === me.id && d.own === own)?.id,
    async share(own) {
      const fresh = await Promise.all(own.map(async (id) => ({ own: id, dish: await ownDish(id) }))), have = readTeamDishes(all());
      const made = fresh.map(({ own: from, dish }) => {
        const was = have.find((d) => d.who.id === me.id && d.own === from), key = teamDishKey(was?.id ?? newId());
        return { key, was: valueAt(key), value: { ...dish, who: me, own: from } };
      });
      if (have.length + made.filter((m) => !m.was).length > TEAM_DISHES_MAX) throw problem(`The team can keep up to ${TEAM_DISHES_MAX} dishes together. Take some off first.`, "conflict");
      await send([...lostWishes(all(), (id) => justGone(room, teamDishKey(id))), ...made.map((m): TeamOp => ({ op: "set", id: m.key, value: m.value }))]);
      told({ dishes: made.every((m) => m.was) ? "shared a newer version of a dish" : made.length === 1 ? "shared a dish" : `shared ${made.length} dishes` });
      const [one] = fresh, newer = made.length === 1 && made[0]?.was, what = fresh.length <= 3 ? listed(fresh.map((f) => f.dish.name)) : counted(fresh.length, "dish", "dishes");
      return {
        message: `${newer ? `Your newest ${what} is shared now.` : `Shared ${what}.`}${fresh.length === 1 && one?.dish.short ? ` ${HIDDEN_STEPS}` : ""}`,
        undo: async () => {
          const still = made.filter((m) => same(valueAt(m.key), m.value));
          if (!still.length) throw problem(CHANGED, "conflict");
          try { await room?.batch(still.map((m): TeamOp => (m.was ? { op: "set", id: m.key, value: m.was, ...asRead(room, m.key) } : { op: "del", id: m.key, ...asRead(room, m.key) }))); } catch (e) { throw plain(undoError(e)); }
          for (const m of still) if (!m.was) tookBack(m.key);
        },
      };
    },
    async wish({ id, name }, on) {
      if (!valueAt(teamDishKey(id))) throw problem(GONE_DISH, "not_found");
      const key = wishKey(id, me.id), say = (yes: boolean): Promise<void> => send([yes ? { op: "set", id: key, value: { name: me.name } } : { op: "del", id: key }]);
      await say(on);
      return { message: on ? `Whoever plans the week sees that you would like ${name}.` : `You took back your wish for ${name}.`, undo: () => say(!on) };
    },
    async takeOff({ id, name }) {
      const key = teamDishKey(id), value = valueAt(key);
      if (!value) throw problem(GONE_DISH, "not_found");
      await send([{ op: "del", id: key, ...asRead(room, key) }]);
      told({ dishes: "took a dish off" });
      tookBack(key);
      return { message: `Took ${name} off the shared dishes.`, undo: async () => { try { await putBack(room, [{ id: key, value }]); mini.shared?.did?.("put it back", { key: shownKey(key), title: name }); } catch (e) { throw plain(e); } } };
    },
  };
}
