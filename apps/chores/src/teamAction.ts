// "Mark the bins done" for a chore the team shares, asked of the agent: the same changes the buttons make (useShared.ts), in a room
// that is opened for this one request. Everybody in the workspace or project sees them, so Mini asks the person first.
import { mini, type CollabRoom } from "@mini/sdk";
import { type ChoreFields, findByName, parsePast, problem, type PutOffBy } from "./core";
import { dateText, fullDate, isDay, localDay } from "./days";
import { doneId, entryProblem, handFor, handId, myName, noteId, onItFor, onItId, type Person, readShared, ROOM, type SharedChore, type SharedEntry, type SharedValue } from "./shared";
import { TEAM_WORDS } from "@mini/sdk/teamCopy";
import { type TeamChore, teamList } from "./teamGlance";
import { type Back, goneOf, sharedChanges, type SharedChanges, type SharedFields } from "./useShared";
import { placeName } from "./useTeamRoom";

export const TEAM_CHANGE = "chores.team.change.v1";
export const TEAM_ADD = "chores.team.add.v1";
export const DOES = ["done", "not-done", "put-off", "not-put-off", "on-it", "not-on-it", "ask-for-help", "stop-asking", "help", "stop-helping", "leave-note", "remove-note", "join", "leave", "take-out", "pass-turn", "away", "not-away"] as const;
type Does = (typeof DOES)[number];
interface Ask { do?: unknown; name?: unknown; key?: unknown; date?: unknown; note?: unknown; by?: unknown; from?: unknown; until?: unknown; person?: unknown }
export interface TeamChanged { message: string; place: string; chore?: TeamChore; untrusted: typeof TEAM_WORDS }

type Room = CollabRoom<SharedValue, never>;
/** Reaching the team, and what was read of the room by then. */
const REACH_MS = 10_000;

function live(room: Room): Promise<void> {
  return new Promise((ok, no) => {
    const offs: (() => void)[] = [], end = (e?: Error) => { clearTimeout(timer); for (const off of offs) off(); if (e) no(e); else ok(); };
    const look = () => { if (room.status === "live") end(); else if (room.status === "access-removed") end(problem("These chores are not shared with the person any more.")); };
    const timer = setTimeout(() => end(problem("Mini cannot reach your team just now. Try again when you are back online.")), REACH_MS);
    offs.push(room.subscribe("status", look));
    look();
  });
}

interface At { room: Room; place: string; me: { id: string; name: string }; today: string; list: SharedChore[]; changes: SharedChanges }
/** Opens the team's list, as it is now, for `work`, and closes it after. */
async function withTeam<T>(work: (at: At) => Promise<T>): Promise<T> {
  const scope = (() => { try { return mini.collab?.scope(); } catch { return undefined; } })();
  if (!scope?.self || scope.kind === "personal") throw problem("There is no team in a personal workspace, so there are no shared chores here.", "not_found");
  let room: Room;
  try { room = await mini.collab.room<SharedValue, never>(ROOM, { validate: entryProblem, presenceMs: 0 }); } catch { throw problem("Mini cannot reach your team just now. Try again when you are back online."); }
  try {
    if (room.scope.key !== scope.key) throw problem("The workspace changed meanwhile. Try again.", "conflict");
    await live(room);
    if (room.readOnly) throw problem("The person can look at these chores but not change them.");
    const today = localDay(Date.now()), entries = room.entries() as SharedEntry[], me = { id: scope.self.id, name: myName(scope.self.name) }, list = readShared(entries, me.id, today);
    return await work({ room, place: placeName(scope), me, today, list, changes: sharedChanges({ quiet: true, room, me, list, entries, gone: goneOf(entries), today }) });
  } finally { room.close(); }
}

const text = (v: unknown): string => (typeof v === "string" ? v : "");
function which(list: readonly SharedChore[], { key, name }: Ask): SharedChore {
  const hit = typeof key === "string" && key ? list.find((c) => c.chore.id === key) : undefined;
  if (hit) return hit;
  if (text(name).trim()) { const { id } = findByName(list.map((c) => c.chore), text(name)), c = list.find((x) => x.chore.id === id); if (c) return c; }
  throw problem(key ? "That chore is not shared any more." : "Say which chore, by its name.", key ? "not_found" : "invalid_input");
}

