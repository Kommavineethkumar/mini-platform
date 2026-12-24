// What it can touch on a listing (Labs, core setting `labs.touch`; design hub portal.html#touch: "The same map shows on
// install, update, Builder (what you will ask), Portal approvals and App settings", and "Who it's for: ... approvers, who
// read the same map on a listing"; LABS-BUILT.md "What it can touch"). The shell tells the Portal whether the lab is on
// (`labs.touch {on}`, ui/shell/src/frame/touchPortal.ts); until it does, a listing keeps today's list of capability ids.
//
// With the lab on, a listing's access is drawn as the same tiles a person sees when they install (sdk/types/touchAreas.ts),
// lit for what the package asks, amber when sensitive, with one plain sentence per lit tile from the capability table the
// shell's install review reads (`capabilityInfo`). When an earlier version of the same app was approved for the same scope,
// tiles that version did not ask for are marked New, ones that reach further Wider, and ones it asked for and this one does
// not No longer asks. It only shows: no tile can be pressed, and approving or sending back stays where it was.
import { useEffect, useState } from "preact/hooks";
import { capabilityInfo, type CapInfo } from "@mini/types";
import { TOUCH_AREAS } from "@mini/types/touchAreas";

/** The command the shell sends (the same name as `TOUCH_COMMAND` in the shell). */
export const TOUCH_COMMAND = "labs.touch";

let on = false;
const subs = new Set<(v: boolean) => void>();

/** Whether the shell said What it can touch is on. */
export const touchOn = (): boolean => on;

/** Set the lab's state (the shell's word; tests). */
export function setTouch(v: boolean): void {
  if (v === on) return;
  on = v;
  for (const f of subs) f(v);
}

/** Listen for the shell's word on the lab. Returns the unsubscribe. Safe to call before the handshake. */
export function watchTouch(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== TOUCH_COMMAND) return;
    const args = cmd.args as { on?: unknown } | undefined;
    setTouch(args?.on === true);
  });
}

/** The lab's state in a component, redrawn when the shell changes it. */
export function useTouch(): boolean {
  const [v, set] = useState(on);
  useEffect(() => {
    set(on);
    subs.add(set);
    return () => { subs.delete(set); };
  }, []);
  return v;
}

// ---------------------------------------------------------------- the map's model

/** One capability as a listing carries it: the manifest's own entry (`{id, reason, hosts, roots, mode, ...}`). */
export type ListingCap = { id: string; reason?: string; [constraint: string]: unknown };

/** The capability entries of a listing, cleaned: entries without an id are dropped, a bare string is an id. */
export function listingCaps(raw: unknown): ListingCap[] {
  if (!Array.isArray(raw)) return [];
  const out: ListingCap[] = [];
  const seen = new Set<string>();
  for (const c of raw) {
    const entry = typeof c === "string" ? { id: c } : c && typeof c === "object" && typeof (c as { id?: unknown }).id === "string" ? (c as ListingCap) : null;
    if (!entry?.id || seen.has(entry.id)) continue;
    seen.add(entry.id);
    out.push(entry);
  }
  return out;
}

/** The host grants these without a review (`AUTO_GRANTED` in mini-contract; the shell's touchMap.ts). */
const AUTO_GRANTED: ReadonlySet<string> = new Set(["storage.kv", "storage.docs", "notify", "shell.sidebar"]);
/** A sidebar slot is not access to anything; the shell's map leaves it off too. */
const NOT_ACCESS: ReadonlySet<string> = new Set(["shell.sidebar"]);

export interface PortalTile {
  id: string;
  name: string;
  icon: string;
  /** Lit: the package asks for it. Dim: out of reach. */
  state: "lit" | "dim";
  /** Sensitive and lit. */
  amber: boolean;
  /** Asked for now and not by the version approved before. */
  isNew: boolean;
  /** Asked for by both, and this version reaches further. */
  wider: boolean;
  /** Asked for by the version approved before, not by this one. */
  dropped: boolean;
  automatic: boolean;
  info: CapInfo;
  reason?: string;
}
export interface PortalArea { id: string; name: string; tiles: PortalTile[] }

