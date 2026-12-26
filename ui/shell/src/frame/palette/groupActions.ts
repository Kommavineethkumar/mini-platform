// What can be done with several found things at once in the launcher: only what fits every one of them. Pure. One thing's own
// actions stay in hitActions.ts and are read from there, so a group does to each what its row would; this file says which of
// them a group has, what they are called, and what is said when some worked and some did not. groupMenu.ts puts them in the
// Actions menu and groupRun.ts runs them.
import type { ActionInfo } from "@mini/types";
import { EDITOR_APP, type CrossHit } from "../../state/crossSearch";
import { moreNoun } from "../../state/crossSources";
import { SEND_TO_KEY, sendSource } from "./sendContent";
import { dayAt, hitVerbs, markdownLink, named, type HitContext, type HitDo, type HitVerb } from "./hitActions";

export const NOTE_CREATE = "notes.create.v1", TASK_CREATE = "teamboard.task.create.v1", PAGE_OPEN = "browser.open.v1", FILE_OPEN = "editor.open.v1";
/** Opened without a question; more asks first, with the number. */
export const OPEN_FREELY = 8;
/** Names listed under a question before "and N more". */
const NAMES_MAX = 5;
/** The board takes a title of this length. */
const TASK_TITLE_MAX = 200;

export interface GroupContext extends HitContext {
  actions: readonly (Pick<ActionInfo, "id"> & Partial<Pick<ActionInfo, "appId" | "sideEffect">>)[];
  /** How many views fit side by side. */
  panes: number;
  /** There is an agent to ask. */
  agent: boolean;
}

export type GroupDo =
  | { do: "copy"; text: string; said: string }
  /** Each thing's own action of this name (hitActions.ts). */
  | { do: "each"; verb: EachVerb }
  | { do: "open" | "close" | "send" | "note" | "tasks" | "ask" };

export interface GroupVerb {
  id: string; title: string; icon: string; key?: string; danger?: boolean; does: GroupDo;
  /** The action it runs: one that sends data out or deletes asks first. */
  action?: string;
  /** What the question asks, with the number of things. */
  question?: string;
  /** Asks first whatever the action is. */
  asks?: true;
  /** One line of text first. */
  form?: { label: string; value: string; submit: string };
}

// ---------------------------------------------------------------- words

