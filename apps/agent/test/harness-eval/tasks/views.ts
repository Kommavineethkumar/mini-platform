/**
 * Actions an app answers from its screen (`handler: "ui"`): in Mini the shell opens that screen, hidden if need be, and asks it
 * there (ui/shell/src/frame/uiInvoke.ts). Here the app's own function answers, on what its screen would have around it.
 * An action that is not listed says what the host says when no screen answers, so a job never passes on a pretended success.
 */
import { join } from "node:path";
import { CollabConflictError } from "@mini/sdk";
import type { Actor } from "@mini/types";
import { vi } from "vitest";
import type { MemoryDisk } from "./disk";
import { APPS } from "./world";

export type Kv = Map<string, unknown>;
const ME = { id: "me", name: "You" };
type View = (kv: Kv, input: unknown, actor: Actor, disk: MemoryDisk) => Promise<unknown>;

/** The last version given out in a store: every write has a new one, as in a room. */
const versions = new WeakMap<Kv, number>();
/** A collaboration room as Schedule's screen holds it, kept where Schedule's worker reads it. A write that names a version (`ifSeq`) is refused when another one is there. */
function room(kv: Kv, prefix: string) {
  type Entry = { value: unknown; by: string; seq: number; at: number };
  type Given = { ifSeq?: number };
  const at = (id: string) => `${prefix}/e/${id}`, seqOf = (id: string) => (kv.get(at(id)) as Entry | undefined)?.seq ?? 0;
  const next = () => { const n = (versions.get(kv) ?? 0) + 1; versions.set(kv, n); return n; };
  const check = (id: string, o?: Given) => { if (o?.ifSeq !== undefined && o.ifSeq !== seqOf(id)) throw new CollabConflictError(get(id) as never); };
  const set = (id: string, value: unknown) => { const seq = next(); kv.set(at(id), JSON.parse(JSON.stringify({ value, by: "me", seq, at: Date.now() }))); return seq; };
  const get = (id: string) => { const v = kv.get(at(id)) as Entry | undefined; return v && { id, pending: false, ...v }; };
  return {
    get, entries: () => [...kv.keys()].filter((k) => k.startsWith(`${prefix}/e/`)).map((k) => get(k.slice(prefix.length + 3))!),
    update: async (id: string, value: unknown, o?: Given) => { check(id, o); return { id, seq: set(id, value), pending: false }; },
    remove: async (id: string, o?: Given) => { check(id, o); kv.delete(at(id)); return { seq: next(), pending: false }; },
    batch: async (ops: ({ op: "set" | "del"; id: string; value?: unknown } & Given)[], o?: { onApplied?: (i: number, seq: number) => void }) => {
      for (const op of ops) check(op.id, op);
      ops.forEach((op, i) => { if (op.op === "del") kv.delete(at(op.id)); o?.onApplied?.(i, op.op === "del" ? next() : set(op.id, op.value)); });
    },
  };
}

const schedule = async (file: string) => (await import(/* @vite-ignore */ join(APPS, "schedule/src", file))) as Record<string, any>;

