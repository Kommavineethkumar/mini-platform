// "Recent activity": what the person did, what was done for them, and what came of it. Pure. The host's log says that something
// happened and between which apps; it holds ids and never a title. The names come from the read-only lists the apps offer (what was
// added to Board, written in Notes, focused on, read, asked), so a renamed thing is called what it is called now. What apps read and
// do on their own is left to the Activity page. Without those lists (dashboard.widget.activity.v1, which other apps may ask for)
// the same rows stand with plain words in place of the names.
import { appNameFromId } from "@mini/types/appNames";
import { activityTitle, type ActivityRow } from "../client";
import { lengthWords } from "./finished";
import { BOARD_APP, NOTES_APP, aboutRef, type Back, type LiveRef } from "./pins";
import type { OpenTarget } from "./types";

/** `title`: the thing, by its name. `what`: what was done, to which app. `app`: whose icon stands beside it, the app a press opens. */
export interface Did { id: string; at: number; title: string; what: string; app?: string; icon?: string; open: OpenTarget; bad?: boolean }
/** One thing an app lists: when, what, and the words for what was done to it. */
export interface Thing { key: string; at: number; app: string; title: string; what: string; open: OpenTarget; /** What several of them, made one after another, say as one row. */ many?: (n: number) => string }
export interface Recent { rows: Did[]; /** The log's own rows, for what is handed to other apps (startPublisher.ts). */ log: ActivityRow[] }

export const ROWS_MAX = 30;
const TOGETHER = 10 * 60_000, SAME = 5_000;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 160): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const time = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const list = (v: unknown, key: string): Record<string, unknown>[] => (isObj(v) && Array.isArray(v[key]) ? (v[key] as unknown[]).filter(isObj) : []);
export const refKey = (r: LiveRef): string => `${r.k} ${r.id}`;

// ---------------------------------------------------------------- what the apps list (never trusted)
/** `teamboard.tasks.list.v1` of the person's own board: what was added, and what stands in the finished column. */
export function taskThings(out: unknown): Thing[] {
  const cols = isObj(out) && isObj(out.board) && Array.isArray(out.board.columns) ? out.board.columns.filter(isObj) : [], last = cols[cols.length - 1];
  return list(out, "tasks").flatMap((t): Thing[] => {
    const id = text(t.id, 200), title = text(t.title), made = time(t.createdAt), changed = time(t.updatedAt);
    if (!id || !title) return [];
    const open: OpenTarget = { app: BOARD_APP, view: "main", params: { task: id } }, key = `task ${id}`;
    if (last && t.columnId === last.id && changed > made + 60_000) return [{ key, at: changed, app: BOARD_APP, title, open, what: `In ${text(last.name, 40) || "Done"} on Board` }];
    return made ? [{ key, at: made, app: BOARD_APP, title, open, what: "Added to Board", many: (n) => `Added ${n} tasks to Board` }] : [];
  });
}
/** Notes' own "Recent notes" widget: a note's title and when it was last written in. */
export const noteThings = (data: unknown): Thing[] => list(data, "items").flatMap((i) => {
  const id = text(i.id, 200), title = text(i.title), at = time(i.time);
  return id && title && at ? [{ key: `note ${id}`, at, app: NOTES_APP, title, what: "Written in Notes", open: { app: NOTES_APP, view: "main", params: { noteId: id } } }] : [];
});
/** `focus.digest.list.v1`: finished blocks. */
export const focusThings = (out: unknown): Thing[] => list(out, "digests").flatMap((d) => {
  const at = typeof d.completedAt === "string" ? Date.parse(d.completedAt) : Number.NaN, min = typeof d.focusedMin === "number" ? d.focusedMin : 0;
  return Number.isFinite(at) && min >= 1 ? [{ key: `focus ${at}`, at, app: "dev.mini.focus", title: text(d.title) || "Focus block", what: `${lengthWords(min)} of focus`, open: { app: "dev.mini.focus", view: "main" } }] : [];
});
/** Reader's own "Continue reading" widget. */
export const pdfThings = (data: unknown): Thing[] => list(data, "items").flatMap((i) => {
  const at = time(i.time), title = text(i.title), page = /^Page (\d+ of \d+)/.exec(text(i.subtitle))?.[1], open = isObj(i.open) && typeof i.open.app === "string" ? (i.open as unknown as OpenTarget) : null;
  return at && title && open ? [{ key: `pdf ${title}`, at, app: "dev.mini.reader", title, what: page ? `Read in Reader, page ${page}` : "Read in Reader", open }] : [];
});
/** `agent.runs.list.v1`: what the person asked the Agent. A bot's own runs, and the parts a run hands out, are not something they did. */
export function askThings(out: unknown): Thing[] {
  const seen = new Set<string>();
  return list(out, "runs").filter((r) => (r.origin === undefined || r.origin === "ui") && !r.parentRunId && !r.dryRun && !r.triggerSource).sort((a, b) => time(b.startedAt) - time(a.startedAt)).flatMap((r) => {
    const chat = text(r.conversationId, 200), at = time(r.endedAt) || time(r.startedAt);
    if (!chat || !at || seen.has(chat)) return [];
    seen.add(chat);
    const s = r.status, what = s === "running" ? "The Agent is working on it" : s === "waiting" ? "The Agent waits for you" : s === "error" || s === "interrupted" ? "The Agent stopped before it was done" : "Answered by the Agent";
    return [{ key: `chat ${chat}`, at, app: "dev.mini.agent", title: text(r.title) || "A question", what, open: { app: "dev.mini.agent", view: "main", params: { conversationId: chat } } }];
  });
}

