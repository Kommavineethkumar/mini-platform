// Narrow, stable views of the `pages` signal for the shell (perf plan #3).
// `pages` is one record for every tab, so reading it in a component re-renders that component whenever any tab
// changes. These selectors hand back the previous value while the part they look at is unchanged, so a background
// tab loading, or the active tab's progress ticking, does not wake the whole shell.
import { computed, type ReadonlySignal } from "@preact/signals";
import { pages, samePageInfo, type PageInfo } from "./pages";
import { activeTab } from "./state";

/** A computed that keeps returning its previous value while `same` says nothing changed, so subscribers stay quiet. */
export function stableComputed<T>(read: () => T, same: (a: T, b: T) => boolean): ReadonlySignal<T> {
  let last: { value: T } | null = null;
  return computed(() => {
    const value = read();
    if (last && same(last.value, value)) return last.value;
    last = { value };
    return value;
  });
}

const sameOptional = <T extends object>(eq: (a: T, b: T) => boolean) => (a: T | undefined, b: T | undefined) =>
  a === b || (!!a && !!b && eq(a, b));

/** The page shown in the active tab, without `progress` (only the load bar draws that; see `activeLoad`). */
export type ShellPage = Omit<PageInfo, "progress">;

export const activeShellPage: ReadonlySignal<ShellPage | undefined> = stableComputed(() => {
  const t = activeTab.value;
  const p = t ? pages.value[t.id] : undefined;
  if (!p) return undefined;
  const { progress: _progress, ...rest } = p;
  return rest;
}, sameOptional<ShellPage>((a, b) => samePageInfo(a as PageInfo, b as PageInfo)));

/** What the active tab's load bar needs. */
export type ActiveLoad = { loading: boolean; loadStart?: number; progress?: number };

export const activeLoad: ReadonlySignal<ActiveLoad> = stableComputed(() => {
  const t = activeTab.value;
  const p = t ? pages.value[t.id] : undefined;
  return { loading: !!p?.loading, loadStart: p?.loadStart, progress: p?.progress };
}, (a, b) => a.loading === b.loading && a.loadStart === b.loadStart && a.progress === b.progress);
