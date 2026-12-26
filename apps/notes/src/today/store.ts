// The days' notes on the worker's side: the day book in `storage.kv`, and Notes' own actions for the notes themselves.
import type { WorkerCtx } from "@mini/sdk/worker";
import { KEY_PREFIX, isTrashed, type Note, type NotesActions } from "../core";
import { DAY_KEY } from "./model";
import type { DayStore } from "./serve";

type Made = NotesActions["notes.create.v1"]["output"];
export interface DayStoreParts {
  read: (keys: string[]) => Promise<Map<string, unknown>>;
  all: () => Promise<Note[]>;
  /** The id of a note that several may be making at this moment. */
  together: (key: string) => Promise<string>;
  create: (text: string, id: string | undefined) => Promise<Made | null>;
  append: (id: string, text: string) => Promise<{ note: Made["note"]; undo?: Made["undo"] }> | { note: Made["note"]; undo?: Made["undo"] };
}

const isNote = (v: unknown): v is Note => !!v && typeof v === "object" && typeof (v as Note).id === "string" && typeof (v as Note).text === "string";

export function dayStore(ctx: WorkerCtx, expectedWorkspace: string | undefined, parts: DayStoreParts): DayStore {
  if (expectedWorkspace !== undefined && expectedWorkspace !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace to save."), { code: "conflict" });
  const get = async (key: string): Promise<unknown> => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? null;
  const read = async (ids: string[]) => {
    const found = ids.length ? await parts.read(ids.map((id) => KEY_PREFIX + id)) : new Map<string, unknown>();
    return new Map(ids.flatMap((id) => { const n = found.get(KEY_PREFIX + id); return isNote(n) ? [[id, n] as const] : []; }));
  };
  return {
    read, append: async (id, text) => parts.append(id, text),
    book: () => get(DAY_KEY),
    writeBook: async (was, next) => {
      try {
        return (await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { ...(expectedWorkspace === undefined ? {} : { expectedWorkspace }), checks: { [DAY_KEY]: was === null ? { present: false } : { present: true, value: was } }, entries: { [DAY_KEY]: next } }))?.swapped === true;
      } catch (e) {
        if (!/has no operation|unknown op/i.test(String((e as Error)?.message ?? e))) throw e;
        await ctx.cap("storage.kv", "set", { key: DAY_KEY, value: next });
        return true;
      }
    },
    all: async () => (await parts.all()).filter((n) => !isTrashed(n)),
    create: async (day, text) => {
      const agreed = await parts.together(`today.new:${day}`), there = (await read([agreed])).get(agreed);
      return parts.create(text, there && isTrashed(there) ? undefined : agreed);
    },
  };
}
