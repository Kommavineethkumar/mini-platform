// The apps of a collection as they stand here: installed, with an update, to add, or not to be had and why. Pure, unit tested.
import type { ShellApp } from "../../../api/client";
import type { Collection } from "../../../state/collections";
import { missingFor, missingLine } from "../appTags";
import { blockLine } from "../blockLine";
import { isEnginePack, type RichEntry } from "../logic";
import type { WithSaved } from "../savedCatalog";

export type Entry = WithSaved<RichEntry>;
export type MemberState = "here" | "update" | "add" | "unable";
export interface Member {
  id: string; name: string; state: MemberState; entry?: Entry; app?: ShellApp;
  /** Why it can't be added with the others, or what is wrong with the one that is here. */
  note?: string;
  /** Adding it is possible after all, by itself: its own window says what will not work. */
  alone?: boolean;
}
export interface Around { entries: readonly Entry[]; apps: ReadonlyMap<string, ShellApp>; availability?: Parameters<typeof missingFor>[1]; sourceName: (source: string) => string }

export function memberOf(id: string, a: Around): Member {
  const app = a.apps.get(id);
  // One package can be offered by several places: the one that can be added now, else the first.
  const offers = a.entries.filter((e) => e.packageId === id), entry = offers.find((e) => e.installed) ?? offers.find((e) => !e.savedAt) ?? offers[0];
  const name = app?.manifest.name ?? entry?.name ?? id;
  const base = { id, name, ...(entry ? { entry } : {}), ...(app ? { app } : {}) };
  const block = entry ? blockLine(entry, app) : undefined, blocked = block ? `${block.who} ${block.line}` : undefined;
  if (app || entry?.installed) return { ...base, state: entry?.updateAvailable && (!block || block.update) ? "update" : "here", ...(blocked ? { note: blocked } : {}) };
  if (!entry) return { ...base, state: "unable", note: "Not in your Library now." };
  if (blocked) return { ...base, state: "unable", note: blocked };
  if (isEnginePack(entry)) return { ...base, state: "unable", note: "Set it up in Settings › Advanced › Browser engine." };
  if (entry.savedAt) return { ...base, state: "unable", note: `Can’t be added while ${a.sourceName(entry.source)} is offline.` };
  const missing = missingFor(entry, a.availability);
  if (missing.length) return { ...base, state: "unable", note: missingLine(missing), alone: true };
  return { ...base, state: "add" };
}

/** Whether there is anything of it to show: the person's own always, a ready-made one from two apps on. */
export const known = (c: Pick<Collection, "mine" | "apps">, ids: ReadonlySet<string>): boolean => c.mine || c.apps.filter((id) => ids.has(id)).length > 1;

/** A ready-made collection shows only the apps that are to be had here; the person's own keeps them all. */
export const here = (c: Collection, ids: ReadonlySet<string>): Collection => (c.mine ? c : { ...c, apps: c.apps.filter((id) => ids.has(id)) });

const many = (n: number, one = "app") => `${n} ${n === 1 ? one : `${one}s`}`;
/** The small line of a cover: "5 apps · 2 installed". */
export function countWords(apps: readonly string[], installed: ReadonlyMap<string, unknown>): string {
  const n = apps.filter((id) => installed.has(id)).length;
  return !apps.length ? "No apps yet" : n === apps.length ? (n === 1 ? "1 app, installed" : `${n} apps, all installed`) : `${many(apps.length)}${n ? ` · ${n} installed` : ""}`;
}
export const appsWord = many;
