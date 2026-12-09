// "What it can touch" (design hub top ten #8): the capabilities an app asks for, laid out as fixed tiles grouped by
// the area of Mini or the computer they reach. Pure data over capabilityInfo; CapabilityMap.tsx draws it.
import type { CapabilityRequest, Grant } from "@mini/types";
import { capabilityInfo, constraintsOf, type CapInfo } from "./capabilities";
import { clock, dayHeading } from "./format";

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
    { id: "condense", name: "Shorten text", icon: "wand" },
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
  const lines: TouchLine[] = ids.map((id) => {
    const c = asked.find((x) => x.id === id);
    const g = held.find((x) => x.capability === id);
    return { id, constraints: c ? constraintsOf(c) : g?.constraints, reason: c?.reason, on: true };
  });
  // The host grants these without a review and keeps no grant row for them, so an app that declares one can reach it
  // even though the Granted table does not list it. Lit and marked Automatic; there is nothing to revoke.
  const denied = new Set(grants.filter((g) => g.decision === "deny").map((g) => g.capability));
  for (const c of asked) {
    if (!AUTO_GRANTED.has(c.id) || denied.has(c.id) || ids.includes(c.id)) continue;
    lines.push({ id: c.id, constraints: constraintsOf(c), reason: c.reason, on: true, autoGranted: true });
  }
  return lines;
}

/** Capabilities the host grants without asking (`AUTO_GRANTED` in mini-contract). */
export const AUTO_GRANTED: ReadonlySet<string> = new Set(["storage.kv", "storage.docs", "notify", "shell.sidebar"]);

/** The grants a press on a lit tile revokes: everything held for that capability (denials stay). */
export const grantsToRevoke = <G extends Pick<Grant, "id" | "capability" | "decision">>(grants: readonly G[], id: string): G[] =>
  grants.filter((g) => g.capability === id && g.decision !== "deny");

/** The tile name for a capability id (for toasts and labels). */
export const tileName = (id: string): string => TOUCH_AREAS.flatMap((a) => a.tiles).find((t) => t.id === id)?.name ?? capabilityInfo(id).title;

// ---------------------------------------------------------------- revoke from the map, and its undo (round three)

/** How long a revoke from the map can be undone from the map: its toast and the tile's inline "Revoked · Undo". */
export const TOUCH_UNDO_MS = 10_000;

/** What the map needs of the api client to revoke and restore (the client itself in the app, a fake in tests). */
export interface RevokeApi {
  revokeGrant: (id: string) => Promise<unknown>;
  revokeTrust: (lineId: string) => Promise<unknown>;
  restoreTrust: (lineId: string) => Promise<unknown>;
}

/**
 * One press on a lit tile, done. `struck`: the Trust lines (`grant:<id>`) the host keeps as tombstones, so the very same
 * grants can be put back; `deleted`: grants removed for good (no tombstone). Undo exists only when nothing was deleted.
 */
export interface MapRevoke { capability: string; struck: string[]; deleted: string[]; undoable: boolean }

/**
 * Only an "always allow" the person gave on a request (`grantedBy: "request"`) is a Trust line the host can strike and
 * restore with the same id, constraints, decision and end (crates/mini-host/src/trust.rs). A grant from the install or
 * update review (`user`) or a linked dev folder (`dev`) has no restore: the host has no endpoint that grants it again
 * outside a review, so deleting it cannot be undone from here.
 */
export const restorable = (g: Pick<Grant, "grantedBy">): boolean => g.grantedBy === "request";

/**
 * Revoke what a lit tile holds. Restorable grants go through the Trust ledger (a 30-day tombstone on the host); the rest,
 * and every grant on a host without the ledger (it answers 404), through `DELETE /grants/{id}` as before.
 */
export async function revokeFromMap<G extends Pick<Grant, "id" | "capability" | "decision" | "grantedBy">>(api: RevokeApi, grants: readonly G[], id: string): Promise<MapRevoke> {
  const struck: string[] = [];
  const deleted: string[] = [];
  for (const g of grantsToRevoke(grants, id)) {
    if (restorable(g)) {
      try { await api.revokeTrust(`grant:${g.id}`); struck.push(`grant:${g.id}`); continue; }
      catch (e) { if ((e as { status?: number } | null)?.status !== 404) throw e; }
    }
    await api.revokeGrant(g.id);
    deleted.push(g.id);
  }
  return { capability: id, struck, deleted, undoable: struck.length > 0 && deleted.length === 0 };
}

/**
 * Undo a revoke from the map: put back exactly the lines that press struck, and nothing else. Restore never makes a new
 * grant: the host re-inserts the stored one (same id and limits), and refuses one that ended while it was struck.
 */
export async function undoMapRevoke(api: Pick<RevokeApi, "restoreTrust">, r: MapRevoke): Promise<void> {
  if (!r.undoable) throw new Error("This revoke cannot be undone here.");
  for (const line of r.struck) await api.restoreTrust(line);
}

/** The plain sentence for a refused restore (the host's `detail.reason`), or the error's own message. */
export function undoRefusal(e: unknown): string {
  const reason = (e as { detail?: { reason?: unknown } } | null)?.detail?.reason;
  if (reason === "expired_while_struck") return "That permission ended while it was revoked, so it can't come back. The app will ask again when it needs it.";
  if ((e as { status?: number } | null)?.status === 404) return "That permission can no longer be put back. The app will ask again when it needs it.";
  return (e as { message?: string } | null)?.message || "Mini couldn't put that permission back.";
}

// ---------------------------------------------------------------- last used

/** The activity rows the "Last used" line reads: the host logs a capability call (`capability.call`, action `cap:<id>.<op>`). */
export interface UseRow { kind: string; action?: string; at: number; result: string }

/**
 * When each capability was last used, from the activity log. The host writes `capability.call` only for calls an agent
 * makes (crates/mini-host/src/caps.rs), so this is "last used by an agent", never the app's own use.
 */
export function lastUsedByAgent(rows: readonly UseRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    if (r.kind !== "capability.call" || r.result !== "ok" || !r.action?.startsWith("cap:")) continue;
    const rest = r.action.slice(4);
    const dot = rest.lastIndexOf(".");
    const cap = dot > 0 ? rest.slice(0, dot) : rest;
    const seen = out[cap];
    if (seen === undefined || seen < r.at) out[cap] = r.at;
  }
  return out;
}

/** "Last used by an agent: Today, 10:42" / "Yesterday, 09:05" / "Mon 3 Nov, 14:00". */
export function lastUsedText(at: number, now = Date.now()): string {
  return `Last used by an agent: ${dayHeading(at, now)}, ${clock(at)}`;
}
