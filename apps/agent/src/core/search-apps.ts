// One search over the person's Mini apps, for the model (`search_apps`). A person remembers the thing, not the app it is in, and
// asking app by app costs a step and a tool list each. This asks the apps' own read-only searches at once, ranks what comes back
// together, and says for each result which app it is from and how to read it in full.
//
// Nothing is indexed or copied: every search is each app's own, asked as the agent, so an app that keeps something from agents (a
// private event, a private bookmark, a walled chat) keeps it here too. The loop makes every call go through the run's rules, hooks
// and Rooms (`AskApp`, loop.ts). What was not looked through is part of the answer, so "nothing found" is never more than it is.
// The person's own search over the same apps is the shell's (ui/shell/src/state/crossSearch.ts); this one takes a question instead
// of the words of a title, and leaves out what only the person may see. Everything here is pure but the calls it is handed.
import { parseSource } from "@mini/sdk";
import { dayLabel } from "./memory/digest";
import { stem, words, wordsIn } from "./memory/text";
import { AGENT_APP_ID, type ActionInfo, type Source, type ToolSpec } from "./types";
import { SEARCH_APPS } from "./virtual-names";

export const SEARCH_APPS_LIMIT = 8;
export const SEARCH_APPS_MAX = 20;
/** The most of one app among the results while other apps have some too. */
const PER_APP = 4;
/** The most words looked for one by one. Each is a call to every app that only finds things holding all of its words. */
const ALONE_MAX = 3;
/** With this many things that hold every word, looking for the words one by one would only add worse ones. */
const ENOUGH = 3;
/** Lists inside a thing (a trip's plan, a group's costs) read for one search. */
const INSIDE_MAX = 25;
/** Answers read from one list, where the app gives it in parts. */
const PAGES_MAX = 5;
const SNIPPET = 160;
const ROWS = 12;
/** The most things taken from one answer. */
const FROM_ONE = 400;

export const searchAppsSpec = (): ToolSpec => ({
  name: SEARCH_APPS,
  description:
    "Look for something in all of the person's apps at once: notes, files, tasks, events, earlier chats, trips, bills and more. Use it when you can't tell which app holds it, instead of searching app by app. " +
    "Gives the best results, each with its app and how to read it, and says what was not looked through.",
  inputSchema: {
    type: "object",
    properties: {
      question: { type: "string", minLength: 1, maxLength: 300, description: "What to find, like \"the quote for the roof\"." },
      also: { type: "array", maxItems: 4, items: { type: "string", maxLength: 60 }, description: "Other words for it, like \"estimate\"." },
      apps: { type: "array", maxItems: 10, items: { type: "string", maxLength: 60 }, description: "Only in these." },
      limit: { type: "integer", minimum: 1, maximum: SEARCH_APPS_MAX },
    },
    required: ["question"],
  },
});

// ---------------------------------------------------------------- the question

/** Words of a question that say how it is asked, not what it is about. */
const ASKING = new Set(
  ("find search look looking show tell give get got know put kept keep saved save wrote write written said say says mentioned about anything something everything thing things stuff " +
    "app apps mini any all some last latest recent recently ago ever again back need want wanted think called named somewhere where's what's which").split(" ").map(stem),
);

export interface Asked {
  question: string;
  /** What it is about, as an app can look for it: `term` is the part all forms of the word share. */
  terms: { word: string; term: string }[];
  also: { word: string; term: string }[];
  apps: string[];
  limit: number;
}

/** The letters every form of a word begins with, so an app that looks for them as they stand finds "battery" and "batteries". */
function shared(raw: string, key: string): string {
  let n = 0;
  while (n < raw.length && raw[n] === key[n]) n++;
  return n >= 3 ? raw.slice(0, n) : raw;
}

function termsOf(text: string): { word: string; term: string }[] {
  const plain = text.toLowerCase().normalize("NFKC").replace(/['’]s\b/g, ""), raw = wordsIn(plain);
  const keys = new Set(words(text));
  const seen = new Set<string>();
  const all = raw.flatMap((w) => {
    const word = stem(w);
    if (!keys.has(word) || seen.has(word)) return [];
    seen.add(word);
    return [{ word, term: shared(w, word) }];
  });
  const about = all.filter((t) => !ASKING.has(t.word));
  // "What did I save last?" is about nothing else: then its own words are all there is to go by.
  return (about.length ? about : all).slice(0, 8);
}

export function askedApps(input: unknown): Asked | undefined {
  const { question, also, apps, limit } = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (typeof question !== "string" || !question.trim()) return undefined;
  const texts = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()) : []);
  const terms = termsOf(question);
  const own = new Set(terms.map((t) => t.word));
  const others = texts(also).slice(0, 4).flatMap(termsOf).filter((t) => !own.has(t.word) && own.add(t.word));
  if (!terms.length && !others.length) return undefined;
  return {
    question: question.replace(/\s+/g, " ").trim(), terms, also: others, apps: texts(apps).slice(0, 10),
    limit: Math.max(1, Math.min(SEARCH_APPS_MAX, Math.floor(typeof limit === "number" && Number.isFinite(limit) ? limit : SEARCH_APPS_LIMIT))),
  };
}

// ---------------------------------------------------------------- what each app has

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const list = (out: unknown, key: string): Obj[] => { const v = isObj(out) ? out[key] : undefined; return Array.isArray(v) ? v.filter(isObj) : []; };
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const said = (...parts: unknown[]): string => parts.flat().map((p) => (typeof p === "number" ? String(p) : str(p))).filter(Boolean).join(" · ");

