// "What it can touch" (design hub top ten #8): the capabilities an app asks for, laid out as fixed tiles grouped by
// the area of Mini or the computer they reach. Pure data over capabilityInfo; CapabilityMap.tsx draws it.
import type { CapabilityRequest, Grant } from "@mini/types";
import { capabilityInfo, constraintsOf, type CapInfo } from "./capabilities";
import { clock, dayHeading } from "./format";
import { mini } from "../../state/mini";
import { namesFor } from "../../state/actionNames";
import { CONSENT_ID } from "@mini/types/topbarActivities";
import { appNameFromId } from "@mini/types/appNames";

// The tile table is shared with the Portal's listing review (sdk/types/touchAreas.ts), so both draw the same map.
import { TOUCH_AREAS, type TouchTileDef } from "@mini/types/touchAreas";
export { TOUCH_AREAS, type TouchAreaDef, type TouchTileDef } from "@mini/types/touchAreas";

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
  /** With isNew: "wider" when the installed version already asked for it and this one reaches further. */
  change?: "new" | "wider";
  /** An update review: the installed version asked for it and this one does not (drawn out of reach, marked Dropped). */
  dropped?: boolean;
  /** An update, when the installed version's asks are known: whether that version asked for this too. */
  had?: boolean;
  autoGranted?: boolean;
  perUse?: boolean;
  /**
   * An installed app's map: the version whose update gave it this access ("1.3.0"), while that update is recent
   * (library/trialTouch.ts). The host's history does not say whether the access was new or reached further, so the
   * tile says only that the update added it.
   */
  since?: string;
}

export type TileState = "lit" | "off" | "dim";

export interface TouchTile extends TouchTileDef {
  state: TileState;
  /** Sensitive and lit: drawn amber. */
  amber: boolean;
  isNew: boolean;
  /** New in this update because it reaches further than before (isNew is also set). */
  wider: boolean;
  /** Asked for by the installed version, not by this update. */
  dropped: boolean;
  autoGranted: boolean;
  perUse: boolean;
  reason?: string;
  /** The exact action ids behind the words, for the tip. */
  actions?: string[];
  info: CapInfo;
  /** The asked-for line, when there is one. */
  asked: boolean;
  /** Lit on an installed app's map, and added by its recent update to this version. */
  since?: string;
}

export interface TouchArea { id: string; name: string; tiles: TouchTile[] }

/**
 * The catalogue's sentences say "this Mac" (fixed text, shared with the packager and the Portal). On a computer the shell knows
 * is not a Mac, the map says "this computer" instead; with no platform known the text stays as it is.
 */
export function deviceWords(info: CapInfo, platform: string | undefined): CapInfo {
  if (!platform || platform === "macos") return info;
  const say = (s: string) => s.replace(/\b(this|your) Mac\b/g, "$1 computer");
  return { ...info, sentence: say(info.sentence) };
}

/** The consent line of an app that shows top bar alerts is not in the catalogue, so its raw id was drawn as a name. */
const named = (info: CapInfo): CapInfo => (info.id === CONSENT_ID ? { ...info, title: "Top bar alerts", sentence: "Show alerts in the top bar when something happens", sensitive: false } : info);

/** The actions of other apps a line is held to, or none when it may use any. */
export const namedActions = (l: Pick<TouchLine, "id" | "constraints"> | undefined): string[] => {
  const only = l?.id === "actions.invoke" ? (l.constraints as { actions?: unknown } | null | undefined)?.actions : undefined;
  return Array.isArray(only) ? only.filter((a): a is string => typeof a === "string" && a.length > 0) : [];
};

/** One app and what may be used of it, each action in words beside its exact id. */
export interface AppActions { app: string; actions: { id: string; words: string }[] }

/** Actions by the app each belongs to, with the title its app gives it when that is known, else its id read as words. */
export function actionsByApp(ids: readonly string[]): AppActions[] {
  const byApp = new Map<string, AppActions["actions"]>();
  const known = namesFor(ids);
  const add = (app: string, id: string, words: string) => byApp.set(app, [...(byApp.get(app) ?? []), { id, words }]);
  for (const id of ids) {
    const n = known[id];
    if (n) { add(n.app, id, /^\p{Lu}(?!\p{Lu})/u.test(n.title) ? n.title.charAt(0).toLowerCase() + n.title.slice(1) : n.title); continue; }
    const [app = "", ...rest] = id.replace(/\.v\d+$/, "").split(".");
    const name = app.includes("*") ? "any app" : appNameFromId(`dev.mini.${app}`);
    add(name, id, rest.join(" ").replace(/[-_*]+/g, " ").replace(/\s+/g, " ").trim() || "any");
  }
  return [...byApp].map(([app, actions]) => ({ app, actions }));
}

/** With more actions than this, a sentence counts them, and the access table lists each one under it. */
export const FEW_ACTIONS = 6;

