// How words look, in the command menu: each choice of the panel by its name (wordOps.ts), for a selection with words of its own.
import { commands, needsEditable, type CommandContext } from "./commands";
import type { Doc, ShapeId } from "./model";
import { ALIGN_NAME, FONT_NAME, INK_NAME, LIST_KEYS, LIST_NAME, MARK_KEYS, MARK_NAME, PLACE_NAME, wordsNow, wordyIn, type WordChange, type WordsNow } from "./wordOps";
import { ALIGNS, FONTS, INKS, MARKS, PLACES } from "./wordStyle";

interface Entry { id: string; label: string; shortcut?: string; keywords: string[]; change: WordChange; /** Offered only while this does not hold already. */ is?: (now: WordsNow) => boolean }
const STYLE = ["text style", "format", "words"];
export const WORD_COMMANDS: readonly Entry[] = [
  ...MARKS.map((m): Entry => ({ id: `words.${MARK_NAME[m].toLowerCase()}`, label: `${MARK_NAME[m]} text`, shortcut: MARK_KEYS[m], keywords: [...STYLE, ...(m === "b" ? ["strong"] : m === "s" ? ["cross out", "strike"] : [])], change: { mark: m } })),
  ...(["bullet", "number"] as const).map((l): Entry => ({ id: `words.${l}s`, label: LIST_NAME[l], shortcut: LIST_KEYS[l], keywords: [...STYLE, "bullets", "points", "numbers"], change: { list: l } })),
  ...ALIGNS.map((a): Entry => ({ id: `words.${a}`, label: `Align text: ${ALIGN_NAME[a].toLowerCase()}`, keywords: [...STYLE, "center", "side"], change: { align: a }, is: (n) => n.align === a })),
  ...PLACES.map((a): Entry => ({ id: `words.${a}`, label: `Align text: ${PLACE_NAME[a].toLowerCase()}`, keywords: [...STYLE, "vertical"], change: { place: a }, is: (n) => n.place === a })),
  ...[null, ...FONTS].map((f): Entry => ({ id: `words.font.${f ?? "usual"}`, label: `Font: ${f ? FONT_NAME[f].toLowerCase() : "usual"}`, keywords: [...STYLE, "typeface", ...(f === "mono" ? ["code", "monospace"] : [])], change: { font: f }, is: (n) => n.font === f })),
  ...[null, ...INKS].map((i): Entry => ({ id: `words.ink.${i ?? "usual"}`, label: `Text colour: ${i ? INK_NAME[i].toLowerCase() : "usual"}`, keywords: [...STYLE, "color"], change: { ink: i }, is: (n) => n.ink === i })),
  { id: "words.clear", label: "Clear text style", keywords: [...STYLE, "plain", "remove"], change: { clear: true }, is: (n) => n.plain },
];

/** Registers them; returns what takes them off again. */
export function registerWordCommands(run: (c: WordChange) => void): () => void {
  let seen: { doc: Doc; selection: readonly ShapeId[]; now: WordsNow | null } | null = null;
  const nowOf = (ctx: CommandContext) => {
    if (seen?.doc !== ctx.doc || seen.selection !== ctx.selection) seen = { doc: ctx.doc, selection: ctx.selection as readonly ShapeId[], now: wordsNow(ctx.doc, wordyIn(ctx.doc, ctx.selection as readonly ShapeId[])) };
    return seen.now;
  };
  const undo = WORD_COMMANDS.map(({ change, is, ...c }) => commands.register({
    ...c, enabled: (ctx) => { const now = !ctx.presenting && needsEditable(ctx) ? nowOf(ctx) : null; return !!now && !is?.(now); }, run: () => run(change),
  }));
  return () => { for (const u of undo) u(); };
}