/** One thing an app has. `text` is what may be shown of it, `at` when it last changed or takes place. */
export interface Row {
  title: string; text: string; at?: string; /** A moment, in ms: its day is the person's (`SearchDeps.tz`). */ ms?: number; read?: Obj; source?: unknown;
  /** The action that reads this one, where it is not the source's own. */
  by?: string;
  /** A long text whose words were looked for: those that are somewhere in it, near `text` or not. */
  has?: string[];
}
interface AppSource {
  app: string;
  action: string;
  /** What one of them is, where the app's name does not say it. */
  kind?: string;
  /** The app finds only what holds every word it is given, so it may need to be asked again for one word. The others give all they have, or take a question as it is. */
  every?: true;
  calls: (query: string, now: number, terms: readonly string[]) => Obj[];
  rows: (out: unknown) => Row[];
  /** The action that reads one row in full, called with the row's `read`. */
  read?: string;
  /** What it could not look into, in words. */
  missed?: (out: unknown) => string[];
  /** The call for the ones after these, where one answer does not hold them all. */
  next?: (out: unknown, input: Obj) => Obj | undefined;
  /** What is inside the things listed, where the list only names them. */
  inside?: { action: string; calls: (out: unknown) => Obj[]; rows: (out: unknown) => Row[] };
}

const at = (v: unknown): { at?: string; ms?: number } => {
  if (typeof v === "number") return v > 0 && v < 8.64e15 ? { ms: v } : {};
  const d = typeof v === "string" ? /^\d{4}-\d{2}-\d{2}/.exec(v)?.[0] : undefined;
  return d ? { at: d } : {};
};
const firstLine = (s: string): string => s.split("\n").find((l) => l.trim())?.trim() ?? "";
const plusDays = (now: number, n: number): string => new Date(now + n * 86_400_000).toISOString().slice(0, 10);

/** The Schedule answers for 31 days at a time: three months back to six ahead, what people ask about ("when was", "when is"). */
const eventMonths = (now: number): Obj[] => Array.from({ length: 9 }, (_, i) => ({ from: plusDays(now, (i - 3) * 31), to: plusDays(now, (i - 2) * 31 - 1), limit: 100 }));

/** Private and busy blocks come without words; a problem the app names is a failed search, not an empty one. */
const eventRows = (out: unknown): Row[] => {
  if (isObj(out) && str(out.problem)) throw new Error(str(out.problem));
  return list(out, "events").filter((e) => e.busy !== true && e.redacted !== true && str(e.title)).map((e) => ({
    title: str(e.title), text: said(str(e.start).slice(0, 16).replace("T", " "), str(e.host), Array.isArray(e.people) ? e.people : [], str(e.notes)), ...at(e.start), ...(str(e.id) ? { read: { id: str(e.id) } } : {}),
  }));
};

const teamRows = (out: unknown): Row[] => {
  const item = (o: Obj) => (isObj(o.item) ? str(o.item.title) : str(o.channel));
  return [
    ...list(out, "decisions").map((d) => ({ title: item(d) || "Decision", text: said("Decided", str(d.decidedBy), str(d.text)), ...at(d.at) })),
    ...list(out, "messages").filter((m) => m.takenBack !== true).map((m) => ({ title: item(m) || "Message", text: said(str(m.from), str(m.text)), ...at(m.at) })),
    ...list(out, "items").map((i) => ({ title: str(i.title), text: said("Shared with the team", isObj(i.shelf) ? str(i.shelf.note) : "") })),
  ];
};

/** PDF, Word and PowerPoint files, which `files.read.v1` does not read. */
const isDocument = (path: string): boolean => /\.(?:pdf|docx|pptx)$/i.test(path);
const DOCUMENTS = "files.folder.read.v1";
const fileRow = (f: Obj): Omit<Row, "text"> => {
  const path = str(f.path);
  return { title: path.slice(path.lastIndexOf("/") + 1), ...at(f.mtime), ...(isDocument(path) ? { read: { files: [path] }, by: DOCUMENTS } : { read: { path } }), source: { kind: "file", path } };
};
/** "scan.pdf (This PDF has no text in it. It may be a scan)": a few names for each reason, and how many more there are. */
const documentsMissed = (out: unknown): string[] => {
  const all = list(out, "missed"), whys = [...new Set(all.map((m) => str(m.why)))].slice(0, 4);
  const said = whys.map((why) => {
    const names = all.filter((m) => str(m.why) === why).map((m) => str(m.path));
    return `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""} (${why.replace(/\.$/, "")})`;
  });
  const unsaid = all.filter((m) => !whys.includes(str(m.why))).length + (isObj(out) && typeof out.missedMore === "number" ? out.missedMore : 0);
  return [
    ...(said.length ? [`documents in Files: ${said.join(", ")}${unsaid ? `, and ${unsaid} more` : ""}`] : []),
    ...(isObj(out) && out.stopped === true ? ["documents in some of the folders in Files"] : []),
  ];
};

/**
 * Where each app is asked. Only searches and lists an app gives to an agent acting for the person, and that the host answers without
 * asking the person first: a look around must never put a question on their screen. So no browsing history (the host holds it).
 */
