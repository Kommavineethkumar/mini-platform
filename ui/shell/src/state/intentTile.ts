// Intent tiling (labs.intenttile; docs/design/mini-vision/shell.html#intent-tiling): you type what you are about to do
// ("compare these two flights", "write the reply while reading the thread") and Mini arranges the panes for it. Every
// choice carries a because line that names the word that caused it, and the whole arrangement is one undo step.
//
// Pure: no DOM, no signals, no network and no model. A small rule-based reader of the person's words over the views that
// are open and the apps that are installed. The store (state/intentTileStore.ts) gathers those and applies a plan through
// the shell's own one undo step (`replaceLayout`, or entering a room).
//
// How the words are read:
//   - The sentence is cut into clauses at "while", "with", "beside", "and", commas and the like.
//   - In each clause the object comes first: words that match the title of an open view ("flights" finds the two flight
//     tabs), then "these two" / "both" / "this" (the views on screen, the focused one), then a named app ("agent",
//     "terminal"), then the verb's usual app ("write" is Notes, "reading" is the Browser).
//   - Whole-sentence words shape it: "compare" and "even" split evenly, "just" leaves one view on stage, "below" puts
//     its clause in the dock. Otherwise the view you write or code in leads with twice the space and takes the focus.
//   - Nothing is closed: a view that does not fit stays open as a hidden column (as Restore default layout does), so
//     Undo or any split brings it back. At most three columns, fewer when the window is narrow.
import type { ItemSlot, Mode, ShellLayout, ViewItem } from "./layout";
import { DEFAULT_DOCK, MIN_DOCK, columnSlots, columns, dockOf, sidePanelOf } from "./layout";
import { titleFitsRoom, words } from "./mise";

export const NOTES_APP = "dev.mini.notes";
export const BROWSER_APP = "dev.mini.browser";
export const EDITOR_APP = "dev.mini.editor";
export const AGENT_APP = "dev.mini.agent";
export const TERMINAL_APP = "dev.mini.terminal";
export const SCHEDULE_APP = "dev.mini.schedule";
export const READER_APP = "dev.mini.reader";
export const FILES_APP = "dev.mini.files";
export const CANVAS_APP = "dev.mini.canvas";

/** The most a sentence is read for (a pasted paragraph is not a layout). */
export const MAX_TEXT = 160;
/** The id of the field in the Arrange menu (frame/IntentTile.tsx), which the palette focuses. */
export const TILE_FIELD_ID = "intent-tile-field";
/** How long Undo arrangement stays offered in the palette after Arrange. */
export const UNDO_MS = 10 * 60_000;

// ------------------------------------------------------------------ vocabulary

/** What a view is for in this arrangement: it decides the reason and who leads. */
export type Role = "write" | "read" | "code" | "run" | "ask" | "plan" | "named";

const ROLE_WORDS: Record<Exclude<Role, "named">, readonly string[]> = {
  write: ["write", "writing", "draft", "drafting", "reply", "replying", "respond", "responding", "compose", "composing", "type", "typing", "jot", "edit", "editing", "outline"],
  read: ["read", "reading", "research", "researching", "browse", "browsing", "look", "looking", "skim", "skimming", "study", "studying", "watch", "watching", "check", "checking", "reference", "sources", "source"],
  code: ["code", "coding", "debug", "debugging", "fix", "fixing", "refactor", "refactoring", "program", "programming", "review", "reviewing"],
  run: ["run", "running", "test", "tests", "testing", "build", "building", "logs", "log", "deploy", "deploying"],
  ask: ["ask", "asking", "chat", "chatting", "help"],
  plan: ["plan", "planning", "meeting", "meetings", "agenda"],
};
/** The apps a verb usually means, first installed wins. */
const ROLE_APPS: Record<Exclude<Role, "named">, readonly string[]> = {
  write: [NOTES_APP, EDITOR_APP],
  read: [BROWSER_APP, READER_APP],
  code: [EDITOR_APP, TERMINAL_APP],
  run: [TERMINAL_APP],
  ask: [AGENT_APP],
  plan: [SCHEDULE_APP, NOTES_APP],
};
/** What a known app is for when it is named without a verb ("notes and browser"). */
const APP_ROLE: Record<string, Role> = {
  [NOTES_APP]: "write", [EDITOR_APP]: "code", [BROWSER_APP]: "read", [READER_APP]: "read", [TERMINAL_APP]: "run", [AGENT_APP]: "ask", [SCHEDULE_APP]: "plan",
};
/** The reason each role gives, completing "you said “…”; …". */
const ROLE_REASON: Record<Role, string> = {
  write: "you type here, so it gets the most space",
  read: "a source you read while you work stays readable",
  code: "the thing you are changing gets the room",
  run: "output you glance at",
  ask: "it helps without taking the stage",
  plan: "your day, beside the work",
  named: "you named it",
};
/** Words that name a known app outright (an installed app's own name also works). */
const APP_WORDS: Record<string, readonly string[]> = {
  [NOTES_APP]: ["notes", "note", "notebook"],
  [BROWSER_APP]: ["browser", "web", "tab", "tabs", "page", "pages", "site", "website"],
  [EDITOR_APP]: ["editor", "ide"],
  [AGENT_APP]: ["agent", "assistant", "ai"],
  [TERMINAL_APP]: ["terminal", "shell", "console"],
  [SCHEDULE_APP]: ["schedule", "calendar"],
  [READER_APP]: ["reader", "pdf", "article"],
  [FILES_APP]: ["files", "folder", "folders"],
  [CANVAS_APP]: ["canvas", "whiteboard"],
};

