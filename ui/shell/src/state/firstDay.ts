// The team's side of somebody's first day (docs/design/project-starters.md, "Someone joined"): who is new in a place, whether this
// person is told, which tasks could be a first one, and what a teammate leaves for the new one: a hello. Pure. The reads, the writes
// and the signals are firstDayStore.ts; the card is frame/FirstDayCard.tsx, the dialog frame/FirstDayDialog.tsx.
//
// A hello is one entry of the core room `starters`, `hello-<them>~<who left it>`. The Portal says who wrote an entry, so an entry
// whose id names somebody else is nobody's word. The rest of the value is read as a teammate's: checked, cut, and drawn as text.
import type { BoardTask, Member, OnBoard } from "./newHere";

const DAY = 864e5;
/** A teammate is news for this long after this computer first saw them. */
export const JOINED_MS = 3 * DAY;
/** In a place with more people than this, only those who look after it are told that somebody joined. */
export const SMALL = 12;
/** A larger place than this is not watched at all. */
export const CREW_MAX = 300;
/** A hello is shown to the new person for this long, and taken out of the room by whoever leaves the next one after `HELLO_KEPT_MS`. */
export const HELLO_MS = 14 * DAY;
export const HELLO_KEPT_MS = 60 * DAY;
export const WORDS_MAX = 240;
/** Tasks offered as a first one. */
export const OFFERED = 6;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");
export const cleanWords = (v: unknown): string => line(v, WORDS_MAX);

// ------------------------------------------------------------------ who is new

/** Who was in a place when this computer last looked, and since when somebody is news. */
export interface Crew { ids: string[]; since: Record<string, number> }
export type CrewBook = Record<string, Crew>;
const PLACES = 60;

export function parseCrews(v: unknown): CrewBook {
  const out: CrewBook = {};
  for (const [place, c] of Object.entries(isObj(v) ? v : {})) {
    if (!isObj(c) || !Array.isArray(c.ids)) continue;
    out[place] = { ids: c.ids.filter((i): i is string => typeof i === "string").slice(0, CREW_MAX), since: Object.fromEntries(Object.entries(isObj(c.since) ? c.since : {}).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1]))) };
  }
  return out;
}
/** The place looked at last is kept longest. */
export const putCrew = (book: CrewBook, place: string, crew: Crew): CrewBook => { const { [place]: _old, ...rest } = book; return Object.fromEntries([...Object.entries(rest), [place, crew] as const].slice(-PLACES)); };

/** The first look only learns who is there. From then on whoever was not there before is news. */
export function lookAt(was: Crew | undefined, ids: readonly string[], now: number): Crew {
  if (!was) return { ids: [...ids], since: {} };
  const had = new Set(was.ids), since = Object.fromEntries(Object.entries(was.since).filter(([id, at]) => ids.includes(id) && now - at < JOINED_MS));
  for (const id of ids) if (!had.has(id)) since[id] = now;
  return { ids: [...ids], since };
}
export const noNews = (c: Crew, gone: readonly string[]): Crew => ({ ...c, since: Object.fromEntries(Object.entries(c.since).filter(([id]) => !gone.includes(id))) });

const looksAfter = (m: Member | undefined): boolean => m?.role === "owner" || m?.role === "admin" || m?.role === "manager";
/** In a small team everyone may help; in a large one it is up to whoever leads it, made it or looks after it. */
export const isTold = (members: readonly Member[], me: string, place: { lead: string | null; createdBy: string | null }): boolean =>
  members.length <= SMALL || place.lead === me || place.createdBy === me || looksAfter(members.find((m) => m.userId === me));
/** A viewer changes nothing, so a task is of no use to them. */
export const mayTake = (m: Pick<Member, "role">): boolean => m.role !== "viewer";

/** The new people to help, the latest first. Somebody a teammate has helped already is not among them; one whom this person got ready
 * for is, because now they can say hello. */