/** The version this listing is compared with: the newest one approved for the same scope. */
export interface Previous { version: string; capabilities: unknown }

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const unbounded = (xs: string[]) => xs.some((h) => h === "*" || h === "*.*");

/** Whether `next` reaches further than `prev` for the same capability: read-only to change, a host, folder, command or field more, or a list that went away. */
export function widens(prev: ListingCap, next: ListingCap): boolean {
  if (prev.mode !== "rw" && next.mode === "rw") return true;
  for (const k of ["hosts", "roots", "commands", "fields"]) {
    const a = list(prev[k]);
    const b = list(next[k]);
    // For hosts, folders and commands no list means anywhere, so nothing reaches further than it; for fields it means fewest.
    if (unbounded(a) || (k !== "fields" && a.length === 0)) continue;
    if (unbounded(b) || (k !== "fields" && b.length === 0)) return true;
    if (b.some((x) => !a.includes(x))) return true;
  }
  return false;
}

/** Every fixed tile, lit or dim for what the listing asks; asked-for capabilities with no tile go under "Other". */
export function listingAreas(caps: readonly ListingCap[], previous?: readonly ListingCap[]): PortalArea[] {
  const asked = new Map(caps.filter((c) => !NOT_ACCESS.has(c.id)).map((c) => [c.id, c]));
  const before = previous ? new Map(previous.filter((c) => !NOT_ACCESS.has(c.id)).map((c) => [c.id, c])) : undefined;
  const tile = (d: { id: string; name: string; icon: string }): PortalTile => {
    const c = asked.get(d.id);
    const p = before?.get(d.id);
    const info = capabilityInfo(d.id, c ? { constraints: c, reason: c.reason } : {});
    const lit = Boolean(c);
    return {
      ...d, state: lit ? "lit" : "dim", amber: lit && info.sensitive,
      isNew: lit && Boolean(before) && !p, wider: lit && Boolean(p && c && widens(p, c)), dropped: !lit && Boolean(p),
      automatic: lit && AUTO_GRANTED.has(d.id), info, reason: typeof c?.reason === "string" && c.reason.trim() ? c.reason.trim() : undefined,
    };
  };
  const known = new Set(TOUCH_AREAS.flatMap((a) => a.tiles.map((t) => t.id)));
  const areas: PortalArea[] = TOUCH_AREAS.map((a) => ({ id: a.id, name: a.name, tiles: a.tiles.map(tile) }));
  const other = [...asked.keys()].filter((id) => !known.has(id));
  if (other.length) areas.push({ id: "other", name: "Other", tiles: other.map((id) => tile({ id, name: capabilityInfo(id).title, icon: "box" })) });
  return areas;
}