export const APP_SOURCES: readonly AppSource[] = [
  { app: "dev.mini.notes", action: "notes.search.v1", every: true, calls: (query) => [{ query, limit: ROWS }], read: "notes.get.v1",
    rows: (o) => list(o, "notes").map((n) => { const text = str(n.text) || str(n.snippet), title = str(n.title) || firstLine(text) || "Untitled note"; return { title, text, ...at(n.updatedAt), read: { id: str(n.id) }, source: { kind: "note", id: n.id, title } }; }) },
  { app: "dev.mini.files", action: "files.search.v1", every: true, calls: (query) => [{ query, path: "", maxDepth: 6, byteBudget: 2_000_000 }], read: "files.read.v1",
    rows: (o) => list(o, "results").filter((f) => str(f.path) && f.kind !== "dir").map((f) => ({ ...fileRow(f), text: said(str(f.path), str(f.snippet)) })) },
  { app: "dev.mini.files", action: "files.search.inside.v1", kind: "Documents in Files", calls: (_q, _now, terms) => (terms.length ? [{ words: terms.slice(0, 12) }] : []), read: DOCUMENTS, missed: documentsMissed,
    rows: (o) => list(o, "results").map((f) => ({ ...fileRow(f), text: str(f.snippet), has: Array.isArray(f.words) ? f.words.map(str) : [] })) },
  { app: AGENT_APP_ID, action: "agent.conversations.search.v1", kind: "Earlier chat", calls: (q) => [{ q, limit: ROWS / 2 }], read: "agent.conversations.read.v1",
    rows: (o) => list(o, "conversations").map((c) => ({ title: str(c.title) || "Untitled chat", text: str(c.preview) || str(c.summary), ...at(c.updatedAt), read: { id: str(c.id) }, source: { kind: "chat", id: c.id, title: c.title } })) },
  { app: "dev.mini.teamboard", action: "teamboard.tasks.list.v1", every: true, calls: (query) => [{ query, limit: ROWS }], read: "teamboard.task.get.v1",
    rows: (o) => list(o, "tasks").map((t) => ({ title: str(t.title), text: said(str(t.column), str(t.assignee), str(t.due) && `due ${str(t.due)}`, str(t.notes)), ...at(t.updatedAt), read: { id: str(t.id) } })) },
  { app: "dev.mini.platform", action: "platform.team.search.v1", kind: "Team", every: true, calls: (query) => [{ query, limit: ROWS }], rows: teamRows },
  { app: "dev.mini.platform", action: "platform.reminder.list.v1", kind: "Reminders", calls: () => [{}],
    rows: (o) => list(o, "reminders").map((r) => ({ title: str(r.text), text: str(r.when), ...at(r.nextAt) })) },
  { app: "dev.mini.schedule", action: "schedule.events.list.v1", calls: (_q, now) => eventMonths(now), rows: eventRows, read: "schedule.event.get.v1" },
  { app: "dev.mini.browser", action: "browser.bookmarks.list.v1", kind: "Bookmarks", calls: () => [{}],
    rows: (o) => list(o, "bookmarks").filter((b) => b.private !== true).map((b) => ({ title: str(b.title) || str(b.url), text: said(str(b.url), str(b.folder)), ...at(b.createdAt ?? b.addedAt), source: { kind: "page", url: b.url, title: b.title } })) },
  { app: "dev.mini.bills", action: "bills.list.v1", calls: () => [{}],
    rows: (o) => list(o, "bills").map((b) => ({ title: str(b.name), text: said(str(b.kind), b.amount, str(b.howOften), b.cancelled === true ? "cancelled" : str(b.when), str(b.note)), ...at(b.next) })) },
  { app: "dev.mini.spending", action: "spending.search.v1", every: true, calls: (query) => [{ query, limit: ROWS }],
    rows: (o) => list(o, "entries").map((e) => ({ title: str(e.what) || str(e.category), text: said(e.amount, str(e.currency), str(e.category), str(e.note)), ...at(e.date) })) },
  { app: "dev.mini.sharedcosts", action: "sharedcosts.groups.list.v1", calls: () => [{}],
    rows: (o) => list(o, "groups").map((g) => ({ title: str(g.name), text: said(Array.isArray(g.people) ? g.people : [], str(g.state)) })),
    inside: { action: "sharedcosts.costs.list.v1", calls: (o) => list(o, "groups").map((g) => ({ group: str(g.id), limit: 2000 })), rows: (o) => list(o, "entries").map((e) => ({ title: str(e.what), text: said(isObj(o) ? str(o.name) : "", str(e.about), str(e.note)), ...at(e.date) })) } },
  { app: "dev.mini.trips", action: "trips.list.v1", calls: () => [{}], read: "trips.get.v1",
    rows: (o) => list(o, "trips").map((t) => ({ title: str(t.name), text: said(str(t.dates) || str(t.when), str(t.places), str(t.note)), ...at(t.from), read: { trip: str(t.id) } })),
    inside: { action: "trips.get.v1", calls: (o) => list(o, "trips").map((t) => ({ trip: str(t.id) })), rows: (o) => {
      const trip = isObj(o) && isObj(o.trip) ? o.trip : {};
      return [...list(o, "days").flatMap((d) => list(d, "entries")), ...list(o, "outside")].map((e) => ({ title: str(e.text), text: said(str(trip.name), str(e.day), str(e.time), str(e.what), str(e.note)), ...at(e.day), read: { trip: str(trip.id) } }));
    } } },
  { app: "dev.mini.belongings", action: "belongings.search.v1", every: true, calls: (query) => [{ query, limit: ROWS }], read: "belongings.get.v1",
    rows: (o) => list(o, "things").map((t) => ({ title: str(t.name), text: said(str(t.line), str(t.place) && `in ${str(t.place)}`, isObj(t.lent) ? `lent to ${str(t.lent.to)}` : "", str(t.maker), str(t.model), str(t.notes)), ...at(t.bought), read: { id: str(t.id) } })) },
  { app: "dev.mini.keepintouch", action: "keepintouch.people.search.v1", every: true, calls: (query) => [{ query, limit: ROWS }], read: "keepintouch.person.get.v1",
    rows: (o) => list(o, "people").map((p) => ({ title: str(p.name), text: said(str(p.how), str(p.found), str(p.lastText)), ...at(p.last), read: { id: str(p.id) } })) },
  { app: "dev.mini.cookbook", action: "cookbook.dishes.search.v1", every: true, calls: (query) => [{ query, limit: ROWS }], read: "cookbook.dish.get.v1",
    rows: (o) => list(o, "dishes").map((d) => ({ title: str(d.name), text: said(Array.isArray(d.tags) ? d.tags : [], Array.isArray(d.items) ? d.items : []), read: { id: str(d.id) } })) },
  { app: "dev.mini.flashcards", action: "flashcards.cards.search.v1", every: true, calls: (query) => [{ query, limit: ROWS }],
    rows: (o) => list(o, "cards").map((c) => ({ title: str(c.front), text: said(str(c.back), str(c.deckName)) })) },
  { app: "dev.mini.chores", action: "chores.list.v1", calls: () => [{}],
    rows: (o) => list(o, "chores").map((c) => ({ title: str(c.name), text: said(str(c.place), str(c.rhythm), str(c.when), str(c.last), str(c.notes)), ...at(c.due) })) },
  { app: "dev.mini.habits", action: "habits.list.v1", calls: () => [{}],
    rows: (o) => [...list(o, "habits"), ...list(o, "stopped")].map((h) => ({ title: str(h.name), text: said(str(h.howOften), isObj(h.last30) ? str(h.last30.text) : "", str(h.note)) })) },
  { app: "dev.mini.moldable", action: "moldable.search.v1", every: true, calls: (query) => [{ query }], read: "moldable.page.read.v1",
    rows: (o) => list(o, "results").map((r) => ({ title: str(r.page), text: str(r.excerpt), read: { title: str(r.page) } })) },
  { app: "dev.mini.capital", action: "capital.backlog.list.v1", calls: () => [{}],
    rows: (o) => list(o, "backlog").map((b) => ({ title: str(b.title), text: said(str(b.status), str(b.expectedOutput)) })) },
  { app: "dev.mini.capital", action: "capital.hour.list.v1", kind: "Planned hours", calls: () => [{ limit: 2000 }],
    rows: (o) => list(o, "hours").map((h) => ({ title: str(h.intention), text: said(str(h.startTime), str(h.category), str(h.status), str(h.expectedOutput)), ...at(h.date) })) },
  { app: "dev.mini.capital", action: "capital.project.list.v1", kind: "Capital projects", calls: () => [{}], read: "capital.project.read.v1",
    rows: (o) => list(o, "projects").map((p) => ({ title: str(p.name), text: said(str(p.goal), p.finished === true ? "finished" : "", p.hoursClosed, "hours spent"), read: { project: str(p.id) } })) },
  { app: "dev.mini.capital", action: "capital.usualday.list.v1", kind: "Usual days", calls: () => [{}],
    rows: (o) => list(o, "days").map((d) => ({ title: str(d.name), text: said(list(d, "hours").map((h) => `${str(h.startTime)} ${str(h.intention)}`)) })) },
  { app: "dev.mini.capital", action: "capital.review.list.v1", kind: "Week reviews", calls: () => [{}], read: "capital.review.week.v1",
    rows: (o) => list(o, "reviews").map((r) => ({ title: `Week review, ${str(r.from)}`, text: said(str(r.well), str(r.blocked), str(r.change)), ...at(r.from), read: { from: str(r.from) } })) },
  { app: "dev.mini.invoices", action: "invoices.list.v1", every: true, calls: (query) => [{ query, limit: ROWS }], read: "invoices.get.v1",
    rows: (o) => list(o, "invoices").map((i) => ({ title: said(str(i.client), str(i.number)), text: said(i.total, str(i.currency), str(i.stands), str(i.due) && `due ${str(i.due)}`), ...at(i.date), read: { id: str(i.id) } })) },
  { app: "dev.mini.countdowns", action: "countdowns.list.v1", calls: () => [{}],
    rows: (o) => list(o, "countdowns").map((c) => ({ title: str(c.name), text: said(str(c.when), str(c.note)), ...at(c.day) })) },
  { app: "dev.mini.watchread", action: "watchread.list.v1", every: true, calls: (query) => [{ query, limit: ROWS }],
    rows: (o) => list(o, "titles").map((t) => ({ title: str(t.name), text: said(str(t.line), str(t.state), str(t.from) && `from ${str(t.from)}`, str(t.where), str(t.notes)), ...at(t.ended ?? t.began ?? t.added) })) },
  { app: "dev.mini.vehicles", action: "vehicles.list.v1", calls: () => [{}], read: "vehicles.get.v1",
    rows: (o) => list(o, "vehicles").map((v) => ({ title: str(v.name), text: said(str(v.kind), list(o, "coming").filter((c) => c.vehicle === v.name || c.vehicle === v.id).map((c) => str(c.text))), read: { vehicle: str(v.id) } })),
    inside: { action: "vehicles.get.v1", calls: (o) => list(o, "vehicles").map((v) => ({ vehicle: str(v.id) })), rows: (o) => {
      const v = isObj(o) && isObj(o.vehicle) ? o.vehicle : {};
      return [...list(o, "works"), ...list(o, "papers")].map((w) => ({ title: str(w.what), text: said(str(v.name), str(w.text), str(w.note)), ...at(w.day ?? w.until), read: { vehicle: str(v.id) } }));
    } } },
  { app: "dev.mini.workouts", action: "workouts.recent.v1", calls: () => [{ limit: 200 }], read: "workouts.get.v1",
    next: (o, input) => (isObj(o) && str(o.next) ? { ...input, before: str(o.next) } : undefined),
    rows: (o) => list(o, "workouts").map((w) => ({ title: str(w.title) || str(w.name), text: said(list(w, "exercises").map((e) => `${str(e.name)} ${str(e.text)}`), str(w.note)), ...at(w.date), read: { id: str(w.id) } })) },
  { app: "dev.mini.workouts", action: "workouts.plan.list.v1", kind: "Workout plans", calls: () => [{}],
    rows: (o) => list(o, "plans").map((p) => ({ title: str(p.name), text: str(p.text) })) },
  { app: "dev.mini.qrcodes", action: "qrcodes.list.v1", every: true, calls: (query) => [{ query }],
    rows: (o) => list(o, "codes").map((c) => ({ title: str(c.name), text: str(c.detail) })) },
  { app: "dev.mini.recipes", action: "recipes.find.v1", calls: (want) => [{ want, limit: 5 }],
    rows: (o) => list(o, "recipes").map((r) => ({ title: str(r.title), text: str(r.description) })) },
  { app: "dev.mini.builder", action: "builder.apps.list.v1", calls: () => [{}], read: "builder.app.get.v1",
    rows: (o) => list(o, "apps").map((a) => ({ title: str(a.name), text: said("An app you made", str(a.about)), read: { app: str(a.draftId) } })) },
  { app: "dev.mini.creative", action: "creative.sessions.find.v1", every: true, calls: (query) => [{ query, limit: 20 }], read: "creative.session.read.v1",
    rows: (o) => list(o, "sessions").map((s) => ({ title: str(s.title), text: said(str(s.kind), str(s.group), str(s.cameTo)), ...at(s.starts ?? s.date), read: { session: str(s.id) } })) },
  { app: "dev.mini.canvas", action: "canvas.boards.list.v1", every: true, calls: (query) => [{ query, limit: 15 }], read: "canvas.board.summary.v1",
    rows: (o) => list(o, "boards").map((b) => {
      const base = str(b.title) || "Personal canvas", preview = str(b.preview), lead = preview.split(" · ")[0] ?? "";
      const title = base === "Personal canvas" && lead ? `${base} — ${lead}` : base;
      return { title, text: said(preview, typeof b.shapes === "number" ? `${b.shapes} shapes` : ""), ...at(b.updatedAt), read: { board: str(b.id) || "main" } };
    }) },
];