/**
 * The same as a sentence: "Use only these actions of other apps: Spending (add an entry, linked)". Every app is named, however many
 * there are; with more than a few actions they are counted. The exact ids stay in the tile's tip.
 */
export function actionWords(ids: readonly string[]): string {
  const few = ids.length <= FEW_ACTIONS;
  const each = actionsByApp(ids).map(({ app, actions }) => `${app} (${few ? actions.map((a) => a.words).join(", ") : actions.length})`);
  return `Use only ${ids.length === 1 ? "this action" : few ? "these actions" : `${ids.length} actions`} of other apps: ${andList(each)}`;
}

const narrowed = (info: CapInfo, l: TouchLine | undefined): CapInfo => {
  const ids = namedActions(l);
  return ids.length ? { ...info, sentence: actionWords(ids) } : info;
};

const infoFor = (l: TouchLine | undefined, id: string): CapInfo =>
  deviceWords(narrowed(named(capabilityInfo(id, l ? ({ ...((l.constraints as object) ?? {}), reason: l.reason } as Partial<CapabilityRequest>) : {})), l), mini()?.platform);

/** Every fixed tile, each lit, off or dim for these lines; asked-for capabilities with no tile go under "Other". */
export function touchAreas(lines: readonly TouchLine[]): TouchArea[] {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const tile = (d: TouchTileDef): TouchTile => {
    const raw = byId.get(d.id);
    // A dropped line is not asked for: it draws as out of reach, only marked.
    const l = raw?.dropped ? undefined : raw;
    const info = infoFor(l, d.id);
    const state: TileState = !l ? "dim" : l.on ? "lit" : "off";
    const isNew = Boolean(l?.isNew);
    return { ...d, state, amber: state === "lit" && info.sensitive, isNew, wider: isNew && l?.change === "wider", dropped: Boolean(raw?.dropped), autoGranted: Boolean(l?.autoGranted), perUse: Boolean(l?.perUse), reason: l?.reason || undefined, ...(namedActions(l).length ? { actions: namedActions(l) } : {}), info, asked: Boolean(l), since: state === "lit" && !isNew && l?.since ? l.since : undefined };
  };
  const areas: TouchArea[] = TOUCH_AREAS.map((a) => ({ id: a.id, name: a.name, tiles: a.tiles.map(tile) }));
  const other = lines.filter((l) => !KNOWN.has(l.id) && !l.dropped);
  if (other.length) areas.push({ id: "other", name: "Other", tiles: other.map((l) => tile({ id: l.id, name: infoFor(l, l.id).title, icon: "box" })) });
  return areas;
}

/** The words a screen reader hears for a tile after its name and sentence. */
/** Where a map is shown: an install or update review, one installed app's page, or every installed app at once. */
export type MapMode = "review" | "installed" | "across";

export function tileStatus(t: TouchTile, mode: MapMode): string {
  if (t.state === "dim") return t.dropped ? "Out of reach. This version no longer asks for it." : "Out of reach.";
  const parts: string[] = [];
  if (t.state === "off") parts.push(mode === "installed" ? "Not allowed. Press to allow it." : "Off: it will not get this.");
  if (t.amber) parts.push("Sensitive.");
  if (t.wider) parts.push("Reaches further in this update.");
  else if (t.isNew) parts.push("New in this update.");
  else if (t.since) parts.push(`Added by the update to ${t.since}.`);
  if (t.perUse) parts.push("Asks you each time.");
  if (t.autoGranted) parts.push("Automatic.");
  if (t.reason) parts.push(`Why: ${t.reason.replace(/[.\s]+$/, "")}.`);
  if (mode === "installed" && t.state === "lit") parts.push(t.autoGranted ? "It can’t be revoked here." : "Press to revoke.");
  if (mode === "across" && t.state === "lit") parts.push("Press to see which apps can reach it.");
  return parts.join(" ");
}

/** What a held grant's words are read from: the app's own request, or the grant itself for a yes to one address or saved key. */
export const heldRequest = (g: Pick<Grant, "capability" | "constraints">, asked: readonly CapabilityRequest[]): Partial<CapabilityRequest> & { constraints?: unknown } =>
  asked.find((c) => c.id === g.capability) ?? { constraints: g.constraints };