/** "Vault", "Vault and Files", "Vault, Files and Git". */
export const andList = (xs: readonly string[]): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
/** A tile name inside a sentence: "Its own storage" reads "its own storage"; names like "AI models" keep their case. */
const inSentence = (name: string): string => (/^Its own /.test(name) ? `i${name.slice(1)}` : name);
const lower = (s: string) => (s && !/^[A-Z]{2}/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** The shared sentences say "this Mac" (the reader's own). Here the reader decides for the people who will install it. */
const theirs = (sentence: string): string => sentence.replace(/\bthis Mac\b/g, "the person's computer");

/** One line of "In plain words" for a lit tile: "Terminal Buddy could open terminal sessions on the person's computer." and its notes. */
export interface PlainLine { id: string; text: string; notes: string[]; amber: boolean; isNew: boolean }

export function plainLines(appName: string, areas: readonly PortalArea[]): PlainLine[] {
  const out: PlainLine[] = [];
  for (const t of areas.flatMap((a) => a.tiles)) {
    if (t.state !== "lit") continue;
    const notes: string[] = [];
    if (t.amber) notes.push("Sensitive");
    if (t.wider) notes.push("Reaches further than the version approved before");
    else if (t.isNew) notes.push("New since the version approved before");
    if (t.automatic) notes.push("Mini allows this without asking");
    if (t.reason) notes.push(`Why: ${t.reason.replace(/[.\s]+$/, "")}`);
    out.push({ id: t.id, text: `${appName} could ${lower(theirs(t.info.sentence)).replace(/[.\s]+$/, "")}.`, notes, amber: t.amber, isNew: t.isNew || t.wider });
  }
  return out;
}

/** The words a screen reader hears for a tile after its name. */
export function tileWords(t: PortalTile): string {
  if (t.state === "dim") return t.dropped ? "Out of reach. The version approved before asked for it." : "Out of reach.";
  const parts = [`${theirs(t.info.sentence).replace(/[.\s]+$/, "")}.`];
  if (t.amber) parts.push("Sensitive.");
  if (t.wider) parts.push("Reaches further than before.");
  else if (t.isNew) parts.push("New.");
  if (t.automatic) parts.push("Automatic.");
  return parts.join(" ");
}

/** The line above the map: what it reaches, and what is sensitive. */
export function summaryLine(areas: readonly PortalArea[]): string {
  const lit = areas.flatMap((a) => a.tiles).filter((t) => t.state === "lit");
  if (!lit.length) return "It asks for nothing beyond the basics.";
  const names = lit.map((t) => inSentence(t.name));
  const amber = lit.filter((t) => t.amber).map((t) => inSentence(t.name));
  const reach = `It could reach ${andList(names)}. Nothing else.`;
  if (!amber.length) return `${reach} None of it is sensitive.`;
  return `${reach} Sensitive: ${andList(amber)}.`;
}

/** The comparison line: "Compared with 1.2.0, approved here: 1.3.0 adds Network. Files reaches further than before. It no longer asks for Git." */
export function compareLine(areas: readonly PortalArea[], version: string, previous: string): string {
  const tiles = areas.flatMap((a) => a.tiles);
  const added = tiles.filter((t) => t.isNew).map((t) => inSentence(t.name));
  const wider = tiles.filter((t) => t.wider).map((t) => inSentence(t.name));
  const dropped = tiles.filter((t) => t.dropped).map((t) => inSentence(t.name));
  const out: string[] = [];
  if (added.length) out.push(`${version} adds ${andList(added)}.`);
  if (wider.length) out.push(`${andList(wider)} ${wider.length === 1 ? "reaches" : "reach"} further than before.`);
  if (dropped.length) out.push(`It no longer asks for ${andList(dropped)}.`);
  if (!out.length) out.push("It asks for the same access.");
  return `Compared with ${previous}, approved here: ${out.join(" ")}`;
}

/** The listing to compare with: the newest approved listing of the same app for the same scope, another version. */
/** The fields of a listing the comparison reads. */
export interface ListingRow { id: string; packageId: string; version: string; scopeKind: string; scopeId?: string | null; status: string; decidedAt?: number | null; requestedAt: number; capabilities?: unknown }

export function previousApproved(listing: Pick<ListingRow, "id" | "packageId" | "version" | "scopeKind" | "scopeId">, rows: readonly ListingRow[]): Previous | undefined {
  const same = rows.filter((r) => r.id !== listing.id && r.status === "approved" && r.packageId === listing.packageId && r.version !== listing.version
    && r.scopeKind === listing.scopeKind && (r.scopeId ?? null) === (listing.scopeId ?? null) && Array.isArray(r.capabilities));
  if (!same.length) return undefined;
  const at = (r: ListingRow) => r.decidedAt ?? r.requestedAt;
  const best = same.reduce((a, b) => (at(b) > at(a) ? b : a));
  return { version: best.version, capabilities: best.capabilities };
}