/** What an app holds that this search does not reach, and what does. Said only when the app is there. */
const NOT_REACHED: Readonly<Record<string, string>> = {
  "dev.mini.files": "what is in Excel tables and pictures in Files (they are found by name)",
  "dev.mini.browser": "pages they visited (browser.history.search.v1 asks them first)",
  "dev.mini.people": "contacts in People (people.lookup.v1, when they ask about somebody)",
  "dev.mini.articles": "saved pages in Articles",
  "dev.mini.portal": "documents in the Portal",
  "dev.mini.voice": "what they said to Voice",
  "dev.mini.vault": "the Vault (never searched)",
};
/** Apps with nothing in them to look for: tools, screens and looks. */
const NOTHING_IN = new Set(["dev.mini.dashboard", "dev.mini.island", "dev.mini.remote", "dev.mini.sysmon", "dev.mini.terminal", "dev.mini.testing", "dev.mini.editor", "dev.mini.tables", "dev.mini.focus", "dev.mini.checkin", "dev.mini.reader", "dev.mini.browser-chromium", "dev.mini.texttools", "mcp"]);

/** An app Mini does not know, with a search of its own that takes only words: asked the same way as the others. */
function guessed(a: ActionInfo): AppSource | undefined {
  if (a.sideEffect !== "none" || a.asks || !/\.(?:search|find)(?:\.v\d+)?$/.test(a.id) || /\.(?:widget|launcher|kept)\./.test(a.id)) return undefined;
  const schema = isObj(a.input) ? a.input : {};
  const props = isObj(schema.properties) ? schema.properties : {};
  const field = ["query", "q", "text", "words"].find((k) => isObj(props[k]) && (props[k] as Obj).type === "string");
  const needs = Array.isArray(schema.required) ? schema.required : [];
  if (!field || needs.some((k) => k !== field)) return undefined;
  return {
    app: a.appId, action: a.id, every: true, calls: (query) => [{ [field]: query }],
    rows: (out) => {
      const found = isObj(out) ? Object.values(out).find((v) => Array.isArray(v) && v.some(isObj)) : out;
      return (Array.isArray(found) ? found.filter(isObj) : []).filter((r) => r.private !== true).slice(0, ROWS).map((r) => {
        const title = str(r.title) || str(r.name) || str(r.label) || firstLine(str(r.text));
        return { title, text: said(...Object.entries(r).filter(([k, v]) => typeof v === "string" && v !== title && !/id$/i.test(k)).map(([, v]) => v)), ...at(r.updatedAt ?? r.date ?? r.createdAt) };
      });
    },
  };
}

