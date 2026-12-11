// "What it can touch", the request in four cells (portal.html#touch: "The request, in four cells"; language.html, "Four-cell
// approval card": "The agent, guests, install and the shell dialog all ask this way"). An install, update or incoming review
// already draws the map; under it, the same four cells every approval card has, in the same order: What, Where, Cost, Undo.
// Pure words over the review's lines as the map reads them, so the cells change as the person switches tiles off. It only
// says; it never grants, and the Undo cell names only what Mini can really take back from here.
import type { UndoState } from "../../state/trustModel";
import { AUTO_GRANTED, andList, touchAreas, type TouchLine, type TouchTile } from "../common/touchMap";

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
  /** An update: the version it moves from, when known. */
  updating?: { from?: string };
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

/** The four cells for a review, in the approval card's order. Reads only. */
export function reviewCells(i: ReviewCellsInput): ReviewCells {
  const lit = litTiles(i.lines);
  const what: ReviewCell = i.replaces
    ? { text: `Replace ${i.replaces.name}`, sub: `With ${i.name} ${i.version}: ${reachSub(lit).toLowerCase()}` }
    : i.updating
      ? { text: `${i.name} ${i.version}`, sub: updateSub(lit) }
      : { text: `Add ${i.name}`, sub: reachSub(lit) };
  const tokens = lit.filter((t) => TOKEN_TILES.has(t.id));
  const cost: ReviewCell = tokens.length
    ? { text: "Free", sub: `Using ${andList(tokens.map((t) => t.name))} may cost tokens` }
    : { text: "Free" };
  const where: ReviewCell = { text: whereText(i.where, i.scopeKind) };
  return { what, where, cost, undo: undoCell(i, lit) };
}

/**
 * The Undo cell, only as far as Mini can really take it back. A replace removes the other app for good. An update can't be
 * stepped back from here, though its new access can be revoked. An install can be uninstalled, keeping its data 30 days, but
 * what it does with access beyond its own space (a file it writes, a message it sends) stays done.
 */
function undoCell(i: ReviewCellsInput, lit: readonly TouchTile[]): ReviewUndoCell {
  if (i.replaces) return { state: "no", text: "Can't be undone", sub: `${i.replaces.name} and what it stored are removed` };
  if (i.updating) {
    const from = i.updating.from?.trim();
    const added = lit.some((t) => t.isNew);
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

