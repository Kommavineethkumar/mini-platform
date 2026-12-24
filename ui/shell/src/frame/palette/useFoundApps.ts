// The apps the launcher adds to its list for the words typed (getApps.ts): those here, and those in the catalogue on this computer.
import { signal } from "@preact/signals";
import { useCallback, useEffect, useMemo } from "preact/hooks";
import { needsComputer } from "@mini/types/needsComputer";
import { api } from "../../api/client";
import { goalsAfter } from "../goalCommands";
import { meantSearch } from "../../pages/library/findApps";
import type { RichEntry } from "../../pages/library/logic";
import type { PaletteItem } from "../../state/rank";
import { meantFirst, queryWords } from "../../state/appWords";
import { appById, catalogVersion, phoneMode } from "../../state/store";
import type { PaletteGroup } from "./bar";
import { MIN_CHARS, clearlyFound, getItem, gettable, isAsked, placeFound } from "./getApps";

type Offer = RichEntry & { manifest?: unknown };
/** The catalogue on this computer (no portal is asked), read when something is first typed and again once it has changed. */
const catalogue = signal<{ version: number; entries: Offer[] } | null>(null);
let reading: number | null = null;
export const forgetCatalogueForTest = (): void => { catalogue.value = null; reading = null; };
async function readCatalogue(version: number): Promise<void> {
  if (reading === version || catalogue.peek()?.version === version) return;
  reading = version;
  try { catalogue.value = { version, entries: ((await api.catalogWithStatus({ localOnly: true })).entries ?? []) as Offer[] }; }
  catch { /* nothing to offer: the Library itself says what is wrong */ }
  finally { if (reading === version) reading = null; }
}

/** `before` runs just before rows arrive late, so that the row a person is on stays the one they are on. */
export function useFoundApps({ on, q, all, before }: { on: boolean; q: string; all: readonly PaletteItem[]; before: () => void }): (groups: PaletteGroup[]) => PaletteGroup[] {
  const asked = on && q.trim().length >= MIN_CHARS && !isAsked(q);
  const version = catalogVersion.value;
  useEffect(() => { if (asked && catalogue.peek()?.version !== version) void readCatalogue(version).then(before); }, [asked, version]);
  const known = appById.value, phone = phoneMode.value, entries = catalogue.value?.entries;
  const found = useMemo(() => {
    if (!asked) return null;
    const rows = new Map(all.filter((i) => i.kind === "app").map((i) => [i.id, i]));
    const here = [...known.values()].flatMap((a) => (a.enabled && rows.has(`app:${a.id}`) ? [{ id: a.id, name: a.manifest.name, description: a.manifest.description }] : []));
    const away = gettable(entries ?? [], (id) => known.has(id)).filter((e) => !(phone && needsComputer(e.manifest)));
    // One slip in a word is read for what was meant, but only when neither here nor there has it as it is typed.
    const words = meantSearch([...here, ...away], q) ?? q;
    const mine = clearlyFound(here, words);
    const open = mine.flatMap((a) => rows.get(`app:${a.id}`) ?? []);
    // An app that is here and that most people mean by the word keeps its place above the goals, as one typed by name does.
    const meant = meantFirst(mine[0]?.id, queryWords(words)) ? open[0]?.id : undefined;
    const get = clearlyFound(away, words).map((e) => getItem(e, words));
    return open.length || get.length ? { open, get, meant } : null;
  }, [asked, q, all, known, entries, phone]);
  return useCallback((groups) => (found ? goalsAfter(placeFound(groups, found.open, found.get), found.meant) : groups), [found]);
}