export function newcomers(crew: Crew, members: readonly Member[], me: string, hellos: readonly Hello[]): Member[] {
  const helped = new Set(hellos.filter((h) => !(h.ahead && h.by.id === me)).map((h) => h.to));
  return members.filter((m) => m.userId !== me && crew.since[m.userId] !== undefined && !helped.has(m.userId) && m.name.trim())
    .sort((a, b) => crew.since[b.userId] - crew.since[a.userId] || a.name.localeCompare(b.name));
}
/** "Priya", "Priya and Sara", "Priya, Sara and 2 others". */
export function names(list: readonly Pick<Member, "name">[]): string {
  const n = list.map((m) => m.name.trim());
  return n.length < 3 ? n.join(" and ") : n.length === 3 ? `${n[0]}, ${n[1]} and ${n[2]}` : `${n[0]}, ${n[1]} and ${n.length - 2} others`;
}

// ------------------------------------------------------------------ a first task

/** Open tasks nobody has, the one due first at the top, and how many there are beyond those. */
export function freeTasks(b: OnBoard): { shown: BoardTask[]; more: number } {
  const free = b.tasks.filter((t) => !t.assignee && t.column !== b.done).sort((x, y) => (x.due ?? "9999").localeCompare(y.due ?? "9999"));
  return { shown: free.slice(0, OFFERED), more: Math.max(0, free.length - OFFERED) };
}
export const tasksOf = (b: OnBoard, id: string): BoardTask[] => b.tasks.filter((t) => t.column !== b.done && t.assignee === `user:${id}`);

// ------------------------------------------------------------------ a hello

export interface Hello { id: string; seq: number; to: string; by: { id: string; name: string }; at: number; words: string; task: { id: string; title: string } | null; /** The event in Schedule. */ event: string | null; /** It was ready before they were here (coming.ts), so the task is not with anybody yet. */ ahead?: true }
export const helloId = (to: string, by: string): string => `hello-${to}~${by}`;
export const helloValue = (h: { to: string; byName: string; at: number; words: string; task: { id: string; title: string } | null; event: string | null }): Record<string, unknown> =>
  ({ v: 1, to: h.to, byName: h.byName, at: h.at, ...(h.words ? { words: h.words } : {}), ...(h.task ? { task: h.task } : {}), ...(h.event ? { event: h.event } : {}) });
export function parseHello(e: { id: string; value: unknown; seq: number; by: string; at: number }): Hello | null {
  const v = e.value, short = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 200;
  if (!isObj(v) || v.v !== 1 || !short(v.to) || !e.by || v.to === e.by || e.id !== helloId(v.to, e.by)) return null;
  const task = isObj(v.task) && short(v.task.id) && line(v.task.title, 200) ? { id: v.task.id, title: line(v.task.title, 200) } : null;
  return { id: e.id, seq: e.seq, to: v.to, by: { id: e.by, name: line(v.byName, 60) || "A teammate" }, at: e.at, words: cleanWords(v.words), task, event: short(v.event) ? v.event : null };
}
/** What a teammate did for somebody, for the next one who thinks of it: "Asha gave Priya “Write the plan” and set a hello". */
export function helloSaid(h: Hello, them: string, me: string): string {
  const who = h.by.id === me ? "You" : h.by.name;
  if (h.ahead) return `${who} had ${[h.task ? `“${h.task.title}”` : "", h.words ? "a few words" : ""].filter(Boolean).join(" and ")} ready for ${them}`;
  const did = [h.task ? `gave ${them} “${h.task.title}”` : "", h.event ? "set a hello" : "", !h.task && !h.event ? `left ${them} a few words` : ""].filter(Boolean);
  return `${who} ${did.join(" and ")}`;
}
/** The words on the button, for what is chosen. `next`: they have started already. */
export function pressWord(p: { task: boolean; time: boolean; words: boolean }, next = false): string {
  const time = next ? "set the time" : "set the hello";
  return p.task ? `Give the task${p.time ? ` and ${time}` : ""}` : p.time ? `S${time.slice(1)}` : "Leave the words";
}
/** The notice after it: "Priya has “Write the plan” and a hello with you". */
export function doneWord(p: { task: boolean; time: boolean }, them: string, next = false): string {
  const task = next ? "a new task" : "a first task", time = next ? "a time with you" : "a hello with you";
  if (p.task && p.time) return `${them} has ${task} and ${time}`;
  return p.task ? `${them} has ${task}` : p.time ? `${them} has ${time}` : `Your words are on ${them}’s Home`;
}