// ---------------------------------------------------------------- asking and ranking

/** What a call came to: the app's answer, or why there is none. `closed` is a rule, a Room or the person's own setting, `absent` a place that is not here, `failed` a fault. */
export type Answer = { is: "ok"; output: unknown } | { is: "closed" | "absent" | "failed" };
/** Calls one read-only action as the run would, through everything that guards it. Never throws. */
export type AskApp = (action: ActionInfo, input: Obj) => Promise<Answer>;

export interface FoundThing extends Row { app: string; action: string; readWith?: string; score: number }
export interface Search {
  /** The apps that were asked for and had nothing, when the others were then searched as well. */
  widened?: readonly string[];
  question: string;
  things: FoundThing[];
  /** Fitting things beyond `limit`. */
  more: number;
  /** Names of the places that answered and had something, that answered and had nothing, that did not answer, and that this chat may not read. */
  found: string[]; none: string[]; failed: string[]; closed: string[];
  /** What is there and was not looked through, in words. */
  notReached: string[];
  /** Apps the call named that are not here. */
  unknown: string[];
}

interface Seen extends Row { app: string; action: string; readWith?: string; via: Set<string> }

const nameOf = (s: AppSource, a: ActionInfo): string => s.kind ?? a.appName ?? a.appId;

/** The sources for the installed apps, the ones Mini knows first. */
function sourcesFor(offered: readonly ActionInfo[]): { s: AppSource; a: ActionInfo }[] {
  const byId = new Map(offered.map((a) => [a.id, a]));
  const known = APP_SOURCES.flatMap((s) => { const a = byId.get(s.action); return a && a.sideEffect === "none" && a.appId === s.app ? [{ s, a }] : []; });
  const taken = new Set([...APP_SOURCES.map((s) => s.app), ...Object.keys(NOT_REACHED), ...NOTHING_IN]);
  const others = new Map<string, { s: AppSource; a: ActionInfo }>();
  for (const a of offered) if (!taken.has(a.appId) && !others.has(a.appId)) { const s = guessed(a); if (s) others.set(a.appId, { s, a }); }
  return [...known, ...others.values()];
}
/** The actions one search asks, of the ones on offer. */
export const searchedBy = (offered: readonly ActionInfo[]): string[] => sourcesFor(offered).map(({ a }) => a.id);
/** Is there anything here to search? */
export const canSearchApps = (offered: readonly ActionInfo[]): boolean => sourcesFor(offered).length > 1;

