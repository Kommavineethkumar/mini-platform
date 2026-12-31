// "New…": typing "new" lists what can be made here, in one place and in plain words, and "new note Groceries" makes it at once.
// Each row is what an installed app or Mini itself already offers. Pure: what was typed and what is here, in; rows, out.
// makeRun.ts makes the thing in the window that has the workspace; Palette.tsx shows the forms.
import * as MINI from "@mini/types/appIds";
import { headOf } from "../../state/headOf";
import type { ActionInfo } from "@mini/types";
import type { QuickAdd } from "../../state/quickAdd";
import { titleMatch, type PaletteItem } from "../../state/rank";
import { selectionUrl } from "./barRows";
import type { PaletteGroup } from "./bar";
import { placeFirst } from "./openNow";
import { PINNED_GROUP_KEY } from "./pins";
import { quickOf, quickRow, type QuickRow } from "./quickAdd";

export const MAKE_GROUP_KEY = "launcher:make";
/** Rows before "More to make". */
export const MAKE_SHOWN = 7;
const PREFIX = "make:";
export const MAKE_MORE_ID = "make-more";

export const NOTES = MINI.notes, AGENT = MINI.agent, TERMINAL = MINI.terminal, BROWSER = MINI.browser, FILES = MINI.files, CANVAS = MINI.canvas, BOARD = MINI.teamboard, SCHEDULE = MINI.schedule, CREATIVE = MINI.creative;
export const NOTE_CREATE = "notes.create.v1", FILE_CREATE = "files.create.v1", FOLDER_CREATE = "files.folder.create.v1";

/** The kinds of session Creative has (apps/creative/src/model.ts `KINDS`), and the longest title it takes. */
export const SESSION_KINDS = ["meeting", "brainstorm", "build", "review"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];
export const SESSION_TITLE_MAX = 120;

/** What is made, small enough for the floating launcher to send to the main window. */
export interface MakePick { make: "note" | "chat" | "terminal" | "tab" | "private" | "file" | "folder" | "workspace" | "snippet" | "in-app" | "session" | "choose-folder" | "record"; name?: string; appId?: string; /** The kind of a session. (`kind` is the payload's own word.) */ session?: SessionKind; /** `choose-folder`: what is made once there is a folder for it. */ next?: "file" | "folder"; /** The list of the app that a `record` goes in. */ table?: string }
export interface MakeRow extends MakePick {
  /** Return opens a short form first: what is still missing is its name. */
  ask?: boolean;
}
export const makeOf = (it: PaletteItem | undefined): MakeRow | null => (it?.id.startsWith(PREFIX) ? (it.data as { make: MakeRow }).make : null);
export const makeVerb = (r: MakeRow): string => (r.make === "choose-folder" ? "set up a folder" : r.ask ? "name it" : r.make === "session" ? "open it" : r.make === "record" ? "fill it in" : "make it");

export interface MakeHere {
  actions: readonly ActionInfo[];
  /** The app's name, or null when it is not here (or needs a computer and this is a phone). */
  app: (appId: string) => string | null;
  /** What the other apps say they can make: "New recipe". */
  others: readonly { appId: string; app: string; label: string }[];
  /** A row the launcher lists already for the same thing: it is used as it is. */
  row: (id: string) => PaletteItem | undefined;
  /** The workspace in front has a folder, where files go. */
  folder: boolean;
  /** An empty note can be begun here unless this is false: Notes shows a place the person may only look at. A named one is saved as their own. */
  newNote?: boolean;
  /** This window can make a workspace. */
  workspace: boolean;
  /** The lists of apps made in Builder that the person may add to here (state/addPlacesModel.ts). `where`: the app, and who sees it. */
  places?: readonly { appId: string; app: string; table: string; one: string; where: string }[];
  /** How often each action was used lately, by row id. */
  usage: ReadonlyMap<string, number>;
  now: number;
}

