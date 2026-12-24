// "Find what the team said" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher screens"): the search
// agents have (teamSearch.ts), as rows. Before anything is typed: what was decided lately, and what the team keeps and discusses.
//
// It is a command a person steps into, not `launcher.search`: what is typed in the launcher is mostly not meant for the team, and
// this search sends the words to the team's Portal. Its filter narrows both lists to what one person did, or to one app.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { LauncherAction, LauncherAnswer, LauncherFact, LauncherFilter, LauncherItem, LauncherSection } from "@mini/types/launcher";
import { ID, decidedRows, parseEntry, type Actor, type DiscussionEntry } from "@mini/types/discussionIndex";
import { appWords } from "@mini/types/itemDiscussion";
import { parseShelfEntry, type ShelfEntry } from "@mini/types/teamShelf";
import { BOARD, decisionOf, inTeam, kept, linkTo, placeOf, readRoom, teamItems, type TeamItem } from "./team";
import { searchTeam, type FoundDecision } from "./teamSearch";

const ROWS = 10;

/** One line a row may hold: no control or hidden characters, at most `max` long. */
const line = (s: string, max: number): string => { const l = [...s.replace(/[\s\p{Cc}\u200b\u2028-\u202e\u2060-\u2069\ufeff]+/gu, " ").trim()]; while (l.join("").length > max) l.length = Math.min(l.length - 1, max); return l.join(""); };
const short = (s: string): string => { const l = line(s, 300); return l === line(s, 5000) ? l : `${line(s, 299)}…`; };
const joined = (...parts: (string | false | undefined)[]): string => line(parts.filter(Boolean).join(" · "), 300);

/** When, in a few words. The worker does not know the reader's clock, so it says how long ago and never a day by name. */
export function agoWords(iso: string, now = Date.now()): string {
  const min = Math.floor((now - Date.parse(iso)) / 60_000);
  if (min < 1) return "just now";
  const n = (x: number, unit: string) => `${x} ${unit}${x === 1 ? "" : "s"} ago`;
  return min < 60 ? n(min, "minute") : min < 60 * 24 ? n(Math.floor(min / 60), "hour") : min < 60 * 24 * 60 ? n(Math.floor(min / 1440), "day") : n(Math.floor(min / (1440 * 30)), "month");
}

const open = (link: string | undefined, title: string, icon: string): LauncherAction[] => (link ? [{ do: "link", title, icon, url: link }, { do: "copy", title: "Copy link", icon: "link", key: "Mod+Shift+L", text: link }] : []);
const copyWords = (text: string): LauncherAction => ({ do: "copy", title: "Copy the words", icon: "copy", key: "Mod+Shift+C", text });
const facts = (all: [string, string | undefined][]): LauncherFact[] => all.flatMap(([label, v]) => { const value = v ? line(v, 300) : ""; return value ? [{ label, value }] : []; });
/** A row; null for one whose words draw nothing. */
const row = (id: string, title: string, rest: Omit<LauncherItem, "id" | "title">): LauncherItem | null => { const t = line(title, 200); return t ? { id: line(id, 200), title: t, ...rest } : null; };

const decidedRow = (d: FoundDecision): LauncherItem | null =>
  row(`d:${d.item.app}:${d.item.key}:${d.seq}`, d.text, {
    icon: "check", subtitle: joined(`Decided by ${d.decidedBy === "You" ? "you" : d.decidedBy}`, agoWords(d.at), d.item.title),
    detail: { text: d.text, facts: facts([["Decided by", d.decidedBy], ["When", agoWords(d.at)], ["Before", d.before?.text], ["About", d.item.title]]) },
    actions: [...open(d.item.link, "Open the item", "grid"), copyWords(d.text)],
  });

const itemRow = (i: TeamItem): LauncherItem | null => {
  const s = i.shelf, t = i.discussion, count = t && `${t.messages} comment${t.messages === 1 ? "" : "s"}`;
  return row(`i:${i.app}:${i.key}`, i.title, {
    icon: s ? "pin" : "chat", subtitle: joined(s && (s.note || `Kept by ${s.keptBy === "You" ? "you" : s.keptBy}`), t && `${count}, last by ${t.lastBy === "You" ? "you" : t.lastBy} ${agoWords(t.lastAt)}`),
    detail: { ...(s?.note ? { text: s.note } : {}), facts: facts([["Kept by", s?.keptBy], ["Comments", t && String(t.messages)], ["Last comment", t && `${t.lastBy}, ${agoWords(t.lastAt)}`], ["With", t?.with?.to]]) },
    actions: open(i.link, "Open the item", "grid"),
  });
};

