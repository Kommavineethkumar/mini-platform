// A teammate, someone from Keep in touch or one of your own contacts (People), as a row of the launcher: what Return does with them, the Actions menu, where the rows
// stand in the list, and what the words "tasks for Sam", "message Sam", "call Sam" and "task for Sam: send budget" become.
// Pure: usePeople.ts holds the answers and does what is picked here.
import * as MINI from "@mini/types/appIds";
import type { ActionInfo } from "@mini/types";
import type { CrossHit } from "../../state/crossSearch";
import { parseQuickAdd, type DateOrder, type QuickTask } from "../../state/quickAdd";
import { titleMatch, type PaletteItem } from "../../state/rank";
import { CARD_REACH, PEOPLE_LIST, TASKS_LIST, type FoundPerson, type Named, type Together, type Want } from "../../state/people";
import type { PaletteGroup } from "./bar";
import { quickRow } from "./quickAdd";

export const PEOPLE_GROUP_KEY = "launcher:people", THEIR_TASKS_KEY = "launcher:people-tasks";
const PREFIX = "person:";
const TASK_CREATE = "teamboard.task.create.v1", EVENT_CREATE = "schedule.event.create.v1";
export interface PersonRow { person: FoundPerson; want: Want }
export const personOf = (it: PaletteItem | undefined): PersonRow | null => (it?.id.startsWith(PREFIX) ? (it.data as PersonRow) : null);

export type PersonDo =
  | { do: "open"; app: "portal" | "kept" | "contacts"; params: Record<string, unknown> }
  /** Puts words in the launcher's own field, for the person to go on from. */
  | { do: "fill"; text: string }
  | { do: "copy"; text: string; said: string }
  /** Asks Keep in touch for one detail of one person, on the press. */
  | { do: "contact"; field: "phone" | "email"; id: string }
  /** The same from the person's own contacts: copied, or a new email to them opened. */
  | { do: "reach"; field: "phone" | "email"; id: string; write?: true }
  | { do: "join"; hit: CrossHit }
  | { do: "goto" | "follow"; id: string }
  /** Opens "Meet your team" at them. */
  | { do: "about"; id: string };
export interface PersonVerb { id: string; title: string; icon: string; /** For the foot, in small letters. */ short: string; does: PersonDo }

export interface PeopleHave {
  actions: readonly Pick<ActionInfo, "id" | "sideEffect">[];
  /** The Portal is here to write in. */
  portal: boolean;
  /** What this teammate wrote about what they do, for "Meet your team" to open at; null when they wrote nothing. */
  about?: (id: string) => { does?: string } | null;
  /** Is something known that this teammate did here, for "from Sam" (byTeam.ts) to list. */
  did?: (id: string) => boolean;
  /** The floating launcher sees no other window, so it cannot go where someone is. */
  standalone: boolean;
  now: number;
}

const first = (name: string): string => name.split(" ")[0] || name;
const has = (h: PeopleHave, id: string): boolean => h.actions.some((a) => a.id === id);
/** The shared event whose call can be joined at this moment. */
export const callNow = (t: Together | null, now: number): CrossHit | undefined => t?.events?.find((e) => e.facts?.call && e.facts.call.from <= now && now < e.facts.call.until);

