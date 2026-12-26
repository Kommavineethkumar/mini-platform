// People in the launcher: who the workspace in front holds, what the typed words ask about one of them, and what you already have
// together. Pure: frame/palette/usePeople.ts asks the apps, frame/palette/people.ts makes the rows.
//
// Only what the workspace already shows others is kept here: a name, the email Board lists beside it, and what "Who is here" says.
// From Keep in touch a name, when you last talked and whether a phone number or an email is kept; its notes, gift ideas, past talks
// and circles are never read into this. Nobody from another workspace can be here: both lists are asked in the one in front.
// From People, the person's own contacts, a name and whether a phone number or an email is kept; they are the same in every workspace.
// A contact that is a teammate or someone from Keep in touch is one row with them (`withContacts`).
import type { CrossHit } from "./crossSearch";
import { hitsFromTasks } from "./crossSearch";
import { eventsOf, hitsFromEvents } from "./crossSources";
import { titleMatch } from "./rank";
import { fold } from "./words";

export const PEOPLE_LIST = "teamboard.project.people.v1", TASKS_LIST = "teamboard.tasks.list.v1", EVENTS_LIST = "schedule.events.list.v1";
export const KEPT_SEARCH = "keepintouch.people.search.v1", KEPT_GET = "keepintouch.person.get.v1";
export const CARD_NAMES = "people.launcher.names.v1", CARD_REACH = "people.launcher.reach.v1";

export interface FoundPerson {
  /** `team:<user id>`, `kept:<id in Keep in touch>` or `card:<id in People>`. */
  key: string;
  id: string;
  from: "team" | "kept" | "card";
  name: string;
  /** Only an email the workspace lists for its people. */
  email?: string;
  /** One line about now: "Here now, Sprint plan in Canvas", or "Last talked 5 weeks ago". Empty when nothing is known. */
  state: string;
  here: boolean;
  /** They have something open that opens here too. */
  at?: string;
  /** Their card among the person's own contacts, and what it holds. */
  card?: Card;
  /** A teammate: the same person in Keep in touch, by id. */
  kept?: string;
  /** Someone from Keep in touch: the asked address that is theirs. */
  is?: string;
}
export interface Card { id: string; phone: boolean; email: boolean }
/** A contact as People names it. `is`: the asked address that is on the card. */
export interface Contact extends Card { name: string; is?: string }

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const line = (v: unknown, max: number): string => { const t = str(v).replace(/[\s\p{Cc}]+/gu, " ").trim(); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };
/** The user id in `user:<id>`, or the id itself. An agent, a bot or a person of another portal is not one of the workspace's people. */
export const userId = (v: unknown): string => { const id = str(v).replace(/^user:/, ""); return /^[A-Za-z0-9_.-]{1,128}$/.test(id) ? id : ""; };

/** Someone "Who is here" lists (state/peopleHereLogic.ts `Person`), with where they are in its words. */
export interface HerePerson { id: string; name: string; place: string; item?: string }

/**
 * The workspace's people: those Board can give work to, and whoever is here now. Never the person themself. `here` is null where the
 * launcher cannot know who is here (the floating one), and then no row says a person is away.
 */
export function teamPeople(board: unknown, here: readonly HerePerson[] | null, me: string): FoundPerson[] {
  const out = new Map<string, FoundPerson>();
  for (const p of rows((board as Row | null | undefined)?.people)) {
    const id = userId(p.id), name = line(p.name, 80), email = line(p.email, 200);
    if (id && name && id !== me) out.set(id, { key: `team:${id}`, id, from: "team", name, ...(email.includes("@") ? { email } : {}), here: false, state: here ? "Not here now" : "In this workspace" });
  }
  for (const h of here ?? []) {
    const id = userId(h.id), name = line(h.name, 80);
    if (!id || !name || id === me) continue;
    out.set(id, { ...(out.get(id) ?? { key: `team:${id}`, id, from: "team", name }), here: true, state: h.place === "Online" ? "Here now" : `Here now, ${h.place.replace(/^In /, "in ")}`, ...(h.item ? { at: h.item } : {}) });
  }
  return [...out.values()];
}