/** Someone in the line, by their name or a part of it that fits only them. */
function personOf(all: readonly Person[], said: string, which = "who gets the turn", those = "It can go to"): Person {
  const q = said.trim().toLowerCase(), exact = all.filter((p) => p.name.toLowerCase() === q), hits = exact.length ? exact : all.filter((p) => q && p.name.toLowerCase().includes(q)), [one] = hits;
  if (one && hits.length === 1) return one;
  throw problem(`${hits.length ? `Several people fit “${said.trim()}”.` : `Say ${which}, by name.`} ${those} ${all.map((p) => p.name).join(", ")}.`);
}

const BY: readonly PutOffBy[] = ["few-days", "week", "month"];
type Said = [done: Promise<Back | undefined>, words: string];

/** The one change that was asked for, and how it reads once it is there. */
function make(does: Does, ask: Ask, c: SharedChore, { changes, me, today, room }: At): Said {
  const { name } = c.chore, quoted = `“${name}”`, note = text(ask.note);
  const mine = (id: string, none: string) => { if (!room.get(id)) throw problem(none, "not_found"); };
  const day = (d: string) => (d === today ? "today" : `on ${dateText(d, today)}`);
  /** The day it was done, "today" and "yesterday" too. */
  const past = () => (ask.date === undefined ? today : parsePast(ask.date, today));
  switch (does) {
    case "done": { const on = past(); return [changes.done(c, on, note), `Marked ${quoted} done${on === today ? "" : ` ${day(on)}`}.`]; }
    case "not-done": {
      const on = past(), had = room.get(doneId(c.chore.id, on, me.id));
      if (!had) throw problem(`The person did not mark ${quoted} done ${day(on)}. Only their own entry can be taken back.`, "not_found");
      return [changes.changeDone(c, on, null), `Took back that ${quoted} was done ${day(on)}.`];
    }
    case "put-off": {
      const by = BY.find((b) => b === ask.by);
      if (!by === (ask.date === undefined)) throw problem("Say how long to put it off with by, or until which day with date. Give one of them.");
      return [changes.putOff(c, by ?? { to: text(ask.date) }), `Put ${quoted} off.`];
    }
    case "not-put-off": if (!c.facts.putOff) throw problem(`${quoted} is not put off.`, "conflict"); return [changes.putOff(c, null), `${quoted} is due on its usual day again.`];
    case "on-it": if (onItFor(c, me.id) === undefined) throw problem(c.row.doneToday ? `${quoted} is done already.` : `Nobody can be on ${quoted} now.`, "conflict"); return [changes.onIt(c, true), `Said that the person is doing ${quoted} now.`];
    case "not-on-it": mine(onItId(c.chore.id, me.id), `The person is not on ${quoted} now.`); return [changes.onIt(c, false), `Took back that the person is doing ${quoted} now.`];
    case "ask-for-help": if (handFor(c, me.id) !== "ask-hand") throw problem(c.asks?.by.id === me.id ? "The person asked already." : `It is not the person's turn on ${quoted}, so there is nothing to ask help with.`, "conflict"); return [changes.askForHand(c, note), `Asked if someone else can do ${quoted} this time.`];
    case "stop-asking": if (c.asks?.by.id !== me.id) throw problem(c.helps?.id === me.id ? `${c.turn?.name} does it for the person already.` : `The person does not ask for help with ${quoted}.`, "conflict"); return [changes.askForHand(c, null), `Nobody is asked to do ${quoted} for the person any more.`];
    case "help": return [changes.help(c, true), `The person does ${quoted} this time${c.asks ? ` for ${c.asks.by.name}` : ""}.`];
    case "stop-helping": mine(handId(c.chore.id, me.id), `The person does not do ${quoted} for someone else.`); return [changes.help(c, false), `The person does not do ${quoted} for someone else after all.`];
    case "leave-note": return [changes.leaveNote(c, note), `Left a note on ${quoted} for whoever does it next.`];
    case "remove-note": mine(noteId(c.chore.id, me.id), `The person has no note on ${quoted}.`); return [changes.leaveNote(c, null), `Took the person's note off ${quoted}.`];
    case "join": if (c.line.some((p) => p.id === me.id)) throw problem(`The person takes turns on ${quoted} already.`, "conflict"); return [changes.join(c), `The person takes turns on ${quoted} now.`];
    case "leave": if (!c.line.some((p) => p.id === me.id)) throw problem(`The person does not take turns on ${quoted}.`, "conflict"); return [changes.leave(c), `The person does not take turns on ${quoted} any more.`];
    case "take-out": {
      const others = c.line.filter((p) => p.id !== me.id);
      if (!others.length) throw problem(`Nobody else takes turns on ${quoted}.`, "conflict");
      const who = personOf(others, text(ask.person), "who no longer takes turns", "Taking turns:");
      return [changes.takeOut(c, who), `${who.name} does not take turns on ${quoted} any more. They can join again.`];
    }
    case "pass-turn": {
      if (c.turn?.id !== me.id) throw problem(`It is not the person's turn on ${quoted}.`, "conflict");
      const others = c.line.filter((p) => p.id !== me.id && !c.back.has(p.id));
      if (!others.length) throw problem(`Nobody else takes turns on ${quoted} just now. Ask for help with it in place of that.`, "conflict");
      const to = personOf(others, text(ask.person));
      return [changes.pass(c, to), `Passed the turn on ${quoted} to ${to.name}.`];
    }
    default: throw problem(`Say what to do: ${DOES.join(", ")}.`);
  }
}