const CONNECTORS = new Set(["while", "with", "beside", "besides", "and", "alongside", "plus", "then", "next", "vs", "versus", "against", "or"]);
const DOCK_WORDS = new Set(["below", "under", "underneath", "beneath", "bottom", "dock", "docked"]);
const SINGLE_WORDS = new Set(["just", "only", "alone", "solo"]);
const EVEN_WORDS = new Set(["even", "evenly", "equal", "equally", "half", "halves"]);
const COMPARE_WORDS = new Set(["compare", "comparing", "versus", "vs", "against", "diff"]);
const THIS_WORDS = new Set(["this", "it", "current", "here"]);
const THESE_WORDS = new Set(["these", "those", "both", "them"]);
const COUNT_WORDS: Record<string, number> = { two: 2, "2": 2, both: 2, three: 3, "3": 3 };
const STOP = new Set([
  "the", "a", "an", "my", "our", "your", "to", "of", "in", "on", "at", "for", "me", "i", "m", "s", "ll", "re", "ve", "d", "about", "going", "gonna",
  "want", "wanna", "need", "let", "lets", "do", "doing", "some", "something", "thing", "things", "that", "so", "can", "will", "am", "is", "are",
  "be", "up", "out", "over", "into", "from", "by", "as", "one", "what", "now", "please", "side", "same", "size", "by", "all", "other", "back",
  "more", "less", "space", "room", "rooms", "go", "open", "put", "show", "get", "keep", "make", "set", "desk", "panes", "pane", "layout", "split",
  "left", "right", "big", "small", "there", "who", "how", "when", "nothing", "but", "full", "screen", "everything", "else", "away",
]);

// ------------------------------------------------------------------ input

/** An open view, as the reader sees it. */
export interface TileView {
  id: string;
  appId: string;
  viewId: string;
  slot: ItemSlot;
  /** The pane's title ("Flights to Lisbon"), or "" when it has none of its own. */
  title: string;
  focused: boolean;
  /** A column on screen now (not hidden, not the dock or the sidebar panel). */
  visible: boolean;
  /** A private pane: its title is never quoted back. */
  private?: boolean;
  /** Its app is open but has no pane now (the sidebar's Open apps): placing it brings its waiting page back. */
  away?: boolean;
}
/** An installed app the reader may open. */
export interface TileApp {
  id: string;
  name: string;
  /** The view it opens in a pane, or null when it has none. */
  view: string | null;
}
export interface TileRoom { id: string; name: string }

export interface TileInput {
  text: string;
  views: readonly TileView[];
  apps: readonly TileApp[];
  rooms: readonly TileRoom[];
  maxCols: Mode;
  /** This view may sit in the dock. */
  canDock: (appId: string, viewId: string) => boolean;
}

// ------------------------------------------------------------------ plan

