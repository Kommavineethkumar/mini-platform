// "Find what the team said" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher screens"): the search
// agents have (teamSearch.ts), as rows. Before anything is typed: what was decided lately, and what the team keeps and discusses.
//
// It is a command a person steps into, not `launcher.search`: what is typed in the launcher is mostly not meant for the team, and
// this search sends the words to the team's Portal.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { LauncherAction, LauncherAnswer, LauncherFact, LauncherItem, LauncherSection } from "@mini/types/launcher";
import { decidedRows, parseEntry, type DiscussionEntry } from "@mini/types/discussionIndex";
import { parseShelfEntry, type ShelfEntry } from "@mini/types/teamShelf";
import { inTeam, linkTo, placeOf, readRoom, teamItems, type TeamItem } from "./team";
import { searchTeam, type FoundItem } from "./teamSearch";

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

const decidedRow = (d: { text: string; decidedBy: string; at: string; seq: number; item: FoundItem }): LauncherItem | null =>
  row(`d:${d.item.app}:${d.item.key}:${d.seq}`, d.text, {
    icon: "check", subtitle: joined(`Decided by ${d.decidedBy === "You" ? "you" : d.decidedBy}`, agoWords(d.at), d.item.title),
    detail: { text: d.text, facts: facts([["Decided by", d.decidedBy], ["When", agoWords(d.at)], ["About", d.item.title]]) },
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

const list = (sections: { title: string; items: (LauncherItem | null)[] }[], empty: { title: string; text?: string; icon: string }): LauncherAnswer => ({
  screen: "list", search: "app", placeholder: "A few words, like launch date", empty,
  sections: sections.map((s): LauncherSection => ({ title: s.title, items: s.items.filter((i): i is LauncherItem => i !== null) })).filter((s) => s.items.length),
});

export async function teamScreen(ctx: WorkerCtx, input: { query?: unknown } | undefined): Promise<LauncherAnswer> {
  if (!inTeam(ctx)) return list([], { title: "There is no team here", text: "This is a personal workspace. Switch to a team's workspace, then search again.", icon: "search" });
  const query = typeof input?.query === "string" ? [...input.query.trim()].slice(0, 200).join("") : "";
  if (!query) {
    const at = await placeOf(ctx), [talkDoc, shelfDoc] = await Promise.all([readRoom(ctx, at, "items"), readRoom(ctx, at, "shelf")]);
    const talks = talkDoc.entries.map(parseEntry).filter((e): e is DiscussionEntry => e !== null), shelf = shelfDoc.entries.map(parseShelfEntry).filter((e): e is ShelfEntry => e !== null);
    const lately = decidedRows(talks).flatMap((e) => e.decided.map((d) => ({ d, e }))).sort((a, b) => b.d.at - a.d.at).slice(0, ROWS)
      .map(({ d, e }) => decidedRow({ text: d.text, decidedBy: d.by.id === at.me.id ? "You" : d.by.name, at: new Date(d.at).toISOString(), seq: d.seq, item: { app: e.app, key: e.key, title: e.title, ...linkTo(at, e) } }));
    return list([{ title: "Decided lately", items: lately }, { title: `Kept and discussed in ${line(at.name, 60)}`, items: teamItems(shelf, talks, at, "all").slice(0, ROWS * 2).map(itemRow) }],
      { title: "Nothing to look in yet", text: "What your team comments on and keeps on the shelf shows here.", icon: "chat" });
  }
  const r = await searchTeam(ctx, { query, limit: ROWS * 2 });
  // A message somebody marked is listed once, as the decision.
  const listed = new Set(r.decisions.map((d) => `${d.item.app}\n${d.item.key}\n${d.seq}`));
  const said = r.messages.filter((m) => !m.item || !listed.has(`${m.item.app}\n${m.item.key}\n${m.seq}`));
  const gaps = r.gaps.join("\n\n");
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
    { title: "Not searched", items: gaps && (r.decisions.length || said.length || r.items.length || r.tasks.length) ? [row("gaps", "Some of it was not searched", { icon: "info", subtitle: joined(r.gaps[0]), detail: { text: gaps } })] : [] },
  ], { title: "Nothing found", text: short([r.note, ...r.gaps].filter(Boolean).join(" ")), icon: "search" });
}
