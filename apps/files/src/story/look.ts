// About this file (Labs): looking for what points to a file: the text files of the workspace, Notes and Board. Bounded, and read only
// while the panel is open or right after a file moved. Texts that did not change are not read again. Pure but for what it is handed.
import { walk, type ListedEntry } from "../space/walk";
import { WHOLE } from "../copies/scan";
import { namesOf, POINTS, pointsTo } from "../copies/links";
import { sameFiles } from "../copies/same";
import { brokenIn, howOf, lineAt, placesOf, refsIn, type Moves, type Places } from "./refs";
import { leaf, type Broken, type Looked, type Use } from "./words";
import { savedNote } from "./origin";

export interface NoteFound { id: string; title: string; text: string; updatedAt: number }
export interface TaskFound { id: string; title: string; column: string; done: boolean }
export interface LookIo {
  list(folder: string): Promise<{ entries: readonly (ListedEntry & { mtime?: number | null })[] }>;
  text(path: string): Promise<string>;
  piece(path: string, offset: number, length: number): Promise<{ data: string; size: number }>;
  /** Notes that hold every one of these words, or null where there is no Notes app. */
  notes(words: string): Promise<NoteFound[] | null>;
  tasks(path: string): Promise<TaskFound[] | null>;
  now?(): number;
}
export const LOOK_LIMITS = { items: 12_000, depth: 16, walkMs: 8000, texts: 800, text: 512 * 1024, total: 16 * 1024 * 1024, ms: 8000, held: 8 * 1024 * 1024, fresh: 10_000 };
const AT_ONCE = 6;

interface File { path: string; size: number; mtime: number }
interface Tree { at: number; files: File[]; places: Places; names: ReturnType<typeof namesOf>; whole: boolean }

