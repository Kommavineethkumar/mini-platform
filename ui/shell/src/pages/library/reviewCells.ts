// "What it can touch", the request in four cells (portal.html#touch: "The request, in four cells"; language.html, "Four-cell
// approval card": "The agent, guests, install and the shell dialog all ask this way"). An install, update or incoming review
// already draws the map; under it, the same four cells every approval card has, in the same order: What, Where, Cost, Undo.
// Pure words over the review's lines as the map reads them, so the cells change as the person switches tiles off. It only
// says; it never grants, and the Undo cell names only what Mini can really take back from here.
import type { Grant } from "@mini/types";
import type { UndoState } from "../../state/trustModel";
import { AUTO_GRANTED, TILE_UNDO_MS, andList, grantsToRevoke, restorable, touchAreas, type TouchLine, type TouchTile } from "../common/touchMap";

export interface ReviewCell { text: string; sub?: string }
export interface ReviewUndoCell extends ReviewCell { state: UndoState }
export interface ReviewCells { what: ReviewCell; where: ReviewCell; cost: ReviewCell; undo: ReviewUndoCell }

export interface ReviewCellsInput {
  /** The review's lines as the map draws them (an update's dropped lines included). */
  lines: readonly TouchLine[];
  name: string;
  version: string;
  /** The scope it installs for, as the review dialog names it ("Just me", "Atlas Platform"). */
  where: string;
  scopeKind: string;
  /**
   * An update: the version it moves from, when known. `keptReady`: the host keeps that version ready for 24 hours and puts
   * it back if the new one fails to start (flow LIB-10; every update but a linked dev folder's). `rollBack`: Roll back
   * shows in the Library while it does (labs.librollback).
   */
  updating?: { from?: string; keptReady?: boolean; rollBack?: boolean };
  /** Installing takes over another app's id: the app it removes. */
  replaces?: { name: string };
}

/** Tiles that cost tokens when used: the app's AI use is paid for like the Agent's. */
const TOKEN_TILES: ReadonlySet<string> = new Set(["model", "speech", "condense"]);

const areas = (n: number): string => (n === 1 ? "1 area" : `${n} areas`);

/** Lit tiles: what it will be able to reach once the person accepts. */
const litTiles = (lines: readonly TouchLine[]): TouchTile[] => touchAreas(lines).flatMap((a) => a.tiles).filter((t) => t.state === "lit");

/** How many areas it reaches, and how many of those are sensitive: "4 areas, 2 sensitive", or that it asks for none. */
function reachSub(lit: readonly TouchTile[]): string {
  if (!lit.length) return "Asks for no access";
  const hot = lit.filter((t) => t.amber).length;
  return hot ? `${areas(lit.length)}, ${hot} sensitive` : areas(lit.length);
}

/** What an update adds that the person still allows: new areas and areas that reach further. */
function updateSub(lit: readonly TouchTile[]): string {
  const added = lit.filter((t) => t.isNew && !t.wider).length;
  const wider = lit.filter((t) => t.wider).length;
  if (!added && !wider) return "No new access";
  const parts: string[] = [];
  if (added) parts.push(`+${areas(added)}`);
  if (wider) parts.push(`${wider} ${wider === 1 ? "reaches" : "reach"} further`);
  return parts.join(", ");
}

const whereText = (where: string, kind: string): string => {
  if (kind === "user") return "Library · just you";
  if (kind === "public") return "Library · everyone";
  return `Library · everyone in ${where}`;
};

/** Free, naming AI token use when an AI tile is lit: the app's AI use is paid for like the Agent's. */
function costCell(lit: readonly TouchTile[]): ReviewCell {
  const tokens = lit.filter((t) => TOKEN_TILES.has(t.id));
  return tokens.length ? { text: "Free", sub: `Using ${andList(tokens.map((t) => t.name))} may cost tokens` } : { text: "Free" };
}

/** The four cells for a review, in the approval card's order. Reads only. */
export function reviewCells(i: ReviewCellsInput): ReviewCells {
  const lit = litTiles(i.lines);
  const what: ReviewCell = i.replaces
    ? { text: `Replace ${i.replaces.name}`, sub: `With ${i.name} ${i.version}: ${reachSub(lit).toLowerCase()}` }
    : i.updating
      ? { text: `${i.name} ${i.version}`, sub: updateSub(lit) }
      : { text: `Install ${i.name}`, sub: reachSub(lit) };
  const cost = costCell(lit);
  const where: ReviewCell = { text: whereText(i.where, i.scopeKind) };
  return { what, where, cost, undo: undoCell(i, lit) };
}

/**
 * The Undo cell, only as far as Mini can really take it back. A replace removes the other app for good. An update can't be
 * stepped back from here, though its new access can be revoked; for 24 hours Mini keeps the version before it ready and
 * goes back to it if the new one fails to start (round sixty-one), which the cell says only when the host does that. An install can be uninstalled, keeping its data 30 days, but
 * what it does with access beyond its own space (a file it writes, a message it sends) stays done.
 */
function undoCell(i: ReviewCellsInput, lit: readonly TouchTile[]): ReviewUndoCell {
  if (i.replaces) return { state: "no", text: "Can't be undone", sub: `${i.replaces.name} and what it stored are removed` };
  if (i.updating) {
    const from = i.updating.from?.trim();
    const added = lit.some((t) => t.isNew);
    if (i.updating.keptReady) {
      const before = from || "the version before";
      return {
        state: "partly",
        text: `Keeps ${before} for 24 hours`,
        sub: `If ${i.version} fails to start, Mini goes back to ${before} with the access it had then${i.updating.rollBack ? ", or when you press Roll back in the Library" : ""}. ${added ? "Revoke the new access any time on its Library page" : "Revoke any access any time on its Library page"}`,
      };
    }
    return {
      state: "partly",
      text: from ? `Can't go back to ${from}` : "Can't go back from here",
      sub: added ? "Revoke the new access any time on its Library page" : "Revoke any access any time on its Library page",
    };
  }
  const beyond = lit.some((t) => !AUTO_GRANTED.has(t.id));
  return beyond
    ? { state: "partly", text: "Uninstall any time", sub: "It keeps its data 30 days. What it does with its access stays done." }
    : { state: "undoable", text: "Uninstall any time", sub: "It keeps its data 30 days, so reinstalling brings it back." };
}

