// Settings › Privacy and security › Apps, the pure half: what each app may use, from the grants it holds (common/touchMap.ts, so this page
// and an app's own page in the Library never disagree), and the space it takes, from what the host measured (`GET /api/v1/apps/storage`).
import type { Grant } from "@mini/types";
import { USE_WINDOW_DAYS, agentUse, acrossApps, andList, heldLines, holdersText, inSentence, lastUsedText, touchAreas, type AcrossApp, type AgentUse, type CapUse, type Holder, type TouchTile, type UseRow } from "../common/touchMap";
import { bytes } from "../common/format";

/** One app's space as the host measured it, in bytes. */
export interface AppSpace { id: string; savedItems: number; savedBytes: number; filesBytes: number; serverBytes: number; copiesBytes: number }
export interface SpaceRead { apps: readonly AppSpace[]; removed: { apps: number; bytes: number } }

export type PartId = "saved" | "files" | "server" | "copies" | "removed";
export interface SpacePart { id: PartId; label: string; bytes: number; note?: string }

/** Something an app may use now. `holder` says how it came to, and what a Revoke would take. */
export interface Reach { tile: TouchTile; holder: Holder; use?: CapUse }
export interface AppUse { id: string; name: string; enabled: boolean; reaches: Reach[]; /** What Mini allows every app without asking. */ automatic: string[]; parts?: SpacePart[]; total?: number }
export interface PermissionUse { tile: TouchTile; holders: { holder: Holder; use?: CapUse }[] }

