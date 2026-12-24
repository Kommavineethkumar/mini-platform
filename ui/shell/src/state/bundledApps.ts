// The apps that come with Mini (the local catalogue), read once per window: what "start by goal" can add when a goal's app is
// not installed yet. On its own, without the store, so the store may read it too.
import { signal } from "@preact/signals";
import type { CatalogEntry } from "@mini/types";
import { api } from "../api/client";

export type BundledApp = Pick<CatalogEntry, "packageId" | "version" | "source" | "name">;

/** By app id. Empty until it is read, and when it could not be. */
export const bundledApps = signal<ReadonlyMap<string, BundledApp>>(new Map());
let reading: Promise<void> | null = null;

/** Read the list once. A read that fails is tried again the next time someone asks. */
export function loadBundledApps(): Promise<void> {
  reading ??= (async () => { noteBundledApps(await api.catalog()); })().catch(() => { reading = null; });
  return reading;
}

/** Take the list from a catalogue that is already in hand (setup has read it). */
export function noteBundledApps(all: readonly CatalogEntry[]): void {
  bundledApps.value = new Map(all.filter((e) => e.source === "local").map((e) => [e.packageId, { packageId: e.packageId, version: e.version, source: e.source, name: e.name }]));
}

/** Test hook. */
export function resetBundledAppsForTest(): void { bundledApps.value = new Map(); reading = null; }
