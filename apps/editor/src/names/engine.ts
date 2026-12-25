// The parts of this feature that read the folder, as one thing: made when a name is first asked for, let go when the folder is
// left. Loaded apart from the Editor, like the lists that show what it finds.
import { type Answer, Finder, type Spot } from "./find";
import type { Folder } from "./folder";
import { type Entry, NameIndex, type Progress } from "./index";
import { plainBreaks } from "../replace/model";
import { type Scopes, type Tree, meaning, scopesOf, usesOf } from "./jsScope";
import { type Family, type Place, distance, familyOf, isTestPath, placeAt } from "./model";
import { type Found, findNames } from "./names";
import { type Change, type Plan, planRename } from "./rename";
import { MAX_LINES, type UseFile, isStyle, linesOf, placesOf, usesInText } from "./uses";

export interface EngineHost {
  list(dir: string): Promise<Entry[]>;
  read(path: string): Promise<string>;
  exists(path: string): Promise<boolean>;
  skipDir(name: string): boolean;
  /** The open files, each with a mark that changes whenever its text does. */
  open(): Iterable<{ path: string; mark: object; text(): string }>;
  now(): number;
  rest(): Promise<void>;
}
export interface Uses {
  name: string;
  defs: Place[];
  files: UseFile[];
  /** Null once it is all there. */
  progress: Progress | null;
  /** Said under the list: only this file was looked at because no other can use it, or not everything was read. */
  scope: "file" | "folder";
  note: string | null;
  /** From a language program: exactly these. Without it they were found by name; `why`: what kept the program from saying. */
  by?: { program: string } | { why: string };
  /** So many places are known and not listed yet, and what lists more of them. */
  left?: number;
  more?: () => void;
  /** The program is being asked; or its answer came after the one shown here, and can take its place. */
  asking?: string;
  /** Beside the exact list: files the program does not read that bring the name in. */
  beside?: UseFile[];
  late?: { program: string; places: number; show(): void };
}
const AT_ONCE = 8;
/** A name most files have is not read out of all of them. */
export const MAX_USE_FILES = 1_500;