/** Everything that can be done with someone, what Return does first. Only what works here: an app that is missing offers nothing. */
export function personVerbs(r: PersonRow, t: Together | null, h: PeopleHave): PersonVerb[] {
  const { person: p, want } = r, team = p.from === "team", kept = p.from === "kept" ? p.id : p.kept, card = has(h, CARD_REACH) ? p.card : undefined, out: PersonVerb[] = [];
  const call = callNow(t, h.now);
  if (call) out.push({ id: "join", title: `Join “${call.title}” with them`, icon: "present", short: "join the call", does: { do: "join", hit: call } });
  if (team && h.portal) out.push({ id: "message", title: `Message ${first(p.name)}`, icon: "chat", short: "message them", does: { do: "open", app: "portal", params: { section: "messages", ...(t?.thread ? { conversation: t.thread.id } : { to: p.email ?? p.name }) } } });
  if (kept) out.push({ id: "open", title: "Open in Keep in touch", icon: "user", short: "open", does: { do: "open", app: "kept", params: { person: kept } } });
  if (p.card) out.push({ id: "card", title: "Open their contact card", icon: "user", short: "open", does: { do: "open", app: "contacts", params: { person: p.card.id } } });
  if (team && has(h, TASKS_LIST)) out.push({ id: "tasks", title: "See their tasks", icon: "kanban", short: "see their tasks", does: { do: "fill", text: `tasks for ${p.name}` } });
  if (team && h.did?.(p.id)) out.push({ id: "did", title: "See what they shared and changed", icon: "users", short: "see their items", does: { do: "fill", text: `from ${p.name}` } });
  if (team && has(h, TASK_CREATE)) out.push({ id: "assign", title: `Give ${first(p.name)} a task`, icon: "plus", short: "write the task", does: { do: "fill", text: `task for ${p.name}: ` } });
  if (team && !h.standalone && h.about?.(p.id)) out.push({ id: "about", title: `About ${first(p.name)}`, icon: "user", short: "read about them", does: { do: "about", id: p.id } });
  if (has(h, EVENT_CREATE)) out.push({ id: "plan", title: "Plan a call with them", icon: "cal", short: "plan a call", does: { do: "fill", text: `call with ${p.name} ` } });
  if (!h.standalone && p.at) out.push({ id: "goto", title: `Go to ${p.at}`, icon: "right", short: "go to it", does: { do: "goto", id: p.id } }, { id: "follow", title: `Follow ${first(p.name)}`, icon: "users", short: "follow them", does: { do: "follow", id: p.id } });
  if (p.email) out.push({ id: "email", title: "Copy their email", icon: "copy", short: "copy it", does: { do: "copy", text: p.email, said: `Copied ${first(p.name)}’s email.` } });
  if (kept && t?.phone) out.push({ id: "phone", title: "Copy their phone number", icon: "copy", short: "copy the number", does: { do: "contact", field: "phone", id: kept } });
  if (kept && t?.email && !p.email) out.push({ id: "email", title: "Copy their email", icon: "copy", short: "copy the email", does: { do: "contact", field: "email", id: kept } });
  // One way to do each thing: what the team lists or Keep in touch holds comes before the card.
  const lacks = (id: string): boolean => !out.some((v) => v.id === id);
  if (card?.phone && lacks("phone")) out.push({ id: "phone", title: "Copy their phone number", icon: "copy", short: "copy the number", does: { do: "reach", field: "phone", id: card.id } });
  if (card?.email && lacks("email")) out.push({ id: "email", title: "Copy their email", icon: "copy", short: "copy the email", does: { do: "reach", field: "email", id: card.id } });
  if (card?.email) out.push({ id: "write", title: `Email ${first(p.name)}`, icon: "mail", short: "write an email", does: { do: "reach", field: "email", id: card.id, write: true } });
  // What was asked for by name leads. Mini places no calls between people: "call Sam" joins one you are both in, or else a phone
  // number, or else a message.
  const lead: Partial<Record<Want, readonly string[]>> = { person: ["message", "open", "card"], message: ["message", "write", "email", "phone"], call: ["join", "phone", "message", "plan"], tasks: ["tasks"], email: ["email"], assign: ["assign"] };
  for (const id of lead[want] ?? []) { const i = out.findIndex((v) => v.id === id); if (i >= 0) { out.unshift(...out.splice(i, 1)); break; } }
  // Asked to call with no call to join, setting one up is the next best thing.
  if (want === "call") { const i = out.findIndex((v) => v.id === "plan"); if (i > 1) out.splice(1, 0, ...out.splice(i, 1)); }
  return out;
}

const fromWhere = (v: PersonVerb | undefined): string => (v?.does.do === "reach" ? "From your contacts" : "From Keep in touch");

/** The row: their name, or what was asked for when it can be done. */
export function personItem(r: PersonRow, t: Together | null, h: PeopleHave): PaletteItem | null {
  const { person: p, want } = r, v = personVerbs(r, t, h)[0];
  if (!v && want !== "person") return null;
  const row = (title: string, sub: string): PaletteItem => ({ id: `${PREFIX}${p.key}`, kind: "view", title, sub, icon: "user", data: r });
  if (want === "email") return v?.id === "email" ? row(`Copy ${p.name}’s email`, v.does.do === "copy" ? v.does.text : fromWhere(v)) : p.from !== "team" ? row(p.name, p.state) : null;
  if (want === "assign") return row(`Give ${p.name} a task`, "Type what to do after the name");
  if (want === "message" && v?.id === "message") return row(`Message ${p.name}`, p.state);
  if (want === "message" && v?.id === "write") return row(`Email ${p.name}`, fromWhere(v));
  if (want === "call") {
    if (v?.id === "join" && v.does.do === "join") return row(`Join your call with ${p.name}`, [v.does.hit.title, v.does.hit.sub].filter(Boolean).join(" · "));
    if (v?.id === "phone") return row(`Copy ${p.name}’s phone number`, fromWhere(v));
    // Said once the answer is here, so the row does not change its mind under a press.
    if (v?.id === "message" && t) return row(`Message ${p.name}`, "No call together now, so write to them");
  }
  // What they do stands beside how things are with them: their own "About …" row is not listed then.
  return row(p.name, [p.state, v && !h.standalone && p.from === "team" ? h.about?.(p.id)?.does : undefined].filter(Boolean).join(" · "));
}

