// Collections (Labs): what the agent can do with them. It is told what the person sees on the page: the same rules, looked at now, and
// which files are no longer there. Nothing here touches a file. Each change that can be taken back answers with how, and an undo takes back
// only what its change put there: what the person did since stays.
import type { WorkerCtx } from "@mini/sdk/worker";
import { homeWeek } from "@mini/types/region";
import { FLAGS_KEY, isMarkId, MARK_PREFIX, nameOf, NAMES_KEY, readMark, readNames, type Mark, type Names } from "../flags/model";
import { firstDayOf, type Clock } from "../finder/dates";
import { KINDS, SIZES, type FileFact, type KindPick, type WhenPick } from "../finder/model";
import { pathSafety } from "../policy";
import type { FilesUndo } from "../undo";
import { allStored, changeStored, collectionsOn, storedRows } from "./follow";
import { gather, type Known } from "./gather";
import { add, cleanName, cleanNote, cleanWords, COLOURS, freeName, holds, ICONS, inTrash, isColour, isIcon, isId, keyOf, leaf, make, MAX_COLLECTIONS, MAX_ITEMS, MAX_NAME, newId, plural, sortCollections, takeOut, type Collection, type Item } from "./model";
import { matching, nothingChosen, rulesWords, type Rules } from "./rules";

export interface CollectionSaid { id: string; name: string; words?: string; colour: string; fillsItself: boolean; rules?: string; count: number; changedAt: number }
export interface ItemSaid { path: string; name: string; kind: "file" | "dir"; size?: number; mtime?: number; note?: string; state: "here" | "gone" | "trash"; addedByHand: boolean }
export interface RulesAsked { words?: string; kinds?: string[]; changed?: string; from?: string; to?: string; before?: string; size?: string; folder?: string; mark?: string }
type Named = { id?: string; name?: string };
export type CollectionActions = {
  "files.collection.list.v1": { input: undefined; output: { collections: CollectionSaid[] } };
  "files.collection.read.v1": { input: Named & { limit?: number }; output: { collection: CollectionSaid; items: ItemSaid[]; total: number; more: boolean; gone: number; partial?: true } };
  "files.collection.create.v1": { input: { name: string; words?: string; colour?: string; icon?: string; paths?: string[]; fillWith?: RulesAsked }; output: { collection: CollectionSaid; added: string[]; missing: string[]; undo: FilesUndo } };
  "files.collection.create.undo.v1": { input: { id: string; changedAt: number }; output: { removed: true; name: string } };
  "files.collection.add.v1": { input: Named & { paths: string[]; note?: string }; output: { collection: CollectionSaid; added: string[]; already: string[]; missing: string[]; undo?: FilesUndo } };
  "files.collection.remove.v1": { input: Named & { paths: string[]; addedAt?: number }; output: { collection: CollectionSaid; removed: string[]; undo?: FilesUndo } };
};

interface Meta { exists?: boolean; kind?: string; size?: number; mtime?: number | null }
export interface CollectionHost {
  stat(ctx: WorkerCtx, path: string): Promise<Meta>;
  list(ctx: WorkerCtx, path: string): Promise<{ name: string; kind: string; size: number; mtime?: number | null }[]>;
  /** A path a person may name: inside the workspace, not blocked, not the workspace folder, not in Trash. */
  itemPath(input: unknown): string;
}

const coded = (code: "not_found" | "invalid_input" | "conflict" | "forbidden", message: string) => Object.assign(new Error(message), { code });
const OFF = "Collections are off. Turn on “Collections of files” in Settings › Advanced › Labs first.";
const AT_ONCE = 200, READ = 200, MOST_READ = 1000;
const WHEN = ["today", "this week", "this month", "this year"] as const;
const quoted = (name: string) => `“${[...name].length > 28 ? `${[...name].slice(0, 27).join("")}…` : name}”`;

