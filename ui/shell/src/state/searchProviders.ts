// The per-app switch for search providers (CONTRACT § 3.17). An app that declares `search` is asked whatever the person
// types in Mini's search, so each such app has one switch on its Library page ("Answers Mini's search"). The choices are
// one core setting: the ids of the apps switched off. `searchProvidersOff` is null until that setting has been read, and
// while it is null only what came with Mini is asked (`searchSources`).
import { signal } from "@preact/signals";
import { api } from "../api/client";
import { eventTaps } from "./store";

export const SEARCH_OFF_KEY = "search.providersOff";
const OFF_MAX = 500;
const ID_MAX = 200;

export const searchProvidersOff = signal<ReadonlySet<string> | null>(null);

/** The apps switched off, from the core settings. Anything that is not a list of ids reads as none. */
export function searchOffFrom(settings: Record<string, unknown> | null | undefined): Set<string> {
  const raw = settings?.[SEARCH_OFF_KEY];
  const ids = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= ID_MAX) : [];
  return new Set(ids.slice(0, OFF_MAX));
}

/** The list to store after one app's switch changed: sorted, without repeats. */
export function withSearchProvider(off: ReadonlySet<string>, appId: string, on: boolean): string[] {
  const next = new Set(off);
  if (on) next.delete(appId);
  else next.add(appId);
  return [...next].sort();
}

let loading: Promise<void> | null = null;

/** Read the choices once (and again after `settings.changed`). A failed read leaves the last known answer, or null. */
export function loadSearchProviders(again = false): Promise<void> {
  if (loading && !again) return loading;
  const mine = api.coreSettings().then((s) => { searchProvidersOff.value = searchOffFrom(s); }).catch(() => { if (loading === mine) loading = null; });
  loading = mine;
  return mine;
}

/** Switch one app's search provider on or off. Reads the stored list first, so a choice made in another window is kept. */
export async function setSearchProvider(appId: string, on: boolean): Promise<void> {
  const stored = searchOffFrom(await api.coreSettings());
  const list = withSearchProvider(stored, appId, on);
  await api.saveCoreSettings({ [SEARCH_OFF_KEY]: list });
  searchProvidersOff.value = new Set(list);
}

eventTaps.add((ev) => {
  if (ev.type === "settings.changed") void loadSearchProviders(true);
});
