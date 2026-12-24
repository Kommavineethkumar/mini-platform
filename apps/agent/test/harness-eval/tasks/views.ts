/**
 * Actions an app answers from its screen (`handler: "ui"`): in Mini the shell opens that screen, hidden if need be, and asks it
 * there (ui/shell/src/frame/uiInvoke.ts). Here the app's own function answers, on what its screen would have around it.
 * An action that is not listed says what the host says when no screen answers, so a job never passes on a pretended success.
 */
import { join } from "node:path";
import type { Actor } from "@mini/types";
import { vi } from "vitest";
import type { MemoryDisk } from "./disk";
import { APPS } from "./world";

export type Kv = Map<string, unknown>;
type View = (kv: Kv, input: unknown, actor: Actor, disk: MemoryDisk) => Promise<unknown>;

/** The last number a room gave, which it never gives again. */
const lastSeq = new WeakMap<Kv, number>();
/** A collaboration room as Schedule's screen holds it, kept where Schedule's worker reads it. */
function room(kv: Kv, prefix: string) {
  type Entry = { value: unknown; by: string; seq: number; at: number };
  const next = () => { const seq = (lastSeq.get(kv) ?? kv.size) + 1; lastSeq.set(kv, seq); return seq; };
  return {
    entries: () => [...kv].filter(([k]) => k.startsWith(`${prefix}/e/`)).map(([k, v]) => ({ id: k.slice(prefix.length + 3), pending: false, ...(v as Entry) })),
    update: async (id: string, value: unknown) => { const seq = next(); kv.set(`${prefix}/e/${id}`, JSON.parse(JSON.stringify({ value, by: "me", seq, at: Date.now() }))); return { seq, pending: false }; },
    remove: async (id: string, _when?: unknown) => { kv.delete(`${prefix}/e/${id}`); return { seq: next(), pending: false }; },
  };
}

const schedule = async (file: string) => (await import(/* @vite-ignore */ join(APPS, "schedule/src", file))) as Record<string, any>;

export const VIEWS: Record<string, View> = {
  "schedule.event.create.v1": async (kv, input, actor) => {
    const [asked, { ONLY_ME_ROOM }] = await Promise.all([schedule("askedEvent.ts"), schedule("widgets.ts")]);
    const message = asked.aboutRefused(input, actor) ?? asked.fromRefused(input, actor);
    if (message) return { created: false, message };
    const made = await asked.createAsked(input, {
      me: { id: "me", name: "You" }, now: Date.now(), remindersOn: true, newId: () => crypto.randomUUID(), inScope: () => true, roomFor: () => room(kv, ONLY_ME_ROOM),
      plan: { hasPrivate: true, privateReadOnly: false, scopeKind: "workspace", roomReadOnly: false },
    });
    // As main.tsx has it: an app takes back what it added by its id, and anyone else is told how.
    return actor.kind === "app" ? made : (await schedule("askedChange.ts")).addedWayBack(made, before(kv));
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