/** People from Keep in touch, found by their name alone: a word in a note or a gift idea never brings one up here. */
export function keptPeople(out: unknown): FoundPerson[] {
  return rows((out as Row | null | undefined)?.people).flatMap((p) => {
    const id = str(p.id), name = line(p.name, 80), said = line(p.lastText, 80), is = line(p.is, 200).toLowerCase();
    return id && name ? [{ key: `kept:${id}`, id, from: "kept" as const, name, here: false, state: said ? said.charAt(0).toUpperCase() + said.slice(1) : "In Keep in touch", ...(is ? { is } : {}) }] : [];
  });
}

/** Teammates and people from Keep in touch, with nobody twice: one who has a teammate's whole name and address is that teammate. */
export function withKept(team: readonly FoundPerson[], kept: readonly FoundPerson[]): FoundPerson[] {
  const mates = [...team], others: FoundPerson[] = [];
  for (const k of kept) {
    const i = k.is ? mates.findIndex((p) => !p.kept && p.email?.toLowerCase() === k.is && fold(p.name) === fold(k.name)) : -1, mate = mates[i];
    if (mate) mates[i] = { ...mate, kept: k.id }; else others.push(k);
  }
  return [...mates, ...others];
}

/** Contacts as People answers them: a name and which details exist. Anything else in the answer is left where it was. */
export function contactsOf(out: unknown): Contact[] {
  return rows((out as Row | null | undefined)?.people).flatMap((p) => {
    const id = str(p.id), name = line(p.name, 80), has = Array.isArray(p.has) ? p.has : [], is = line(p.is, 200).toLowerCase();
    return id && name ? [{ id, name, phone: has.includes("phone"), email: has.includes("email"), ...(is ? { is } : {}) }] : [];
  });
}

/**
 * Teammates, people from Keep in touch and contacts as one list with nobody in it twice: a contact joins the person who has its
 * address, or else its exact name, and stands alone when it is neither. A person takes one card, so a second contact with the same
 * name is somebody else.
 */
export function withContacts(list: readonly FoundPerson[], contacts: readonly Contact[]): FoundPerson[] {
  const out = [...list], alone: FoundPerson[] = [];
  const join = (c: Contact, same: (p: FoundPerson) => boolean): boolean => {
    const i = out.findIndex((p) => !p.card && same(p)), p = out[i];
    if (p) out[i] = { ...p, card: { id: c.id, phone: c.phone, email: c.email } };
    return !!p;
  };
  const byAddress = new Set(contacts.filter((c) => c.is && join(c, (p) => p.email?.toLowerCase() === c.is)));
  for (const c of contacts) {
    if (byAddress.has(c) || join(c, (p) => fold(p.name) === fold(c.name))) continue;
    alone.push({ key: `card:${c.id}`, id: c.id, from: "card", name: c.name, here: false, state: "In your contacts", card: { id: c.id, phone: c.phone, email: c.email } });
  }
  return [...out, ...alone];
}

// ---------------------------------------------------------------- what is typed

export type Want = "person" | "message" | "call" | "tasks" | "email" | "assign";
/** `name`: the words that should name someone. `what`: for a task, what to do, once a colon or "to" says where the name ends. */
export interface PersonAsk { want: Want; name: string; what?: string; owned?: true }

/** Words before "tasks" that say whose or which, and are nobody's name. */
const NOT_NAMES: ReadonlySet<string> = new Set(["my", "me", "all", "open", "new", "the", "our", "team", "board", "done", "add", "today", "today's", "late", "due"]);
const MAX = 240;

