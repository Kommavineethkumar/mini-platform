// What the person corrects while they type. The line is read again at every key, so a correction is kept by the words it is
// about, not by their place: "Rao is the company" still holds after more is typed in front of it. Pure.
import type { Draft, TypedKind, TypedPart, TypedRead } from "../types";

export type PieceKind = TypedKind | "out";
export type Fixes = Readonly<Record<string, PieceKind>>;
export interface Piece extends Omit<TypedPart, "kind"> { key: string; kind: PieceKind; /** What it was read as. */ read: TypedKind }

const keyOf = (text: string): string => text.trim().toLocaleLowerCase();
/** Kinds a card holds one of, in words: two pieces cannot both be it, so choosing one swaps them. */
const SINGLE: readonly TypedKind[] = ["name", "nickname", "company", "role"];

export function piecesOf(read: TypedRead, fixes: Fixes): Piece[] {
  return read.parts.map((p) => ({ ...p, key: keyOf(p.text), read: p.kind, kind: fixes[keyOf(p.text)] ?? p.kind })).sort((a, b) => a.from - b.from);
}

/** The corrections after "this piece is a …". What held that place before takes this piece's old one, so
 *  nothing typed is lost; what was taken for the name, and is not, is most often the company. */
export function choose(pieces: readonly Piece[], piece: Piece, kind: PieceKind, fixes: Fixes): Fixes {
  const next: Record<string, PieceKind> = { ...fixes, [piece.key]: kind };
  if (kind !== "out" && SINGLE.includes(kind)) {
    const other = pieces.find((p) => p.key !== piece.key && p.kind === kind);
    if (other) next[other.key] = piece.kind !== "out" && SINGLE.includes(piece.kind) ? piece.kind : kind === "name" && !pieces.some((p) => p.kind === "company") ? "company" : "about";
  }
  return next;
}

/** What a piece can be: only kinds its words could be, so the menu stays short. */
export function kindsFor(piece: Piece): TypedKind[] {
  const digits = piece.text.replace(/\D/g, "").length;
  const out: TypedKind[] = ["name", "nickname"];
  if (digits >= 3) out.push("phone");
  if (piece.text.includes("@")) out.push("email");
  out.push("company", "role");
  if (/\w\.\w/.test(piece.text) && !piece.text.includes("@")) out.push("link");
  out.push("address", "tag", "about");
  if (!out.includes(piece.read)) out.unshift(piece.read);
  return out;
}

const LISTS = { email: "emails", phone: "phones", link: "links", address: "addresses" } as const;
const isList = (k: PieceKind): k is keyof typeof LISTS => k in LISTS;
const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean).join("\n");

/** The card as read, with the corrections made. */
export function fixedDraft(read: TypedRead, fixes: Fixes): Draft {
  const moved = piecesOf(read, fixes).filter((p) => p.kind !== p.read);
  if (!moved.length) return read.draft;
  const d = JSON.parse(JSON.stringify(read.draft)) as Draft;
  const nth = (p: Piece) => read.parts.filter((x) => x.kind === p.read).findIndex((x) => x.from === p.from);
  // Everything out first, the last of each kind before the first, so a place still means the same piece.
  for (const p of [...moved].reverse()) {
    if (isList(p.read)) d[LISTS[p.read]].splice(nth(p), 1);
    else if (p.read === "tag") d.tags.splice(nth(p), 1);
    else if (p.read === "about") { d.about = lines((d.about ?? "").replace(p.text, "")); if (!d.about) delete d.about; }
    else if (p.read === "name") d.name = "";
    else delete d[p.read];
  }
  for (const p of moved) {
    const text = p.text.trim();
    if (p.kind === "out") continue;
    if (isList(p.kind)) d[LISTS[p.kind]].push({ value: text });
    else if (p.kind === "tag") d.tags.push(text.replace(/^#/, ""));
    else if (p.kind === "about") d.about = lines(`${d.about ?? ""}\n${text}`);
    else if (p.kind === "birthday") d.birthday = read.draft.birthday;
    else d[p.kind] = text;
  }
  return d;
}