/** "task for Sam: send budget by friday", as rows that make it; each asks first, as every task others can see does. */
export function taskFor(m: Named | null, actions: readonly ActionInfo[], now: number, order: DateOrder): PaletteItem[] {
  if (m?.ask.want !== "assign" || !m.what) return [];
  const read = parseQuickAdd(`task ${m.what}`, { now, order });
  const title = m.what.charAt(0).toUpperCase() + m.what.slice(1);
  const task: QuickTask = read?.kind === "task" ? read : { kind: "task", title, due: null, notes: [] };
  return m.people.flatMap(({ p }) => quickRow({ ...task, who: { id: p.id, name: p.name } }, (id) => actions.find((a) => a.id === id), now) ?? []);
}

/** The apps that hold people, and the rows of the same person among the things found in those apps. */
export const KEPT_APP = MINI.keepintouch, CONTACTS_APP = MINI.people;
const inTheirApp = (p: FoundPerson): string[] => [...(p.from === "kept" || p.kept ? [`thing:${KEPT_APP}:${p.kept ?? p.id}`] : []), ...(p.card ? [`thing:${CONTACTS_APP}:${p.card.id}`] : [])];

const taskItem = (h: CrossHit): PaletteItem => ({ id: h.id, kind: "task", title: h.title, sub: h.sub, icon: "kanban", data: h });
const LEADING: ReadonlySet<string> = new Set(["calc", "quicklink"]);
const LAST: ReadonlySet<string> = new Set(["verb", "agent", "web"]);

/**
 * Puts the people in the list. One named in full stands under whatever else is called exactly that; a beginning of a name stands
 * under everything it names as well ("ca" is Canvas before it is Cara). Words that ask for something of a person lead. The shell's
 * own "Go to …", "Follow …" and "About …" for the same people are in their Actions menu then, so they are not listed twice, nor are the rows
 * that Keep in touch and People give of the same people among their own things (picker/appThings.ts).
 */
export function placePeople(groups: PaletteGroup[], m: Named | null, items: readonly PaletteItem[], tasks: Together["tasks"] | null, typed: string, keep = 0, about?: PeopleHave["about"]): PaletteGroup[] {
  if (!m || !items.length) return groups;
  const twice = new Set(m.people.flatMap(({ p }) => [`command:people.go:${p.id}`, `command:people.follow:${p.id}`, ...(p.from === "team" && about?.(p.id) ? [`command:starter.mate:${p.id}`] : []), ...inTheirApp(p)]));
  const theirs = tasks?.hits.map(taskItem) ?? [];
  for (const t of theirs) twice.add(t.id);
  const rest = groups.map((g) => (g.items.some((i) => twice.has(i.id)) ? { ...g, items: g.items.filter((i) => !twice.has(i.id)) } : g)).filter((g) => g.items.length);
  const best = m.people[0]?.n ?? 2, lead = m.ask.want !== "person";
  let at = Math.min(keep, rest.length);
  rest.forEach((g, i) => {
    if (i < keep) return;
    if (LEADING.has(g.kind)) { if (at === i) at = i + 1; }
    else if (!lead && !LAST.has(g.kind) && g.items.some((x) => titleMatch(typed, x.title) >= best)) at = i + 1;
  });
  const who = m.people.length === 1 ? m.people[0]?.p.name : undefined;
  const people: PaletteGroup = { kind: "view", key: PEOPLE_GROUP_KEY, title: "People", items: [...items] };
  return [...rest.slice(0, at), ...(theirs.length ? [{ kind: "task", key: THEIR_TASKS_KEY, title: who ? `Tasks for ${who}` : "Tasks", items: theirs } as PaletteGroup] : []), people, ...rest.slice(at)];
}

/** The workspace has people that can be asked for here. */
export const canList = (actions: readonly Pick<ActionInfo, "id" | "sideEffect">[], id: string = PEOPLE_LIST): boolean => actions.some((a) => a.id === id && a.sideEffect === "none");
