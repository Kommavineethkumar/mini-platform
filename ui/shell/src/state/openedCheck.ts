// Before something from "Pick up again" opens (state/openedLately.ts): is it still there? A search has just heard from the
// thing's own app; this list may be weeks old. Notes, files and board tasks are looked up with their own app's read-only
// actions here; tabs, chats and files open in the Editor are what `checkHit` looks up already. Fails closed, as it does.
import type { InvokeResponse } from "@mini/types";
import { checkHit, type CheckDeps, type CheckedHit, type CrossHit } from "./crossSearch";

const rows = (out: unknown, key: string): Record<string, unknown>[] => {
  const v = (out as Record<string, unknown> | null)?.[key];
  return Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : [];
};
/** The host's answer that there is no such folder. */
const isMissing = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "not_found";
/** As many as each app gives at once. */
const LIST_MAX = 500, SEARCH_MAX = 200;

type Ask = (id: string, input: Record<string, unknown>) => Promise<unknown>;
/** Listed by Files in the folder it was in. */
const listed = async (h: CrossHit, ask: Ask): Promise<boolean> => {
  const path = h.ref ?? "", cut = path.lastIndexOf("/");
  try { return rows(await ask("files.list.v1", { path: cut > 0 ? path.slice(0, cut) : "", includeHidden: true }), "entries").some((f) => f.path === path); }
  catch (e) { if (isMissing(e)) return false; throw e; }
};
const HAS: Partial<Record<CrossHit["kind"], { noun: string; there: (h: CrossHit, ask: Ask) => Promise<boolean> }>> = {
  note: {
    noun: "note",
    there: async (h, ask) => {
      if (rows(await ask("notes.search.v1", { query: h.title, limit: SEARCH_MAX }), "notes").some((n) => n.id === h.ref)) return true;
      const all = rows(await ask("notes.list.v1", { limit: LIST_MAX }), "notes");
      if (all.some((n) => n.id === h.ref)) return true;
      // Not among the newest of a very long list, and not found by its name: it may only have a new name.
      if (all.length >= LIST_MAX) throw new Error("too many notes to tell");
      return false;
    },
  },
  file: { noun: "file", there: listed },
  folder: { noun: "folder", there: listed },
  task: {
    noun: "task",
    there: async (h, ask) => {
      const all = rows(await ask("teamboard.tasks.list.v1", { limit: LIST_MAX }), "tasks");
      if (all.some((t) => t.id === h.ref)) return true;
      if (all.length >= LIST_MAX) return rows(await ask("teamboard.tasks.list.v1", { query: h.title, limit: LIST_MAX }), "tasks").some((t) => t.id === h.ref);
      return false;
    },
  },
};

export async function checkOpened(h: CrossHit, deps: CheckDeps): Promise<CheckedHit> {
  const own = HAS[h.kind], ctx = deps.context();
  if (own && (h.workspace ?? "") === (ctx?.workspace ?? "")) {
    const ask: Ask = async (id, input) => {
      if (!deps.actions.some((a) => a.id === id && a.appId === h.appId && a.sideEffect === "none")) throw new Error(`${id} is not available`);
      const r: InvokeResponse = await deps.invoke({ action: id, input, ...(ctx ? { context: ctx } : {}) });
      if (r.status === "denied") throw r.error;
      if (r.status !== "ok") throw new Error(`${id} did not answer`);
      return r.output;
    };
    try {
      if (!(await own.there(h, ask))) return { ok: false, message: `"${h.title}" is no longer there. The ${own.noun} was moved or deleted.`, gone: true };
    } catch {
      return { ok: false, message: `Mini couldn't check that this ${own.noun} is still there, so it didn't open it.` };
    }
  }
  return checkHit(h, deps);
}