export interface SearchDeps { offered: readonly ActionInfo[]; installed: readonly ActionInfo[]; ask: AskApp; now: number; /** Minutes east of UTC where the person is. */ tz?: number }

export async function searchApps(asked: Asked, d: SearchDeps): Promise<Search> {
  const first = await searchOnce(asked, d);
  if (first.things.length || !asked.apps.length) return first;
  // The app was a guess: a trip's date may be in Countdowns. The rest are looked through at once, not left to another step.
  const all = await searchOnce({ ...asked, apps: [] }, d);
  return { ...all, unknown: first.unknown, widened: asked.apps };
}

async function searchOnce(asked: Asked, d: SearchDeps): Promise<Search> {
  const byId = new Map(d.offered.map((a) => [a.id, a]));
  const wanted = asked.apps.map((n) => n.toLowerCase());
  const named = (...names: (string | undefined)[]) => !wanted.length || names.some((n) => n && wanted.some((w) => n.toLowerCase() === w || n.toLowerCase().startsWith(`${w}.`)));
  const all = sourcesFor(d.offered);
  const isWanted = ({ s, a }: { s: AppSource; a: ActionInfo }) => named(a.appName, a.appId, s.kind, a.id.split(".", 1)[0]);
  const sources = all.filter(isWanted);
  const heard = new Map<string, "ok" | "closed" | "failed">();
  const seen = new Map<string, Seen>();
  const missed = new Set<string>();
  const terms = [...asked.terms, ...asked.also].map((t) => t.term);
  const fits = (r: Row): number => { const low = `${r.title} ${r.text}`.toLowerCase().normalize("NFKC"); return terms.some((t) => low.includes(t)) ? 1 : 0; };

  const take = (s: AppSource, a: ActionInfo, rows: Row[], terms: readonly string[]) => {
    // An app that gives all it has may give more than are kept: those with a word of the question first, so that none is cut for its place in the list.
    const kept = rows.length > FROM_ONE ? [...rows].sort((x, y) => fits(y) - fits(x)).slice(0, FROM_ONE) : rows;
    for (const r of kept) {
      if (!r.title) continue;
      const day = r.ms === undefined ? r.at : dayLabel(r.ms, d.tz), key = `${a.appId}:${r.read ? JSON.stringify(r.read) : ""}:${r.title}:${day ?? ""}`;
      const had = seen.get(key);
      if (had) {
        for (const t of terms) had.via.add(t);
        // Found by its name and by what it says: what it says tells more.
        if (r.has) { had.text = r.text; had.has = r.has; }
        continue;
      }
      const { read, by = s.read, ms: _, at: _at, ...rest } = r;
      const readWith = read && by && byId.has(by) ? by : undefined;
      seen.set(key, { ...rest, ...(day ? { at: day } : {}), ...(readWith ? { read, readWith } : {}), app: nameOf(s, a), action: a.id, via: new Set(terms) });
    }
  };
  const run = async ({ s, a }: { s: AppSource; a: ActionInfo }, query: string, found: readonly string[]) => {
    const name = nameOf(s, a);
    const hear = (is: "ok" | "closed" | "failed") => { if (is !== "ok" || !heard.has(name)) heard.set(name, is); };
    const answer = async (action: ActionInfo, input: Obj, rows: (out: unknown) => Row[]): Promise<unknown> => {
      const r = await d.ask(action, input);
      if (r.is === "absent") return undefined;
      if (r.is !== "ok") { hear(r.is); return undefined; }
      try { take(s, a, rows(r.output), found); for (const m of s.missed?.(r.output) ?? []) missed.add(m); hear("ok"); } catch { hear("failed"); }
      return r.output;
    };
    const outs = await Promise.all(s.calls(query, d.now, terms).map(async (first) => {
      const out = await answer(a, first, s.rows);
      let last = out;
      for (let input = s.next?.(out, first), n = 1; input && last !== undefined; input = s.next?.(last, input), n++) {
        if (n === PAGES_MAX) { missed.add(`the older ones in ${name}`); break; }
        last = await answer(a, input, s.rows);
      }
      return out;
    }));
    const inside = s.inside && byId.get(s.inside.action);
    if (s.inside && inside) {
      const calls = outs.flatMap((o) => (o === undefined ? [] : s.inside!.calls(o)));
      if (calls.length > INSIDE_MAX) missed.add(`what is inside ${calls.length - INSIDE_MAX} of the ${calls.length} in ${name}`);
      await Promise.all(calls.slice(0, INSIDE_MAX).map((input) => answer(inside, input, s.inside!.rows)));
    }
  };

  // Everything at once: the whole question of an app that takes one, all its words of an app that wants every one of them.
  const main = asked.terms.length ? asked.terms : asked.also;
  await Promise.all(sources.map((x) => (x.s.every ? run(x, main.map((t) => t.term).join(" "), main.map((t) => t.word)) : run(x, asked.question, []))));
  // Too little holds every word: the words one by one, the longest first, since a long word says the most. Other words for it always go.
  const whole = [...seen.values()].filter((r) => main.every((t) => r.via.has(t.word) || holds(r, t) > 0)).length;
  const alone = [...(main.length > 1 && whole < ENOUGH ? [...main].sort((a, b) => b.term.length - a.term.length).slice(0, ALONE_MAX) : []), ...(main === asked.also ? [] : asked.also)];
  await Promise.all(sources.filter(({ s, a }) => s.every && heard.get(nameOf(s, a)) === "ok").flatMap((x) => alone.map((t) => run(x, t.term, [t.word]))));

  const ranked = rank([...seen.values()], asked, d.now);
  const shown = spread(ranked, asked.limit);
  const names = (is: "ok" | "closed" | "failed") => [...new Set(sources.map(({ s, a }) => nameOf(s, a)))].filter((n) => heard.get(n) === is);
  const found = new Set(ranked.map((r) => r.app));
  const installed = new Map(d.installed.map((a) => [a.appId, a]));
  const here = new Set(sources.map((x) => x.a.appId));
  // An app that is here but whose search this chat was not given (a bot's list of apps) is closed to it, not empty.
  const withheld = APP_SOURCES.filter((s) => installed.has(s.app) && !byId.has(s.action) && named(installed.get(s.app)?.appName, s.kind)).map((s) => s.kind ?? installed.get(s.app)?.appName ?? s.app);
  const unnamed = [...installed.values()].filter((a) => !here.has(a.appId) && !NOTHING_IN.has(a.appId) && !NOT_REACHED[a.appId] && !APP_SOURCES.some((s) => s.app === a.appId) && named(a.appName));
  const services = [...new Set(d.installed.filter((a) => a.appId === "mcp").map((a) => a.id.split(".", 2)[1]).filter(Boolean))];
  return {
    question: asked.question, things: shown, more: Math.max(0, ranked.length - shown.length),
    found: names("ok").filter((n) => found.has(n)), none: names("ok").filter((n) => !found.has(n)), failed: names("failed"), closed: [...new Set([...names("closed"), ...withheld])],
    notReached: [
      ...missed,
      ...Object.entries(NOT_REACHED).filter(([id]) => installed.has(id) && named(installed.get(id)?.appName)).map(([, words]) => words),
      ...unnamed.map((a) => a.appName ?? a.appId),
      ...(services.length && !wanted.length ? [`connected services (${services.slice(0, 6).join(", ")})`] : []),
    ],
    unknown: asked.apps.filter((_, i) => !all.some(({ s, a }) => [a.appName, a.appId, s.kind, a.id.split(".", 1)[0]].some((n) => n?.toLowerCase() === wanted[i])) && ![...installed.values()].some((a) => a.appName?.toLowerCase() === wanted[i])),
  };
}

