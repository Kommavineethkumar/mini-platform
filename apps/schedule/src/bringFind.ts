// Looking for something to bring to a meeting (bring.ts): each app is asked through its own read-only action, only while the person
// has the search open, and only when it is installed and switched on. An app that is missing, slow or refuses is simply not in the
// list. Nothing is kept but what the person picks. Pure apart from the client it is given.
import { appWords, fileName, isPdf, sameKey, titleOf, type Thing } from "./bring";
import { openable } from "./meetingLinks";

export interface Found { title: string; what: Thing; /** A few words that tell it from others: the folder, the site. */ sub?: string }
export interface FindClient {
  invoke(action: string, input: unknown): Promise<unknown>;
  /** The host's list of what the installed, switched-on apps can do: `{ actions: [{ id }] }`. */
  actions(): Promise<unknown>;
}

/** An app that has not answered by then is left out. */
export const ANSWER_MS = 2500;
/** Rows of one app: a few to start with, more once something is typed. */
const FEW = 3, SOME = 6;
export const FOUND_MAX = 24;

type Row = Record<string, unknown>;
const rec = (x: unknown): Row | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Row) : null);
const rows = (out: unknown, key: string): Row[] => { const list = rec(out)?.[key]; return Array.isArray(list) ? list.flatMap((x) => { const r = rec(x); return r && r.private !== true && r.blocked !== true ? [r] : []; }) : []; };
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const wordsOf = (q: string): string[] => fold(q).split(/\s+/).filter(Boolean);
/** Every word typed is somewhere in these. */
const says = (words: readonly string[], ...fields: unknown[]): boolean => { const hay = fold(fields.map(str).join(" ")); return words.every((w) => hay.includes(w)); };
const firstLine = (text: string): string => text.split("\n").find((l) => l.trim())?.replace(/^#{1,6}\s+/, "") ?? "";
const view = (app: string, params: Row): Thing => ({ kind: "view", app, view: "main", params });

interface Source {
  /** Asked with what was typed (never empty) and with nothing typed. */
  action: (q: string) => { id: string; input: Row } | null;
  read: (out: unknown, words: readonly string[]) => Found[];
}

const page = (r: Row): Found[] => { const u = openable(str(r.url)); return u ? [{ title: titleOf(r.title, u.hostname), what: { kind: "page", url: u.href } }] : []; };
const file = (path: string): Found => ({ title: fileName(path), what: { kind: "file", path }, sub: path.split("/").slice(0, -1).join("/") });

/** In the order they are shown while nothing is typed: what a person most often reads from in a meeting first. */
export const SOURCES: readonly Source[] = [
  {
    action: (q) => (q ? { id: "notes.search.v1", input: { query: q, limit: SOME } } : { id: "notes.list.v1", input: { limit: FEW } }),
    read: (out) => rows(out, "notes").flatMap((n) => (str(n.id) ? [{ title: titleOf(str(n.title) || firstLine(str(n.text)), "Untitled note"), what: view("dev.mini.notes", { noteId: str(n.id) }) }] : [])),
  },
  {
    // Open tabs; the Browser never lists a private one.
    action: () => ({ id: "browser.tabs.list.v1", input: {} }),
    read: (out, words) => rows(out, "tabs").filter((t) => t.agent !== true && says(words, t.title, t.url)).sort((a, b) => (Number(b.lastActive) || 0) - (Number(a.lastActive) || 0)).flatMap(page),
  },
  {
    action: (q) => (q ? { id: "browser.bookmarks.list.v1", input: { limit: 2000 } } : null),
    read: (out, words) => rows(out, "bookmarks").filter((b) => says(words, b.title, b.url, b.folder)).flatMap(page),
  },
  {
    action: () => ({ id: "reader.library.list.v1", input: { limit: 30 } }),
    read: (out, words) => rows(out, "documents").filter((d) => isPdf(str(d.path)) && says(words, d.title, d.path)).map((d) => ({ ...file(str(d.path)), title: titleOf(d.title, fileName(str(d.path))) })),
  },
  {
    action: (q) => (q ? { id: "files.search.v1", input: { query: q } } : { id: "editor.files.recent.v1", input: {} }),
    read: (out) => {
      const r = rec(out), list = rows(r, Array.isArray(r?.results) ? "results" : Array.isArray(r?.matches) ? "matches" : "files");
      return list.filter((f) => str(f.path) && (f.kind === undefined || f.kind === "file")).map((f) => file(str(f.path)));
    },
  },
  {
    action: (q) => ({ id: "builder.apps.list.v1", input: q ? { find: q.slice(0, 100) } : {} }),
    read: (out) => rows(out, "apps").flatMap((a) => (str(a.draftId) ? [{ title: titleOf(a.name, "Untitled app"), what: view("dev.mini.builder", { project: str(a.draftId) }) }] : [])),
  },
];

/** An address that was typed or pasted, as a page to bring. `problem` says why one that looks like an address cannot be. */
export function typedPage(text: string): { found?: Found; problem?: string } {
  const t = text.trim();
  if (!t || /\s/.test(t)) return {};
  const whole = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : /^[^/?#@:]+\.[a-z]{2,}(?:[/?#].*)?$/i.test(t) && /[/?#]|^www\./i.test(t) ? `https://${t}` : "";
  if (!whole) return {};
  const u = openable(whole);
  if (u) return { found: { title: u.hostname.replace(/^www\./, "") + (u.pathname.length > 1 ? u.pathname.replace(/\/$/, "") : ""), what: { kind: "page", url: u.href } } };
  return /^https?:/i.test(whole) ? { problem: "Only an https:// address on the web can be added." } : {};
}

const inTime = <T>(work: Promise<T>, ms: number): Promise<T | null> => new Promise((done) => {
  const timer = setTimeout(() => done(null), ms);
  work.then((x) => { clearTimeout(timer); done(x); }, () => { clearTimeout(timer); done(null); });
});

/** What the apps here can be asked; asked once each time the search is opened. */
export async function canAsk(client: FindClient): Promise<ReadonlySet<string>> {
  const list = rec(await inTime(client.actions(), ANSWER_MS))?.actions;
  return new Set(Array.isArray(list) ? list.flatMap((a) => { const id = rec(a)?.id; return typeof id === "string" ? [id] : []; }) : []);
}

/** Everything found so far, each thing once: titles that begin with what was typed, then titles that hold it, then the rest. */
export function arrange(parts: readonly (readonly Found[] | null)[], q: string): Found[] {
  const words = wordsOf(q), typed = fold(q.trim()), seen = new Set<string>();
  const all = parts.flatMap((p) => (p ?? []).slice(0, words.length ? SOME : FEW)).filter((f) => { const k = sameKey(f.what); return !seen.has(k) && !!seen.add(k); });
  if (!words.length) return all.slice(0, FOUND_MAX);
  const rank = (f: Found) => (fold(f.title).startsWith(typed) ? 0 : says(words, f.title) ? 1 : 2);
  return all.map((f, i) => ({ f, i, r: rank(f) })).sort((a, b) => a.r - b.r || a.i - b.i).slice(0, FOUND_MAX).map((x) => x.f);
}

/** Asks every app here; `onPart` is told each time one answers, so a slow one holds nothing up. Resolves once all did. */
export async function find(client: FindClient, can: ReadonlySet<string>, q: string, onPart: (found: Found[]) => void): Promise<Found[]> {
  const typed = q.trim(), words = wordsOf(typed);
  const parts: (Found[] | null)[] = SOURCES.map(() => null);
  await Promise.all(SOURCES.map(async (s, i) => {
    const ask = s.action(typed);
    if (!ask || !can.has(ask.id)) return;
    const out = await inTime(client.invoke(ask.id, ask.input), ANSWER_MS);
    if (out === null) return;
    try { parts[i] = s.read(out, words); } catch { return; }
    onPart(arrange(parts, typed));
  }));
  return arrange(parts, typed);
}

/** Under a row of the search: where it is, and for a file its folder. */
export const foundWhere = (f: Found): string => {
  if (f.what.kind === "page") { try { return new URL(f.what.url).hostname.replace(/^www\./, ""); } catch { return "Page"; } }
  return f.what.kind === "file" ? f.sub || "Workspace folder" : appWords(f.what.app).name;
};