/** The words a text that names `path` holds, however the link is coded: "Floor plan (2).png" is written "Floor%20plan%20%282%29.png". */
export const wordsFor = (path: string): string => leaf(path).split(/[\s%()<>[\]#?"'`|&\\]+/).filter(Boolean).join(" ") || leaf(path);

export function createLooker(io: LookIo) {
  const now = io.now ?? (() => Date.now());
  let tree: Promise<Tree> | undefined, treeAt = 0;
  const texts = new Map<string, File & { text: string }>();
  let held = 0;

  async function read(stopped: () => boolean): Promise<Tree> {
    if (tree && now() - treeAt < LOOK_LIMITS.fresh) return tree;
    treeAt = now();
    const times = new Map<string, number>();
    const next = walk("", {
      stopped, now,
      async list(folder) {
        if (folder && WHOLE.test(leaf(folder))) return { entries: [] };
        const reply = await io.list(folder);
        for (const entry of reply.entries) if (entry.mtime) times.set(entry.path, entry.mtime);
        return reply;
      },
    }, { items: LOOK_LIMITS.items, depth: LOOK_LIMITS.depth, ms: LOOK_LIMITS.walkMs, at: AT_ONCE }).then((out): Tree => {
      const files = out.files.map((file) => ({ ...file, mtime: times.get(file.path) ?? 0 })), paths = files.map((file) => file.path);
      return { at: now(), files, places: placesOf(paths), names: namesOf(paths), whole: out.ended === "all" };
    });
    tree = next;
    next.catch(() => { if (tree === next) tree = undefined; });
    const got = await next;
    if (stopped()) tree = undefined;
    return got;
  }

  async function textOf(file: File): Promise<string> {
    const had = texts.get(file.path);
    if (had && had.size === file.size && had.mtime === file.mtime && file.mtime) return had.text;
    const text = await io.text(file.path);
    if (had) { held -= had.text.length; texts.delete(file.path); }
    texts.set(file.path, { ...file, text }); held += text.length;
    for (const [path, old] of texts) { if (held <= LOOK_LIMITS.held) break; texts.delete(path); held -= old.text.length; }
    return text;
  }

  /** Every text file here, the shortest first, within limits. Answers how many were read, and how many were not. */
  async function eachText(files: readonly File[], stopped: () => boolean, each: (path: string, text: string) => void): Promise<{ read: number; left: number }> {
    const all = files.filter((file) => file.size && POINTS.test(file.path)).sort((a, b) => a.size - b.size), began = now();
    let total = 0, done = 0, left = 0;
    for (let i = 0; i < all.length; i += AT_ONCE) {
      if (stopped() || now() - began > LOOK_LIMITS.ms) { left += all.length - i; break; }
      await Promise.all(all.slice(i, i + AT_ONCE).map(async (file, n) => {
        if (i + n >= LOOK_LIMITS.texts || file.size > LOOK_LIMITS.text || total + file.size > LOOK_LIMITS.total) { left++; return; }
        total += file.size;
        try { each(file.path, await textOf(file)); done++; } catch { left++; }
      }));
    }
    return { read: done, left };
  }

  /** The first place where `text` points to `path`: a link, or its name. */
  function place(text: string, doc: string | null, path: string, { places, names }: Tree): { at: number; said: string; unsure?: number } | undefined {
    const how = doc === null ? "markdown" : howOf(doc), link = how && refsIn(text, how, doc, places).find((ref) => ref.to === path);
    if (link) return { at: link.start, said: text.slice(link.start, link.end) };
    // A note lies in no folder: this one matches none, so a bare name is not taken for the file at the top.
    const said = pointsTo(text, doc ?? "\u0001/note", names).filter((paths) => paths.includes(path)).sort((a, b) => a.length - b.length)[0];
    if (!said) return undefined;
    const name = leaf(path).toLowerCase(), whole = text.indexOf(path), at = whole >= 0 ? whole : text.toLowerCase().indexOf(name);
    return { at: Math.max(0, at), said: at < 0 ? "" : text.slice(at, at + (whole >= 0 ? path.length : name.length)), ...(said.length > 1 ? { unsure: said.length } : {}) };
  }

  async function ask<T>(work: Promise<T | null>): Promise<{ got: T | null; state: "yes" | "no" | "none" }> {
    try { const got = await work; return { got, state: got ? "yes" : "none" }; } catch { return { got: null, state: "no" }; }
  }
  const empty: Tree = { at: 0, files: [], places: placesOf([]), names: namesOf([]), whole: false };

  return {
    /** Something changed on the disk: the next look walks it again. */
    stale: () => { tree = undefined; },
    async uses(path: string, former: readonly string[], stopped: () => boolean): Promise<{ uses: Use[]; looked: Looked; size?: number; mtime?: number; copies: string[]; there: (path: string) => boolean; note?: ReturnType<typeof savedNote> }> {
      const walked = await read(stopped).then((got) => ({ got, ok: true }), () => ({ got: empty, ok: false })), { got } = walked;
      const file = got.files.find((f) => f.path === path), uses: Use[] = [], folder = path.slice(0, path.lastIndexOf("/") + 1);
      let from: ReturnType<typeof savedNote> = null;
      const [notes, tasks, old, disk, same] = await Promise.all([
        ask(io.notes(wordsFor(path))), ask(io.tasks(path)),
        Promise.all(former.slice(-3).map(async (was) => ({ was, ...(await ask(io.tasks(was))) }))),
        eachText(got.files, stopped, (doc, text) => {
          if (doc === path) return;
          // The note that came with the files is where they are from, not something that uses them.
          const saved = /\.md$/i.test(doc) && doc.slice(0, doc.lastIndexOf("/") + 1) === folder ? savedNote(text, leaf(path)) : null;
          if (saved) { from = !from || saved.at < from.at ? saved : from; return; }
          const at = place(text, doc, path, got);
          if (at) { const { words } = lineAt(text, at.at); uses.push({ kind: "file", path: doc, words: words === leaf(path) ? "" : words, ...(at.said ? { find: at.said } : {}), ...(at.unsure ? { unsure: at.unsure } : {}) }); }
        }),
        file?.size ? sameFiles(got.files.filter((f) => f.size === file.size), { piece: io.piece, stopped, now }, { file: 60 * 1024 * 1024, total: 240 * 1024 * 1024, ms: 6000, first: 64 * 1024, piece: 4 * 1024 * 1024, least: 1, sets: 5 }).catch(() => undefined) : undefined,
      ]);
      uses.sort((a, b) => (a.kind === "file" && b.kind === "file" && a.path < b.path ? -1 : 1));
      const noted: Use[] = (notes.got ?? []).flatMap((note): Use[] => {
        const at = place(note.text, null, path, got);
        if (!at) return [];
        const line = lineAt(note.text, at.at);
        return [{ kind: "note", id: note.id, title: note.title, words: line.words === note.title ? "" : line.words, line: `${line.line}:${line.said.slice(0, 500)}`, ...(at.unsure ? { unsure: at.unsure } : {}) }];
      });
      const on = new Map<string, Use>();
      for (const task of tasks.got ?? []) on.set(task.id, { kind: "task", ...task });
      for (const { was, got: found } of old) for (const task of found ?? []) if (!on.has(task.id)) on.set(task.id, { kind: "task", ...task, old: leaf(was) });
      return {
        uses: [...noted, ...on.values(), ...uses], looked: { files: disk.read, left: disk.left, notes: notes.state, tasks: tasks.state, disk: walked.ok && got.whole },
        ...(file ? { size: file.size, ...(file.mtime ? { mtime: file.mtime } : {}) } : {}), copies: (same?.sets.find((set) => set.some((f) => f.path === path)) ?? []).map((f) => f.path).filter((p) => p !== path),
        there: (p) => got.places.has(p), note: from,
      };
    },
    /** What links to files that just moved, by the place they had. */
    async broken(moves: Moves, stopped: () => boolean): Promise<Broken[]> {
      tree = undefined;
      const got = await read(stopped).catch(() => empty), out: Broken[] = [], asked = new Set<string>();
      const words = [...new Set(moves.list.map((m) => wordsFor(m.from)))].slice(0, 20);
      const seen = (text: string, doc: string | null) => {
        const how = doc === null ? "markdown" : howOf(doc);
        if (!how) return undefined;
        const refs = brokenIn(text, how, doc, got.places, moves), [first] = refs;
        return first && { count: refs.length, can: refs.some((ref) => ref.to !== null), line: lineAt(text, first.start) };
      };
      await eachText(got.files, stopped, (doc, text) => {
        // A link that breaks because the text itself moved is that text's own; it is offered the same way.
        const at = seen(text, doc);
        if (at) out.push({ kind: "file", path: doc, count: at.count, can: at.can });
      });
      out.sort((a, b) => (a.kind === "file" && b.kind === "file" && a.path < b.path ? -1 : 1));
      const notes: Broken[] = [], tasks: Broken[] = [];
      for (const word of words) {
        if (stopped()) return [];
        for (const note of (await io.notes(word).catch(() => null)) ?? []) {
          if (asked.has(note.id)) continue;
          asked.add(note.id);
          const at = seen(note.text, null);
          if (at) notes.push({ kind: "note", id: note.id, title: note.title, count: at.count, can: at.can, word, line: `${at.line.line}:${at.line.said.slice(0, 500)}` });
        }
      }
      for (const { from } of moves.list.slice(0, 20)) for (const task of (await io.tasks(from).catch(() => null)) ?? []) {
        if (!task.done && !asked.has(task.id)) { asked.add(task.id); tasks.push({ kind: "task", id: task.id, title: task.title, count: 1, can: false }); }
      }
      return stopped() ? [] : [...notes, ...out, ...tasks];
    },
    /** The names of the files as they are now, for putting links right. */
    places: async () => (await read(() => false)).places,
  };
}
export type Looker = ReturnType<typeof createLooker>;
