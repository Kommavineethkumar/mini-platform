// The collections as they are on this Mini: the ready-made ones the current catalogue can fill, and the person's own.
import { useEffect, useMemo } from "preact/hooks";
import type { ContextsTree } from "@mini/types";
import type { ShellApp } from "../../../api/client";
import { allCollections, wireCollections, type Collection } from "../../../state/collections";
import { status } from "../../../state/store";
import { sourceLabel } from "../savedCatalog";
import { here, known, type Around, type Entry } from "./members";

export interface CollectionsHere extends Around {
  all: readonly Collection[];
  /** The name of an app this Mini knows; undefined for any other id. */
  names: ReadonlyMap<string, string>;
  tree: ContextsTree | undefined;
}
export function useCollectionsHere(entries: readonly Entry[], installed: readonly ShellApp[] | undefined, tree: ContextsTree | undefined): CollectionsHere {
  useEffect(wireCollections, []);
  const all = allCollections.value, availability = status.value?.capabilityAvailability;
  return useMemo(() => {
    const apps = new Map((installed ?? []).map((a) => [a.id, a]));
    const names = new Map([...entries.map((e) => [e.packageId, e.name] as const), ...[...apps.values()].map((a) => [a.id, a.manifest.name] as const)]);
    const ids = new Set(names.keys());
    return { all: all.filter((c) => known(c, ids)).map((c) => here(c, ids)), names, entries, apps, tree, availability, sourceName: (s: string) => sourceLabel(s, tree) };
  }, [all, entries, installed, tree, availability]);
}