/** How well a row's own words hold one of the words asked for: 1 as a word, less inside another word, 0 not at all. The title counts double. */
function holds(r: Row, t: { word: string; term: string }): number {
  const part = (text: string): number => {
    const low = text.toLowerCase().normalize("NFKC");
    if (!low.includes(t.term)) return 0;
    const all = wordsIn(low);
    return all.some((w) => w === t.term || stem(w) === t.word) ? 1 : all.some((w) => w.startsWith(t.term)) ? 0.7 : 0.35;
  };
  return Math.max(2 * part(r.title), part(r.text));
}

/** Best first: the words that few of the things hold count most, then how many of the words a thing holds, then how new it is. */
function rank(rows: readonly Seen[], asked: Asked, now: number): FoundThing[] {
  const main = asked.terms.length ? asked.terms : asked.also;
  const others = asked.terms.length ? asked.also : [];
  const got = rows.map((r) => ({ r, by: new Map([...main, ...others].map((t) => [t.word, holds(r, t) || (r.via.has(t.word) ? 0.8 : r.has?.includes(t.term) ? 0.4 : 0)] as const)) }));
  const rare = new Map([...main, ...others].map((t) => { const n = got.filter((g) => g.by.get(t.word)).length; return [t.word, Math.log(1 + (rows.length + 1) / (n + 0.5))] as const; }));
  const phrase = main.map((t) => t.term).join(" ");
  return got.flatMap(({ r, by }) => {
    const value = (t: { word: string }) => (by.get(t.word) ?? 0) * (rare.get(t.word) ?? 0);
    const kept = main.filter((t) => by.get(t.word)).length;
    const other = Math.max(0, ...others.map(value));
    // Another word for the thing stands in for the words of the question; it does not add up with them.
    const own = main.reduce((n, t) => n + value(t), 0) * (0.25 + 0.75 * (kept / Math.max(1, main.length)) ** 2);
    const base = Math.max(own, 0.8 * other) + 0.1 * Math.min(own, other);
    if (base <= 0) return [];
    const age = r.at ? Math.abs(now - Date.parse(r.at)) / 86_400_000 : 3650;
    const score = base * (1 + 0.1 * Math.exp(-age / 120)) * (main.length > 1 && `${r.title}\n${r.text}`.toLowerCase().includes(phrase) ? 1.25 : 1);
    const { via: _via, has: _has, ...row } = r;
    return [{ ...row, text: around(r.text.startsWith(r.title) ? r.text.slice(r.title.length) : r.text, [...main, ...others]), score: Math.round(score * 1000) / 1000 }];
  }).sort((a, b) => b.score - a.score || (b.at ?? "").localeCompare(a.at ?? "") || a.title.localeCompare(b.title))
    // Something that holds one common word of four is not an answer beside something that holds them all.
    .filter((r, _i, l) => r.score >= (l[0]?.score ?? 0) * 0.12);
}

