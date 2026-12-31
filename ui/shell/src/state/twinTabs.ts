// Tabs that share a name ("Inbox", "Untitled document", a site that gives every page one title) look the same in a list. What tells them
// apart is where each one is: its address, said in the row's tooltip and name, and under the name where tabs are picked.
import { computed } from "@preact/signals";
import { sidebarLayoutEntries } from "./sidebar";
import { keyOf, type SbEntry } from "./sidebarModel";

const MAX = 120;

/** `github.com/mini/shell?tab=issues`: an address as a person reads it, or "" for one that says nothing. */
export function placeOf(url: string | undefined): string {
  if (!url) return "";
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    let rest = `${u.pathname}${u.search}${u.hash}`;
    try { rest = decodeURI(rest); } catch { /* not UTF-8: as it is written */ }
    const all = `${u.host.replace(/^www\./, "")}${rest === "/" ? "" : rest}`;
    return all.length > MAX ? `${all.slice(0, MAX - 1)}…` : all;
  } catch { return ""; }
}

/** The address of every tab whose name another tab here has too, by row key. None where the addresses are the same as well. */
export function twinPlaces(list: readonly SbEntry[]): ReadonlyMap<string, string> {
  const byName = new Map<string, SbEntry[]>();
  for (const e of list) {
    if (e.kind !== "tab" || e.redacted || e.private || !e.url) continue;
    const name = e.title.trim().toLowerCase(), same = byName.get(name);
    if (same) same.push(e); else byName.set(name, [e]);
  }
  const out = new Map<string, string>();
  for (const same of byName.values()) {
    if (same.length < 2 || new Set(same.map((e) => e.url)).size < 2) continue;
    for (const e of same) { const at = placeOf(e.url); if (at) out.set(keyOf(e), at); }
  }
  return out;
}

export const tabPlaces = computed(() => twinPlaces(sidebarLayoutEntries.value));