export function changeTeamChore(input: unknown): Promise<TeamChanged> {
  const ask = (input ?? {}) as Ask, does = DOES.find((d) => d === ask.do);
  if (!does) return Promise.reject(problem(`Say what to do: ${DOES.join(", ")}.`));
  return withTeam(async (at) => {
    const { place, today } = at, seen = `Everyone in ${place} can see it.`;
    if (does === "away" || does === "not-away") {
      const from = ask.from === undefined ? today : text(ask.from), until = text(ask.until);
      if (does === "away" && !(isDay(from) && isDay(until))) throw problem("Give the day they are back with until, like 2026-11-02, and the first day away with from.");
      await at.changes.setAway(does === "away" ? { from, until } : null);
      return { message: `${does === "away" ? `The person is away from ${fullDate(from)} and back on ${fullDate(until)}. Their turns are passed over until then.` : "The person is not away any more."} ${seen}`, place, untrusted: TEAM_WORDS };
    }
    const c = which(at.list, ask), [done, words] = make(does, ask, c, at);
    await done;
    return { message: `${words} ${seen}`, place, ...(rowNow(at, c.chore.id)), untrusted: TEAM_WORDS };
  });
}

/** The chore as the room holds it after the change, in the words of `chores.team.v1`. */
function rowNow({ room, me, place, today }: At, id: string): { chore?: TeamChore } {
  const entries = room.entries().map((e) => ({ id: e.id, value: e.value, seq: e.seq, by: e.by, at: e.at }));
  const chore = teamList({ me: me.id, name: place, day: today, entries }, today).chores.find((x) => x.key === id);
  return chore ? { chore } : {};
}

export function addTeamChore(input: unknown): Promise<TeamChanged> {
  const { name, rhythm, place, notes, months, lastDone, parts } = (input ?? {}) as ChoreFields & { lastDone?: unknown; parts?: unknown };
  if (parts !== undefined && !(Array.isArray(parts) && parts.every((p) => typeof p === "string"))) return Promise.reject(problem("Give the parts as a list of short names."));
  const fields: SharedFields & { lastDone?: unknown } = { name, rhythm, place, notes, months, lastDone, ...(parts ? { parts: (parts as string[]).join("\n") } : {}) };
  return withTeam(async (at) => {
    const made = await at.changes.add(fields);
    return { message: `Added “${made.name}” to the chores that ${at.place} shares. Nobody takes turns on it until they join it themselves.`, place: at.place, ...rowNow(at, made.id), untrusted: TEAM_WORDS };
  });
}