export const VIEWS: Record<string, View> = {
  "schedule.event.create.v1": async (kv, input, actor) => {
    const [asked, { ONLY_ME_ROOM }] = await Promise.all([schedule("askedEvent.ts"), schedule("widgets.ts")]);
    const message = asked.aboutRefused(input, actor) ?? asked.fromRefused(input, actor);
    if (message) return { created: false, message };
    const made = await asked.createAsked(input, {
      me: ME, now: Date.now(), remindersOn: true, newId: () => crypto.randomUUID(), inScope: () => true, roomFor: () => room(kv, ONLY_ME_ROOM),
      plan: { hasPrivate: true, privateReadOnly: false, scopeKind: "workspace", roomReadOnly: false },
    });
    // As main.tsx has it: an app takes back what it added by its id, and anyone else is told how.
    return actor.kind === "app" ? made : (await schedule("askedChange.ts")).addedWayBack(made, before(kv));
  },
  "schedule.day.save.v1": async (kv, input) => {
    const [{ saveDay }, { expandEvents }] = await Promise.all([schedule("daySave.ts"), schedule("model.ts")]), own = room(kv, await onlyMe());
    const stored = own.entries().map((e) => ({ id: e.id, private: true, readOnly: false, value: e.value }));
    const { answer, written } = await saveDay(input, { me: ME, now: Date.now(), room: own, project: "", remindersOn: true, newId: () => crypto.randomUUID(), taking: (range: unknown) => expandEvents(stored, range) });
    return written.length ? { ...answer, ...await (await schedule("askedChange.ts")).planWayBack(written, before(kv)) } : answer;
  },
  "schedule.event.change.v1": async (kv, input, actor) => (await schedule("askedChange.ts")).changeAsked(input, { app: asking(actor), reads: actor.kind === "user" }, room(kv, await onlyMe()), before(kv), Date.now()),
  "schedule.event.remove.v1": async (kv, input, actor) => (await schedule("askedChange.ts")).removeAsked(input, asking(actor), room(kv, await onlyMe()), before(kv)),
  // As its screen has it (App.tsx): first what an ask changed, then what an app added.
  "schedule.event.undo.v1": async (kv, input, actor) => (await (await schedule("askedChange.ts")).putBackAsked(input, asking(actor), room(kv, await onlyMe()), before(kv))) ?? (await schedule("askedEvent.ts")).undoAsked(input, asking(actor), room(kv, await onlyMe())),
  "files.folder.read.v1": async (kv, input, _actor, disk) => (await folderReader()).as(kv, disk)(input),
};

const onlyMe = async (): Promise<string> => (await schedule("widgets.ts")).ONLY_ME_ROOM;
/** The app that asks for itself; null for the person and for the agent at work for them. */
const asking = (actor: Actor): string | null => (actor.kind === "app" ? actor.appId ?? "" : null);
/** How events were before an ask changed them, for the way back. */
const before = (kv: Kv) => ({ read: async () => (kv.get("schedule.asked.before.v1") ?? []) as unknown[], write: async (all: unknown[]) => { kv.set("schedule.asked.before.v1", all); } });

/**
 * Files' own reader of a folder, with the window it runs in (`mini`) made here: the files and storage are those of the call. Loaded
 * once, so `mini` looks up whose they are each time. A PDF needs a browser's own reader and is not read here.
 */
const ROOT = "$" + "{workspace}";
let reader: Promise<{ as: (kv: Kv, disk: MemoryDisk) => (input: unknown) => Promise<unknown> }> | undefined;
function folderReader() {
  reader ??= (async () => {
    let now: { kv: Kv; disk: MemoryDisk } | undefined;
    const here = () => now ?? (() => { throw new Error("Nobody is reading a folder"); })();
    const fs = (op: string, args: Record<string, unknown>) => here().disk.call(op, args) as Promise<Record<string, any>>;
    const mini = {
      context: { workspace: "home" }, cap: (_cap: string, op: string, args: Record<string, unknown>) => fs(op, args),
      fs: { stat: (path: string) => fs("stat", { path }), read: (path: string, o: object = {}) => fs("read", { path, ...o }), list: async (path: string) => (await fs("list", { path })).entries },
      kv: {
        get: async (key: string) => structuredClone(here().kv.get(key)), set: async (key: string, value: unknown) => { here().kv.set(key, structuredClone(value)); },
        list: async (prefix: string) => [...here().kv.keys()].filter((k) => k.startsWith(prefix)), delete: async (key: string) => { here().kv.delete(key); },
      },
    };
    const api = join(APPS, "files/src/api.ts");
    vi.doMock("@mini/sdk", async (real) => ({ ...(await real<object>()), mini }));
    vi.doMock(api, () => ({ explain: String, api: { list: async (at = "") => ({
      entries: (await fs("list", { path: at ? `${ROOT}/${at}` : ROOT })).entries.map((e: { name: string }) => ({ ...e, path: at ? `${at}/${e.name}` : e.name, hidden: e.name.startsWith("."), blocked: false })),
    }) } }));
    try {
      const { readFolder } = (await import(/* @vite-ignore */ join(APPS, "files/src/readfolder/read.ts"))) as { readFolder: (input: unknown, ctx: unknown) => Promise<unknown> };
      return { as: (kv, disk) => async (input) => { now = { kv, disk }; try { return await readFolder(input, { context: { workspace: "home" } }); } finally { now = undefined; } } };
    } finally { vi.doUnmock("@mini/sdk"); vi.doUnmock(api); }
  })();
  return reader;
}