interface Maker {
  /** What it is called after "new", the longest first where one begins another. */
  words: readonly string[];
  item: (name: string, here: MakeHere) => PaletteItem | null;
  /** It takes what follows as a name (or an address). Without it, words that follow are not for it. */
  named?: boolean;
  /** Offered only once its word is begun, not for "new" alone. */
  quiet?: boolean;
  /** A list of an app somebody made: two of them may keep a thing of one name, and then both are offered. */
  made?: true;
  /** Rows elsewhere in the list that do the same. */
  twins: readonly string[];
}

const clip = (s: string, max = 48): string => (s.length > max ? `${headOf(s, max - 1).trimEnd()}…` : s);
const make = (id: string, title: string, sub: string, icon: string, data: MakeRow): PaletteItem => ({ id: `${PREFIX}${id}`, kind: "view", title, sub, icon, data: { make: data } });
const inApp = (name: string): string => `In ${name}`;
const has = (here: MakeHere, id: string): boolean => here.actions.some((a) => a.id === id);

/** A form for something with parts (a day, a time), begun with the name that was typed. */
function withForm(q: QuickAdd, title: string, id: string, here: MakeHere): PaletteItem | null {
  const it = quickRow(q, (a) => here.actions.find((x) => x.id === a), here.now);
  const row = quickOf(it ?? undefined);
  if (!it || !row) return null;
  const app = row.action.appName;
  return { ...it, id: `quick:new-${id}`, title: q.title ? `${title}: ${clip(q.title)}` : title, sub: q.kind === "reminder" ? it.sub : app ? inApp(app) : undefined, data: { ...row, ask: true, parts: row.parts.filter((p) => q.title && p.label === "What"), lines: [] } satisfies QuickRow };
}

