// What is different between two versions of a board, one item at a time: added, moved, changed or taken away, and in plain
// words what about it changed. History marks these on the board and lists them (HistoryMode.tsx, ChangeList.tsx), and the
// ones somebody picks can be put back (putBack.ts). Pure: no DOM, no room.
import { sameShape } from "./history";
import { isConnector, isKnown, isOpaque, type Doc, type End, type Shape, type ShapeId } from "./model";
import { layerRowName } from "./review";

export type ChangeKind = "added" | "moved" | "changed" | "removed";
export const CHANGE_KINDS: readonly ChangeKind[] = ["added", "moved", "changed", "removed"];

/** Against the board now, what has gone comes first: it is what people come to get back. */
export const SINCE_ORDER: readonly ChangeKind[] = ["removed", "changed", "moved", "added"];

export interface Change {
  id: ShapeId;
  kind: ChangeKind;
  /** What sort of item it is, for its small drawing. */
  shape: string;
  /** What the item is called: its kind and its first words. */
  name: string;
  /** What changed about it, in a few words. Empty for an item that was only added, moved or taken away. */
  about: string;
}

const SNIPPET = 48;
const snip = (text: string | undefined): string => {
  const line = (text ?? "").replace(/\s+/g, " ").trim(), chars = [...line];
  return chars.length > SNIPPET ? `${chars.slice(0, SNIPPET).join("").trimEnd()}…` : line;
};
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const freeEnd = (e: End): boolean => !("shape" in e);

/** "Colour, size": a list reads as one line, so only its first word has a capital. */
const listed = (words: readonly string[]): string => words.map((w, i) => (i && /^[A-Z]/.test(w) ? w.charAt(0).toLowerCase() + w.slice(1) : w)).join(", ");

/** What a field of a few kinds of item is to a person. */
const ABOUT: Readonly<Record<string, string>> = { table: "Cells", art: "Picture", ink: "Its line", timeline: "Dates", stack: "Stack", mind: "Mind map", clip: "Clipping", skip: "Shown in slides", card: "Card", page: "Page", thing: "Card",
  curve: "Line style", fromMark: "Line style", toMark: "Line style", corners: "Corners", sheer: "See-through fill", shadow: "Shadow",
  textMarks: "Text style", textAlign: "Text style", textPlace: "Text style", textFont: "Text style", part: "Part", proto: "Where it leads", starts: "Prototype start" };

/** The fields that only say where an item is: a change in nothing else is a move. */
const PLACE = new Set(["x", "y"]);

/** How `was` became `now`: moved when only its place is new, otherwise changed, with what is new about it. */
export function howChanged(was: Shape, now: Shape): { kind: "moved" | "changed"; about: string } {
  if (was.kind !== now.kind) return { kind: "changed", about: "Another shape" };
  const a = was as unknown as Record<string, unknown>, b = now as unknown as Record<string, unknown>;
  const said = new Set<string>();
  let moved = false, followed = false;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    // Marks are kept with the words they are on, so new words write them again.
    if (same(a[k], b[k]) || (k === "textMarks" && a.text !== b.text)) continue;
    if (PLACE.has(k)) { moved = true; continue; }
    // What a copy of a part last followed (parts.ts) is not seen: what it changed about the item is told by its own field.
    if (k === "piece") { followed = true; continue; }
    if (k === "parent") {
      const p = a[k] as Shape["parent"], q = b[k] as Shape["parent"];
      if (p?.id !== q?.id) { moved = true; said.add(q?.id === "root" ? "Out of its frame" : "Into a frame"); } else said.add("Order");
      continue;
    }
    if (k === "from" || k === "to") {
      if (freeEnd(a[k] as End) && freeEnd(b[k] as End)) moved = true; else said.add("What it joins");
      continue;
    }
    if (k === "text") {
      const before = snip(a.text as string | undefined), after = snip(b.text as string | undefined);
      said.add(!before ? `Words: “${after}”` : !after ? "Words taken out" : before === after ? "Words" : `“${before}” became “${after}”`);
      continue;
    }
    said.add(k === "w" || k === "h" ? "Size" : k === "rot" ? "Turned" : k === "fill" || k === "stroke" ? "Colour" : k === "textSize" ? "Text size"
      : k === "locked" ? (b[k] ? "Locked" : "Unlocked") : k === "hidden" ? (b[k] ? "Hidden" : "Shown") : k === "line" || k === "route" || k === "fromHead" || k === "toHead" ? "Line style" : k === "weight" || k === "dash" ? (now.kind === "connector" ? "Line style" : "Outline") : ABOUT[k] ?? "Details");
  }
  if (followed && !moved && !said.size) said.add("Part");
  // Into or out of a frame is a move, and says which; so is a new place with a new order among the rest.
  const other = [...said].filter((w) => w !== "Out of its frame" && w !== "Into a frame" && w !== "Order");
  if (moved && !other.length) return { kind: "moved", about: [...said].filter((w) => w !== "Order").join(", ") };
  // A resize from the top or the left moves the corner as well: that is a new size, not a move.
  return { kind: "changed", about: listed([...(moved && !said.has("Size") ? ["Moved"] : []), ...said]) };
}

