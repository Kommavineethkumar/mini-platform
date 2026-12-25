// "Save to Notes" (Labs, `labsCodeNotes`): what the Editor hands Notes' own capture sheet for the selected lines. Pure but for
// the name of the part. The person chooses what is kept there and presses Save; nothing is written by the hand-off, and nothing
// goes along but these lines and where they are.
import { parseSource } from "@mini/sdk";
import { maySecret } from "../gitchanges/secrets";
import { NOTES_APP } from "../handOff";
import { basename } from "../paths";
import { firstCode, named } from "./find";

/** What one piece of code in a note may hold: Notes' sheet keeps this many characters, and a source this many lines. */
export const MAX_KEPT_CHARS = 20_000, MAX_KEPT_LINES = 2_000;
const MAX_PART = 80;

/** The document as CodeMirror's `Text` gives it. */
export interface Doc { readonly lines: number; line(n: number): { readonly text: string }; toString(): string }
/** Whole lines of a file, from 1. */
export interface KeptLines { line: number; to: number; text: string }

/** The selected lines in full, their indent as it is, without empty lines at the ends; null when nothing else is selected. */
export function keptLines(doc: Doc, from: number, to: number): KeptLines | null {
  let a = Math.max(1, from), b = Math.min(doc.lines, to);
  while (a <= b && !doc.line(a).text.trim()) a++;
  while (b >= a && !doc.line(b).text.trim()) b--;
  if (a > b) return null;
  // More than a note can take is refused by its lines alone (`notKept`), whatever they say.
  return { line: a, to: b, text: b - a >= MAX_KEPT_LINES ? "" : Array.from({ length: b - a + 1 }, (_, i) => doc.line(a + i).text).join("\n") };
}

/** Why these lines can't be kept in a note, in words, or null when they can. */
export function notKept(file: { path: string; draft?: boolean; unavailable?: boolean }, kept: KeptLines | null): string | null {
  if (file.draft || file.unavailable) return "Save the file first, so the note can find it again";
  if (maySecret(file.path)) return "This file may hold passwords or keys, so it stays out of notes";
  if (!kept) return "The selected lines are empty";
  return kept.text.length > MAX_KEPT_CHARS || kept.to - kept.line >= MAX_KEPT_LINES ? "Too much for one note. Select fewer lines" : null;
}

/** The part of the file these lines are, by name: the one they begin, the one they are in, or the first one among them. */
export async function partName(path: string, text: string, { line, to }: KeptLines): Promise<string | undefined> {
  const at = line - 1 + firstCode(text.split(/\r\n?|\n/).slice(line - 1, to)), here = named(path, text).filter((d) => d.at >= line - 1 && d.at < to);
  let name = here.find((d) => d.at === at)?.name;
  if (!name) {
    // The syntax tree says what a line in the middle of a function belongs to; it is only loaded when it is needed.
    const part = await import("../leftoff/partHere").then((m) => m.partHere(basename(path), text, line)).catch(() => undefined);
    name = part && part.word !== "near" ? part.name : here.find((d) => !d.local)?.name;
  }
  return name?.replace(/\s*·\s*/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_PART) || undefined;
}

/** Notes' "Save to Notes" sheet for these lines, or null when they name no place it could keep. `lang`: the code block's language tag. */
export function codeCapture(path: string, kept: KeptLines, lang: string | undefined, part?: string) {
  const { line, to, text } = kept, source = parseSource({ kind: "file", path, line, to, title: part });
  if (!source) return null;
  return {
    app: NOTES_APP, view: "capture", slot: "pane" as const,
    params: { capture: { title: part ? `${part} in ${basename(path)}` : basename(path), selection: text, source, ...(lang ? { lang } : {}), app: "Editor" } },
  };
}