// ---------------------------------------------------------------- the Installed view (portal.html#touch, "Installed: revoke")

export interface InstalledCellsInput {
  /** The installed map's lines (heldLines): what it holds now, automatic access included. */
  lines: readonly TouchLine[];
  /** Its grants as the host lists them: who gave each says whether a revoke can be put back. */
  grants: readonly Pick<Grant, "id" | "capability" | "decision" | "grantedBy">[];
  /** The scope it is installed for, as the page names it ("Just me", "Atlas Platform"). */
  where: string;
  scopeKind: string;
  /** Capabilities revoked from the map whose Undo is still offered (the map's recent revokes with an Undo). */
  pending?: readonly string[];
  /** Capabilities "Don't allow any of it" took whose one Undo for 10 minutes is still offered (round forty-nine). */
  held?: readonly string[];
  /** Agent yeses "Don't allow any of it" took that the same Undo can still put back (round fifty-seven). */
  heldAgents?: number;
}

const minutes = (ms: number): string => `${Math.round(ms / 60_000)} minutes`;

/**
 * The same four cells on an installed app's Library page, under its map: what a press on a lit tile does there. What says
 * a press revokes an area and how much it reaches now; Where and Cost read as on the review; Undo is worked out per tile
 * from who gave each grant, because only a yes given on a request is kept by the Trust ledger and comes back exactly. A
 * grant from the install review or a linked dev folder is deleted for good, so the cell names those tiles. Reads only.
 */
export function installedCells(i: InstalledCellsInput): ReviewCells {
  const lit = litTiles(i.lines);
  const revocable = lit.filter((t) => !t.autoGranted && grantsToRevoke(i.grants, t.id).length > 0);
  const what: ReviewCell = revocable.length
    ? { text: "Revoke an area", sub: `Press a lit tile. Now it reaches ${reachSub(lit).toLowerCase()}.` }
    : { text: "Nothing to revoke", sub: lit.length ? "It holds only the access every app gets" : "It holds no access" };
  return { what, where: { text: whereText(i.where, i.scopeKind), sub: revocable.length ? "A revoke takes effect at once" : undefined }, cost: costCell(lit), undo: installedUndo(i, revocable) };
}

function installedUndo(i: InstalledCellsInput, revocable: readonly TouchTile[]): ReviewUndoCell {
  // A revoke the Trust ledger keeps comes back from its tile for 10 minutes ("tick it again"); the toast's Undo is shorter.
  const window = `Undo for ${minutes(TILE_UNDO_MS)}`;
  // A revoke whose Undo is still offered comes first: its tile is no longer lit, so name it from the tile table.
  const pending = i.pending ?? [];
  const waiting = pending.map(tileNameOf);
  // What only "Don't allow any of it"'s one Undo puts back: areas with no put-back on their tile, and its agent yeses.
  const agents = i.heldAgents ?? 0;
  const back = [...(i.held ?? []).filter((c) => !pending.includes(c)).map(tileNameOf), ...(agents ? [agents === 1 ? "1 agent permission" : `${agents} agent permissions`] : [])];
  const fromUndo = back.length ? `${andList(back)} can still come back, from Undo under the map` : "";
  if (waiting.length) {
    const tiles = `${andList(waiting)} can still come back: press ${waiting.length === 1 ? "its tile" : "their tiles"} again`;
    return { state: "undoable", text: window, sub: fromUndo ? `${tiles}. ${fromUndo}` : tiles };
  }
  if (back.length) return { state: "undoable", text: "Undo for 10 minutes", sub: fromUndo };
  if (!revocable.length) return { state: "readonly", text: "Nothing to undo", sub: litTiles(i.lines).length ? "Automatic access goes only when you uninstall it" : undefined };
  const held = (t: TouchTile) => grantsToRevoke(i.grants, t.id);
  const kept = revocable.filter((t) => held(t).every(restorable));
  const gone = revocable.filter((t) => !held(t).every(restorable));
  if (!gone.length) return { state: "undoable", text: window, sub: "Each revoke comes back exactly as it was: press its tile again" };
  const names = andList(gone.map((t) => t.name));
  const them = gone.length === 1 ? "it" : "them";
  // Only a yes given on a request is restorable; the rest came from the install or update review, or a linked dev folder.
  const installed = gone.every((t) => held(t).every((g) => restorable(g) || g.grantedBy === "user"));
  const why = installed
    ? `${names} ${gone.length === 1 ? "was" : "were"} allowed when it was installed, so revoking ${them} can't be put back. It asks again when it needs ${them}.`
    : `Revoking ${names} can't be put back here. It asks again when it needs ${them}.`;
  if (!kept.length) return { state: "no", text: "No undo here", sub: why };
  return { state: "partly", text: `${window}, not for all`, sub: `${andList(kept.map((t) => t.name))} can come back. ${why}` };
}

/** A capability's tile name, lit or not (a revoked one is no longer lit). */
const tileNameOf = (id: string): string => touchAreas([{ id, on: true }]).flatMap((a) => a.tiles).find((t) => t.id === id)?.name ?? id;
