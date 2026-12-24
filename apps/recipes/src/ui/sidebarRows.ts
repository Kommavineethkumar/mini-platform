// The views' side of Recipes' sidebar rows (flow TAB-30; the worker publishes them, src/sidebar.ts): picking a row opens
// its recipe, and a row still saying Running long after its run must have ended (the worker was stopped mid-run) is set
// right when a view opens. Nothing here runs a recipe.
import type { SidebarEntry } from "@mini/types";
import { mini } from "@mini/sdk";
import { useEffect, useRef } from "preact/hooks";
import { RUNNING_STALE_MS, draftOfRow, recipeOfRow } from "../sidebar";

/** The running rows that are too old to be a live run, as they should read now: no spinner, no "Running". Pure, tested. */
export function settledRows(entries: readonly SidebarEntry[], now: number): SidebarEntry[] {
  return entries
    .filter((e) => recipeOfRow(e.id) && e.state?.loading && typeof e.lastActiveAt === "number" && now - e.lastActiveAt >= RUNNING_STALE_MS)
    .map(({ subtitle: _s, state, ...rest }) => {
      const { loading: _l, ...others } = state ?? {};
      return Object.keys(others).length ? { ...rest, state: others } : rest;
    });
}

/**
 * Answer `sidebar.activate` for a recipe's row with `open(recipeId)`, and settle stale running rows once. Quiet where the
 * host has no sidebar. `open` may change between renders; what it returns, if anything, is the answer (`{another}`). The
 * main view answers its drafts' rows itself (drafts.ts); the sidebar panel hands them on with `openDraft`.
 */
export function useSidebarRows(open: (recipeId: string) => unknown, openDraft?: (key: string) => void): void {
  const opener = useRef(open);
  opener.current = open;
  const draftOpener = useRef(openDraft);
  draftOpener.current = openDraft;
  useEffect(() => {
    const sidebar = mini.sidebar;
    if (!sidebar) return;
    let live = true;
    let off = () => {};
    try {
      off = sidebar.on("activate", ({ id }) => {
        const recipeId = recipeOfRow(id);
        if (recipeId) return opener.current(recipeId) ?? { opened: true };
        const draft = draftOfRow(id);
        if (!draft || !draftOpener.current) return { opened: false };
        draftOpener.current(draft);
        return { opened: true };
      });
    } catch { /* outside the shell */ }
    void Promise.resolve()
      .then(() => live ? sidebar.list() : undefined)
      .then((rows) => {
        if (!live) return;
        const fix = settledRows(rows ?? [], Date.now());
        if (fix.length) return sidebar.upsert(fix);
      })
      .catch(() => undefined);
    return () => { live = false; off(); };
  }, []);
}