export type Engine = ReturnType<typeof makeEngine>;
export function makeEngine(host: EngineHost) {
  let closed = false;
  const marks = new Map<string, object>();
  const openText = (path: string): string | undefined => { for (const f of host.open()) if (f.path === path) return f.text(); return undefined; };
  const index = new NameIndex({ list: host.list, read: host.read, skipDir: host.skipDir, open: openText, now: host.now, rest: host.rest });
  /** What is typed and not saved counts: an open file is taken in again when its text is another one. */
  const takeOpen = (): void => { if (index.now().state === "idle") return; for (const f of host.open()) if (marks.get(f.path) !== f.mark) { marks.set(f.path, f.mark); index.put(f.path, f.text()); } };
  const folder: Folder = {
    has: async (p) => { const known = index.has(p); if (known) return true; if (known === null) void index.list().catch(() => {}); return known === null ? host.exists(p).catch(() => false) : false; },
    read: async (p) => { try { return openText(p) ?? await host.read(p); } catch { return null; } },
    paths: async () => { await index.list(); return index.paths(); },
  };
  const ready = async (near: string, name?: string): Promise<void> => { await index.build(near); await index.fresh(!!name && index.of(name).length > 0); takeOpen(); };
  const finder = new Finder({ ...folder, known: async (name, family) => { await ready(near, name); return index.of(name, family); } });
  // Only pointing at a name does not start reading a whole folder: what is known already has to do.
  const glance = new Finder({ ...folder, has: async (p) => index.has(p) ?? host.exists(p).catch(() => false), known: async (name, family) => { takeOpen(); return index.of(name, family); } });
  let near = "";
  const define = (spot: Spot): Promise<Answer> => { near = spot.path; return finder.at(spot); };

  /** What the uses of the name at a place are looked for under, and whether another file can have any. */
  const reach = (spot: Spot, scopes: Scopes | null, name: string, from: number): { name: string; own: { from: number }[] | null } => {
    if (!scopes) return { name, own: null };
    const own = usesOf(scopes, name, from), b = own?.bindings[0];
    if (!own || !b) return { name, own: null };
    if (b.source) return { name: b.source.name !== "default" && b.source.name !== "*" ? b.source.name : name, own: null };
    const top = b.scope === scopes.top, outside = own.bindings.some((x) => x.exported) || own.uses.some((u) => u.listed) || !/^[ \t]*(import|export)\b/m.test(spot.text) || /^[ \t]*export\s+default\s/m.test(spot.text) && new RegExp(`export\\s+default\\s+${name.replaceAll("$", "\\$")}\\b`).test(spot.text);
    return { name, own: top && outside ? null : own.uses };
  };

  async function uses(spot: Spot, name: string, from: number, tell: (u: Uses) => void, live: () => boolean): Promise<void> {
    near = spot.path;
    const scopes = spot.tree && familyOf(spot.path) === "js" ? scopesOf(spot.text, spot.tree) : null, r = reach(spot, scopes, name, from);
    let out: Uses = { name: r.name, defs: [], files: [], progress: null, scope: r.own ? "file" : "folder", note: null };
    const say = (next: Partial<Uses>) => { if (!live() || closed) return; out = { ...out, ...next }; tell(out); };
    if (r.own) {
      const b = meaning(scopes as Scopes, name, from, "both").at(-1) ?? scopes?.bindings.find((x) => x.from === from);
      const { lines } = linesOf(spot.text, r.own, name.length, MAX_LINES);
      say({ files: [{ path: spot.path, lines }], defs: b ? [placeAt(spot.path, spot.text, b.from)] : [] });
      return;
    }
    // This file's own at once, the rest as the folder is read.
    const here = usesInText(spot.path, spot.text, r.name);
    say({ files: here ? [here] : [], progress: index.now() });
    const off = index.subscribe((p) => { if (p.state !== "ready") say({ progress: p }); });
    try {
      const answer = await define(spot).catch(() => null);
      if (!live()) return;
      say({ defs: answer?.kind === "at" ? [answer.place] : answer?.kind === "many" ? answer.places : [] });
      await ready(spot.path, r.name);
    } finally { off(); }
    if (!live() || closed) return;
    const families: Family[] = isStyle(r.name) ? ["css", "js"] : [familyOf(spot.path) ?? "js"], defAt = new Set(out.defs.map((d) => d.path));
    const all = families.flatMap((f) => index.holding(isStyle(r.name) ? r.name.replace(/^[.#]/, "") : r.name, f)).filter((p) => p !== spot.path);
    all.sort((a, b) => Number(isTestPath(a)) - Number(isTestPath(b)) || Number(defAt.has(b)) - Number(defAt.has(a)) || distance(spot.path, a) - distance(spot.path, b) || a.localeCompare(b));
    const files = here ? [here] : [], todo = all.slice(0, MAX_USE_FILES);
    let lines = here?.lines.length ?? 0, said = host.now(), cut = todo.length < all.length;
    for (let i = 0; i < todo.length; i += AT_ONCE) {
      if (lines >= MAX_LINES) { cut = true; break; }
      const got = await Promise.all(todo.slice(i, i + AT_ONCE).map(async (p) => { const t = await folder.read(p); return t === null ? null : usesInText(p, t, r.name); }));
      if (!live() || closed) return;
      for (const g of got) if (g) { files.push(g); lines += g.lines.length; }
      if (host.now() - said > 200) { said = host.now(); say({ files: [...files] }); await host.rest(); }
    }
    say({ files, progress: null, note: [index.now().note, cut ? "This name is in more places than are listed here." : null].filter(Boolean).join(" ") || null });
  }

  /**
   * Everywhere else the folder has the name as a word, in the same language or in prose: in code (`said` false) and in comments, strings and prose. For a new name
   * across files, which offers these and changes none by itself. `skip`: places that are known already, as `path:offset`.
   */
  async function mentions(name: string, from: string, skip: ReadonlySet<string>, live: () => boolean, max = 200): Promise<{ files: { path: string; text: string; places: { from: number; said: boolean }[] }[]; more: boolean }> {
    await ready(from, name);
    const own = familyOf(from), files: { path: string; text: string; places: { from: number; said: boolean }[] }[] = [];
    const rank = (p: string) => distance(from, p) + (isTestPath(p) ? 1_000 : 0);
    // Another language uses the same word for something of its own.
    const all = [...new Set([own, "md" as const])].flatMap((f) => (f ? [f] : [])).flatMap((f) => index.holding(name, f)).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)), todo = all.slice(0, MAX_USE_FILES);
    let n = 0, more = todo.length < all.length;
    for (let i = 0; i < todo.length && live() && !closed; i += AT_ONCE) {
      if (n >= max) { more = true; break; }
      for (const [path, said] of await Promise.all(todo.slice(i, i + AT_ONCE).map(async (p) => [p, await folder.read(p)] as const))) {
        if (said === null) continue;
        const text = plainBreaks(said);
        const family = familyOf(path);
        // Prose only says it.
        const places = placesOf(path, text, name).map((p) => (family === "md" ? { ...p, said: true } : p)).filter((p) => (family === "md" || family === own) && !skip.has(`${path}:${p.from}`)).slice(0, max - n);
        if (places.length) { files.push({ path, text, places }); n += places.length; }
      }
      await host.rest();
    }
    return { files, more };
  }

  /**
   * JavaScript files that bring `name` in from where it is defined, of those `found` to hold the word: a test or a script that no
   * project of the language program includes. Each place there that means it, with what it becomes for a new name.
   */
  async function broughtIn(found: readonly { path: string; text: string }[], name: string, def: Pick<Place, "path" | "line">, treeIn: (path: string, text: string) => Promise<Tree | null>, live: () => boolean, next = name): Promise<{ path: string; text: string; changes: Change[] }[]> {
    const out: { path: string; text: string; changes: Change[] }[] = [];
    for (const f of found.slice(0, 60)) {
      if (!live() || closed) break;
      const tree = familyOf(f.path) === "js" ? await treeIn(f.path, f.text) : null, changes: Change[] = [];
      if (!tree) continue;
      const scopes = scopesOf(f.text, tree);
      for (const b of scopes.bindings) {
        if (b.source?.name !== name) continue;
        const a = await finder.at({ path: f.path, text: f.text, pos: b.from, tree }).catch(() => null);
        if (a?.kind !== "at" || a.place.path !== def.path || a.place.line !== def.line) continue;
        if (b.name !== name) { // `total as t`: only the first half is the name that changes
          const m = /([\p{L}\p{N}_$]+)\s+as\s+$/u.exec(f.text.slice(Math.max(0, b.from - name.length - 40), b.from));
          if (m?.[1] === name) { const at = b.from - m[0].length; changes.push({ from: at, to: at + name.length, insert: next }); }
          continue;
        }
        for (const u of usesOf(scopes, name, b.from)?.uses ?? []) changes.push({ from: u.from, to: u.from + name.length, insert: u.short ? `${name}: ${next}` : u.listed && !/^\s+as\b/.test(f.text.slice(u.from + name.length, u.from + name.length + 20)) ? `${next} as ${name}` : next });
      }
      if (changes.length) out.push({ path: f.path, text: f.text, changes });
    }
    return out;
  }

  /** The definition's own first lines with what is written above it, for a look without going there. */
  async function lookAt(place: Place, max = 12): Promise<{ text: string; from: number } | null> {
    const text = await folder.read(place.path);
    if (text === null) return null;
    const lines = text.split("\n"), at = Math.min(place.line, lines.length) - 1, family = familyOf(place.path);
    let first = at;
    const comment = family === "py" ? /^\s*(#|@)/ : /^\s*(\/\/|\/\*|\*|\*\/|@|#\[|\/\/\/)/;
    while (first > 0 && comment.test(lines[first - 1] ?? "")) first--;
    // A long one would push out what is looked for: it is left out whole, not cut in its middle.
    if (at - first > 6) first = at;
    const indent = /^\s*/.exec(lines[at] ?? "")?.[0].length ?? 0;
    let last = at;
    // To the end of what it defines: the line that closes it at its own indent.
    for (; last < lines.length - 1 && last - first < max - 1; last++) { const next = lines[last + 1] ?? "", dent = /^\s*/.exec(next)?.[0].length ?? 0; if (/\S/.test(next) && dent <= indent) { if (/^\s*[})\]]/.test(next) || (family === "py" && /^\s*"""/.test(next))) last++; break; } if (!/\S/.test(next) && dent <= indent && !/[{(:[]\s*$/.test(lines[at] ?? "")) break; }
    const shown = lines.slice(first, last + 1), dent = Math.min(...shown.filter((l) => /\S/.test(l)).map((l) => /^\s*/.exec(l)?.[0].length ?? 0));
    return { text: shown.map((l) => { const s = l.slice(dent).trimEnd(); return s.length > 200 ? `${s.slice(0, 200)}…` : s; }).join("\n").trimEnd(), from: first + 1 };
  }

  return {
    index, define, uses, mentions, broughtIn, lookAt, folder, glance: (spot: Spot): Promise<Answer> => glance.at(spot),
    async find(query: string, from: string, holds?: (path: string) => boolean): Promise<Found[]> { takeOpen(); return findNames(index, query, from, undefined, holds); },
    /** Begin to read the folder, for a list that shows what there is so far. */
    begin: (from: string): Promise<void> => ready(from),
    async placeOf(f: Pick<Found, "path" | "from" | "name">): Promise<Place | null> {
      const text = await folder.read(f.path);
      if (text === null) return null;
      if (text.startsWith(f.name, f.from)) return placeAt(f.path, text, f.from);
      index.put(f.path, text);
      const now = index.of(f.name).find((h) => h.path === f.path);
      return now ? placeAt(f.path, text, now.from) : placeAt(f.path, text, Math.min(f.from, text.length));
    },
    plan: (spot: Spot, name: string, from: number): Plan | null => planRename(spot.path, spot.text, name, from, spot.tree && familyOf(spot.path) === "js" ? scopesOf(spot.text, spot.tree) : null),
    /** Files of `folder` changed on disk; without a name, something in it did. */
    changed(dir: string, changes: readonly { name?: string; kind: string }[]): void {
      for (const c of changes) {
        const path = c.name ? (dir ? `${dir}/${c.name}` : c.name) : null;
        if (!path || c.kind !== "modified") index.stale(); else index.touch(path);
        if (path && /(^|\/)package\.json$/.test(path)) { finder.forgetPackages(); glance.forgetPackages(); }
      }
    },
    close(): void { closed = true; index.close(); marks.clear(); },
  };
}