/** Mini's own apps whose id does not read as their name. The rest go by the last part of their id. */
const NAMES: Record<string, string> = { [BOARD]: "Board", "dev.mini.checkin": "Check-ins", "dev.mini.keepintouch": "Keep in touch", "dev.mini.sharedcosts": "Shared costs" };
const nameOf = (app: string): string => NAMES[app] ?? appWords(app);
/** What the list is narrowed to, as its filter's values are written: `by:<person>` or `app:<app>`. */
interface Narrow { by?: Actor; app?: string; words: string }
const EVERYTHING = "all", MOST = { people: 9, apps: 9 };

/** Whose work and which apps there are to choose from: only people and apps the team's own lists name. The busiest lately are offered, by name. */
function choices(talks: readonly DiscussionEntry[], shelf: readonly ShelfEntry[], me: Actor): Map<string, Narrow> {
  const people = new Map<string, { who: Actor; at: number }>(), apps = new Map<string, number>();
  const did = (who: Actor | undefined, at: number) => { if (who && ID.test(who.id) && at >= (people.get(who.id)?.at ?? -1)) people.set(who.id, { who, at }); };
  for (const e of talks) {
    did(e.last, e.lastAt); did(e.with?.by, e.with?.at ?? 0); did(e.with?.to, e.with?.at ?? 0); did(e.resolved?.by, e.resolved?.at ?? 0);
    for (const d of e.decided ?? []) did(d.by, d.at);
    apps.set(e.app, Math.max(e.lastAt, apps.get(e.app) ?? 0));
  }
  for (const e of shelf) { did(e.by, e.at); apps.set(e.app, Math.max(e.at, apps.get(e.app) ?? 0)); }
  const byName = (a: { words: string }, b: { words: string }) => a.words.localeCompare(b.words);
  const all = new Map<string, Narrow>();
  if (people.has(me.id)) all.set(`by:${me.id}`, { by: me, words: "By you" });
  const others = [...people.values()].filter((p) => p.who.id !== me.id).sort((a, b) => b.at - a.at).slice(0, MOST.people).map((p) => ({ by: p.who, words: line(`By ${p.who.name}`, 60) })).sort(byName);
  for (const n of others) all.set(`by:${n.by.id}`, n);
  const places = [...apps].sort((a, b) => b[1] - a[1]).slice(0, MOST.apps).map(([app]) => ({ app, words: line(`In ${nameOf(app)}`, 60) })).sort(byName);
  for (const n of places) all.set(`app:${n.app}`, n);
  return all;
}

type Sections = { title: string; items: (LauncherItem | null)[] }[];
const list = (sections: Sections, empty: { title: string; text?: string; icon: string }, filter?: LauncherFilter): LauncherAnswer => ({
  screen: "list", search: "app", placeholder: "A few words, like launch date", ...(filter ? { filter } : {}), empty,
  sections: sections.map((s): LauncherSection => ({ title: s.title, items: s.items.filter((i): i is LauncherItem => i !== null) })).filter((s) => s.items.length),
});

