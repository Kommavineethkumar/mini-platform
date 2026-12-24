// What has to be done before a trip that is neither a booking nor a thing to pack: a visa, the neighbour, foreign money. On a shared trip
// one person does it (`who`), nobody does yet, or everyone who goes does it for themselves (`all`), each with a tick of their own (`did`). Pure.
import { line, LINE_MAX, parseDay, problem, type Teammate, type Todo, type TripTeam } from "./core";

/** The people as this needs them. Left out: a trip of one's own. */
type Team = Pick<TripTeam, "self" | "going"> | undefined;
/** As the view and the Agent get it. People are named by their ids among the trip's people. */
export interface TodoOut {
  id: string; text: string;
  /** Do it by this day. */
  day?: string;
  done: boolean;
  /** On a shared trip: who does it. Left out with `everyone` too: nobody yet. */
  who?: string;
  /** On a shared trip, when everyone who goes does it for themselves: who has, and who has not yet. */
  everyone?: { did: string[]; left: string[] };
}

export function withTodo(base: Todo, f: { text?: unknown; day?: unknown }): Todo {
  const next: Todo = { ...base };
  if (f.text !== undefined) next.text = line(f.text, LINE_MAX, "A thing to do");
  if (!next.text) throw problem("Say what has to be done, like “Renew my passport”.");
  if (f.day !== undefined) { const day = parseDay(f.day, "The day"); if (day) next.day = day; else delete next.day; }
  return next;
}
/** Who does it: one person, everyone for themselves, or nobody yet. Only `instead` takes it from somebody else. What was done starts over. */
export function withDoer(t: Todo, to: Teammate | "everyone" | null, self: string, instead = false): Todo {
  const { who, all, done: _done, did: _did, ...rest } = t;
  if (to === "everyone" ? all : to ? who?.id === to.id : !who && !all) return t;
  if (who && who.id !== self && !instead) throw problem(`${who.name} does it already.`, "conflict");
  return to === "everyone" ? { ...rest, all: true } : to ? { ...rest, who: { id: to.id, name: to.name } } : rest;
}
/** Done, or not after all. Only who does a thing says so; whoever did what nobody had taken is who does it. */
export function withDone(t: Todo, done: boolean, self: Teammate | undefined): Todo {
  const { done: was, ...rest } = t;
  if (!!was === done) return t;
  if (self && t.who && t.who.id !== self.id) throw problem(`${t.who.name} does it now.`, "conflict");
  if (self && t.all) throw problem("Everyone does this for themselves.", "conflict");
  return done ? { ...rest, done: true, ...(self ? { who: { id: self.id, name: self.name } } : {}) } : rest;
}

const didIt = (t: Todo, id: string): boolean => !!t.did?.some((p) => p.id === id);
/** Whether this person's part of it is done. */
export const doneFor = (t: Todo, self: string | undefined): boolean => (t.all && self ? didIt(t, self) : !!t.done);
/** Whether the person is the one to do it, and has not yet. */
export function isMine(t: Todo, team: Team): boolean {
  if (doneFor(t, team?.self.id)) return false;
  return !team || (t.all ? team.going.some((p) => p.id === team.self.id) : t.who?.id === team.self.id);
}
/** What this person has to think of: their own, and what nobody does yet. */
export const leftToDo = (all: readonly Todo[], team: Team): Todo[] => all.filter((t) => isMine(t, team) || (!!team && !t.who && !t.all));
/** "1 thing to do before you go" */
export const toDoText = (n: number): string => `${n} ${n === 1 ? "thing" : "things"} to do before you go`;

/** What has a day comes first, by that day; the rest in the order it was added. */
export const byDue = (a: Pick<Todo, "id" | "day">, b: Pick<Todo, "id" | "day">): number => (`${a.day ?? "9999"} ${a.id}` < `${b.day ?? "9999"} ${b.id}` ? -1 : 1);
export function todoOut({ id, text, day, done, who, all, did }: Todo, team: Team): TodoOut {
  const base = { id, text, ...(day ? { day } : {}) };
  if (!team) return { ...base, done: !!done };
  if (!all) return { ...base, done: !!done, ...(who ? { who: who.id } : {}) };
  const has = new Set(did?.map((p) => p.id)), everyone = { did: team.going.filter((p) => has.has(p.id)).map((p) => p.id), left: team.going.filter((p) => !has.has(p.id)).map((p) => p.id) };
  return { ...base, done: everyone.did.length > 0 && !everyone.left.length, everyone };
}