// ---------------------------------------------------------------- the log
/** What was sent, before its name is known. */
const SENT: Readonly<Record<string, string>> = {
  "share.text": "Some text", "share.url": "A page", "share.file": "A file", "create.note": "A note", "create.task": "A task", "create.event": "An event", "ask.agent": "A question",
  "focus.start": "A focus block", "recipe.run": "A recipe", "task.link": "A link",
};
/** Hand-offs that only show something in another app: opening a file is not worth a row. */
const OPENS = /^(?:open|show|find)\./;
const sentTo = (r: ActivityRow): { from: string; to: string } => {
  const m = /^(.+?) sent \S+ to (.+?)(?: \([^()]*\))?$/.exec(r.summary);
  return { from: m?.[1] ?? (r.byApp ? appNameFromId(r.byApp) : "another app"), to: m?.[2] ?? (r.appId ? appNameFromId(r.appId) : "another app") };
};
const HOST = new Set(["heartbeat", "worker.log", "retention.sweep", "request.created", "capability.call"]);
/** What an app sets up underneath while the person does something in it: the timer of a focus block, a stored value. */
const UNDERNEATH = /^(?:schedule|storage)\./;

/**
 * Whether a row of the log is something the person did or had done for them: what they sent, what they changed, what an agent changed.
 * Not a read, not what an app does by itself, and not what Mini does to keep itself in order.
 */
export function isDone(r: ActivityRow): boolean {
  if (r.actorKind === "system" || HOST.has(r.kind) || UNDERNEATH.test(r.kind)) return false;
  if (r.kind === "intent.delivered") return !OPENS.test(r.intent ?? "") && r.result !== "pending";
  if (r.actorKind === "app") return false;
  if (r.kind !== "action.invoke") return true;
  if (r.side === "none") return false;
  // What the person runs from Mini's own windows is mostly a command (a new tab, a new note); what came of it is in the app's list.
  return r.actorKind !== "user" || r.side === "external" || r.side === "destructive";
}

const back = (app: string | undefined, b: Back | undefined): OpenTarget | undefined => (app && b ? { app, view: b.view, params: b.params } : undefined);
const activity = (id: string): OpenTarget => ({ app: "core", view: "activity", params: { id } });

/** `together`: rows with the same one that follow each other closely are drawn as one, with these words and this to open. */
type Row = Did & { names: string[]; together?: { key: string; what: (n: number) => string } & Pick<Did, "app" | "icon" | "open"> };
const main = (app: string): Pick<Did, "app" | "open"> => ({ app, open: { app, view: "main" } });

