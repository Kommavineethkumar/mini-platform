// LIB-23, App blocked by an admin or yanked (portal.html, FLOWS.md LIB-23): what a Library card says about an app that was
// blocked or yanked, in words, and the plain line that stands in place of Install. Pure (unit tested); the card, the detail sheet
// and the Installed tab draw it with the lab "Blocked or yanked, in words" (labs.libblocked) on.
//
// Three sources, read in this order, and nothing is said unless one is there:
//  1. `blocked` (sent today): the host marks an installed copy whose version the portal operator blocked everywhere
//     (`updates::blocked_installed`, from the Portal catalogue's `blockedVersions`). The Portal sends the version and when,
//     never who or why, so the card says "your portal's operator" and asks you to ask an admin.
//  2. `listingBlock` (documented, not sent by today's host): an organisation, workspace or project admin blocked the listing
//     in their scope (PORTAL_API.md, `decide {decision: "block"}`; a listing carries `decidedBy`, `decidedAt` and `note`).
//     Today's `GET /catalog` lists approved listings only, so a blocked listing never reaches the Library.
//  3. `withdrawn` (documented, not sent by today's host): a version marked `yanked` or `blocked` in the signed app index
//     (app-distribution.md § 5.4, DECISIONS D35: the owner for first-party apps, organisation admins for their own).
//
// Nothing here stops, removes or rolls back an installed copy. Today's host keeps a blocked copy running and only refuses to
// install it again, so the words say exactly that and nothing more.
import type { ShellApp } from "../../api/client";
import type { RichEntry, Status } from "./logic";

/** An admin's block of one listing, in the shape a Portal listing has (`decidedBy` is the deciding person, `note` their note). */
export interface ListingBlock { decidedBy?: { id?: string; name?: string | null } | null; decidedAt?: number | null; note?: string | null; scopeName?: string | null }
/** A version the app index marks yanked or blocked (app-distribution.md § 5.4); `by` names who did it, `reason` says why. */
export interface Withdrawn { version: string; status: "yanked" | "blocked"; by?: string | null; at?: number | null; reason?: string | null }

/** A catalogue entry with the two documented fields this flow reads when a host sends them. */
export type BlockEntry = RichEntry & { listingBlock?: ListingBlock | null; withdrawn?: Withdrawn | null };

export interface BlockLine {
  kind: "blocked" | "yanked";
  /** The card's pill: Blocked or Yanked. */
  pill: "Blocked" | "Yanked";
  /** Who did it and when, as one sentence: "Blocked by your portal’s operator on 3 Dec 2026." */
  who: string;
  /** The admin's own note or the index's reason, when one is sent. */
  note?: string;
  /** In place of Install: what it means for a copy here. */
  line: string;
  /** Update stays offered: installing the newer version moves this copy off the blocked or yanked one. */
  update: boolean;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const text = (v: unknown, n: number): string | undefined => (typeof v === "string" && v.trim() ? clip(v.trim().replace(/\s+/g, " "), n) : undefined);
const when = (at: unknown): number | undefined => (typeof at === "number" && Number.isFinite(at) && at > 0 ? at : undefined);

/** " on 3 Dec 2026", or nothing when the date is unknown. */
export function onDay(at: unknown): string {
  const t = when(at);
  return t === undefined ? "" : ` on ${new Date(t).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}`;
}

function updateLine(e: RichEntry, verb: string): string {
  return e.updateAvailable && e.version ? ` Update to ${clip(e.version, 40)} to ${verb}.` : "";
}

/**
 * What the card says, or undefined when nothing is blocked or yanked. A development copy is never the blocked package, so it
 * says nothing about one.
 */
export function blockLine(e: BlockEntry, installedApp?: Pick<ShellApp, "source" | "version">): BlockLine | undefined {
  if (installedApp?.source === "dev") return undefined;
  const mine = e.installed ? (e.installedVersion ?? installedApp?.version ?? undefined) : undefined;
  const yours = mine ? `Your copy (${clip(mine, 40)})` : "Your copy";

  // 1. The portal operator blocked the installed version everywhere (sent by today's host).
  if (e.installed && e.blocked && typeof e.blocked.version === "string" && (!mine || e.blocked.version === mine)) {
    const v = clip(e.blocked.version, 40);
    return {
      kind: "blocked", pill: "Blocked", update: !!e.updateAvailable,
      who: `Blocked by your portal’s operator${onDay(e.blocked.blockedAt)}.`,
      line: `Your copy (${v}) keeps working, but it can’t be installed again.${updateLine(e, "move off it") || " The portal doesn’t say why: ask your admin."}`,
    };
  }

  // 2. An admin blocked this listing in their organisation, workspace or project (documented shape; guarded).
  const lb = e.listingBlock;
  if (lb && typeof lb === "object") {
    const name = text(lb.decidedBy?.name, 60);
    const scope = text(lb.scopeName, 60);
    const by = name ?? (scope ? `an admin of ${scope}` : "an admin");
    return {
      kind: "blocked", pill: "Blocked", update: false,
      who: `Blocked by ${by}${onDay(lb.decidedAt)}.`,
      note: text(lb.note, 200),
      line: e.installed ? `${yours} keeps working, but it can’t be installed again from here.` : "It can’t be installed from here.",
    };
  }

  // 3. The app index yanked or blocked a version (documented shape; guarded). Only the version on this Mac, or the one offered.
  const w = e.withdrawn;
  if (w && typeof w === "object" && (w.status === "yanked" || w.status === "blocked") && typeof w.version === "string") {
    const target = mine ?? e.version;
    if (w.version !== target) return undefined;
    const yanked = w.status === "yanked";
    const by = text(w.by, 60) ?? "its publisher";
    const v = clip(w.version, 40);
    const line = !e.installed
      ? `Version ${v} can’t be installed.`
      : yanked
        ? `Your copy (${v}) keeps working.${updateLine(e, "move off it") || " No newer version is offered yet."}`
        : `Your copy (${v}) can’t be installed again.${updateLine(e, "replace it") || " No fixed version is offered yet."}`;
    return {
      kind: yanked ? "yanked" : "blocked", pill: yanked ? "Yanked" : "Blocked", update: !!e.updateAvailable && !!e.installed,
      who: `${yanked ? "Yanked" : "Blocked"} by ${by}${onDay(w.at)}.`,
      note: text(w.reason, 200),
      line,
    };
  }
  return undefined;
}

/** The Installed tab's status and line for the same states, for a copy from the same source as the entry. */
export function installedBlockNote(a: ShellApp, entry: BlockEntry | undefined): { status: Status; line: string } | undefined {
  if (!entry || entry.packageId !== a.id || (entry.source !== undefined && entry.source !== a.source)) return undefined;
  const b = blockLine({ ...entry, installed: true, installedVersion: entry.installedVersion ?? a.version }, a);
  if (!b) return undefined;
  return { status: { kind: b.kind === "yanked" ? "warn" : "danger", text: b.pill }, line: [b.who, b.note ? `“${b.note}”` : "", b.line].filter(Boolean).join(" ") };
}