const items = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "item" : "items"}`;
export const PART_LABEL: Readonly<Record<PartId, string>> = {
  saved: "Saved in the apps", files: "The apps themselves", server: "Data of their own servers", copies: "Copies kept before updates", removed: "Left from removed apps",
};

/** The parts of one app's space, those that take any. */
export function spaceParts(s: AppSpace): SpacePart[] {
  return ([
    { id: "saved", label: "What it saved", bytes: s.savedBytes, note: s.savedItems ? items(s.savedItems) : undefined },
    { id: "files", label: "The app itself", bytes: s.filesBytes },
    { id: "server", label: "Its own server's data", bytes: s.serverBytes },
    { id: "copies", label: "Copies kept before updates", bytes: s.copiesBytes },
  ] satisfies SpacePart[]).filter((p) => p.bytes > 0);
}

/** Every app here with what it may use and its space. `activity` holds the calls agents made: Mini keeps no record of an app's own use. */
export function appUses(apps: readonly (AcrossApp & { enabled: boolean })[], grants: readonly Grant[], space: SpaceRead | null, use: (appId: string) => AgentUse | undefined): AppUse[] {
  const across = acrossApps(apps, grants), sizes = new Map(space?.apps.map((s) => [s.id, s]));
  return apps.map((a): AppUse => {
    const lit = touchAreas(heldLines(a.asked, grants.filter((g) => g.appId === a.id)).filter((l) => l.id !== "shell.sidebar")).flatMap((x) => x.tiles).filter((t) => t.state === "lit");
    const used = use(a.id);
    const reaches = lit.filter((t) => !t.autoGranted).flatMap((tile): Reach[] => {
      const holder = across.byCap[tile.id]?.holders.find((h) => h.appId === a.id);
      return holder ? [{ tile, holder, use: used?.byCap[tile.id] }] : [];
    });
    const s = sizes.get(a.id), parts = s && spaceParts(s);
    return {
      id: a.id, name: a.name, enabled: a.enabled, automatic: lit.filter((t) => t.autoGranted).map((t) => t.name),
      reaches: reaches.sort((x, y) => Number(y.tile.amber) - Number(x.tile.amber)),
      ...(parts ? { parts, total: parts.reduce((n, p) => n + p.bytes, 0) } : {}),
    };
  });
}

/** The same the other way round: each thing apps may use, and the apps that may. In the map's order, sensitive ones first. */
export function permissionUses(rows: readonly AppUse[]): PermissionUse[] {
  const by = new Map<string, PermissionUse>();
  for (const a of rows) for (const r of a.reaches) {
    const p = by.get(r.tile.id) ?? { tile: r.tile, holders: [] };
    p.holders.push({ holder: r.holder, use: r.use });
    by.set(r.tile.id, p);
  }
  const order = touchAreas([]).flatMap((x) => x.tiles.map((t) => t.id));
  const at = (id: string) => { const i = order.indexOf(id); return i < 0 ? order.length : i; };
  for (const p of by.values()) p.holders.sort((x, y) => x.holder.name.localeCompare(y.holder.name));
  return [...by.values()].sort((x, y) => Number(y.tile.amber) - Number(x.tile.amber) || at(x.tile.id) - at(y.tile.id));
}

export type SortBy = "space" | "name" | "access";
export const SORTS: readonly { value: SortBy; label: string }[] = [{ value: "space", label: "Most space first" }, { value: "access", label: "Most access first" }, { value: "name", label: "By name" }];
export function sortApps(rows: readonly AppUse[], by: SortBy): AppUse[] {
  const sensitive = (a: AppUse) => a.reaches.filter((r) => r.tile.amber).length;
  const first = (x: AppUse, y: AppUse) => (by === "space" ? (y.total ?? -1) - (x.total ?? -1) : by === "access" ? sensitive(y) - sensitive(x) || y.reaches.length - x.reaches.length : 0);
  return [...rows].sort((x, y) => first(x, y) || x.name.localeCompare(y.name));
}

/** The line under an app's name. */
export const reachLine = (a: AppUse): string => {
  const amber = a.reaches.filter((r) => r.tile.amber).length;
  const what = a.reaches.length ? `Can use ${holdersText(a.reaches.map((r) => r.tile.name))}` : "Uses nothing outside itself";
  return [a.enabled ? "" : "Turned off", what, amber ? `${amber} sensitive` : ""].filter(Boolean).join(" · ");
};
export const automaticLine = (a: AppUse): string => (a.automatic.length ? `Mini allows ${andList(a.automatic.map(inSentence))} without asking.` : "");

/** "Last used by an agent: Today, 10:42." Nothing for one no agent used: the list says that once (`unusedLine`). */
export const usedLine = (use: CapUse | undefined): string => (use ? `${lastUsedText(use.last)}.` : "");
/** Said once under a list of accesses: none, or the rest, went without an agent's use. */
export function unusedLine(uses: readonly (CapUse | undefined)[]): string {
  const idle = uses.filter((u) => !u).length;
  if (!idle) return "";
  const when = `in the last ${USE_WINDOW_DAYS} days`;
  return idle < uses.length ? `No agent used the ${idle === 1 ? "other one" : `other ${idle}`} ${when}.` : `No agent used ${uses.length === 1 ? "this" : "any of these"} ${when}.`;
}

/** What agents used through one app, from the calls the host logged. */
export function useByApp(rows: readonly (UseRow & { appId?: string })[], now: number): (appId: string) => AgentUse {
  const own = new Map<string, UseRow[]>();
  for (const r of rows) if (r.appId) own.set(r.appId, [...(own.get(r.appId) ?? []), r]);
  return (id) => agentUse(own.get(id) ?? [], now);
}

/** All the space by what it is, the biggest first; what removed apps left comes last. */
export function spaceTotals(rows: readonly AppUse[], space: SpaceRead): { total: number; parts: SpacePart[] } {
  const sum = (id: PartId) => rows.reduce((n, a) => n + (a.parts?.find((p) => p.id === id)?.bytes ?? 0), 0);
  const parts = (["saved", "files", "server", "copies"] as const).map((id): SpacePart => ({ id, label: PART_LABEL[id], bytes: sum(id) })).filter((p) => p.bytes > 0).sort((x, y) => y.bytes - x.bytes);
  if (space.removed.bytes > 0) parts.push({ id: "removed", label: PART_LABEL.removed, bytes: space.removed.bytes, note: `${space.removed.apps} ${space.removed.apps === 1 ? "app" : "apps"}` });
  return { total: parts.reduce((n, p) => n + p.bytes, 0), parts };
}

/** "48 MB", in two pieces for the big figure. */
export function bigSize(n: number): [figure: string, unit: string] {
  const [figure = "", unit = ""] = bytes(n).split(" ");
  return [figure, unit];
}