/** An installed app's map: lit for what it holds now (a grant that is not a denial), dim for the rest. */
export function heldLines(asked: readonly CapabilityRequest[], grants: readonly Pick<Grant, "capability" | "decision" | "constraints">[]): TouchLine[] {
  const held = grants.filter((g) => g.decision !== "deny");
  const ids = [...new Set(held.map((g) => g.capability))];
  const lines: TouchLine[] = ids.map((id) => {
    const c = asked.find((x) => x.id === id);
    const g = held.find((x) => x.capability === id);
    // Several yeses the manifest does not name (one address or saved key each) share a tile, which then names none of them.
    const several = (id === "net.fetch.local" || id === "vault.send" || id === "web.data.source" || id === "shared.data.set" || id === "apps.records.change" || id === "web.api.read" || id === "web.api.change") && held.filter((x) => x.capability === id).length > 1;
    return { id, constraints: c ? constraintsOf(c) : several ? {} : g?.constraints, reason: c?.reason, on: true };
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

/**
 * What the installed version asks for and may not use now (declined in a review, or revoked), as off tiles on its page's map:
 * a press there allows it. `held` are the map's lit lines. An area with no fixed tile is not drawn while it is off, as before:
 * its row in the table has Allow, and the line for a stopped widget (library/areasNote.ts) names it with Restore access.
 */
export function notAllowedLines(asked: readonly CapabilityRequest[], held: readonly TouchLine[], notAllowed: readonly string[]): TouchLine[] {
  const lit = new Set(held.map((l) => l.id));
  const fixed = new Set<string>(TOUCH_AREAS.flatMap((a) => a.tiles.map((t) => t.id)));
  return notAllowed.filter((id) => !lit.has(id) && fixed.has(id)).map((id) => {
    const c = asked.find((x) => x.id === id);
    return { id, constraints: c ? constraintsOf(c) : undefined, reason: c?.reason, on: false };
  });
}

/** Capabilities the host grants without asking (`AUTO_GRANTED` in mini-contract). */
export const AUTO_GRANTED: ReadonlySet<string> = new Set(["storage.kv", "storage.docs", "notify", "shell.sidebar"]);

/** The grants a press on a lit tile revokes: everything held for that capability (denials stay). */
export const grantsToRevoke = <G extends Pick<Grant, "id" | "capability" | "decision">>(grants: readonly G[], id: string): G[] =>
  grants.filter((g) => g.capability === id && g.decision !== "deny");

/** The tile name for a capability id (for toasts and labels). */
export const tileName = (id: string): string => TOUCH_AREAS.flatMap((a) => a.tiles).find((t) => t.id === id)?.name ?? capabilityInfo(id).title;

// ---------------------------------------------------------------- what an update adds (LIB-09)

/**
 * An update review's lines with the installed version's own asks folded in: what the old version asked for and this one
 * does not comes back as a dropped line (drawn out of reach, marked). `previous` is the installed manifest's capability
 * ids; without it (an older host or an app not in the list) nothing is marked dropped.
 */
export function withDropped(lines: readonly TouchLine[], previous?: readonly string[]): TouchLine[] {
  if (!previous) return [...lines];
  const asked = new Set(lines.map((l) => l.id));
  const gone = [...new Set(previous)].filter((id) => !asked.has(id) && id !== "shell.sidebar");
  const before = new Set(previous);
  return [...lines.map((l) => ({ ...l, had: before.has(l.id) })), ...gone.map((id) => ({ id, on: false, dropped: true }))];
}

/**
 * What an update changes, by tile name: new access, access that reaches further, what the installed version asked for too, what
 * it no longer asks, and what it asks for the first time that Mini gives every app (`automatic`: nothing to decide, but the
 * installed version never asked for it, and the sentence must not say it did).
 */
export interface UpdateDiff { added: string[]; wider: string[]; kept: string[]; dropped: string[]; automatic?: string[] }

export function updateDiff(lines: readonly TouchLine[]): UpdateDiff {
  const d: UpdateDiff = { added: [], wider: [], kept: [], dropped: [] };
  for (const l of lines) {
    const name = inSentence(tileName(l.id));
    if (l.dropped) d.dropped.push(name);
    else if (l.isNew && l.change === "wider") d.wider.push(name);
    else if (l.isNew) d.added.push(name);
    else if (l.had !== false) d.kept.push(name);
    else if (l.autoGranted) d.automatic = [...(d.automatic ?? []), name];
    else d.added.push(name);
  }
  return d;
}

/** A tile name inside a sentence: "Its own storage" reads "its own storage"; names like "AI models" keep their case. */
export const inSentence = (name: string): string => (/^Its own /.test(name) ? `i${name.slice(1)}` : name);

/** "Vault", "Vault and Files", "Vault, Files and Git". */
export const andList = (xs: readonly string[]): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/**
 * The diff in plain sentences, for above the map: "1.0.0 adds Vault and Browser data. Network reaches further. It already
 * asked for Files and Terminal. It no longer asks for Git." `from` is the installed version, when known.
 */
export function diffSentences(d: UpdateDiff, to: string, from?: string): string[] {
  const out: string[] = [];
  const v = to ? `${to} ` : "This update ";
  if (d.added.length) out.push(`${v}adds ${andList(d.added)}.`);
  if (d.wider.length) out.push(`${andList(d.wider)} ${d.wider.length === 1 ? "reaches" : "reach"} further than before.`);
  if (!d.added.length && !d.wider.length) out.push(`${v}asks for nothing new.`);
  if (d.automatic?.length) out.push(`It also uses ${andList(d.automatic)}, which every app may use.`);
  if (d.kept.length) out.push(`${from ? `${from} already asked for` : "It already asked for"} ${andList(d.kept)}.`);
  if (d.dropped.length) out.push(`It no longer asks for ${andList(d.dropped)}.`);
  return out;
}

/** What "Keep current" leaves behind, said once the review closes. `stays`: the offer came from Updates and is still listed there. */
export function keepCurrentText(from: string | undefined, to: string, stays: boolean): string {
  const still = from ? `Still on ${from}. Nothing was installed.` : "Nothing was installed.";
  return stays ? `${still} ${to || "The update"} stays in Updates until you accept it.` : still;
}

/** Tiles named by what they do, said as something to reach. */
const REACHED: Readonly<Record<string, string>> = {
  condense: "text shortening or translation",
  "host.process": "programs on this computer",
  "net.listen": "programs that ask it",
  "shared.data": "apps you say yes to",
  "web.data": "websites you say yes to",
  "web.api": "website APIs you say yes to",
};
/**
 * A tile name in the middle of a plain sentence: "Team messages" reads "team messages"; Portal, Vault, Mini and Git are names
 * and keep their capital, and so do "AI models" and "PDFs from the web".
 */
const midSentence = (name: string): string => (/^(Portal|Vault|Mini|Git)\b/.test(name) ? name : lowerFirst(name));

/** The ready screen's line on what a just-installed app can reach, by tile name. */
export function reachSentence(ids: readonly string[]): string {
  const names = [...new Set(ids.filter((id) => id !== "shell.sidebar"))].map((id) => REACHED[id] ?? midSentence(tileName(id)));
  return names.length ? `It can reach ${andList(names)}, and nothing else.` : "It reaches nothing outside itself.";
}

// ---------------------------------------------------------------- a listing (LIB-02, round twenty-four)

/** What the catalogue says an update asks for beyond the installed copy (an entry's `permissionsAdded`). */
export interface ListingAdded { id: string; change: "new" | "wider"; reason?: string }

/**
 * An update on offer, as a listing knows it: what the catalogue says it adds and the installed copy's own asks (the
 * shell's app list). Either may be missing on an older host; with neither, nothing is marked.
 */
export interface ListingUpdate { added?: readonly ListingAdded[]; installed?: readonly string[] }

/** True when a listing can say what an update changes: the catalogue said what it adds, or the installed asks are known. */
export const listingKnowsDiff = (u: ListingUpdate | undefined): boolean => Boolean(u && (u.added || u.installed));

/**
 * A listing's map (the Library's App detail, before anything is installed or updated): lit for everything this version
 * asks for. A listing grants nothing and offers no switch, so no tile is off; the install or update review is where the
 * person switches things off. For an update on offer, what it adds is marked New or Wider (from the catalogue, else by
 * comparing with the installed asks) and what the installed copy asked for and this version does not is marked too.
 */
export function listingLines(asked: readonly CapabilityRequest[], update?: ListingUpdate): TouchLine[] {
  const had = update?.installed ? new Set(update.installed) : undefined;
  const added = new Map<string, ListingAdded>((update?.added ?? []).map((a) => [a.id, a]));
  const lines: TouchLine[] = [];
  const seen = new Set<string>();
  for (const c of asked) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    const a = added.get(c.id);
    // Anything the installed copy never asked for is new, whatever the catalogue left out (an older host sends no
    // `permissionsAdded`, and a list that misses a line must not make the map say "nothing new"). The catalogue leaves
    // out what Mini grants without asking, so with its word those are not counted either.
    const unseen = !!had && !had.has(c.id) && c.id !== "shell.sidebar" && !(update?.added && AUTO_GRANTED.has(c.id));
    const change = a ? a.change : unseen ? "new" : undefined;
    lines.push({ id: c.id, constraints: constraintsOf(c), reason: c.reason, on: true, autoGranted: AUTO_GRANTED.has(c.id), perUse: c.perUse === true, ...(change ? { isNew: true, change } : {}) });
  }
  // An added line the listing's own list leaves out is still drawn: the map never shows less than the update asks for.
  for (const a of added.values()) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    lines.push({ id: a.id, reason: a.reason, on: true, autoGranted: AUTO_GRANTED.has(a.id), isNew: true, change: a.change });
  }
  return update ? withDropped(lines, update.installed) : lines;
}

/**
 * The line above a listing's map. An update on offer says what it changes ("1.3.0 adds Network. It already asked for
 * Files."), only when that is known; otherwise nothing, since the map and its plain words say the rest.
 */
export function listingSentences(lines: readonly TouchLine[], o: { version: string; installedVersion?: string; update?: ListingUpdate }): string[] {
  if (!listingKnowsDiff(o.update)) return [];
  return diffSentences(updateDiff(lines), o.version, o.installedVersion);
}

// ---------------------------------------------------------------- revoke from the map, and its undo (round three)

/** How long a revoke from the map can be undone from the map: its toast and the tile's inline "Revoked · Undo". */
export const TOUCH_UNDO_MS = 10_000;

/**
 * How long a tile revoked from an installed app's map can be put back from the tile itself (portal.html#touch, Installed:
 * "Undo for 10 minutes (tick it again)"). Only for a revoke whose every grant the Trust ledger struck and keeps whole (the
 * host keeps that tombstone for 30 days), so a press puts back exactly that grant. The toast's Undo stays TOUCH_UNDO_MS.
 */
export const TILE_UNDO_MS = 10 * 60_000;

/** What a revoked tile says to screen readers and in its tip while it can still be put back. */
export const putBackText = (until?: number): string =>
  until === undefined ? "Revoked. Press to put it back." : `Revoked. Press to put it back, until ${clock(until)}.`;

/**
 * Whether a revoke's record no longer stands for the tile: the capability is held again by a grant that press did not take
 * (the app asked again and the person allowed it). Its put-back is then dropped, so it can never add a second grant.
 */
export const heldAnew = (r: Pick<MapRevoke, "capability" | "struck" | "deleted">, grants: readonly Pick<Grant, "id" | "capability" | "decision">[]): boolean =>
  grants.some((g) => g.capability === r.capability && g.decision !== "deny" && !r.struck.includes(`grant:${g.id}`) && !r.deleted.includes(g.id));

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
export interface MapRevoke { capability: string; struck: string[]; deleted: string[]; undoable: boolean; /** What ended with it, in words (`endedWords`). */ ended?: string }

/** What closed when an access was taken back: "2 open terminals closed". The host says how many; nothing when it ended none. */
export function endedWords(capability: string, answer: unknown): string | undefined {
  const n = (answer as { ended?: unknown } | null | undefined)?.ended;
  if (typeof n !== "number" || n < 1) return undefined;
  const what = capability === "host.pty" ? ["open terminal closed", "open terminals closed"] : capability === "host.process" ? ["running program stopped", "running programs stopped"] : undefined;
  return what && `${n} ${n === 1 ? what[0] : what[1]}`;
}

/**
 * Only an "always allow" the person gave on a request (`grantedBy: "request"`) is a Trust line the host can strike and
 * restore with the same id, constraints, decision and end (crates/mini-host/src/trust.rs). A grant from the install or
 * update review (`user`) or a linked dev folder (`dev`) has no restore: the host has no endpoint that grants it again
 * outside a review, so deleting it cannot be undone from here.
 */
export const restorable = (g: Pick<Grant, "grantedBy">): boolean => g.grantedBy === "request";

/**
 * Revoke one grant: a restorable one is struck through the Trust ledger (`grant:<id>`, a 30-day tombstone the ledger can
 * restore); the rest, and every grant on a host without the ledger (it answers 404), are deleted through `DELETE /grants/{id}`
 * as before. Answers the struck line's id, or `undefined` when the grant was deleted. Round two hundred and sixty-two: the map
 * and an app's settings table both revoke through this, so a request-made grant is never deleted outright from either.
 */
export async function revokeOneGrant(api: Pick<RevokeApi, "revokeGrant" | "revokeTrust">, g: Pick<Grant, "id" | "grantedBy">, onDeleted?: (answer: unknown) => void): Promise<string | undefined> {
  if (restorable(g)) {
    const line = `grant:${g.id}`;
    try { await api.revokeTrust(line); return line; }
    catch (e) { if ((e as { status?: number } | null)?.status !== 404) throw e; }
  }
  const answer = await api.revokeGrant(g.id);
  onDeleted?.(answer);
  return undefined;
}

/** What an app's settings say once their Revoke struck a grant through the Trust ledger (round two hundred and sixty-two). */
export const REVOKED_RESTORABLE = "Permission revoked. You can restore it from What you've allowed for 30 days.";

/**
 * Revoke what a lit tile holds. Restorable grants go through the Trust ledger (a 30-day tombstone on the host); the rest,
 * and every grant on a host without the ledger (it answers 404), through `DELETE /grants/{id}` as before.
 */
export async function revokeFromMap<G extends Pick<Grant, "id" | "capability" | "decision" | "grantedBy">>(api: RevokeApi, grants: readonly G[], id: string): Promise<MapRevoke> {
  const struck: string[] = [];
  const deleted: string[] = [];
  let ended: string | undefined;
  try {
    for (const g of grantsToRevoke(grants, id)) {
      const line = await revokeOneGrant(api, g, (answer) => { ended = endedWords(id, answer) ?? ended; });
      if (line) struck.push(line); else deleted.push(g.id);
    }
  } catch (e) {
    // A press that failed part-way offers no Undo, so put back what it had already struck: the person is told it
    // failed, and the lines it could restore are as they were. A restore that fails too is left to the reload.
    for (const line of struck) await api.restoreTrust(line).catch(() => undefined);
    throw e;
  }
  return { capability: id, struck, deleted, undoable: struck.length > 0 && deleted.length === 0, ...(ended ? { ended } : {}) };
}

/**
 * Whether a Revoke of everything this holder has can be undone: there is something to take, and every grant is one the
 * Trust ledger can put back. The across map offers Revoke only then (an install or dev-folder grant has no restore).
 */
export const holderUndoable = (h: { grants: readonly Pick<Grant, "grantedBy">[] }): boolean =>
  h.grants.length > 0 && h.grants.every(restorable);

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

// ---------------------------------------------------------------- in plain words (the side list, screen 14)

/** One line of the "In plain words" list beside the map: what the app could do with one lit capability. */
export interface PlainLine {
  id: string;
  /** "Terminal Buddy could open terminal sessions on this Mac." */
  text: string;
  /** The app's own reason from its manifest, when it gave one that says more than the sentence. */
  reason?: string;
  /** Short notes in words, so nothing rests on colour alone: "Sensitive", "New in this update", "Asks you each time". */
  notes: string[];
  amber: boolean;
  isNew: boolean;
}

/** "Open terminal sessions" reads "open terminal sessions" inside a sentence; "AI models" and "Mini's" keep their case. */
const lowerFirst = (s: string): string => (/^[A-Z][a-z]/.test(s) && !/^Mini\b/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const sentenceEnd = (s: string): string => `${s.trim().replace(/[.\s]+$/, "")}.`;

/**
 * The side list: one sentence per lit tile, in map order, from the capability catalogue's sentence (with the manifest's
 * constraints) and the manifest's reason. `who` is the app's name ("It" without one). A review says what it could do,
 * an installed app what it can do. Tiles switched off in the review and tiles out of reach have no line.
 */
export function plainWords(areas: readonly TouchArea[], mode: MapMode, who?: string, subjectOf?: (id: string) => string | undefined): PlainLine[] {
  const subject = who?.trim() || "It";
  const verb = mode === "review" ? "could" : "can";
  const out: PlainLine[] = [];
  for (const t of areas.flatMap((a) => a.tiles)) {
    if (t.state !== "lit") continue;
    const notes: string[] = [];
    if (t.amber) notes.push("Sensitive");
    if (t.wider) notes.push("Reaches further in this update");
    else if (t.isNew) notes.push("New in this update");
    else if (t.since) notes.push(`Added by the update to ${t.since}`);
    if (t.perUse) notes.push("Asks you each time");
    if (t.autoGranted) notes.push("Automatic");
    const reason = t.reason?.trim();
    const same = reason && sentenceEnd(reason).toLowerCase() === sentenceEnd(t.info.sentence).toLowerCase();
    out.push({
      id: t.id,
      text: `${subjectOf?.(t.id) || subject} ${verb} ${lowerFirst(sentenceEnd(t.info.sentence))}`,
      reason: reason && !same ? sentenceEnd(reason) : undefined,
      notes, amber: t.amber, isNew: t.isNew,
    });
  }
  return out;
}

/** The names of the tiles switched off in a review, for the list's last line ("Switched off: Terminal and Git."). */
export const switchedOff = (areas: readonly TouchArea[]): string[] => areas.flatMap((a) => a.tiles).filter((t) => t.state === "off").map((t) => inSentence(t.name));

// ---------------------------------------------------------------- used versus allowed (round eighteen)

/** The window "Used versus allowed" counts over. */
export const USE_WINDOW_DAYS = 30;
const DAY = 86_400_000;

/** What agents did with one capability inside the window. `ops` are the operations they called, most used first. */
export interface CapUse { count: number; last: number; ops: string[] }

/**
 * Agent use of an app's capabilities over the last `USE_WINDOW_DAYS` days, from the activity log. The host writes a
 * `capability.call` row only for calls an agent makes (crates/mini-host/src/caps.rs), never the app's own use, so this
 * says what agents used and nothing about the app itself. `capped`: the read hit its limit, so counts are a floor.
 */
export interface AgentUse { since: number; byCap: Record<string, CapUse>; capped: boolean }

export function agentUse(rows: readonly UseRow[], now = Date.now(), limit?: number): AgentUse {
  const since = now - USE_WINDOW_DAYS * DAY;
  const tally: Record<string, { count: number; last: number; ops: Map<string, number> }> = {};
  for (const r of rows) {
    if (r.kind !== "capability.call" || r.result !== "ok" || !r.action?.startsWith("cap:") || r.at < since || r.at > now + DAY) continue;
    const rest = r.action.slice(4);
    const dot = rest.lastIndexOf(".");
    const cap = dot > 0 ? rest.slice(0, dot) : rest;
    const op = dot > 0 ? rest.slice(dot + 1) : "";
    if (!tally[cap]) tally[cap] = { count: 0, last: 0, ops: new Map() };
    const t = tally[cap];
    t.count++;
    t.last = Math.max(t.last, r.at);
    if (op) t.ops.set(op, (t.ops.get(op) ?? 0) + 1);
  }
  const byCap: Record<string, CapUse> = {};
  for (const [cap, t] of Object.entries(tally)) byCap[cap] = { count: t.count, last: t.last, ops: [...t.ops.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([o]) => o) };
  return { since, byCap, capped: limit !== undefined && rows.length >= limit };
}

/** When the app first held each capability it holds now: the oldest held grant's `createdAt`. */
export function heldSince(grants: readonly Pick<Grant, "capability" | "decision" | "createdAt">[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const g of grants) {
    if (g.decision === "deny" || typeof g.createdAt !== "number") continue;
    const seen = out[g.capability];
    if (seen === undefined || g.createdAt < seen) out[g.capability] = g.createdAt;
  }
  return out;
}

/**
 * One lit tile against agent use: `used` in the window; `quiet` held since before the window and no agent used it;
 * `fresh` held for less than the window and no agent used it yet; `unknown` no agent use and no grant date (automatic).
 */
export type UseState = "used" | "quiet" | "fresh" | "unknown";

export function useStateOf(id: string, use: AgentUse, since: Readonly<Record<string, number>>): UseState {
  if (use.byCap[id]?.count) return "used";
  const held = since[id];
  if (held === undefined) return "unknown";
  return held <= use.since ? "quiet" : "fresh";
}

const times = (n: number, capped: boolean): string => `${capped ? "at least " : ""}${n} ${n === 1 ? "time" : "times"}`;

/** The tile's line: "Used by an agent 3 times in 30 days, last Today, 10:42" / "No agent use in 30 days" / "No agent use yet". */
export function useText(id: string, use: AgentUse, since: Readonly<Record<string, number>>, now = Date.now()): string {
  const u = use.byCap[id];
  if (u?.count) return `Used by an agent ${times(u.count, use.capped)} in ${USE_WINDOW_DAYS} days, last ${dayHeading(u.last, now)}, ${clock(u.last)}`;
  const s = useStateOf(id, use, since);
  return s === "fresh" ? "No agent use yet" : `No agent use in ${USE_WINDOW_DAYS} days`;
}

/** "Read, list" for the tile's tip: what agents called. */
export const opsText = (u: CapUse | undefined): string => (u?.ops.length ? `Agents called: ${andList(u.ops.slice(0, 5))}${u.ops.length > 5 ? ` and ${u.ops.length - 5} more` : ""}` : "");

/** The summary under the map: what agents used, what they didn't, and what Mini can't see. */
export interface UseSummary { used: string[]; quiet: string[]; fresh: string[]; sentences: string[] }

export function useSummary(areas: readonly TouchArea[], use: AgentUse, since: Readonly<Record<string, number>>, who?: string): UseSummary {
  const name = who?.trim() || "this app";
  const used: string[] = [];
  const quiet: string[] = [];
  const fresh: string[] = [];
  let lit = 0;
  for (const t of areas.flatMap((a) => a.tiles)) {
    if (t.state !== "lit") continue;
    lit++;
    const s = useStateOf(t.id, use, since);
    const n = inSentence(t.name);
    if (s === "used") used.push(n);
    else if (s === "quiet" && !t.autoGranted) quiet.push(n);
    else if (s === "fresh" && !t.autoGranted) fresh.push(n);
  }
  const sentences: string[] = [];
  if (!lit) return { used, quiet, fresh, sentences };
  sentences.push(used.length
    ? `In the last ${USE_WINDOW_DAYS} days, agents used ${andList(used)} through ${name}${use.capped ? " (counted from the latest calls only)" : ""}.`
    : `In the last ${USE_WINDOW_DAYS} days, no agent used anything ${name} can reach.`);
  if (quiet.length) sentences.push(`${andList(quiet)} ${quiet.length === 1 ? "was" : "were"} allowed more than ${USE_WINDOW_DAYS} days ago and no agent used ${quiet.length === 1 ? "it" : "them"} since.`);
  if (fresh.length) sentences.push(`${andList(fresh)} ${fresh.length === 1 ? "was" : "were"} allowed recently and no agent has used ${fresh.length === 1 ? "it" : "them"} yet.`);
  sentences.push(`This counts what agents did. What ${name} does on its own is under Used lately, so look there before you revoke.`);
  return { used, quiet, fresh, sentences };
}

// ---------------------------------------------------------------- across your apps (round twenty-one)

/** One installed app as the across map reads it: its id, name and what its manifest asks for. */
export interface AcrossApp { id: string; name: string; asked: readonly CapabilityRequest[] }

/**
 * How an app came to hold a capability, from its grants: `install` the install or update review, `request` an "always
 * allow" the person gave when it asked, `dev` a linked dev folder, `auto` the host allows it without asking (no grant).
 */
export type HoldHow = "install" | "request" | "dev" | "auto" | "other";

/** One app that can reach one capability now. `grants`: what a press on its Revoke takes (none for `auto`). */
export interface Holder<G = Grant> { appId: string; name: string; how: HoldHow; since?: number; grants: G[] }

/** One capability across every installed app: who holds it, and who asked for it and does not hold it now. */
export interface AcrossCap<G = Grant> { id: string; holders: Holder<G>[]; refused: { appId: string; name: string }[] }

export interface Across<G = Grant> { lines: TouchLine[]; byCap: Record<string, AcrossCap<G>>; apps: number }

const howOf = (gs: readonly Pick<Grant, "grantedBy">[]): HoldHow => {
  const by = new Set(gs.map((g) => g.grantedBy));
  if (by.has("user")) return "install";
  if (by.has("request")) return "request";
  if (by.has("dev")) return "dev";
  return "other";
};

/**
 * Every installed app on one map: a tile is lit when at least one app can reach it now (a held grant, or one the host
 * allows without asking), and says which. It reads the same lines as each app's own Library map (`heldLines`), so the
 * two never disagree. Grants of apps not in the list (another context) are left out. It only reads: nothing is granted.
 */
export function acrossApps<G extends Pick<Grant, "id" | "appId" | "capability" | "decision" | "constraints" | "grantedBy" | "createdAt">>(apps: readonly AcrossApp[], grants: readonly G[]): Across<G> {
  const byCap: Record<string, AcrossCap<G>> = {};
  const cap = (id: string) => (byCap[id] ??= { id, holders: [], refused: [] });
  for (const a of apps) {
    const own = grants.filter((g) => g.appId === a.id);
    const held = new Set<string>();
    for (const l of heldLines(a.asked, own)) {
      if (l.id === "shell.sidebar") continue;
      held.add(l.id);
      const gs = grantsToRevoke(own, l.id);
      const since = gs.reduce<number | undefined>((m, g) => (typeof g.createdAt === "number" && (m === undefined || g.createdAt < m) ? g.createdAt : m), undefined);
      cap(l.id).holders.push({ appId: a.id, name: a.name, how: l.autoGranted ? "auto" : howOf(gs), since, grants: gs });
    }
    for (const c of a.asked) {
      if (held.has(c.id) || c.id === "shell.sidebar") continue;
      const r = cap(c.id).refused;
      if (!r.some((x) => x.appId === a.id)) r.push({ appId: a.id, name: a.name });
    }
  }
  const byName = (x: { name: string }, y: { name: string }) => x.name.localeCompare(y.name);
  for (const c of Object.values(byCap)) { c.holders.sort(byName); c.refused.sort(byName); }
  const lines: TouchLine[] = Object.values(byCap).filter((c) => c.holders.length > 0)
    .map((c) => ({ id: c.id, on: true, autoGranted: c.holders.every((h) => h.how === "auto") || undefined }));
  return { lines, byCap, apps: apps.length };
}

/** Who can reach a tile, for the tile's own line: "Notes", "Notes and Voice", "Notes, Voice and 2 more". */
export function holdersText(names: readonly string[]): string {
  if (names.length <= 3) return andList(names);
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

/** The across map's summary: how many apps reach how many areas, and which of those areas are sensitive. */
export function acrossSummary(areas: readonly TouchArea[], apps: number): string[] {
  const lit = areas.flatMap((a) => a.tiles).filter((t) => t.state === "lit");
  if (!apps) return ["No apps are installed here."];
  if (!lit.length) return [`Your ${apps === 1 ? "app reaches" : `${apps} apps reach`} nothing outside ${apps === 1 ? "itself" : "themselves"}.`];
  const out = [`Your ${apps === 1 ? "app" : `${apps} apps`} can reach ${lit.length} ${lit.length === 1 ? "area" : "areas"} of Mini and this computer.`];
  const amber = lit.filter((t) => t.amber).map((t) => inSentence(t.name));
  if (amber.length) out.push(`${amber.length === 1 ? "One is" : `${amber.length} are`} sensitive: ${andList(amber)}.`);
  return out;
}

/** How a holder came to reach the capability, in words for its row. */
export function holdText(h: Pick<Holder<unknown>, "how" | "since">, now = Date.now()): string {
  const d = h.since !== undefined ? dayHeading(h.since, now) : "";
  const when = d ? `, ${d === "Today" || d === "Yesterday" ? d.toLowerCase() : d}` : "";
  switch (h.how) {
    case "auto": return "Automatic. Mini allows this without asking, so there is nothing to revoke.";
    case "install": return `Allowed when you installed it${when}.`;
    case "request": return `Allowed when it asked${when}.`;
    case "dev": return `Allowed for a linked development folder${when}.`;
    default: return `Allowed${when}.`;
  }
}
