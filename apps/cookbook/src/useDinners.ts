// The dinners of the team workspace or project in front (dinners.ts has the rules), and every change to them. In a personal
// workspace nothing is opened.
import type { CollabScope } from "@mini/sdk";
import { useMemo } from "preact/hooks";
import { type DishOut, dishOut } from "./answers";
import { call, type Done, type WeekPlan } from "./api";
import { dayInWords } from "./days";
import {
  BRING_MAX, bringKey, cookKey, type CookValue, dayFull, dinnerOf, type Dinner, dinnerKey, haveKey, LEFT_MAX, LEFT_TO_MAX, leftKey, leftOvers, type LeftValue, spokenFor, mayThank, thanksKey, thanksLines, DINNERS, DINNERS_MAX, dinnerProblem, type DinnersEntry, dinnersOut, type DinnersOp, dishKey, eatKey, type EatValue, GUESTS_MAX, type DinnersValue, type DinnerValue, type NewDinner, lostOps, mine, neededOf, type PlannedWeek, planOps,
  readDinners, removeOps, roomFor, shoppedKey, stateOf,
} from "./dinners";
import { oneLine } from "./dish";
import { clashText, dinnerClashes, type Eater } from "./notEaten";
import { DAY_MAX } from "./plan";
import { counted, neededText } from "./sentences";
import { myName, type Person, same } from "./shared";
import { needsOf } from "./shopping";
import { clock, isClock } from "./remind";
import { told } from "./told";
import type { NotEaten } from "./useNotEaten";
import type { SharedShopping } from "./useSharedList";
import { asRead, CHANGED, codeOf, justGone, placeName, problem, putBack, roomError, stayed, undoError, useTeamRoom } from "./useTeamRoom";
import { keepDish, ownDish, type TeamDishes, wholeDish } from "./useTeamDishes";

export interface SharedDinners {
  /** The workspace's or project's name. */
  place: string;
  /** Null until the Portal, or what this device kept, has answered. */
  plan: Omit<WeekPlan, "open" | "cook"> | null;
  /** All of them, also those of other weeks. */
  all: readonly Dinner[];
  live: boolean;
  offline: boolean;
  unreachable: boolean;
  /** The dish of a dinner, and which day it is for. Null when that dinner is not there, or not any more. */
  dish: (dinner: string, servings?: number) => { dish: DishOut; date: string; short: boolean } | null;
  /** Puts dinners of the person's own week on this one, and answers with the way back. */
  take: (meals: readonly { date: string; name: string; dish: string | null; servings: number | null }[]) => Promise<() => Promise<void>>;
  /** Plans one of the team's dishes on each of these days. */
  fill: (list: readonly { date: string; dish: string; servings: number }[]) => Promise<Done>;
  /** Plans these dinners again, each with its dish, on another day. */
  again: (list: readonly { id: string; date: string }[]) => Promise<Done>;
  /** Keeps the dish of a dinner among the person's own. */
  keep: (dinner: string) => Promise<Done>;
}

const NOBODY: readonly Eater[] = [];
const GONE = "That is not on the shared week any more.";
const newId = (): string => crypto.randomUUID().replaceAll("-", "").slice(0, 14);
const plain = (e: unknown): Error => roomError(e, "week");