export function readPerson(typed: string): PersonAsk | null {
  const q = typed.trim().replace(/\s+/g, " ");
  if (q.length < 2 || q.length > MAX) return null;
  const asked = (want: Want, name: string | undefined, more: Partial<PersonAsk> = {}): PersonAsk | null => {
    const n = (name ?? "").trim();
    return n.length < 2 || NOT_NAMES.has(n.toLowerCase()) ? null : { want, name: n, ...more };
  };
  let m = /^(?:(?:new|add(?: an?)?) )?(?:task|todo|to-do) for (.+)$/i.exec(q);
  if (m) {
    const cut = /^(.{2,80}?)(?:\s*:\s*|\s+to\s+)(.*)$/i.exec(m[1] ?? "");
    return cut ? asked("assign", cut[1], { what: (cut[2] ?? "").trim() }) : asked("assign", (m[1] ?? "").replace(/:$/, ""));
  }
  m = /^assign (.+?)(?:\s*:\s*|\s+to\s+)(.*)$/i.exec(q);
  if (m) return asked("assign", m[1], { what: (m[2] ?? "").trim() });
  m = /^(?:tasks|todos|to-dos) (?:for|of) (.+)$/i.exec(q);
  if (m) return asked("tasks", m[1]);
  m = /^(.{2,80}?)(['’]s?)? (?:tasks|todos|to-dos)$/i.exec(q);
  if (m) return asked("tasks", m[1], m[2] ? {} : { owned: true });
  m = /^(?:message|msg|dm|write to|send a message to|text|chat with) (.+)$/i.exec(q);
  if (m) return asked("message", m[1]);
  m = /^(?:call|phone|ring) (?:with )?(.+)$/i.exec(q);
  if (m) return asked("call", m[1]);
  m = /^(?:email|e-mail)(?: address)? (?:of|for) (.+)$/i.exec(q) ?? /^(.{2,80}?)(?:['’]s?)? (?:email|e-mail)(?: address)?$/i.exec(q);
  if (m) return asked("email", m[1]);
  return { want: "person", name: q };
}

/** How well the words name someone: 3 their whole name or one whole part of it ("sam" for Sam Lee), 2 a beginning, 0 not them. */
export function nameMatch(words: string, p: Pick<FoundPerson, "name" | "email">): 0 | 2 | 3 {
  const w = fold(words).trim();
  if (w.length < 2) return 0;
  if (w.includes("@")) return p.email && fold(p.email).startsWith(w) ? (fold(p.email) === w ? 3 : 2) : 0;
  const n = titleMatch(w, p.name);
  if (n < 2) return 0;
  const parts = fold(p.name).split(/[\s-]+/);
  return n === 3 || w.split(/\s+/).every((x) => parts.includes(x)) ? 3 : 2;
}

/** At most this many people for one name. */
export const PEOPLE_MAX = 3;
export interface Named { ask: PersonAsk; people: { p: FoundPerson; n: 2 | 3 }[]; what: string }

const byName = (list: readonly FoundPerson[], words: string): { p: FoundPerson; n: 2 | 3 }[] =>
  list.flatMap((p) => { const n = nameMatch(words, p); return n ? [{ p, n }] : []; })
    .sort((a, b) => b.n - a.n || Number(b.p.from === "team") - Number(a.p.from === "team") || Number(b.p.here) - Number(a.p.here) || a.p.name.localeCompare(b.p.name)).slice(0, PEOPLE_MAX);

/** Who the words are about, the best first. A person named in full stands alone where there is something to do with them. */
export function whoIsMeant(ask: PersonAsk | null, list: readonly FoundPerson[]): Named | null {
  if (!ask) return null;
  // Work is given to, and listed for, the people of the workspace.
  const from = ask.want === "assign" || ask.want === "tasks" ? list.filter((p) => p.from === "team") : list;
  let people = byName(from, ask.name), what = ask.what ?? "";
  // "task for sam send budget": the longest beginning that is someone's whole name or a whole part of it.
  if (ask.want === "assign" && ask.what === undefined && !people.length) {
    const words = ask.name.split(" ");
    for (let k = Math.min(4, words.length - 1); k > 0 && !people.length; k--) {
      people = byName(from, words.slice(0, k).join(" ")).filter((x) => x.n === 3);
      if (people.length) what = words.slice(k).join(" ");
    }
  }
  // "sams tasks", typed without the apostrophe.
  if (ask.owned && /s$/i.test(ask.name) && people[0]?.n !== 3) { const whole = byName(from, ask.name.slice(0, -1)).filter((x) => x.n === 3); if (whole.length) people = whole; }
  if (!people.length) return null;
  const sure = people.filter((x) => x.n === 3);
  return { ask, what, people: ask.want !== "person" && sure.length ? sure : people };
}

// ---------------------------------------------------------------- what you have together

export interface Thread { id: string; at: number; unread: number; line: string }
/** Each part is absent when its app is not here or did not answer. */
export interface Together { tasks?: { hits: CrossHit[]; more: number }; events?: CrossHit[]; thread?: Thread | null; phone?: boolean; email?: boolean }

export const TASKS_SHOWN = 8;
/** Their tasks that are still open. A board's last column is where what is done goes, unless it names another. */
export function openTasks(out: unknown, appId: string, workspace: string): NonNullable<Together["tasks"]> {
  const board = (out as { board?: Row } | null | undefined)?.board, columns = rows(board?.columns);
  const done = str(board?.doneColumn) || (columns.length > 1 ? str(columns[columns.length - 1]?.id) : "");
  const open = rows((out as Row | null | undefined)?.tasks).filter((t) => t.private !== true && (!done || str(t.columnId) !== done));
  const day = (t: Row) => str(t.due) || "9999";
  open.sort((a, b) => (day(a) < day(b) ? -1 : day(a) > day(b) ? 1 : 0));
  const hits = hitsFromTasks({ board, tasks: open }, "", appId, TASKS_SHOWN).map((h) => ({ ...h, workspace }));
  return { hits, more: Math.max(0, open.length - hits.length) };
}

/** The next events you are both in. One that only you, or only they, can see is not shared, so it is left out. */
export function sharedEvents(out: unknown, appId: string, workspace: string, now: number): CrossHit[] {
  // `own`: Schedule gave this person's events and no others. A Schedule that cannot do that says nothing about them.
  if ((out as Row | null | undefined)?.own !== true) return [];
  const both = eventsOf(out).filter((e) => e.yours === true && e.private !== true && (Date.parse(str(e.end)) || Date.parse(str(e.start))) > now);
  return hitsFromEvents(both, "", appId, now, 3).map((h) => ({ ...h, workspace }));
}

/** Your direct messages with them, from the Portal's own list of your conversations. */
export function threadWith(out: unknown, me: string, them: string, name: string): Thread | null {
  const mine = `user:${me}`, theirs = `user:${them}`;
  const c = rows((out as Row | null | undefined)?.conversations)
    .filter((x) => { const m = Array.isArray(x.members) ? x.members : []; return x.kind === "dm" && str(x.id) && m.length === 2 && m.includes(mine) && m.includes(theirs); })
    .sort((a, b) => Number(b.lastAt) - Number(a.lastAt))[0];
  if (!c) return null;
  const last = isRow(c.last) ? c.last : null;
  const said = last && !last.notice ? line(str(last.body).replace(/@\{[^}]*\}/g, "@someone"), 120) : "";
  const unread = rows(c.mine).find((x) => x.address === mine)?.unread;
  return { id: str(c.id), at: Number(c.lastAt) || 0, unread: typeof unread === "number" && unread > 0 ? unread : 0, line: said ? `${last?.from === theirs ? name.split(" ")[0] : "You"}: ${said}` : "" };
}

/** Whether Keep in touch holds a phone number or an email for someone. Everything else in its answer is left where it was. */
export function keptHas(out: unknown): Pick<Together, "phone" | "email"> {
  const has = (out as { person?: Row } | null | undefined)?.person?.has;
  return { phone: Array.isArray(has) && has.includes("phone"), email: Array.isArray(has) && has.includes("email") };
}