/** Everything that is different from `from` to `to`, what is on the board in the order it is drawn from the top down. */
export function versionChanges(from: Doc, to: Doc): Change[] {
  const out: Change[] = [];
  const named = (s: Shape, doc: Doc) => (isKnown(s) || isOpaque(s) ? layerRowName(s, (id) => doc.get(id)) : "Item");
  for (const [id, now] of to) {
    const was = from.get(id);
    if (!was) out.push({ id, kind: "added", shape: now.kind, name: named(now, to), about: "" });
    else if (!sameShape(was, now)) out.push({ id, shape: now.kind, name: named(now, to), ...howChanged(was, now) });
  }
  for (const [id, was] of from) if (!to.has(id)) out.push({ id, kind: "removed", shape: was.kind, name: named(was, from), about: "" });
  const place = (c: Change): [number, number] => {
    const s = (c.kind === "removed" ? from : to).get(c.id);
    return s && !isConnector(s) && !isOpaque(s) ? [s.y, s.x] : [Infinity, Infinity];
  };
  const at = new Map(out.map((c) => [c.id, place(c)]));
  // Lines come last in their group: they are read by what they join.
  return out.sort((a, b) => {
    const kind = CHANGE_KINDS.indexOf(a.kind) - CHANGE_KINDS.indexOf(b.kind);
    if (kind) return kind;
    const [ay, ax] = at.get(a.id) ?? [0, 0], [by, bx] = at.get(b.id) ?? [0, 0];
    return ay === by ? (ax === bx ? 0 : ax - bx) : ay - by;
  });
}

export type ChangeCounts = Record<ChangeKind, number>;
export const noChanges = (): ChangeCounts => ({ added: 0, moved: 0, changed: 0, removed: 0 });

/** How many of each, without the words: what a row of the timeline shows. */
export function countChanges(from: Doc, to: Doc): ChangeCounts {
  const n = noChanges();
  for (const [id, now] of to) { const was = from.get(id); if (!was) n.added++; else if (!sameShape(was, now)) n[howChanged(was, now).kind]++; }
  for (const id of from.keys()) if (!to.has(id)) n.removed++;
  return n;
}
export const countOf = (changes: readonly Change[]): ChangeCounts => {
  const n = noChanges();
  for (const c of changes) n[c.kind]++;
  return n;
};
export const totalOf = (n: ChangeCounts): number => n.added + n.moved + n.changed + n.removed;

/** "2 added, 1 moved", or "No changes". */
export const countWords = (n: ChangeCounts): string => CHANGE_KINDS.filter((k) => n[k]).map((k) => `${n[k]} ${k}`).join(", ") || "No changes";

/** What each kind is called over the list and on the board. `since`: the board now against an earlier version, so what is gone can be put back. */
export const KIND_WORDS: Record<ChangeKind, { step: string; since: string }> = {
  added: { step: "Added", since: "Added since" },
  moved: { step: "Moved", since: "Moved since" },
  changed: { step: "Changed", since: "Changed since" },
  removed: { step: "Removed", since: "Removed since" },
};

/** The words of an item for a screen reader's row: what it is and what happened to it. */
export const changeLabel = (c: Change): string => [c.name, c.kind, c.about].filter(Boolean).join(", ");
/** The item's own words, for where a drawing says its kind already; the kind when it has none. */
export const shortName = (c: Change): string => c.name.replace(/^[^:“]{1,40}: /, "") || c.name;
