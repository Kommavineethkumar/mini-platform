// "What it can touch" (design hub top ten #8): the capabilities an app asks for, laid out as fixed tiles grouped by
// the area of Mini or the computer they reach. Pure data over capabilityInfo; CapabilityMap.tsx draws it.
import type { CapabilityRequest, Grant } from "@mini/types";
import { capabilityInfo, constraintsOf, type CapInfo } from "./capabilities";

/** One fixed tile: a capability id, its short name on the map and its icon. */
export interface TouchTileDef { id: string; name: string; icon: string }
export interface TouchAreaDef { id: string; name: string; tiles: readonly TouchTileDef[] }

/** Tiles are fixed: a new capability needs a new tile here (until then it shows under "Other"). */
export const TOUCH_AREAS: readonly TouchAreaDef[] = [
  { id: "files", name: "Files and data", tiles: [
    { id: "host.fs", name: "Files", icon: "folder" },
    { id: "host.git", name: "Git", icon: "branch" },
    { id: "storage.kv", name: "Its own storage", icon: "db" },
    { id: "storage.docs", name: "Its own search", icon: "search" },
  ] },
  { id: "computer", name: "This computer", tiles: [
    { id: "host.pty", name: "Terminal", icon: "term" },
    { id: "host.process", name: "Run programs", icon: "play" },
    { id: "device.microphone", name: "Microphone", icon: "mic" },
    { id: "speech", name: "Speech models", icon: "speaker" },
    { id: "system.read", name: "Resource use", icon: "chart" },
    { id: "host.metrics", name: "Mini's resource use", icon: "cpu" },
  ] },
  { id: "network", name: "Out there", tiles: [
    { id: "net.fetch", name: "Network", icon: "globe" },
    { id: "host.webview", name: "Web pages", icon: "window" },
    { id: "model", name: "AI models", icon: "wand" },
    { id: "portal.api", name: "Portal", icon: "org" },
  ] },
  { id: "people", name: "People and messages", tiles: [
    { id: "collab.messages", name: "Team messages", icon: "mail" },
    { id: "notify", name: "Notifications", icon: "bell" },
  ] },
  { id: "mini", name: "Inside Mini", tiles: [
    { id: "vault", name: "Vault", icon: "key" },
    { id: "browser.data", name: "Browser data", icon: "bookmark" },
    { id: "activity.read", name: "Activity log", icon: "history" },
    { id: "actions.invoke", name: "Other apps' actions", icon: "puzzle" },
    { id: "shell.views", name: "Open other apps", icon: "layers" },
    { id: "schedule", name: "Schedule", icon: "clock" },
  ] },
];

const KNOWN = new Set(TOUCH_AREAS.flatMap((a) => a.tiles.map((t) => t.id)));

/** What the map is told about one capability the app asks for (or holds). */
export interface TouchLine {
  id: string;
  constraints?: unknown;
  reason?: string;
  /** Lit: the app can reach it. False for a line the person switched off in the review. */
  on: boolean;
  /** New in this update. */
  isNew?: boolean;
  autoGranted?: boolean;
  perUse?: boolean;
}

export type TileState = "lit" | "off" | "dim";

export interface TouchTile extends TouchTileDef {
  state: TileState;
  /** Sensitive and lit: drawn amber. */
  amber: boolean;
  isNew: boolean;
  autoGranted: boolean;
  perUse: boolean;
  reason?: string;
  info: CapInfo;
  /** The asked-for line, when there is one. */
  asked: boolean;
}

export interface TouchArea { id: string; name: string; tiles: TouchTile[] }

const infoFor = (l: TouchLine | undefined, id: string): CapInfo =>
  capabilityInfo(id, l ? ({ ...((l.constraints as object) ?? {}), reason: l.reason } as Partial<CapabilityRequest>) : {});

/** Every fixed tile, each lit, off or dim for these lines; asked-for capabilities with no tile go under "Other". */
export function touchAreas(lines: readonly TouchLine[]): TouchArea[] {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const tile = (d: TouchTileDef): TouchTile => {
    const l = byId.get(d.id);
    const info = infoFor(l, d.id);
    const state: TileState = !l ? "dim" : l.on ? "lit" : "off";
    return { ...d, state, amber: state === "lit" && info.sensitive, isNew: Boolean(l?.isNew), autoGranted: Boolean(l?.autoGranted), perUse: Boolean(l?.perUse), reason: l?.reason || undefined, info, asked: Boolean(l) };
  };
  const areas: TouchArea[] = TOUCH_AREAS.map((a) => ({ id: a.id, name: a.name, tiles: a.tiles.map(tile) }));
  const other = lines.filter((l) => !KNOWN.has(l.id));
  if (other.length) areas.push({ id: "other", name: "Other", tiles: other.map((l) => tile({ id: l.id, name: infoFor(l, l.id).title, icon: "box" })) });
  return areas;
}

/** The words a screen reader hears for a tile after its name and sentence. */
export function tileStatus(t: TouchTile, mode: "review" | "installed"): string {
  if (t.state === "dim") return "Out of reach.";
  const parts: string[] = [];
  if (t.state === "off") parts.push("Off: it will not get this.");
  if (t.amber) parts.push("Sensitive.");
  if (t.isNew) parts.push("New in this update.");
  if (t.perUse) parts.push("Asks you each time.");
  if (t.autoGranted) parts.push("Automatic.");
  if (t.reason) parts.push(`Why: ${t.reason.replace(/[.\s]+$/, "")}.`);
  if (mode === "installed" && t.state === "lit") parts.push("Press to revoke.");
  return parts.join(" ");
}

/** An installed app's map: lit for what it holds now (a grant that is not a denial), dim for the rest. */
export function heldLines(asked: readonly CapabilityRequest[], grants: readonly Pick<Grant, "capability" | "decision" | "constraints">[]): TouchLine[] {
  const held = grants.filter((g) => g.decision !== "deny");
  const ids = [...new Set(held.map((g) => g.capability))];
  return ids.map((id) => {
    const c = asked.find((x) => x.id === id);
    const g = held.find((x) => x.capability === id);
    return { id, constraints: c ? constraintsOf(c) : g?.constraints, reason: c?.reason, on: true };
  });
}

/** The grants a press on a lit tile revokes: everything held for that capability (denials stay). */
export const grantsToRevoke = <G extends Pick<Grant, "id" | "capability" | "decision">>(grants: readonly G[], id: string): G[] =>
  grants.filter((g) => g.capability === id && g.decision !== "deny");

/** The tile name for a capability id (for toasts and labels). */
export const tileName = (id: string): string => TOUCH_AREAS.flatMap((a) => a.tiles).find((t) => t.id === id)?.name ?? capabilityInfo(id).title;