const clockNow = (): Clock => { let firstDay = 1; try { firstDay = homeWeek().first; } catch { firstDay = firstDayOf(undefined); } return { now: Date.now(), firstDay }; };
const undoCreate = (c: Collection): FilesUndo => ({ action: "files.collection.create.undo.v1", input: { id: c.id, changedAt: c.changed }, title: `Take away the collection ${quoted(c.name)}` });
const undoAdd = (c: Collection, paths: string[], at: number): FilesUndo => ({ action: "files.collection.remove.v1", input: { id: c.id, paths, addedAt: at }, title: `Take ${plural(paths.length, "item")} out of ${quoted(c.name)} again` });
const undoRemove = (c: Collection, paths: string[]): FilesUndo => ({ action: "files.collection.add.v1", input: { id: c.id, paths }, title: `Put ${plural(paths.length, "item")} back in ${quoted(c.name)}` });
/** An undo is offered only while its input is small enough to be kept (docs/dev/AGENT_ACTIONS.md, rule 11). */
const small = (undo: FilesUndo): { undo?: FilesUndo } => JSON.stringify(undo.input).length < 7000 ? { undo } : {};

export function collectionActions(host: CollectionHost) {
  const on = (ctx: WorkerCtx) => { if (!collectionsOn(ctx)) throw coded("forbidden", OFF); };
  const look = (ctx: WorkerCtx): Promise<Known> => gather(async (folder) => ({
    entries: (await host.list(ctx, folder)).map((e) => { const path = folder ? `${folder}/${e.name}` : e.name; return { ...e, path, hidden: e.name.startsWith(".") || e.name.includes("\\"), blocked: pathSafety(path).blocked }; }),
  }), () => false, { items: 40_000, depth: 24, ms: 15_000, at: 8 });
  const marksOf = async (ctx: WorkerCtx, wanted: boolean): Promise<{ marks: Map<string, Mark>; names: Names }> => {
    if (!wanted || ctx.settings?.[FLAGS_KEY] !== true) return { marks: new Map(), names: {} };
    const [rows, named] = await Promise.all([storedRows(ctx, MARK_PREFIX), ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: NAMES_KEY })]);
    return { marks: new Map(rows.flatMap(([key, value]) => { const m = readMark(key, value); return m ? [[m.path, m] as const] : []; })), names: readNames(named?.value) };
  };
  const named = async (ctx: WorkerCtx, input: Named | undefined): Promise<Collection> => {
    const all = (await allStored(ctx)).map((row) => row.collection);
    if (input?.id !== undefined) {
      const found = isId(input.id) ? all.find((c) => c.id === input.id) : undefined;
      if (!found) throw coded("not_found", "There is no collection with that id.");
      return found;
    }
    const name = cleanName(input?.name);
    if (!name) throw coded("invalid_input", 'Say which collection, with "id" or "name".');
    const same = all.filter((c) => c.name.toLowerCase() === name.toLowerCase());
    if (same.length > 1) throw coded("conflict", `There are ${same.length} collections called “${name}”. Use "id" to say which.`);
    if (!same[0]) throw coded("not_found", `There is no collection called “${name}”.`);
    return same[0];
  };
  const said = (c: Collection, clock: Clock, names: Names = {}, count?: number): CollectionSaid => ({
    id: c.id, name: c.name, ...(c.words ? { words: c.words } : {}), colour: c.colour, fillsItself: !!c.rules, ...(c.rules ? { rules: rulesWords(c.rules, clock, names) } : {}),
    count: count ?? (c.rules ? c.last?.count ?? c.items.filter((i) => !i.auto).length : c.items.length), changedAt: c.changed,
  });
  const contents = async (ctx: WorkerCtx, c: Collection, clock: Clock, known?: Known, names?: { marks: Map<string, Mark> }): Promise<{ items: { item: Item; meta?: FileFact }[]; partial: boolean }> => {
    const byHand = c.items.filter((i) => !i.auto).map((item) => ({ item }));
    if (!c.rules) return { items: byHand, partial: false };
    const seen = known ?? await look(ctx), out = new Set(c.out), mine = new Set(byHand.map((x) => x.item.path)), notes = new Map(c.items.map((i) => [i.path, i.note]));
    const found = matching(seen.files, c.rules, clock, names?.marks ?? (await marksOf(ctx, !!c.rules.mark)).marks).filter((f) => !out.has(f.path) && !mine.has(f.path));
    return { items: [...byHand, ...found.map((meta) => { const note = notes.get(meta.path); return { item: { path: meta.path, kind: "file" as const, at: c.at, size: meta.size, ...(note ? { note } : {}) }, meta }; })], partial: seen.ended !== "all" };
  };
  const pathsOf = (input: unknown, least: number): string[] => {
    if (input === undefined && !least) return [];
    if (!Array.isArray(input) || input.length < least) throw coded("invalid_input", '"paths" must be a list of files or folders in the workspace.');
    if (input.length > AT_ONCE) throw coded("invalid_input", `At most ${AT_ONCE} files can be named at once. Nothing was changed.`);
    return [...new Set(input.map((p) => { try { return host.itemPath(p); } catch (e) { throw coded("invalid_input", (e as Error).message); } }))];
  };
  /** The ones that are there, as they are to be kept, and the ones that are not. */
  const found = async (ctx: WorkerCtx, paths: readonly string[]) => {
    const rows = await Promise.all(paths.map(async (path) => ({ path, meta: await host.stat(ctx, path).catch((): Meta => ({ exists: false })) })));
    return { there: rows.filter((r) => r.meta.exists).map((r) => ({ path: r.path, kind: r.meta.kind === "dir" ? "dir" : "file", ...(r.meta.size === undefined ? {} : { size: r.meta.size }) })), missing: rows.filter((r) => !r.meta.exists).map((r) => r.path) };
  };
  const rulesFrom = async (ctx: WorkerCtx, asked: RulesAsked): Promise<Rules> => {
    if (typeof asked !== "object" || asked === null) throw coded("invalid_input", '"fillWith" must say what files to fill it with.');
    const kinds = (asked.kinds ?? []).map((k): KindPick => {
      const pick = typeof k === "string" ? k.trim().toLowerCase() : "";
      if (KINDS.some((x) => x.id === pick) || /^\.[a-z0-9]{1,5}$/.test(pick)) return pick as KindPick;
      throw coded("invalid_input", `"kinds" must be some of ${KINDS.map((x) => x.id).join(", ")}, or an ending like .pdf.`);
    });
    const day = (v: unknown, field: string): string => { if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v; throw coded("invalid_input", `"${field}" must be a day, like 2026-03-31.`); };
    let when: WhenPick | undefined;
    if (asked.changed !== undefined) {
      const at = WHEN.indexOf(asked.changed as (typeof WHEN)[number]);
      if (at < 0) throw coded("invalid_input", `"changed" must be one of ${WHEN.join(", ")}.`);
      when = { t: (["today", "week", "month", "year"] as const)[at] ?? "today" };
    } else if (asked.before !== undefined) when = { t: "before", date: day(asked.before, "before") };
    else if (asked.from !== undefined || asked.to !== undefined) when = { t: "between", from: day(asked.from, "from"), to: day(asked.to, "to") };
    const size = asked.size === undefined ? undefined : SIZES.find((s) => s.size.label.toLowerCase() === String(asked.size).toLowerCase())?.id;
    if (asked.size !== undefined && !size) throw coded("invalid_input", `"size" must be one of ${SIZES.map((s) => s.size.label).join(", ")}.`);
    let root = "";
    if (asked.folder) {
      root = host.itemPath(asked.folder);
      const meta = await host.stat(ctx, root);
      if (!meta.exists || meta.kind !== "dir") throw coded(meta.exists ? "invalid_input" : "not_found", meta.exists ? `${root} is not a folder.` : `The folder ${root} does not exist.`);
    }
    let mark: Rules["mark"];
    if (asked.mark !== undefined) {
      if (ctx.settings?.[FLAGS_KEY] !== true) throw coded("invalid_input", '"mark" needs “Files to come back to”, which is off. Leave it out.');
      const { names } = await marksOf(ctx, true), all = ["rose", "amber", "blue", "green", "violet", "grey"].filter(isMarkId), want = String(asked.mark).trim().toLowerCase();
      mark = want === "any" ? "any" : all.find((id) => nameOf(id, names).toLowerCase() === want);
      if (!mark) throw coded("invalid_input", `"mark" must be any, or one of ${all.map((id) => nameOf(id, names)).join(", ")}.`);
    }
    const rules: Rules = { text: typeof asked.words === "string" ? asked.words.replace(/\s+/g, " ").trim().slice(0, 200) : "", kinds, root, ...(when ? { when } : {}), ...(size ? { size } : {}), ...(mark ? { mark } : {}) };
    if (nothingChosen(rules)) throw coded("invalid_input", '"fillWith" must choose something: words, kinds, when it changed, size, folder or mark.');
    return rules;
  };

  return {
    async "files.collection.list.v1"(_input: undefined, ctx: WorkerCtx) {
      on(ctx);
      const all = sortCollections((await allStored(ctx)).map((row) => row.collection)), clock = clockNow();
      const known = all.some((c) => c.rules) ? await look(ctx) : undefined, marked = await marksOf(ctx, all.some((c) => c.rules?.mark));
      return { collections: await Promise.all(all.map(async (c) => said(c, clock, marked.names, (await contents(ctx, c, clock, known, marked)).items.length))) };
    },

    async "files.collection.read.v1"(input: Named & { limit?: number }, ctx: WorkerCtx) {
      on(ctx);
      const c = await named(ctx, input), clock = clockNow(), marked = await marksOf(ctx, !!c.rules?.mark), { items, partial } = await contents(ctx, c, clock, undefined, marked);
      const limit = typeof input?.limit === "number" && Number.isFinite(input.limit) ? Math.max(1, Math.min(MOST_READ, Math.floor(input.limit))) : READ, hand = new Set(c.items.filter((i) => !i.auto).map((i) => i.path));
      const rows = await Promise.all(items.slice(0, limit).map(async ({ item, meta }): Promise<ItemSaid> => {
        const now: Meta = meta ? { exists: true, kind: "file", size: meta.size, mtime: meta.mtime } : await host.stat(ctx, item.path).catch((): Meta => ({ exists: false })), trash = inTrash(item.path);
        const shown = item.from ?? item.path;
        return {
          path: shown, name: leaf(shown), kind: item.kind, ...(now.exists && item.kind === "file" && now.size !== undefined ? { size: now.size } : {}), ...(now.exists && now.mtime ? { mtime: now.mtime } : {}),
          ...(item.note ? { note: item.note } : {}), state: !now.exists ? "gone" : trash ? "trash" : "here", addedByHand: hand.has(item.path),
        };
      }));
      return { collection: said(c, clock, marked.names, items.length), items: rows, total: items.length, more: items.length > rows.length, gone: rows.filter((r) => r.state !== "here").length, ...(partial ? { partial: true as const } : {}) };
    },

    async "files.collection.create.v1"(input: CollectionActions["files.collection.create.v1"]["input"], ctx: WorkerCtx) {
      on(ctx);
      const asked = cleanName(input?.name);
      if (!asked) throw coded("invalid_input", `"name" must be a name of 1 to ${MAX_NAME} letters.`);
      if (input.colour !== undefined && !isColour(input.colour)) throw coded("invalid_input", `"colour" must be one of ${COLOURS.map((c) => c.id).join(", ")}.`);
      if (input.icon !== undefined && !isIcon(input.icon)) throw coded("invalid_input", `"icon" must be one of ${ICONS.map((i) => i.id).join(", ")}.`);
      const paths = pathsOf(input.paths, 0), rules = input.fillWith === undefined ? undefined : await rulesFrom(ctx, input.fillWith), all = (await allStored(ctx)).map((row) => row.collection);
      if (all.length >= MAX_COLLECTIONS) throw coded("conflict", `There are ${MAX_COLLECTIONS} collections already, the most Files keeps. Delete one you no longer use first.`);
      const { there, missing } = await found(ctx, paths), now = Date.now();
      if (paths.length && !there.length) throw coded("not_found", `None of these are in the workspace: ${missing.slice(0, 5).join(", ")}. No collection was made.`);
      const made = add(make({ name: freeName(asked, all.map((c) => c.name)), words: cleanWords(input.words), colour: isColour(input.colour) ? input.colour : COLOURS[all.length % (COLOURS.length - 1)]?.id ?? "blue", icon: isIcon(input.icon) ? input.icon : "layers", ...(rules ? { rules } : {}) }, newId(), now), there, now);
      const done = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key: keyOf(made.next.id), expected: { present: false }, replacement: { present: true, value: made.next } });
      if (!done?.swapped) throw coded("conflict", "The collection could not be saved. Try again.");
      const clock = clockNow();
      return { collection: said(made.next, clock, {}, (await contents(ctx, made.next, clock)).items.length), added: made.paths, missing, undo: undoCreate(made.next) };
    },

    async "files.collection.create.undo.v1"(input: { id: string; changedAt: number }, ctx: WorkerCtx) {
      on(ctx);
      const c = await named(ctx, { id: String(input?.id ?? "") }), row = (await allStored(ctx)).find((r) => r.collection.id === c.id);
      if (!row || row.collection.changed !== input.changedAt) throw coded("conflict", `“${c.name}” was changed since it was made, so it was left as it is. Delete it on its own page in Files.`);
      const done = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key: row.key, expected: { present: true, value: row.raw }, replacement: { present: false } });
      if (!done?.swapped) throw coded("conflict", `“${c.name}” was changed just now, so it was left as it is.`);
      return { removed: true as const, name: c.name };
    },

    async "files.collection.add.v1"(input: Named & { paths: string[]; note?: string }, ctx: WorkerCtx) {
      on(ctx);
      const c = await named(ctx, input), paths = pathsOf(input.paths, 1), { there, missing } = await found(ctx, paths), now = Date.now(), note = cleanNote(input.note);
      if (!there.length) throw coded("not_found", `None of these are in the workspace: ${missing.slice(0, 5).join(", ")}. Nothing was added.`);
      let out = add(c, [], now);
      const done = await changeStored(ctx, c.id, (at) => { out = add(at, there.map((t) => ({ ...t, ...(note && !holds(at, t.path) ? { note } : {}) })), now); return out.paths.length ? out.next : undefined; });
      if (!done) throw coded("conflict", `“${c.name}” could not be changed just now. Try again.`);
      if (out.full && !out.paths.length) throw coded("conflict", `“${c.name}” is full: a collection holds up to ${MAX_ITEMS} items.`);
      return { collection: said(done.next, clockNow()), added: out.paths, already: there.map((t) => t.path).filter((p) => !out.paths.includes(p)), missing, ...(out.paths.length ? small(undoAdd(c, out.paths, now)) : {}) };
    },

    /** `addedAt`: as the undo of an add gives it. Only what that add put in is taken out, and only while it is as it was put there. */
    async "files.collection.remove.v1"(input: Named & { paths: string[]; addedAt?: number }, ctx: WorkerCtx) {
      on(ctx);
      const c = await named(ctx, input), paths = pathsOf(input.paths, 1), clock = clockNow(), back = input.addedAt !== undefined;
      const inIt = new Map((await contents(ctx, c, clock)).items.map(({ item }) => [item.from ?? item.path, item.path])), byRules = new Set([...inIt.values()].filter((p) => !holds(c, p)));
      const go = paths.flatMap((p) => { const at = inIt.get(p); return at && (!back || c.items.some((i) => i.path === at && i.at === input.addedAt)) ? [at] : []; });
      if (!go.length) throw coded(back ? "conflict" : "not_found", back ? `What was added to “${c.name}” was changed since, so it was left as it is.` : `None of these are in “${c.name}”. files.collection.read.v1 lists what is.`);
      const done = await changeStored(ctx, c.id, (at) => takeOut(at, go, byRules, Date.now()).next);
      if (!done) throw coded("conflict", `“${c.name}” could not be changed just now. Try again.`);
      return { collection: said(done.next, clock), removed: go, ...(back ? {} : small(undoRemove(c, go))) };
    },
  };
}