const WEB: ReadonlySet<string> = new Set(["tab", "bookmark", "teampage", "history"]);
const NOUN: Partial<Record<CrossHit["kind"], string>> = { tab: "tab", bookmark: "page", teampage: "page", history: "page", recent: "file", file: "file", folder: "folder", chat: "chat", note: "note", task: "task", recipe: "recipe", bot: "bot" };
export const nounOf = (h: CrossHit): string => NOUN[h.kind] ?? moreNoun(h.kind) ?? "thing";
/** "3 tasks", "1 page", "4 things" for a mix. */
export function counted(hits: readonly CrossHit[], n = hits.length): string {
  const kinds = new Set(hits.map(nounOf));
  const noun = kinds.size === 1 ? [...kinds][0] : hits.every((h) => WEB.has(h.kind)) ? "page" : "thing";
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/** The first few by name, one on a line, for the question. */
export function namesOf(hits: readonly CrossHit[]): string {
  const shown = hits.length <= NAMES_MAX + 1 ? hits : hits.slice(0, NAMES_MAX);
  return [...shown.map((h) => named(h.title)), ...(shown.length < hits.length ? [`and ${hits.length - shown.length} more`] : [])].join("\n");
}

const oneLine = (s: string): string => s.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
const isWeb = (url: string | undefined): url is string => !!url && /^https?:\/\//i.test(url);
/** Files are known by where they are. */
const pathOf = (h: CrossHit): string => (h.kind === "file" || h.kind === "recent" || h.kind === "folder" || h.kind === "document" ? h.ref ?? "" : "");
const once = (hits: readonly CrossHit[]): CrossHit[] => {
  const seen = new Set<string>();
  return hits.filter((h) => { const k = h.url ?? h.id; if (seen.has(k)) return false; seen.add(k); return true; });
};

/** One thing on a Markdown list: a page as its link, a file with where it is, anything else by its name. `linked`: the list goes in
 *  a note, where another note is linked by its name. */
function listed(h: CrossHit, linked: boolean): string {
  if (isWeb(h.url)) return `- ${markdownLink(h.title, h.url)}`;
  const title = oneLine(h.title) || "Untitled", path = pathOf(h);
  // A name the row had to shorten finds no note.
  if (linked && h.kind === "note" && !/[[\]|]|…$/.test(title)) return `- [[${title}]]`;
  return `- ${title.replace(/([\\[\]])/g, "\\$1")}${path ? ` (\`${path.replace(/`/g, "")}\`)` : ""}`;
}
/** Each on a line of its own, with the address of a page or the place of a file. */
export const asLines = (hits: readonly CrossHit[]): string => once(hits).map((h) => {
  const title = oneLine(h.title) || "Untitled", at = isWeb(h.url) ? h.url : pathOf(h);
  return at && at !== title ? `${title}: ${at}` : title;
}).join("\n");
/** The things as a Markdown list, each address once. */
export const asList = (hits: readonly CrossHit[], linked = false): string => once(hits).map((h) => listed(h, linked)).join("\n");
/** A note that holds them: its name on the first line, which Notes takes as the title. */
export const noteText = (name: string, hits: readonly CrossHit[]): string => `${oneLine(name) || "Untitled"}\n\n${asList(hits, true)}`;
export const askText = (question: string, hits: readonly CrossHit[]): string => `${question.trim()}\n\nAbout ${once(hits).length === 1 ? "this" : "these"}:\n${asList(hits)}`;
/** One board task for each thing, named as it is, with where it came from. */
export const taskInputs = (hits: readonly CrossHit[]): { hit: CrossHit; input: Record<string, unknown> }[] => once(hits).map((h) => {
  const from = isWeb(h.url) ? h.url : pathOf(h);
  return { hit: h, input: { title: [...(oneLine(h.title) || "Untitled")].slice(0, TASK_TITLE_MAX).join(""), ...(from ? { notes: from } : {}) } };
});

// ---------------------------------------------------------------- each thing's own action

/** What a group takes from each thing's own actions, and what is said of it. `was`: how one is that needs nothing. */
const EACH = {
  done: { title: "Mark as done", ask: (n: string) => `Mark ${n} as done?`, said: (n: string) => `Marked ${n} as done.`, was: "done", icon: "check", key: "Mod+Shift+D" },
  undone: { title: "Mark as not done", ask: (n: string) => `Mark ${n} as not done?`, said: (n: string) => `Marked ${n} as not done.`, was: "open", icon: "undo", key: "Mod+Shift+D" },
  today: { title: "Due today", ask: (n: string) => `Make ${n} due today?`, said: (n: string) => `Made ${n} due today.`, was: "due today", icon: "cal", key: undefined },
  tomorrow: { title: "Due tomorrow", ask: (n: string) => `Make ${n} due tomorrow?`, said: (n: string) => `Made ${n} due tomorrow.`, was: "due tomorrow", icon: "cal", key: undefined },
  bookmark: { title: "Bookmark them", ask: (n: string) => `Bookmark ${n}?`, said: (n: string) => `Bookmarked ${n}.`, was: "bookmarked", icon: "bookmark", key: "Mod+Shift+B" },
  pin: { title: "Pin them", ask: (n: string) => `Pin ${n}?`, said: (n: string) => `Pinned ${n}.`, was: "pinned", icon: "pin", key: "Mod+Shift+P" },
  unpin: { title: "Unpin them", ask: (n: string) => `Unpin ${n}?`, said: (n: string) => `Unpinned ${n}.`, was: "unpinned", icon: "pin", key: "Mod+Shift+P" },
} as const;
export type EachVerb = keyof typeof EACH;
export const saidOf = (v: EachVerb, n: string): string => EACH[v].said(n);
export const wasOf = (v: EachVerb): string => EACH[v].was;

type RunDo = Extract<HitDo, { do: "run" }>;
/** Is it so already, so that nothing has to be done to it? */
function already(v: EachVerb, h: CrossHit, own: readonly HitVerb[], now: number): boolean {
  const has = (id: string) => own.some((x) => x.id === id);
  switch (v) {
    case "done": return has("undone");
    // A task whose day can be changed at all has the other day on offer.
    case "today": return h.facts?.due === dayAt(now) && has("tomorrow");
    case "tomorrow": return h.facts?.due === dayAt(now, 1) && has("today");
    case "bookmark": return h.kind === "bookmark";
    case "pin": return h.facts?.pinned === true && has("pin");
    default: return false;
  }
}

/** What `v` does to each of them. Null when it does not fit them all, or when there is nothing left for it to do. */
export function eachOf(v: EachVerb, hits: readonly CrossHit[], c: HitContext): { todo: { hit: CrossHit; does: RunDo }[]; already: number } | null {
  const todo: { hit: CrossHit; does: RunDo }[] = [];
  let so = 0;
  for (const hit of hits) {
    const own = hitVerbs(hit, c);
    if (already(v, hit, own, c.now)) { so++; continue; }
    if (v === "unpin" && hit.facts?.pinned !== true) return null;
    const does = own.find((x) => x.id === (v === "unpin" ? "pin" : v))?.does;
    if (does?.do !== "run") return null;
    todo.push({ hit, does });
  }
  return todo.length ? { todo, already: so } : null;
}

// ---------------------------------------------------------------- opening

/** Things of one app that share one view: pages in the Browser, files in the Editor. Anything else takes a view of its own. */
function shareOf(h: CrossHit, c: Pick<GroupContext, "actions" | "installed">): string | null {
  const has = (id: string) => c.actions.some((a) => a.id === id);
  if (WEB.has(h.kind)) return h.kind === "tab" || has(PAGE_OPEN) ? "pages" : null;
  if (h.kind === "recent" || h.kind === "file") return c.installed(EDITOR_APP) && has(FILE_OPEN) ? "files" : null;
  return null;
}
/** What of them can be open at once: as many as there is room for, the first ones first. */
export function planOpen(hits: readonly CrossHit[], c: Pick<GroupContext, "actions" | "installed" | "panes">): { open: { hit: CrossHit; share: string | null }[]; left: CrossHit[] } {
  const views = new Set<string>(), open: { hit: CrossHit; share: string | null }[] = [], left: CrossHit[] = [];
  for (const hit of once(hits)) {
    const share = shareOf(hit, c), key = share ?? hit.id;
    if (!views.has(key) && views.size >= Math.max(1, c.panes)) { left.push(hit); continue; }
    views.add(key);
    open.push({ hit, share });
  }
  return { open, left };
}

// ---------------------------------------------------------------- the table

/** What can be done with all of `hits`, the first being what Return does, and what takes them away last. */
export function groupVerbs(hits: readonly CrossHit[], c: GroupContext): GroupVerb[] {
  if (!hits.length) return [];
  const has = (id: string) => c.actions.some((a: Pick<ActionInfo, "id">) => a.id === id);
  const n = once(hits).length, it = hits.length === 1, all = (kind: string) => hits.every((h) => h.kind === kind);
  const out: GroupVerb[] = [];
  // Tabs are open already.
  const plan = all("tab") ? null : planOpen(hits, c);
  if (plan && (!plan.left.length || plan.open.length > 1)) {
    const k = plan.open.length;
    out.push({
      id: "open", title: plan.left.length ? `Open ${k} of ${n}` : it ? "Open it" : `Open all ${n}`, icon: "popout", does: { do: "open" },
      ...(k > OPEN_FREELY ? { asks: true as const, question: `Open ${counted(hits, k)}?` } : {}),
    });
  }
  const each = (v: EachVerb) => {
    const e = eachOf(v, hits, c), w = EACH[v];
    if (e) out.push({ id: v, title: it ? w.title.replace("them", "it") : w.title, icon: w.icon, ...(w.key ? { key: w.key } : {}), does: { do: "each", verb: v }, action: e.todo[0]?.does.action, question: w.ask(counted(e.todo.map((t) => t.hit))) });
    return !!e;
  };
  if (!each("done")) each("undone");
  each("today");
  each("tomorrow");
  if (!each("pin")) each("unpin");
  const urls = hits.every((h) => !!h.url) ? once(hits).map((h) => h.url ?? "") : null;
  if (urls) out.push({ id: "copy", title: it ? "Copy its address" : "Copy addresses", icon: "copy", key: "Mod+Shift+C", does: { do: "copy", text: urls.join("\n"), said: n === 1 ? "Copied the address." : `Copied ${n} addresses.` } });
  out.push({ id: "list", title: "Copy as a Markdown list", icon: "list", ...(urls ? {} : { key: "Mod+Shift+C" }), does: { do: "copy", text: asList(hits), said: n === 1 ? "Copied it as a list." : `Copied a list of ${n}.` } });
  out.push({ id: "lines", title: "Copy as plain lines", icon: "text", does: { do: "copy", text: asLines(hits), said: n === 1 ? "Copied it as a line." : `Copied ${n} lines.` } });
  each("bookmark");
  // One that is private or holds nothing stays, and the chooser names it (groupSend.ts).
  const readers = c.actions.filter((a): a is Pick<ActionInfo, "id" | "appId" | "sideEffect"> => !!a.appId && !!a.sideEffect);
  if (hits.some((h) => !h.facts?.private && !!sendSource({ id: h.id, kind: h.kind, title: h.title, data: h }, { typed: "", selection: null }, readers))) out.push({ id: "send", title: "Send to…", icon: "send", key: SEND_TO_KEY, does: { do: "send" } });
  // What its app keeps to itself is never handed to another one.
  if (!hits.some((h) => h.facts?.private)) {
    if (has(NOTE_CREATE)) out.push({
      id: "note", title: it ? "Put it in a new note…" : "Put them in one note…", icon: "note", does: { do: "note" }, action: NOTE_CREATE, question: `Put ${counted(hits, n)} in a note?`,
      form: { label: "Name of the note", value: `Collected ${new Date(c.now).toLocaleDateString(undefined, { day: "numeric", month: "long" })}`, submit: "Make the note" },
    });
    if (has(TASK_CREATE) && !hits.some((h) => h.kind === "task")) out.push({ id: "tasks", title: it ? "Add as a board task" : "Add as board tasks", icon: "kanban", does: { do: "tasks" }, action: TASK_CREATE, question: `Add ${n} task${n === 1 ? "" : "s"} to the board?` });
    if (c.agent) out.push({ id: "ask", title: it ? "Ask the agent about it…" : "Ask the agent about these…", icon: "agent", key: "Mod+Enter", does: { do: "ask" }, form: { label: "Your question", value: "", submit: "Ask" } });
  }
  if (all("tab")) out.push({ id: "close", title: it ? "Close it" : `Close ${counted(hits)}`, icon: "x", danger: true, does: { do: "close" } });
  // Return opens them or, where that is not to be had, copies: it never changes anything by itself.
  if (out[0]?.id === "open") return out;
  const copy = out.find((v) => v.does.do === "copy");
  return copy ? [copy, ...out.filter((v) => v !== copy)] : out;
}

// ---------------------------------------------------------------- how it went

export interface Went {
  /** What is said of those that worked, or null when none did. */
  said: string | null;
  /** So already, and the word for it. */
  already?: { n: number; was: string };
  /** Sent, and waiting for the person's approval. */
  waiting?: number;
  out: readonly { hit: CrossHit; why: string }[];
}
const sentence = (s: string): string => { const t = oneLine(s); return !t || /[.?!…]$/.test(t) ? t : `${t}.`; };

/** One notice for the whole group: how many worked, how many did not, and why. */
export function wentWords(w: Went): string {
  const parts: string[] = [];
  if (w.said) parts.push(w.said);
  if (w.waiting) parts.push(`${w.waiting} ${w.waiting === 1 ? "waits" : "wait"} for your approval.`);
  if (!w.said && !w.waiting) parts.push("Nothing was done.");
  if (w.already?.n) parts.push(`${w.already.n} ${w.already.n === 1 ? "was" : "were"} ${w.already.was} already.`);
  const first = w.out[0];
  if (first) {
    const why = sentence(first.why);
    if (w.out.length === 1) parts.push(`${named(first.hit.title)} was left out: ${why}`);
    else if (w.out.every((o) => sentence(o.why) === why)) parts.push(`${w.out.length} were left out: ${why}`);
    else parts.push(`${w.out.length} were left out. ${named(first.hit.title)}: ${why}`);
  }
  return parts.join(" ");
}