/** A view the plan places: one that is open (`id`), or an app's view it opens. */
export type TileRef = { id: string } | { open: string; view: string };
export interface TilePart {
  ref: TileRef;
  appId: string;
  viewId: string;
  /** How the because line names it: the app, or the app and the pane's title when its title is what you meant. */
  label: string;
  /** The word you typed that put it here. */
  word: string;
  role: Role;
}
export interface PanesPlan {
  kind: "panes";
  text: string;
  /** The columns, left to right. */
  cols: TilePart[];
  /** Relative widths, one per column. */
  weights: number[];
  dock: TilePart | null;
  /** The column that takes the focus (what you type in). */
  lead: number;
  even: boolean;
  /** "just": one view on stage. */
  single: boolean;
  compare: boolean;
  /** The word that asked for an even split ("compare", "even"), or null. */
  evenWord: string | null;
  /** The word that asked for the dock ("below"), or null. */
  dockWord: string | null;
  /** One sentence: why it looks like this. */
  because: string;
  /** One line per decision, each naming the word that caused it. */
  lines: string[];
  /** Words that found nothing (said in a line, never guessed). */
  missed: string[];
  /** Set on an alternative the person picked ("Even split"). */
  alt?: string;
  /** Strong enough to offer in the palette without being asked (two views, or a verb or layout word). */
  strong: boolean;
}
export interface RoomPlan {
  kind: "room";
  text: string;
  roomId: string;
  name: string;
  because: string;
  lines: string[];
  strong: boolean;
}
export type TilePlan = PanesPlan | RoomPlan;
export type TileResult = { ok: true; plan: TilePlan } | { ok: false; reason: string };

/** The answer when nothing in the sentence matched. */
export const NO_MATCH = "Try words like write, read, compare, code, agent, terminal, beside, below, even or just.";

// ------------------------------------------------------------------ reading