/** The path of a new file or folder in the workspace, from what was typed, or one sentence for why it cannot be one. */
export function newPath(typed: string): { path: string } | { problem: string } {
  const t = typed.trim().replace(/^(["'])(.*)\1$/, "$2").replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").trim();
  if (!t) return { problem: "Give it a name." };
  if (/^(?:\/|~|[a-z]:)/i.test(t) || t.split("/").includes("..")) return { problem: "Use a name inside this workspace, such as notes/todo.md." };
  const parts = t.replace(/\/+$/, "").split("/").map((p) => p.trim());
  if (parts.some((p) => !p || p === ".") || /\p{Cc}/u.test(t) || t.length > 240) return { problem: "That name cannot be used. Try a shorter, simpler one." };
  return { path: parts.join("/") };
}
const inFiles = (kind: "file" | "folder", action: string, label: string, icon: string) => (name: string, here: MakeHere): PaletteItem | null => {
  const files = here.app(FILES);
  if (!files || !has(here, action)) return null;
  const at = name ? newPath(name) : null;
  if (!here.folder) return make(kind, at && "path" in at ? `${label}: ${clip(at.path)}` : label, "Asks for a folder to keep it in first", icon, { make: "choose-folder", next: kind, ...(at && "path" in at ? { name: at.path } : {}) });
  if (at && "path" in at && !(kind === "file" && /\/\s*$/.test(name))) return make(kind, `${label}: ${clip(at.path)}`, "In this workspace", icon, { make: kind, name: at.path });
  return make(kind, label, "In this workspace", icon, { make: kind, name, ask: true });
};

/** A session in Creative, which opens its form with the name and the kind in it: the person starts it there. */
const session = (id: string, words: readonly string[], title: string, kind?: SessionKind, before = ""): Maker => ({
  words, named: true, quiet: !!kind, twins: [],
  item: (typed, h) => {
    const app = h.app(CREATIVE), name = `${before} ${typed}`.trim().slice(0, SESSION_TITLE_MAX).trimEnd();
    if (!app) return null;
    return make(id, name ? `${title}: ${clip(name)}` : title, inApp(app), "users", name || kind ? { make: "session", ...(name ? { name } : {}), ...(kind ? { session: kind } : {}) } : { make: "in-app", appId: CREATIVE });
  },
});

/** In the order people reach for them, before Mini has counted anything. */
const MAKERS: readonly Maker[] = [
  { words: ["note"], named: true, twins: ["action:notes.new.v1", "action:notes.create.v1"],
    item: (name, h) => { const app = h.app(NOTES); return app && (name ? has(h, NOTE_CREATE) : h.newNote !== false) ? make("note", name ? `New note: ${clip(name)}` : "New note", inApp(app), "note", { make: "note", ...(name ? { name } : {}) }) : null; } },
  { words: ["board task", "task", "to-do", "todo"], named: true, twins: ["action:teamboard.task.create.v1", `launch:${MINI.teamboard}/add`],
    // A task that is named has all it needs: it is the sentence row's own, without the form.
    item: (name, h) => {
      const it = h.app(BOARD) ? withForm({ kind: "task", title: name, due: null, notes: [] }, "New board task", "task", h) : null;
      return it && name ? { ...it, data: { ...(it.data as QuickRow), ask: false } } : it;
    } },
  { words: ["event", "calendar event", "meeting"], named: true, twins: ["action:schedule.event.create.v1", `launch:${MINI.schedule}/add`],
    item: (name, h) => { const start = new Date(h.now).setMinutes(60, 0, 0); return h.app(SCHEDULE) ? withForm({ kind: "event", title: name, start, end: start + 3_600_000, needsTime: true, said: true, place: "", link: "", notes: [] }, "New event", "event", h) : null; } },
  { words: ["chat", "agent chat"], named: true, twins: ["action:agent.chat.new.v1"],
    item: (name, h) => { const app = h.app(AGENT); return app ? make("chat", name ? `New chat: ${clip(name)}` : "New chat", name ? `Asks the ${app}` : `With the ${app}`, "agent", { make: "chat", ...(name ? { name } : {}) }) : null; } },
  { words: ["terminal", "terminal session"], twins: ["action:terminal.start.v1", `launch:${MINI.terminal}/new`],
    item: (_n, h) => { const app = h.app(TERMINAL); return app ? make("terminal", "New terminal", "In this workspace's folder", "term", { make: "terminal" }) : null; } },
  { words: ["browser tab", "tab"], named: true, twins: ["action:browser.tab.new.v1"],
    item: (name, h) => {
      const app = h.app(BROWSER), url = name ? selectionUrl(name) ?? selectionUrl(/^[^\s/]+\.[a-z]{2,}(?:[/?#]\S*)?$/i.test(name) ? `https://${name}` : "") : null;
      return app && (!name || url) ? make("tab", url ? `New browser tab: ${clip(name)}` : "New browser tab", inApp(`the ${app}`), "globe", { make: "tab", ...(url ? { name: url } : {}) }) : null;
    } },
  { words: ["private tab", "private browser tab"], twins: [],
    item: (_n, h) => { const app = h.app(BROWSER); return app ? make("private", "New private tab", "Not kept in your history", "eyeoff", { make: "private" }) : null; } },
  { words: ["file"], named: true, twins: ["action:files.create.v1"], item: inFiles("file", FILE_CREATE, "New file", "file") },
  { words: ["folder"], named: true, twins: ["action:files.folder.create.v1"], item: inFiles("folder", FOLDER_CREATE, "New folder", "folder") },
  { words: ["reminder"], named: true, twins: [],
    item: (name, h) => withForm({ kind: "reminder", title: name, at: h.now + 3_600_000, needsTime: true, repeat: null, notes: [] }, "New reminder", "reminder", h) },
  { words: ["canvas board", "canvas", "board"], twins: [],
    item: (_n, h) => { const app = h.app(CANVAS); return app ? make("canvas", "New canvas board", inApp(app), "edit", { make: "in-app", appId: CANVAS }) : null; } },
  session("session", ["session"], "New session"),
  session("brainstorm", ["brainstorm", "brainstorm session", "workshop"], "New brainstorm", "brainstorm"),
  session("review", ["review", "review session"], "New review", "review"),
  // A retro is a review, and says so in its name.
  session("retro", ["retro", "retrospective"], "New review", "review", "Retro"),
  session("build", ["build session"], "New build session", "build"),
  { words: ["workspace"], named: true, twins: [],
    item: (name, h) => (h.workspace ? make("workspace", name ? `New workspace: ${clip(name)}` : "New workspace", "Only you use it", "layers", { make: "workspace", ...(name ? { name } : {}) }) : null) },
  { words: ["snippet"], named: true, twins: [], item: (name) => make("snippet", name ? `New snippet: ${clip(name)}` : "New snippet", "Text to use again", "doc", { make: "snippet", ...(name ? { name } : {}) }) },
  { words: ["project"], twins: [], item: (_n, h) => h.row("command:projects.new") ?? null },
  { words: ["command"], twins: [], item: (_n, h) => h.row("command:launcher.newCommand") ?? null },
];
/** Covered above under their own names. */
const OWN: ReadonlySet<string> = new Set([NOTES, AGENT, TERMINAL, BROWSER, FILES, CANVAS, BOARD, SCHEDULE, CREATIVE]);
const othersOf = (here: MakeHere): Maker[] => here.others.filter((o) => !OWN.has(o.appId) && /^new\s/i.test(o.label)).map((o) => ({
  words: [o.label.replace(/^new\s+/i, "").toLowerCase()], twins: [],
  item: () => make(`app:${o.appId}`, o.label, inApp(o.app), "plus", { make: "in-app", appId: o.appId }),
}));

/** "New loan Projector", "add loan Projector": something for the list of an app made in Builder. It opens a form that says where it goes. */
const placesOf = (here: MakeHere): Maker[] => (here.places ?? []).map((p) => ({
  words: [p.one.toLowerCase(), `${p.app} ${p.one}`.toLowerCase()], made: true, named: true, quiet: true, twins: [`launch:${p.appId}/add-${p.table}`],
  item: (name) => make(`record:${p.appId}/${p.table}`, name ? `Add ${p.one}: ${clip(name)}` : `Add ${p.one}`, p.where, "plus", { make: "record", appId: p.appId, table: p.table, ...(name ? { name } : {}) }),
}));

/** What follows "new" ("new note Groceries", "new file todo.md"); null when it is not how the line begins. "Create a note" is an
 *  action's own name, which its own row answers. */
export function readNew(typed: string): string | null {
  // "Note: buy milk" is how a person labels a line; a file or a folder with a colon after it is as often a search.
  const labelled = /^\s*(note|chat|snippet)\s*:\s*(\S[\s\S]*?)\s*$/i.exec(typed);
  if (labelled) return `${labelled[1]} ${labelled[2]}`;
  const m = /^\s*new(?:\s+(\S[\s\S]*?))?\s*$/i.exec(typed);
  return m ? (m[1] ?? "") : null;
}
/** The same after "add" ("add a loan Projector"), which only the lists of made apps answer: elsewhere "add" has rows of its own. */
export function readAdd(typed: string): string | null {
  const m = /^\s*add\s+(?:an?\s+)?(\S[\s\S]*?)\s*$/i.exec(typed);
  return m ? (m[1] ?? "") : null;
}
/** Whether the places somebody can add to are asked for at all. */
export const wantsPlaces = (typed: string): boolean => !!readNew(typed) || readAdd(typed) !== null;
/** The words the maker goes by that `rest` begins with, and the name after them. */
function nameAfter(m: Maker, rest: string): { words: string; name: string } | null {
  const low = rest.toLowerCase();
  const words = m.words.filter((w) => low === w || low.startsWith(`${w} `) || low.startsWith(`${w}:`)).sort((a, b) => b.length - a.length)[0];
  return words === undefined ? null : { words, name: rest.slice(words.length).replace(/^\s*:/, "").replace(/^\s+(?:called|named)\s+/i, " ").trim() };
}

export interface Made { items: PaletteItem[]; /** A name was typed for it. */ named: boolean; /** Rows elsewhere that would do the same. */ twins: ReadonlySet<string> }
const NOTHING: Made = { items: [], named: false, twins: new Set() };

/** The rows for what was typed. `quick`: the kinds the sentence rows ("Add") already offer for it, which are not said twice. */
export function makeItems(typed: string, here: MakeHere, quick: readonly string[], all: boolean): Made {
  const fresh = readNew(typed), rest = fresh ?? readAdd(typed);
  if (rest === null) return NOTHING;
  // "Add to an app": the command says exactly that, and stands below rows that take any words otherwise.
  const any = fresh === null && /^to\s+(?:an?\s+)?app$/i.test(rest) ? here.row("command:made.add") : undefined;
  if (any) return { items: [any], named: false, twins: new Set([any.id]) };
  const makers = fresh === null ? placesOf(here) : [...MAKERS, ...othersOf(here), ...placesOf(here)];
  const of = (m: Maker, name: string) => { const item = m.item(name, here); return item ? [{ m, item }] : []; };
  let found: { m: Maker; item: PaletteItem }[], named = false;
  const spelled = makers.flatMap((m) => { const n = nameAfter(m, rest); return n ? [{ m, ...n }] : []; }).sort((a, b) => b.words.length - a.words.length), best = spelled[0];
  if (best?.name) {
    found = spelled.filter((x) => x.m.named && (x === best || (x.m.made && x.words.length === best.words.length))).flatMap((x) => of(x.m, x.name));
    if (!found.length) return NOTHING;
    named = true;
  } else {
    const n = (m: Maker) => (rest ? Math.max(...m.words.map((w) => titleMatch(rest, w))) : 1);
    const count = (m: Maker) => Math.max(0, ...m.twins.map((t) => here.usage.get(t) ?? 0));
    found = makers.map((m, i) => ({ m, i, n: n(m), used: count(m) })).filter((x) => (rest ? x.n >= 2 : !x.m.quiet))
      .sort((a, b) => b.n - a.n || b.used - a.used || a.i - b.i).flatMap((x) => of(x.m, ""));
  }
  const items = found.map((x) => x.item).filter((i) => !quick.includes(quickOf(i)?.quick.kind ?? ""));
  const twins = new Set([...found.flatMap((x) => x.m.twins), ...items.map((i) => i.id), ...(named && fresh !== null ? ["verb:note", "verb:task", `typed:launch:${MINI.notes}/jot`, `typed:launch:${MINI.teamboard}/add`] : [])]);
  if (all || items.length <= MAKE_SHOWN + 1) return { items, named, twins };
  const left = items.slice(MAKE_SHOWN).map((i) => i.title.replace(/^New\s+/, "").replace(/…$/, "").toLowerCase());
  const said = `${left.slice(0, 3).join(", ")}${left.length > 3 ? ` and ${left.length - 3} more` : ""}`;
  return { items: [...items.slice(0, MAKE_SHOWN), { id: MAKE_MORE_ID, kind: "view", title: "More to make", sub: said.slice(0, 1).toUpperCase() + said.slice(1), icon: "more", data: {} }], named, twins };
}

/** The rows in their group, first of all when only "new" and a kind was typed, and what would do the same out of the rest. */
export function placeMake(groups: readonly PaletteGroup[], made: Made, typed: string): PaletteGroup[] {
  if (!made.items.length) return [...groups];
  const rest = groups.map((g) => (g.key === PINNED_GROUP_KEY ? g : { ...g, items: g.items.filter((i) => !made.twins.has(i.id)) })).filter((g) => g.items.length);
  return placeFirst(rest, { kind: "view", key: MAKE_GROUP_KEY, title: "New", items: made.items }, typed, !made.named);
}