export async function teamScreen(ctx: WorkerCtx, input: { query?: unknown; filter?: unknown } | undefined): Promise<LauncherAnswer> {
  if (!inTeam(ctx)) return list([], { title: "There is no team here", text: "This is a personal workspace. Switch to a team's workspace, then search again.", icon: "search" });
  const query = typeof input?.query === "string" ? [...input.query.trim()].slice(0, 200).join("") : "";
  const at = await placeOf(ctx), rooms = { items: readRoom(ctx, at, "items"), shelf: readRoom(ctx, at, "shelf") };
  // While words are looked for, a list that cannot be read is told by the search, beside what the rest holds.
  const [talkDoc, shelfDoc] = await Promise.all([rooms.items, rooms.shelf].map((r) => r.catch((e: unknown) => { if (!query) throw e; return null; })));
  const talks = talkDoc ? kept(talkDoc, parseEntry) : [], shelf = shelfDoc ? kept(shelfDoc, parseShelfEntry) : [];
  const all = choices(talks, shelf, at.me), asked = typeof input?.filter === "string" ? input.filter : EVERYTHING, only = all.get(asked);
  // One person's work in one app leaves nothing to choose between.
  const filter: LauncherFilter | undefined = all.size > 2 || only ? { title: "Show", options: [{ value: EVERYTHING, title: "Everything" }, ...[...all].map(([value, n]) => ({ value, title: n.words }))], value: only ? asked : EVERYTHING } : undefined;
  // "by Priya", "in Notes", as it stands after other words.
  const where = only ? only.words.charAt(0).toLowerCase() + only.words.slice(1) : "";
  if (!query) {
    const here = <T extends { app: string }>(e: T) => !only?.app || e.app === only.app;
    const lately = decidedRows(talks.filter(here)).flatMap((e) => e.decided.filter((d) => !only?.by || d.by.id === only.by.id).map((d) => ({ d, e }))).sort((a, b) => b.d.at - a.d.at).slice(0, ROWS)
      .map(({ d, e }) => decidedRow({ ...decisionOf(d, at.me.id), item: { app: e.app, key: e.key, title: e.title, ...linkTo(at, e) } }));
    const whose = !only?.by ? `Kept and discussed in ${line(at.name, 60)}` : only.by.id === at.me.id ? "What you have a part in" : `What ${line(only.by.name, 60)} has a part in`;
    return list([{ title: only ? `Decided lately ${where}` : "Decided lately", items: lately }, { title: whose, items: teamItems(shelf.filter(here), talks.filter(here), at, "all", only?.by).slice(0, ROWS * 2).map(itemRow) }],
      { title: "Nothing to look in yet", text: "What your team comments on and keeps on the shelf shows here.", icon: "chat" }, filter);
  }
  const r = await searchTeam(ctx, { query, limit: ROWS * (only?.app ? 5 : 2) }, { at, ...rooms, ...(only?.by ? { by: only.by } : {}), ...(only?.app ? { app: only.app } : {}) });
  // A message somebody marked is listed once, as the decision.
  const listed = new Set(r.decisions.map((d) => `${d.item.app}\n${d.item.key}\n${d.seq}`));
  const said = r.messages.filter((m) => !m.item || !listed.has(`${m.item.app}\n${m.item.key}\n${m.seq}`));
  const closed = r.unopened, rest = closed ? closed.total - closed.items.length : 0;
  if (rest) r.gaps.push(`${rest} more discussion${rest === 1 ? "" : "s"} you have not opened.`);
  const gaps = r.gaps.join("\n\n"), why = short([r.note, ...r.gaps].filter(Boolean).join(" ")), found = r.decisions.length + said.length + r.items.length + r.tasks.length > 0;
  return list([
    { title: "Decided", items: r.decisions.map(decidedRow) },
    { title: "Said", items: said.map((m) => row(`m:${m.item ? `${m.item.app}:${m.item.key}` : m.channel}:${m.seq}`, m.text, {
      icon: "chat", subtitle: joined(m.via ? `${m.from} with ${m.via}` : m.from, agoWords(m.at), m.item?.title ?? m.channel),
      detail: { text: m.text, facts: facts([["From", m.via ? `${m.from}, with ${m.via}` : m.from], ["When", agoWords(m.at)], [m.item ? "About" : "Channel", m.item?.title ?? m.channel]]) },
      ...(m.decided ? { tags: [{ text: "Decided", tone: "ok" as const }] } : {}),
      actions: [...open(m.item?.link, "Open the item", "grid"), copyWords(m.text)],
    })) },
    { title: "Items", items: r.items.map(itemRow) },
    { title: "Tasks", items: r.tasks.map((t) => row(`t:${t.id}`, t.title, {
      icon: "kanban", subtitle: joined(t.column, t.assignee, `changed ${agoWords(t.at)}`), detail: { ...(t.notes ? { text: t.notes } : {}), facts: facts([["Column", t.column], ["Who", t.assignee], ["Changed", agoWords(t.at)]]) },
      actions: open(t.link, "Open the task", "kanban"),
    })) },
    // Found or not, what was not looked through is said: "nothing found" must not read as "nobody said it".
    { title: found ? "Not searched, as you have not opened them" : "Nothing found. Not searched, as you have not opened them", items: (closed?.items ?? []).map((i) => row(`c:${i.app}:${i.key}`, i.title, {
      icon: "chat", subtitle: "Open its discussion once, and what is said there is found here", detail: { text: "You have not opened its discussion yet, so the words in it were not looked through. Open it once, and they are from then on.", facts: facts([["In", nameOf(i.app)]]) },
      actions: open(i.link, "Open the item", "grid"),
    })) },
    { title: "Not searched", items: gaps && (found || closed) ? [row("gaps", "Some of it was not searched", { icon: "info", subtitle: joined(r.gaps[0]), detail: { text: gaps } })] : [] },
  ], { title: only ? `Nothing found ${where}` : "Nothing found", ...(why ? { text: why } : {}), icon: "search" }, filter);
}