/** "flights" and "flight" are one word for matching titles. */
const stem = (w: string) => (w.length > 4 && w.endsWith("es") && !w.endsWith("ses") ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

interface Clause { words: string[] }

/** Cut the sentence into clauses at connectors and punctuation. Exported for tests. */
export function clausesOf(text: string): string[][] {
  const out: string[][] = [];
  for (const chunk of text.toLowerCase().slice(0, MAX_TEXT).split(/[,;&+/]|\bnext to\b|\bside by side\b/)) {
    let cur: string[] = [];
    for (const w of words(chunk)) {
      if (CONNECTORS.has(w)) { if (cur.length) out.push(cur); cur = []; continue; }
      cur.push(w);
    }
    if (cur.length) out.push(cur);
  }
  return out;
}

const roleOfWord = (w: string): Exclude<Role, "named"> | null => {
  for (const [r, ws] of Object.entries(ROLE_WORDS) as [Exclude<Role, "named">, readonly string[]][]) if (ws.includes(w)) return r;
  return null;
};

/** The app a word names: a known synonym, or an installed app's own name. */
function appOfWord(w: string, apps: readonly TileApp[]): TileApp | null {
  for (const a of apps) if ((APP_WORDS[a.id] ?? []).includes(w)) return a;
  for (const a of apps) { const n = words(a.name); if (n.length === 1 && n[0] === w) return a; }
  return null;
}

const isVocab = (w: string, apps: readonly TileApp[]) =>
  STOP.has(w) || DOCK_WORDS.has(w) || SINGLE_WORDS.has(w) || EVEN_WORDS.has(w) || COMPARE_WORDS.has(w) || THIS_WORDS.has(w) || THESE_WORDS.has(w) || w in COUNT_WORDS || !!roleOfWord(w) || !!appOfWord(w, apps);

/** Views in the order "these" and "this" mean them: the focused one, the columns on screen, then the rest. */
function byPresence(views: readonly TileView[]): TileView[] {
  const rank = (v: TileView) => (v.focused ? 0 : v.visible ? 1 : v.slot === "dock" ? 2 : 3);
  return views.map((v, i) => ({ v, i })).sort((a, b) => rank(a.v) - rank(b.v) || a.i - b.i).map((x) => x.v);
}
/** The columns on screen, left to right (what "these two" points at). */
const onScreen = (views: readonly TileView[]) => views.filter((v) => v.visible);
/** What "these two" points at: the columns on screen, then (with one pane, say) the apps that were on screen just before. */
const lately = (views: readonly TileView[]) => [...onScreen(views), ...views.filter((v) => v.away)];

const titleWords = (v: TileView) => new Set(words(v.title).map(stem));
const shortTitle = (t: string) => (t.length > 32 ? `${t.slice(0, 31).trimEnd()}…` : t);

interface Found { part: TilePart; dock: boolean }

/** Read one clause into the views it means. */
function readClause(c: Clause, i: TileInput, used: Set<string>, missed: string[], dockWord: { w: string | null }): Found[] {
  const ws = c.words;
  const dock = ws.some((w) => DOCK_WORDS.has(w));
  if (dock) dockWord.w = ws.find((w) => DOCK_WORDS.has(w)) ?? null;
  const roleWord = ws.find((w) => roleOfWord(w)) ?? null;
  const role = roleWord ? roleOfWord(roleWord)! : null;
  const count = ws.map((w) => COUNT_WORDS[w]).find((n) => n !== undefined) ?? null;
  const appName = (id: string) => i.apps.find((a) => a.id === id)?.name ?? id.split(".").pop() ?? id;
  const viewPart = (v: TileView, word: string, r: Role, byTitle: boolean): TilePart => ({
    ref: v.away ? { open: v.appId, view: v.viewId } : { id: v.id }, appId: v.appId, viewId: v.viewId, word, role: r,
    label: byTitle && v.title && !v.private ? `${appName(v.appId)} “${shortTitle(v.title)}”` : appName(v.appId),
  });
  const free = (v: TileView) => !used.has(v.id);
  const take = (list: TilePart[]): Found[] => { for (const p of list) used.add("id" in p.ref ? p.ref.id : i.views.find((v) => v.away && v.appId === p.appId)?.id ?? ""); return list.map((part) => ({ part, dock })); };

  // 1. Words that match an open view's title (only that app's views when the clause names an app: "notes about pricing").
  const named = ws.map((w) => ({ w, a: appOfWord(w, i.apps) })).find((x) => x.a);
  const nouns = ws.filter((w) => w.length >= 3 && !isVocab(w, i.apps));
  if (nouns.length) {
    const hits: { v: TileView; word: string }[] = [];
    for (const v of byPresence(i.views)) {
      if (!free(v) || v.private || (named && v.appId !== named.a!.id)) continue;
      const tw = titleWords(v);
      const word = nouns.find((n) => tw.has(stem(n)));
      if (word) hits.push({ v, word });
    }
    if (hits.length) {
      const n = count ?? (ws.some((w) => THESE_WORDS.has(w)) ? hits.length : role || dock ? 1 : hits.length);
      const pick = hits.slice(0, Math.max(1, n));
      return take(pick.map(({ v, word }) => viewPart(v, word, role ?? APP_ROLE[v.appId] ?? "named", true)));
    }
  }
  // 2. "these two", "both", "this".
  const these = ws.find((w) => THESE_WORDS.has(w));
  if (these || (count && !nouns.length)) {
    const n = count ?? (ws.some((w) => COMPARE_WORDS.has(w)) ? 2 : null);
    const list = (n ? lately(i.views) : onScreen(i.views)).filter(free).slice(0, n ?? Math.max(2, onScreen(i.views).length));
    if (list.length) return take(list.map((v) => viewPart(v, these ?? String(count), role ?? APP_ROLE[v.appId] ?? "named", false)));
  }
  const thisWord = ws.find((w) => THIS_WORDS.has(w));
  if (thisWord) {
    const f = i.views.find((v) => v.focused && free(v)) ?? onScreen(i.views).find(free);
    if (f) return take([viewPart(f, thisWord, role ?? APP_ROLE[f.appId] ?? "named", false)]);
  }
  // 3. A named app, then 4. the verb's usual app: its open view if there is one, else its own view.
  const viaRole = !named && role ? ROLE_APPS[role].map((id) => i.apps.find((a) => a.id === id)).find((a): a is TileApp => !!a) : undefined;
  const app = named?.a ?? viaRole ?? null;
  if (app) {
    const word = named ? named.w : roleWord!;
    const r: Role = role ?? APP_ROLE[app.id] ?? "named";
    const open = byPresence(i.views).find((v) => v.appId === app.id && free(v) && v.slot !== "sidebar-panel") ?? byPresence(i.views).find((v) => v.appId === app.id && free(v));
    if (open) return take([viewPart(open, word, r, false)]);
    if (i.views.some((v) => v.appId === app.id)) return []; // every open view of it was placed by an earlier clause
    if (!app.view) { missed.push(word); return []; }
    return take([{ ref: { open: app.id, view: app.view }, appId: app.id, viewId: app.view, label: app.name, word, role: r }]);
  }
  for (const n of nouns) missed.push(n);
  if (!nouns.length && roleWord) missed.push(roleWord);
  return [];
}

const pct = (w: number, tot: number) => `${Math.round((w / tot) * 100)}%`;
const join = (xs: readonly string[]) => (xs.length <= 1 ? xs[0] ?? "" : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** The lines and the one-sentence because of a panes plan (also used again for an alternative). */
export function explain(p: Omit<PanesPlan, "because" | "lines">, kept: readonly string[], limit: Mode, left: readonly TilePart[]): { because: string; lines: string[] } {
  const tot = p.weights.reduce((a, b) => a + b, 0);
  const lines: string[] = [];
  const bits: string[] = [];
  if (p.alt) lines.push(`You picked “${p.alt}”. The lines below say what still holds.`);
  p.cols.forEach((c, k) => {
    const place = p.cols.length === 1 ? "the whole stage" : pct(p.weights[k], tot);
    const reason = p.compare && p.cols.length > 1 ? "compared side by side at the same size" : p.even && p.cols.length > 1 ? "an even split, because you asked for one" : k === p.lead && p.cols.length > 1 ? ROLE_REASON[c.role] : c.role === "write" || c.role === "code" ? ROLE_REASON.named : ROLE_REASON[c.role];
    lines.push(`${c.label} · ${place}: you said “${c.word}”; ${reason}.`);
    if (p.cols.length === 1) bits.push(p.single ? `“just” leaves ${c.label} alone on stage` : `“${c.word}” puts ${c.label} on the whole stage`);
    else if (p.compare || p.even) { if (k === 0) bits.push(`“${p.evenWord ?? "even"}” sets ${join(p.cols.map((x) => x.label))} side by side at the same size`); }
    else bits.push(k === p.lead ? `“${c.word}” gives ${c.label} the most space` : `“${c.word}” keeps ${c.label} beside it`);
  });
  if (p.dock) { lines.push(`${p.dock.label} · dock: you said “${p.dock.word}”; it sits under the columns, ${ROLE_REASON[p.dock.role]}.`); bits.push(`“${p.dockWord ?? "below"}” puts ${p.dock.label} in the dock`); }
  if (p.single) lines.push("“just” means one view on stage; the others wait out of sight.");
  for (const d of left) lines.push(`${d.label} left out: ${limit === 3 ? "three columns is the most" : `the window fits ${limit} ${limit === 1 ? "column" : "columns"} now`}, so it stays open out of sight.`);
  for (const m of p.missed) lines.push(`“${m}” did not match an open view or an installed app, so nothing was placed for it.`);
  lines.push(kept.length
    ? `Nothing was closed: ${join(kept)} ${kept.length === 1 ? "stays" : "stay"} open out of sight, and Undo arrangement brings the old desk back.`
    : "Nothing was closed, and Undo arrangement brings the old desk back.");
  return { because: `Because ${join(bits)}.`, lines };
}

/** Is the sentence a room's name ("launch brief", "the launch brief room")? */
function roomOf(text: string, rooms: readonly TileRoom[]): TileRoom | null {
  const ws = words(text);
  const content = ws.filter((w) => !STOP.has(w));
  for (const r of [...rooms].sort((a, b) => b.name.length - a.name.length)) {
    if (!titleFitsRoom(text, r.name)) continue;
    const rw = new Set(words(r.name));
    if (ws.includes("room") || content.every((w) => rw.has(w))) return r;
  }
  return null;
}

/** The views the plan does not place, by the name the because line uses. */
function keptOut(i: TileInput, placed: Set<string>): string[] {
  const appName = (id: string) => i.apps.find((a) => a.id === id)?.name ?? id.split(".").pop() ?? id;
  return i.views.filter((v) => v.slot !== "sidebar-panel" && !v.away && !placed.has(v.id)).map((v) => appName(v.appId));
}

/**
 * Read the sentence into a plan, or say why it could not. Deterministic: the same words over the same views always give
 * the same plan.
 */
export function readIntent(i: TileInput): TileResult {
  const text = i.text.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
  if (!text) return { ok: false, reason: NO_MATCH };
  const all = words(text);
  const room = roomOf(text, i.rooms);
  if (room) {
    return { ok: true, plan: {
      kind: "room", text, roomId: room.id, name: room.name, strong: true,
      because: `Because you named the room ${room.name}: its panes come back as you left them.`,
      lines: [`${room.name}: you said “${room.name.toLowerCase()}”, a room you made, so it is entered as it was.`, "Nothing was closed, and Undo arrangement brings the old desk back."],
    } };
  }
  const single = all.some((w) => SINGLE_WORDS.has(w));
  const compare = all.some((w) => COMPARE_WORDS.has(w));
  const even = compare || all.some((w) => EVEN_WORDS.has(w));
  const used = new Set<string>();
  const missed: string[] = [];
  const dockWord = { w: null as string | null };
  const found: Found[] = [];
  for (const c of clausesOf(text)) found.push(...readClause({ words: c }, i, used, missed, dockWord));
  // "compare these two" with nothing open: the words are fine, there is nothing for them to point at.
  if (!found.length && !missed.length && !i.views.some((v) => v.visible)) {
    const at = all.find((w) => THESE_WORDS.has(w) || THIS_WORDS.has(w));
    if (at) return { ok: false, reason: `Nothing is open yet for “${at}” to mean. Open something first, or name it, like “write beside the browser”.` };
  }
  if (!found.length) return { ok: false, reason: missed.length ? `Nothing open or installed matched “${missed.join("”, “")}”. ${NO_MATCH}` : NO_MATCH };

  const limit = Math.max(1, Math.min(3, i.maxCols)) as Mode;
  let cols = found.filter((f) => !f.dock).map((f) => f.part);
  let dock: TilePart | null = null;
  const lines0: string[] = [];
  for (const f of found.filter((x) => x.dock)) {
    if (!dock && i.canDock(f.part.appId, f.part.viewId)) dock = f.part;
    else { cols.push(f.part); lines0.push(`${f.part.label} cannot sit in the dock, so it got a column.`); }
  }
  if (!cols.length && dock) { cols = [dock]; dock = null; }
  if (single) { cols = cols.slice(0, 1); dock = null; }
  const left = cols.slice(limit);
  cols = cols.slice(0, limit);
  const writeAt = cols.findIndex((c) => c.role === "write");
  const codeAt = cols.findIndex((c) => c.role === "code");
  const lead = writeAt >= 0 ? writeAt : Math.max(codeAt, 0);
  const weights = cols.map((_, k) => (even || cols.length === 1 ? 1 : k === lead ? 2 : 1));
  const placed = new Set([...cols, ...(dock ? [dock] : [])].flatMap((p) => ("id" in p.ref ? [p.ref.id] : [])));
  const evenWord = all.find((w) => COMPARE_WORDS.has(w)) ?? all.find((w) => EVEN_WORDS.has(w)) ?? null;
  const base = { kind: "panes" as const, text, cols, weights, dock, lead, even, single, compare, missed, evenWord, dockWord: dock ? dockWord.w : null,
    strong: found.length >= 2 || (all.length >= 2 && (single || compare || all.some((w) => !!roleOfWord(w)) || !!dockWord.w)) };
  const { because, lines } = explain(base, keptOut(i, placed), limit, left);
  return { ok: true, plan: { ...base, because, lines: [...lines0, ...lines] } };
}

/** The other arrangements a plan offers beside itself: an even split, and the second view leading. */
export function alternatives(p: TilePlan, i: Pick<TileInput, "views" | "apps" | "maxCols">): { label: string; plan: PanesPlan }[] {
  if (p.kind !== "panes" || p.cols.length < 2) return [];
  const limit = Math.max(1, Math.min(3, i.maxCols)) as Mode;
  const placed = new Set([...p.cols, ...(p.dock ? [p.dock] : [])].flatMap((x) => ("id" in x.ref ? [x.ref.id] : [])));
  const kept = keptOut({ ...i, text: "", rooms: [], canDock: () => false }, placed);
  const make = (label: string, q: Omit<PanesPlan, "because" | "lines">): { label: string; plan: PanesPlan } => {
    const { because, lines } = explain({ ...q, alt: label }, kept, limit, []);
    return { label, plan: { ...q, alt: label, because, lines } };
  };
  const out: { label: string; plan: PanesPlan }[] = [];
  const { because: _b, lines: _l, alt: _a, ...rest } = p;
  if (!p.even) out.push(make("Even split", { ...rest, even: true, evenWord: "even split", weights: p.cols.map(() => 1) }));
  const other = p.lead === 0 ? 1 : 0;
  const order = [p.cols[other], ...p.cols.filter((_, k) => k !== other)];
  out.push(make(`${p.cols[other].label} leads`, { ...rest, cols: order, lead: 0, even: false, compare: false, weights: order.map((_, k) => (k === 0 ? 2 : 1)) }));
  return out;
}

// ------------------------------------------------------------------ the layout

export interface TileEnv {
  maxCols: Mode;
  makeId: () => string;
  /** A parked frame that can take this view, so it shows without reloading. */
  reuse: (appId: string, viewId: string) => string | undefined;
}

const plain = (v: ViewItem): ViewItem => { const { col: _c, size: _s, ...rest } = v; return rest; };
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * The layout a panes plan makes from `l`. Open views keep their ids (so their frames never reload); a view the plan opens
 * gets a new id (or a parked frame's). Every other pane and the old dock stay open as hidden columns behind the visible
 * ones, and the sidebar panel stays unless the plan uses its view. Nothing is closed.
 */
export function tileLayout(l: ShellLayout, p: PanesPlan, env: TileEnv): { layout: ShellLayout; focus: string | null } {
  const byId = new Map(l.items.map((v) => [v.id, v]));
  const make = (part: TilePart, slot: ItemSlot): ViewItem => {
    if ("id" in part.ref) { const v = byId.get(part.ref.id); if (v) return { ...plain(v), slot }; }
    const id = env.reuse(part.appId, part.viewId) ?? env.makeId();
    return { id, appId: part.appId, viewId: part.viewId, slot };
  };
  const n = Math.max(1, Math.min(p.cols.length, env.maxCols, 3)) as Mode;
  const shown = p.cols.slice(0, n);
  const even = shown.every((_, k) => Math.abs((p.weights[k] ?? 1) - (p.weights[0] ?? 1)) < 1e-6);
  const cols = shown.map((c, k) => { const v = make(c, "pane"); return even ? v : { ...v, size: round3(p.weights[k] ?? 1) }; });
  const oldDock = dockOf(l);
  const dock = p.dock ? { ...make(p.dock, "dock"), size: Math.max(MIN_DOCK, oldDock?.size ?? DEFAULT_DOCK) } : null;
  const placed = new Set([...cols, ...(dock ? [dock] : [])].map((v) => v.id));
  const side = sidePanelOf(l);
  const hidden = [...columns(l), ...(oldDock ? [oldDock] : [])].filter((v) => !placed.has(v.id)).map((v) => ({ ...plain(v), slot: "pane" as const }));
  const items = [...cols, ...hidden, ...(dock ? [dock] : []), ...(side && !placed.has(side.id) ? [side] : [])];
  const out: ShellLayout = dock && n > 1 ? { mode: n, items, dockSpan: "all" } : { mode: n, items };
  return { layout: out, focus: cols[p.lead]?.id ?? cols[0]?.id ?? null };
}

/** Which views stand where on screen, and at what widths: two layouts that look the same give the same string. */
export function screenSig(l: ShellLayout, maxCols: Mode): string {
  const n = Math.min(l.mode, maxCols) as Mode;
  const slots = columnSlots(l, n);
  const ws = slots.map((v) => v?.size ?? 1);
  const tot = ws.reduce((a, b) => a + b, 0) || 1;
  const d = dockOf(l);
  return `${n}|${slots.map((v, k) => `${v ? `${v.appId}:${v.viewId}:${v.id}` : "-"}@${round3(ws[k] / tot)}`).join(",")}|${d ? `${d.appId}:${d.id}` : ""}`;
}

/** The views of a layout as the reader sees them. */
export function viewsOf(l: ShellLayout, maxCols: Mode, focusedId: string | null, title: (v: ViewItem) => string, isPrivate: (v: ViewItem) => boolean = () => false): TileView[] {
  const visible = new Set(columnSlots(l, Math.min(l.mode, maxCols) as Mode).flatMap((v) => (v ? [v.id] : [])));
  const order = [...columnSlots(l, Math.min(l.mode, maxCols) as Mode).filter((v): v is ViewItem => !!v), ...l.items.filter((v) => !visible.has(v.id))];
  return order.map((v) => ({
    id: v.id, appId: v.appId, viewId: v.viewId, slot: v.slot, title: title(v), focused: v.id === focusedId, visible: visible.has(v.id),
    ...(isPrivate(v) ? { private: true } : {}),
  }));
}