function logRow(r: ActivityRow, names: ReadonlyMap<string, string>): Row | null {
  const base = { id: r.id, at: r.at, names: [] as string[] }, failed = r.result === "error" || r.result === "denied";
  if (r.kind === "intent.delivered") {
    const { from, to } = sentTo(r), made = r.appId && r.made ? aboutRef(r.appId, r.made) : null, was = r.byApp && r.back ? aboutRef(r.byApp, r.back) : null;
    const name = (made && names.get(refKey(made))) || (was && names.get(refKey(was))), title = name || SENT[r.intent ?? ""] || "Something";
    const added = r.intent === "create.task", open = back(r.appId, r.made) ?? back(r.byApp, r.back) ?? (r.appId ? { app: r.appId, view: "main" } : activity(r.id));
    if (failed) return { ...base, title, what: `Not sent to ${to}`, app: open.app, open, bad: true };
    const words = (n: string) => `${n} to ${to} from ${from}`;
    return { ...base, title, what: words(added ? "Added" : "Sent"), app: open.app, open, names: name ? [name] : [], ...(added && r.appId ? { together: { key: `add ${r.appId} ${r.byApp}`, what: (n) => words(`Added ${n} tasks`), ...main(r.appId) } } : {}) };
  }
  const got = /^Installed (.+?)(?: v?\d[\w.+-]*)?(?: \([^()]*\))?$/.exec(r.summary);
  if (r.kind === "app.installed" && got && !failed) {
    const name = got[1] ?? "An app";
    return { ...base, title: name, what: "Installed", ...(r.appId ? main(r.appId) : { icon: "grid", open: activity(r.id) }), names: [name], together: { key: "install", what: (n) => `Installed ${n} apps`, icon: "grid", open: { app: "core", view: "library" } } };
  }
  const agent = r.actorKind === "agent" || r.actorKind === "external", who = agent ? "The Agent" : "You";
  const where = r.appId ? ` in ${appNameFromId(r.appId)}` : "", title = activityTitle(r);
  return { ...base, title, what: failed ? `${who}${where}, ${r.result === "denied" ? "not allowed" : "didn't work"}` : `${who}${where}`, icon: agent ? "agent" : "user", open: activity(r.id), ...(failed ? { bad: true } : {}), ...(agent && !failed ? { together: { key: `${r.actorKind} ${r.action}`, what: (n) => `${who}${where}, ${n} times`, icon: "agent", open: { app: "core", view: "activity" } } } : {}) };
}

/** Which things the log speaks of by id, so that they can be asked for by name: newest first, each once. */
export function namesWanted(log: readonly ActivityRow[], known: ReadonlySet<string>, max: number): LiveRef[] {
  const out = new Map<string, LiveRef>();
  for (const r of log) {
    if (out.size >= max) break;
    if (r.kind !== "intent.delivered" || !isDone(r)) continue;
    const made = r.appId && r.made ? aboutRef(r.appId, r.made) : null, was = r.byApp && r.back ? aboutRef(r.byApp, r.back) : null;
    if ([made, was].some((x) => x && known.has(refKey(x)))) continue;
    const ref = was ?? made;
    if (ref) out.set(refKey(ref), ref);
  }
  return [...out.values()];
}

const joined = (names: readonly string[]): string => (names.length < 3 ? names.join(" and ") : `${names[0]}, ${names[1]} and ${names.length - 2} more`);

/** The rows, newest first. `names`: titles of the things the log only knows by id, by `refKey`. */
export function recentRows(log: readonly ActivityRow[], things: readonly Thing[], names: ReadonlyMap<string, string>, now: number): Did[] {
  const all = new Map(names);
  for (const t of things) if (!all.has(t.key)) all.set(t.key, t.title);
  const note = new Map<string, string>(), rows: Row[] = [];
  for (const r of log) {
    if (!isDone(r)) continue;
    // What it made or changed is in its app's own list: the row there has the name, and only gains where it came from.
    const made = r.appId && r.made ? refKey(aboutRef(r.appId, r.made) ?? { k: "note", id: "" }) : "";
    const thing = r.result !== "ok" ? undefined : things.find((t) => t.key === made) ?? (r.kind === "action.invoke" || r.made ? things.find((t) => t.app === r.appId && Math.abs(t.at - r.at) < SAME) : undefined);
    if (thing) {
      note.set(thing.key, r.kind === "intent.delivered" ? ` from ${sentTo(r).from}` : r.actorKind === "user" ? "" : " by the Agent");
      continue;
    }
    const row = logRow(r, all);
    if (row) rows.push(row);
  }
  for (const t of things) {
    if (t.at > now + 60_000) continue;
    const by = note.get(t.key) ?? "", many = t.many;
    rows.push({ id: t.key, at: t.at, title: t.title, app: t.app, open: t.open, names: [t.title], what: /^(?:Added|Written)/.test(t.what) ? `${t.what}${by}` : t.what, ...(many ? { together: { key: `${t.app}${by}`, what: (n: number) => `${many(n)}${by}`, ...main(t.app) } } : {}) });
  }
  rows.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
  const out: { row: Row; names: string[]; n: number; last: number }[] = [];
  for (const row of rows) {
    const key = row.together?.key, same = key ? out.find((o) => o.row.together?.key === key && o.last - row.at < TOGETHER) : undefined;
    if (same) { same.n++; same.last = row.at; same.names.push(...row.names); } else out.push({ row, names: [...row.names], n: 1, last: row.at });
  }
  return out.slice(0, ROWS_MAX).map(({ row: { names: _own, together, ...did }, names: of, n }) => {
    if (n < 2 || !together) return did;
    const { key: _key, what, ...shown } = together;
    return { id: did.id, at: did.at, title: of.length === n ? joined(of) : did.title, what: what(n), ...shown };
  });
}