/** Undefined in a personal workspace. `from`: the first of the seven days on screen. */
export function useDinners(team: CollabScope | undefined, shopping: SharedShopping | undefined, pot: TeamDishes | undefined, eaters: NotEaten | undefined, from: string, today: string): SharedDinners | undefined {
  const { room, rs, unopened } = useTeamRoom<DinnersValue>(DINNERS, team?.key, dinnerProblem);
  const entries = rs.entries as readonly DinnersEntry[], meId = team?.self?.id ?? "", known = !!room && rs.status !== "loading", people = eaters?.people ?? NOBODY;
  const dinners = useMemo(() => (known ? readDinners(entries) : []), [known, entries]);
  const week = useMemo((): PlannedWeek | null => (known ? dinnersOut(dinners, from, meId, today, (d) => clashText(dinnerClashes(people, d), meId)) : null), [known, dinners, from, meId, today, people]);
  if (!team?.self) return undefined;
  const me: Person = { id: meId, name: myName(team.self.name) };

  const all = (): readonly DinnersEntry[] => { if (!room) throw problem("The shared week is still opening. Try again in a moment."); return room.entries() as readonly DinnersEntry[]; };
  const send = async (ops: DinnersOp[]): Promise<void> => { if (!room || !ops.length) return; try { await room.batch(ops); } catch (e) { throw plain(e); } };
  const now = (id: string): Dinner => { const d = readDinners(all()).find((x) => x.id === id); if (!d) throw problem(GONE, "not_found"); return d; };
  const valueAt = (id: string): DinnersValue | undefined => room?.get(id)?.value;
  /** The way back to what these entries say now. */
  const backTo = (keys: string[]): DinnersOp[] => keys.map((id): DinnersOp => { const value = valueAt(id); return value ? { op: "set", id, value } : { op: "del", id }; });
  /** Takes dinners off as they read here, each with its dish. The dish goes after its dinner: the Portal judges every entry on its own,
   *  and a dinner that a teammate changed just then keeps its dish. Without a connection the dish waits for `lostOps`. */
  const takeOff = async (ids: readonly string[]): Promise<void> => {
    let refused: unknown;
    try { await room?.batch(ids.map((id) => ({ op: "del", id: dinnerKey(id), ...asRead(room, dinnerKey(id)) }))); } catch (e) { refused = e; }
    const gone = ids.map(dishKey).filter((key, i) => valueAt(key) && justGone(room, dinnerKey(ids[i] ?? "")));
    if (gone.length) await room?.batch(gone.map((key) => ({ op: "del", id: key, ...asRead(room, key) }))).catch(() => { /* `lostOps` clears it */ });
    if (refused) throw refused;
  };
  /** Several new dinners in one go. Dinners from long ago make room for them. `fresh`: the ones that are there now, which leaves out a named one that somebody else planned in the same moment. */
  const add = async (fresh: NewDinner[], idOf: (d: NewDinner) => string | undefined = () => undefined): Promise<{ fresh: NewDinner[]; back: () => Promise<void> }> => {
    const have = readDinners(all()), old = roomFor(have, fresh.length, today);
    if (!old) throw problem(`The shared week holds up to ${DINNERS_MAX} dinners. Take some off first.`, "conflict");
    for (const date of new Set(fresh.map((d) => d.date))) if (dayFull(have, date, fresh.filter((d) => d.date === date).length)) throw problem(`A day holds up to ${DAY_MAX} entries.`, "conflict");
    let made = fresh.map((d) => { const id = idOf(d); return { id: id ?? newId(), d, ...(id ? { only: true } : {}) }; });
    const ops: DinnersOp[] = [...lostOps(all(), today, (id) => justGone(room, dinnerKey(id))), ...removeOps(all(), old), ...made.flatMap(({ id, d, only }) => planOps(id, d).map((o) => (only ? { ...o, ifSeq: 0 } : o)))], taken = new Set<string>();
    // The Portal judges every entry on its own: with one of them refused, the others are planned all the same.
    try { await room?.batch(ops, { onApplied: (i) => { const op = ops[i]; if (op) taken.add(op.id); } }); } catch (e) {
      const there = made.filter((m) => taken.has(dinnerKey(m.id)));
      if (codeOf(e) !== "collab_conflict" || !there.length) throw plain(e);
      made = there;
    }
    const put = new Map(made.map((m) => [m.id, valueAt(dinnerKey(m.id))]));
    return {
      fresh: made.map((m) => m.d),
      // What a teammate moved or changed since, or will cook, eat or bring something to, is theirs too by now.
      async back() {
        const here = readDinners(all()).filter((d) => put.has(d.id)), ours = here.filter((d) => same(valueAt(dinnerKey(d.id)), put.get(d.id)) && ![...d.cooks, ...d.eats.yes, ...d.brings].some((p) => p.id !== meId));
        try { await takeOff(ours.map((d) => d.id)); } catch (e) { if (codeOf(e) !== "collab_conflict") throw plain(e); }
        // Those a teammate changed in this very moment stay too.
        const kept = here.length - ours.filter((d) => !valueAt(dinnerKey(d.id))).length;
        if (kept) throw stayed(kept, put.size);
      },
    };
  };

  const planned = async (fresh: NewDinner[], idOf?: (d: NewDinner) => string | undefined): Promise<Done> => {
    const { fresh: there, back } = await add(fresh, idOf), [one] = there, late = fresh.length - there.length;
    told({ dinners: there.length === 1 ? "planned a dinner" : `planned ${there.length} dinners` });
    const said = one && there.length === 1 ? `Planned ${one.name}${one.serves ? ` for ${one.serves}` : ""}, ${dayInWords(one.date, today)}.` : `Planned ${counted(there.length, "dinner")}.`;
    return { message: late ? `${said} Someone else was first with ${late === 1 ? "one other" : `${late} others`}, so theirs ${late === 1 ? "stays" : "stay"}.` : said, undo: back };
  };

  return {
    place: placeName(team), all: dinners, live: rs.status === "live", offline: rs.status === "offline", unreachable: unopened,
    dish(id, servings) {
      const d = dinners.find((x) => x.id === id);
      return d?.dish ? { dish: dishOut(wholeDish(id, d.dish), servings ?? d.serves), date: d.date, short: !!d.dish.short } : null;
    },
    async take(meals) {
      const fresh = await Promise.all(meals.map(async (m, i): Promise<NewDinner> => {
        const dish = m.dish ? await ownDish(m.dish) : undefined;
        const of = m.dish ? pot?.of(m.dish) : undefined;
        return { date: m.date, at: Date.now() + i, name: m.name, ...(dish ? { serves: m.servings ?? dish.serves, dish } : {}), ...(of ? { from: of } : {}) };
      }));
      return (await add(fresh)).back;
    },
    async fill(list) {
      const fresh = list.map(({ date, dish: id, servings }, i): NewDinner => {
        const dish = pot?.value(id);
        if (!dish) throw problem("One of these is not among the shared dishes any more. Look at them again.", "not_found");
        return { date, at: Date.now() + i, name: dish.name, serves: servings, dish, from: id };
      });
      // Two people who fill the same day at once, or one who is offline: the day has one name, so the second one hears of the first.
      const used = new Set(all().map((e) => dinnerOf(e.id)?.dinner));
      return planned(fresh, (d) => { const id = `fill-${d.date}`; return used.has(id) ? undefined : id; });
    },
    async again(list) {
      const fresh = list.map(({ id, date }, i) => { const { name, serves, dish, from } = now(id); return { id, d: { date, at: Date.now() + i, name, ...(serves ? { serves } : {}), ...(dish ? { dish } : {}), ...(from ? { from } : {}) } satisfies NewDinner }; });
      // The same of two people who repeat a week at once. One that was itself planned again goes by the first, or its name would grow each week.
      const used = new Set(all().map((e) => dinnerOf(e.id)?.dinner));
      const ids = new Map(fresh.map(({ id, d }) => { const as = `again-${id.replace(/^again-(.+)-\d{4}-\d\d-\d\d$/, "$1")}-${d.date}`, free = !used.has(as); used.add(as); return [d, free ? as : undefined] as const; }));
      return planned(fresh.map((x) => x.d), (d) => ids.get(d as (typeof fresh)[number]["d"]));
    },
    async keep(id) {
      const { dish } = now(id);
      if (!dish) throw problem(GONE, "not_found");
      return keepDish(dish);
    },
    plan: week && {
      week,
      mayWrite: !!room && !rs.readOnly && rs.status !== "access-removed" && rs.status !== "closed",
      async plan(date, what) {
        // One of the team's dishes, or one of the person's own. From which of the team's it is meets the wishes for it.
        const id = "dish" in what ? what.dish : "", theirs = id ? pot?.value(id) : null, dish = theirs ?? (id ? await ownDish(id) : undefined), from = theirs ? id : pot?.of(id);
        const name = dish?.name ?? ("text" in what ? oneLine(what.text) : ""), serves = dish && (("dish" in what ? what.servings : undefined) ?? dish.serves);
        if (!name) throw problem("Say what to plan: a dish, or text like “Leftovers”.");
        const { back } = await add([{ date, at: Date.now(), name, ...(dish ? { serves, dish } : {}), ...(from ? { from } : {}) }]);
        told({ dinners: "planned a dinner" });
        return { message: `Planned ${name}${serves ? ` for ${serves}` : ""}, ${dayInWords(date, today)}.${dish?.short && !theirs ? " Its steps are too long to share, so only the ingredients went along." : ""}`, undo: back };
      },
      async change(m, to) {
        now(m.id);
        const key = dinnerKey(m.id), was = valueAt(key) as DinnerValue, moves = to.date !== undefined && to.date !== was.date;
        if (moves && dayFull(readDinners(all()), to.date ?? "")) throw problem(`A day holds up to ${DAY_MAX} entries.`, "conflict");
        // A moved dinner goes to the end of its new day.
        const made: DinnerValue = { ...was, ...(moves ? { date: to.date ?? was.date, at: Date.now() } : {}), ...(to.servings ? { serves: to.servings } : {}) };
        await send([{ op: "set", id: key, value: made, base: was }]);
        told({ dinners: moves ? "moved a dinner" : "changed how many a dinner is for" });
        return {
          message: moves ? `Moved ${m.name} to ${dayInWords(made.date, today)}.` : `${m.name} is now for ${made.serves}.`,
          undo: async () => { const cur = valueAt(key); if (!same(cur, made)) throw problem(CHANGED, "conflict"); await send([{ op: "set", id: key, value: was, base: cur }]); },
        };
      },
      async remove(m) {
        now(m.id);
        const was = [dinnerKey(m.id), dishKey(m.id)].flatMap((id) => { const value = valueAt(id); return value ? [{ id, value }] : []; });
        try { await takeOff([m.id]); } catch (e) { throw plain(e); }
        told({ dinners: "took a dinner off" });
        return { message: `Took ${m.name} off ${dayInWords(m.date, today)}.`, undo: async () => {
          // Back already, it is as a teammate has it. Its dish waits for it here when it was taken off without a connection.
          if (valueAt(dinnerKey(m.id)) && !same(valueAt(dinnerKey(m.id)), was[0]?.value)) throw problem(CHANGED, "conflict");
          try { await putBack(room, was); } catch (e) { throw plain(e); }
        } };
      },
      async takeOn(m, on) {
        const d = now(m.id), key = cookKey(m.id, meId), back = backTo([key]);
        if (mine(d, meId) !== on) await send([on ? { op: "set", id: key, value: { name: me.name } } : { op: "del", id: key }]);
        told({ dinners: on ? "will cook a dinner" : "will not cook a dinner after all" });
        return { message: on ? `You cook ${d.name}, ${dayInWords(d.date, today)}.` : `You do not cook ${d.name} any more.`, undo: () => send(back) };
      },
      async readyAt(m, at) {
        const d = now(m.id), key = cookKey(m.id, meId), back = backTo([key]);
        if (!mine(d, meId)) throw problem("Only who cooks it says when it is ready.", "forbidden");
        if (at && !isClock(at)) throw problem("Give a time, like 19:30.");
        const value: CookValue = { name: me.name, ...(at ? { ready: at } : {}) };
        await send([{ op: "set", id: key, value }]);
        told({ dinners: at ? "said when a dinner is ready" : "took back when a dinner is ready" });
        const what = `${d.name}, ${dayInWords(d.date, today)}`;
        return { message: at ? `${what}: ready about ${clock(at)}.` : `${what}: no time given any more.`, undo: () => send(back) };
      },
      async eat(m, yes) {
        const d = now(m.id), key = eatKey(m.id, meId), brings = bringKey(m.id, meId), back = backTo([key, brings]);
        // Who is not there brings nothing either.
        await send([yes === null ? { op: "del", id: key } : { op: "set", id: key, value: { name: me.name, date: d.date, in: yes } }, ...(!yes && valueAt(brings) ? [{ op: "del" as const, id: brings }] : [])]);
        const what = `for ${d.name}, ${dayInWords(d.date, today)}`;
        return { message: yes ? `You are in ${what}.` : yes === false ? `You are not in ${what}.` : `Took back your word ${what}.`, undo: () => send(back) };
      },
      async guests(m, n) {
        const d = now(m.id), key = eatKey(m.id, meId), back = backTo([key]), cooks = mine(d, meId);
        if (!Number.isInteger(n) || n < 0 || n > GUESTS_MAX) throw problem(`Choose a whole number from 1 to ${GUESTS_MAX}.`);
        // Whoever cooks is in without a word, so theirs is only about the guests.
        const value: EatValue = { name: me.name, date: d.date, in: true, ...(n ? { guests: n } : {}) };
        await send([!n && cooks ? { op: "del", id: key } : { op: "set", id: key, value }]);
        told({ dinners: n ? "brings guests to a dinner" : "brings no guests to a dinner after all" });
        return { message: `You bring ${n ? counted(n, "guest") : "no guests"} to ${d.name}, ${dayInWords(d.date, today)}.`, undo: () => send(back) };
      },
      async bring(m, text) {
        const what = oneLine(text), d = now(m.id), key = bringKey(m.id, meId), had = d.brings.some((b) => b.id === meId);
        if (!what && !had) throw problem("Say what you bring, like “salad”.");
        if (what.length > BRING_MAX) throw problem(`Keep it to ${BRING_MAX} characters.`);
        // Who brings something is there. Whoever cooks is already.
        const joins = !!what && !mine(d, meId) && !d.eats.yes.some((p) => p.id === meId), back = backTo([key, ...(joins ? [eatKey(m.id, meId)] : [])]);
        await send([what ? { op: "set", id: key, value: { name: me.name, date: d.date, what } } : { op: "del", id: key }, ...(joins ? [{ op: "set" as const, id: eatKey(m.id, meId), value: { name: me.name, date: d.date, in: true } }] : [])]);
        told({ dinners: what ? "brings something to a dinner" : "brings nothing to a dinner after all" });
        const where = `to ${d.name}, ${dayInWords(d.date, today)}`;
        return { message: what ? `You bring ${what} ${where}.` : `You bring nothing ${where}.`, undo: () => send(back) };
      },
      left: {
        all: leftOvers(dinners, meId, today),
        async say(m, portions) {
          const d = now(m.id), key = leftKey(m.id), was = valueAt(key) as LeftValue | undefined, what = `${d.name}, ${dayInWords(d.date, today)}`;
          if (!Number.isInteger(portions) || portions < 0 || portions > LEFT_MAX) throw problem(`Choose a whole number from 1 to ${LEFT_MAX}.`);
          // Changed, it is still the same food, so who said they have some keeps it.
          const made: LeftValue | undefined = portions ? { portions, date: d.date, said: d.left && was ? was.said : newId() } : undefined;
          const say = async (value: LeftValue | undefined): Promise<void> => { if (value) await room?.update(key, value); else if (valueAt(key)) await room?.batch([{ op: "del", id: key, ...asRead(room, key) }]); };
          try { await say(made); } catch (e) { throw plain(e); }
          told({ dinners: portions ? "said that some of a dinner is left over" : "said that nothing is left over any more" });
          return { message: portions ? `${what}: ${counted(portions, "portion")} left over.` : `${what}: nothing left over.`, undo: async () => {
            const cur = valueAt(key);
            if (made ? !cur || !same(cur, made) : cur) throw problem(CHANGED, "conflict");
            try { await say(was); } catch (e) { throw plain(undoError(e)); }
          } };
        },
        async have(m, n, to) {
          const d = now(m.id), key = haveKey(m.id, meId), back = backTo([key]), where = oneLine(to ?? ""), had = d.left?.have.find((p) => p.id === meId)?.n ?? 0;
          if (!Number.isInteger(n) || n < 0 || n > LEFT_MAX) throw problem(`Choose a whole number from 1 to ${LEFT_MAX}.`);
          if (where.length > LEFT_TO_MAX) throw problem(`Keep it to ${LEFT_TO_MAX} characters.`);
          /** How many this person can have: what is left after everyone, or after everyone who was first. */
          const room = (left: Dinner["left"], first = left?.have.length ?? 0): number => (left ? left.portions - spokenFor(left.have.filter((p, i) => p.id !== meId && i < first)) : 0);
          const short = (free: number): Error => problem(free > 0 ? `Only ${counted(free, "portion is", "portions are")} left.` : "Someone else has the last of it.", "conflict");
          if (n > had && room(d.left) < n) throw short(room(d.left));
          await send([n && d.left ? { op: "set", id: key, value: { name: me.name, said: d.left.said, ...(n > 1 ? { n } : {}), ...(where ? { to: where } : {}) } } : { op: "del", id: key }]);
          // Two may ask for the last of it in the same moment: whoever was later leaves it to the other, and so does whoever only wanted more.
          const { left } = now(m.id), before = had ? room(left) : room(left, left?.have.findIndex((p) => p.id === meId));
          if (n > had && left && before < n) { await send(back); throw short(before); }
          told({ dinners: n ? "has some of what was left over" : "left some of a dinner for others" });
          const many = n > 1 || where, forWhere = where ? ` for ${where}` : "";
          return { message: !n ? (had > 1 ? `Your ${had} portions of ${d.name} are for someone else.` : `The portion of ${d.name} is for someone else.`) : many ? `You have ${counted(n, "portion")} of ${d.name}${forWhere}.` : `You have a portion of ${d.name}.`, undo: async () => {
            // Left for others, it may be someone else's by now.
            const l = now(m.id).left;
            if (had > n && l && room(l) < had) throw short(0);
            await send(back);
          } };
        },
      },
      thanks: {
        all: thanksLines(dinners, meId, today),
        async say(m, on) {
          const d = now(m.id), key = thanksKey(m.id, meId), back = backTo([key]), who = d.cooks.length === 1 ? d.cooks[0]?.name : "everyone who cooked";
          if (on && !mayThank(d, meId, today)) throw problem("Nobody else is down as the cook of it any more.", "conflict");
          await send([on ? { op: "set", id: key, value: { name: me.name, date: d.date } } : { op: "del", id: key }]);
          told({ dinners: on ? "said thanks for a dinner" : "took back a thank you" });
          return { message: on ? `You thanked ${who} for ${d.name}.` : `Took back your thanks for ${d.name}.`, undo: () => send(back) };
        },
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
        try { await send(each.map((e) => ({ op: "set", id: shoppedKey(e.d.id), value: { serves: e.serves } }))); } catch (e) { await back().catch(() => { /* what a teammate changed since stays */ }); throw e; }
        told({ dinners: `put what ${counted(chosen.length, "dinner")} need${chosen.length === 1 ? "s" : ""} on the shopping list` });
        return {
          message: neededText(put, chosen.map((d) => d.name), [], [...new Set(each.flatMap((e) => e.leftOut))]) || `There is nothing to buy for ${counted(chosen.length, "dish", "dishes")}.`,
          undo: async () => {
            const kept = await back().then(() => undefined, (e: unknown) => { if (codeOf(e) !== "conflict") throw e; return e; });
            // A dinner keeps its mark while the list has something for it, and one that a teammate put on it since keeps theirs.
            const ours = each.filter((e) => !shopping.holds(e.src) || e.d.shopped !== undefined).map((e) => ({ key: shoppedKey(e.d.id), was: e.d.shopped, made: { serves: e.serves } })).filter((e) => same(valueAt(e.key), e.made));
            try { if (ours.length) await room?.batch(ours.map(({ key, was }) => (was === undefined ? { op: "del", id: key, ...asRead(room, key) } : { op: "set", id: key, value: { serves: was }, ...asRead(room, key) }))); } catch (e) { throw plain(undoError(e)); }
            if (kept) throw kept;
          },
        };
      },
    },
  };
}
