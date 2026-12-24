// Unsaved work in Recipes' main view: a recipe being written or changed in the Editor has a row in Mini's sidebar ("Not saved
// yet") and is kept in Recipes' own storage, so it comes back after its view is gone (closed, let go to save memory, or Mini
// restarted). The row and the kept draft go when the person saves or discards it. A view that holds unsaved work of any kind
// is never taken over by a row's press, the plus or another app's hand-off: what was asked for opens in a view of its own.
// Only the main view owns drafts; the recipe rows are sidebarRows.ts.
import { mini } from "@mini/sdk";
import { type OpenItems, openItems } from "@mini/sdk/openItems";
import { useEffect, useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { KEY, newId } from "../core";
import { DRAFT_ROW, draftOfRow } from "../sidebar";
import type { RecipeForm } from "./Editor";

/** A draft as it is kept. `recipeId`: the recipe it changes; none for a new one. */
export interface KeptDraft { recipeId?: string; /** The recipe a new one was copied from ("Make it my own"). */ copyOf?: string; title: string; form: RecipeForm; at: number }
type DraftKv = Pick<typeof mini.kv, "get" | "set" | "delete">;

/** The key of a recipe not saved before. A recipe's own id never holds a colon. */
export const newDraftKey = (): string => `new:${newId("d")}`;

const isDraft = (d: unknown): d is KeptDraft => {
  const form = (d as KeptDraft | null | undefined)?.form;
  return !!form && [form.title, form.description, form.prompt].every((x) => typeof x === "string") && [form.inputs, form.steps, form.picked].every(Array.isArray);
};

/** Keeps drafts, one write at a time and in order, a moment after the last change. A failed write leaves the draft in its view. */
export function draftKeeper(kv: () => DraftKv, waitMs = 400) {
  let next: { key: string; draft: KeptDraft } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let line: Promise<unknown> = Promise.resolve();
  const inTurn = (fn: () => Promise<unknown>) => { line = line.then(fn).catch(() => undefined); return line; };
  const flush = () => {
    clearTimeout(timer);
    const n = next;
    next = null;
    return n ? inTurn(() => kv().set(KEY.draft + n.key, n.draft)) : line;
  };
  return {
    flush,
    keep(key: string, draft: KeptDraft) {
      if (next && next.key !== key) void flush();
      next = { key, draft };
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), waitMs);
    },
    drop(key: string) {
      if (next?.key === key) { next = null; clearTimeout(timer); }
      return inTurn(() => kv().delete(KEY.draft + key));
    },
    /** Rejects when the storage can't be read, which is not the same as no draft. */
    async read(key: string): Promise<KeptDraft | undefined> {
      await flush();
      const d = await kv().get<unknown>(KEY.draft + key);
      return isDraft(d) ? d : undefined;
    },
  };
}

/** Tell the view whether this panel holds work that would be lost if something else took its place. */
export function useHeld(held: boolean, onHeld?: (held: boolean) => void): void {
  const tell = useRef(onHeld);
  tell.current = onHeld;
  useLayoutEffect(() => {
    tell.current?.(held);
    return () => tell.current?.(false);
  }, [held]);
}

export interface DraftsHost {
  /** Does this view hold unsaved work, a draft or anything else? */
  held(): boolean;
  /** Show a kept draft in this view, which holds nothing. */
  open(key: string, draft: KeptDraft): void;
  /** Start a new recipe in this view, which holds nothing. */
  create(): void;
  /** Ask the person whether to discard the draft on screen. */
  ask(): void;
}

export interface Drafts {
  /** The Editor's words changed. `null`: they are as saved. */
  changed(key: string, draft: Omit<KeptDraft, "at"> | null): void;
  /** Saved or discarded. */
  drop(key: string): void;
  /** Show a kept draft: here, or in another view while this one holds something. False when it is not there any more. */
  open(key: string): Promise<boolean>;
  read(key: string): Promise<KeptDraft | undefined>;
  shown(): string | null;
}

/** Open `params` in a view of their own; this one stays as it is. */
export const openAnother = (params: object): void => { mini.ui.openView({ view: "main", params, newInstance: true }); };

const sidebarApi = () => { try { return mini.sidebar; } catch { return undefined; } };
const notSaved = (title: string) => mini.ui.toast(`“${title}” is not saved yet. Open it to save or discard it.`);

export function useDrafts(host: DraftsHost): Drafts {
  const h = useRef(host);
  h.current = host;
  const items = useRef<OpenItems | null>(null);
  const drafts = useMemo(() => {
    const keeper = draftKeeper(() => mini.kv);
    let mine: string | null = null, title = "";
    const api: Drafts & { flush: typeof keeper.flush; title(): string } = {
      changed(key, draft) {
        if (!draft) { api.drop(key); return; }
        // Without a sidebar there is no row to come back by, so nothing is kept.
        if (!items.current) return;
        mine = key;
        title = draft.title;
        keeper.keep(key, { ...draft, at: Date.now() });
        items.current.show({ key, title, subtitle: "Not saved yet" });
      },
      drop(key) {
        if (mine !== key) return;
        mine = null;
        void keeper.drop(key);
        items.current?.forget(key);
      },
      async open(key) {
        if (mine === key) return true;
        const draft = await keeper.read(key);
        if (!draft) { items.current?.forget(key); return false; }
        if (h.current.held()) openAnother({ draft: key });
        else { mine = key; h.current.open(key, draft); }
        return true;
      },
      read: keeper.read,
      flush: keeper.flush,
      shown: () => mine,
      title: () => title,
    };
    return api;
  }, []);

  useEffect(() => {
    const sidebar = sidebarApi();
    if (!sidebar) return;
    /** What openItems does not know: this view may hold work that has no row, and a draft no view shows is not dropped by a close. */
    const first = async (command: string, id: unknown): Promise<unknown> => {
      if (command === "create") return h.current.held() ? { another: { edit: "new" } } : undefined;
      const key = draftOfRow(id);
      if (!key || key === drafts.shown()) return undefined;
      if (command === "activate") return h.current.held() ? { another: { draft: key } } : undefined;
      const kept = command === "close" ? await drafts.read(key) : undefined;
      if (!kept) return undefined;
      // The sidebar hid the row on the press: say it again.
      const row = (await sidebar.list()).find((r) => r.id === id);
      if (row) await sidebar.upsert([row]);
      notSaved(kept.title);
      return { closed: false };
    };
    const on = (command: "activate", fn: (args: { id: string }) => unknown) =>
      sidebar.on(command, async (args) => (await first(command, args?.id)) ?? fn(args));
    try {
      items.current = openItems({
        sidebar: { upsert: (e) => sidebar.upsert(e), remove: (ids) => sidebar.remove(ids), list: () => sidebar.list(), on: on as typeof sidebar.on },
        instance: mini.view.instance,
      }, {
        prefix: DRAFT_ROW,
        open: (key) => drafts.open(key),
        params: (key) => ({ draft: key }),
        close: () => { if (mini.visible) h.current.ask(); else notSaved(drafts.title()); return false; },
        free: () => !h.current.held(),
        create: () => h.current.create(),
        createParams: { edit: "new" },
      });
    } catch { /* outside the shell */ }
    const off = mini.on("lifecycle", ({ state }) => { if (state === "active") items.current?.again(); else void drafts.flush(); });
    return () => { off(); void drafts.flush(); items.current?.stop(); items.current = null; };
  }, [drafts]);
  return drafts;
}