/** The best `limit`, with no app taking more than `PER_APP` of them while others have something. Order is kept. */
function spread(ranked: readonly FoundThing[], limit: number): FoundThing[] {
  const count = new Map<string, number>();
  const first = ranked.filter((r) => { const n = (count.get(r.app) ?? 0) + 1; count.set(r.app, n); return n <= PER_APP; }).slice(0, limit);
  if (first.length === limit) return first;
  const have = new Set(first);
  const rest = ranked.filter((r) => !have.has(r)).slice(0, limit - first.length);
  return ranked.filter((r) => have.has(r) || rest.includes(r));
}

/** One line of a text, cut around the first word that was looked for. */
function around(text: string, terms: readonly { term: string }[]): string {
  const one = text.replace(/\s+/g, " ").trim();
  if (one.length <= SNIPPET) return one;
  const low = one.toLowerCase();
  const hits = terms.map((t) => low.indexOf(t.term)).filter((i) => i >= 0);
  const from = Math.max(0, Math.min(one.length - SNIPPET, (hits.length ? Math.min(...hits) : 0) - SNIPPET / 3));
  return `${from > 0 ? "…" : ""}${one.slice(from, from + SNIPPET).trim()}${from + SNIPPET < one.length ? "…" : ""}`;
}

// ---------------------------------------------------------------- in words

const and = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** The step's title and line, for the person. */
export const searchTitle = (asked: Pick<Asked, "question"> | undefined): string => (asked ? `Search your apps for “${asked.question.slice(0, 80)}”` : "Search your apps");
export function searchSummary(s: Search): string {
  const n = s.things.length + s.more;
  const missed = s.failed.length ? ` · ${and(s.failed)} did not answer` : "";
  return n ? `${n} found in ${and(s.found)}${missed}` : `Nothing found${missed}`;
}

/** What the person's apps say, for the model: the results, a line each. `nameOf` is the tool's name for an action. */
export const thingsText = (s: Search, toolName: (action: string) => string | undefined): string =>
  s.things.map((t, i) => {
    const tool = t.readWith && toolName(t.readWith);
    return `${i + 1}. [${t.app}] ${t.title.replace(/\s+/g, " ").slice(0, 120)}${t.at ? ` (${t.at})` : ""}${t.text && t.text !== t.title ? `: ${t.text}` : ""}${tool ? `\n   read: ${tool} ${JSON.stringify(t.read)}` : ""}`;
  }).join("\n");

/** Mini's own words about the search: how much was found, and what was not looked through. */
export function aboutSearch(s: Search): string {
  const lines = [
    s.things.length ? `${s.things.length} result${s.things.length === 1 ? "" : "s"}, best first${s.more ? `, and ${s.more} weaker` : ""}. Say which app each thing you use is in.` : "Nothing found. Try once more with other words for it before you tell the person.",
    s.widened?.length ? `Nothing was in ${and(s.widened)}, so every other app was searched too.` : "",
    s.none.length ? `Nothing in: ${s.none.join(", ")}.` : "",
    s.failed.length ? `Did not answer: ${s.failed.join(", ")}. Tell the person if it matters.` : "",
    s.closed.length ? `This chat may not read: ${s.closed.join(", ")}.` : "",
    s.unknown.length ? `No such app here: ${s.unknown.join(", ")}.` : "",
    s.notReached.length ? `Not looked through: ${s.notReached.join("; ")}.` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

/** The places the results came from, as the answer's sources: found, not read. */
export const searchSources = (s: Search): Source[] =>
  s.things.flatMap((t): Source[] => {
    const ref = parseSource(t.source);
    if (!ref) return [];
    return [ref.kind === "page" ? { url: ref.url, title: t.title.slice(0, 120), how: "found" } : { ref, title: t.title.slice(0, 120), how: "found" }];
  });
