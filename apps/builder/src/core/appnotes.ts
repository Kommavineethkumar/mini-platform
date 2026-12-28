// App notes (Labs): a few short lines the person keeps with one app, which Builder keeps in mind on every change to it, like
// "It's for my team of nurses" or "Never use red". Lovable calls this Knowledge and keeps it under project settings; Builder keeps
// it one line above the box you type in, so you always see what is being kept in mind, and it offers to keep a note when an ask
// reads like a standing wish ("From now on, keep the words short").
// The notes go to the model with every ask, below the person's change, as the person's own words about this app. They never widen
// what the app may do: the engine's hard rules and the permission check still decide that. Pure: no I/O, no DOM.

export const NOTES_SETTING = "labsAppNotes";

export const notesOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[NOTES_SETTING] === true;

/** At most this many notes per app. A few lines are read every time; a long list is read by no one. */
export const MAX_NOTES = 8;
/** At most this many characters per note. */
export const MAX_NOTE_CHARS = 160;

/** Starting points offered while an app has no notes. Each one is a whole note the person can keep or change. */
export const NOTE_STARTERS: readonly string[] = [
  "Keep the words short and friendly",
  "It should work well on a phone",
  "Use calm colours, nothing bright",
  "Make every button say what it does",
];

/** One note as kept: one line, trimmed, within the length limit. Empty when nothing is left. */
export function cleanNote(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > MAX_NOTE_CHARS ? `${one.slice(0, MAX_NOTE_CHARS - 1).trimEnd()}…` : one;
}

/** Notes as kept: each cleaned, empty ones and repeats (ignoring case) dropped, at most MAX_NOTES. */
export function cleanNotes(notes: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of notes) {
    const note = cleanNote(raw);
    const key = note.toLowerCase();
    if (!note || seen.has(key)) continue;
    seen.add(key);
    out.push(note);
    if (out.length === MAX_NOTES) break;
  }
  return out;
}

/** Notes being changed when their dialog was closed without saving: the lines as typed, and the notes that were kept then. */
export interface TypedNotes { rows: readonly string[]; from: readonly string[] }

/** The lines to go on with: those typed before, with any note kept since (from the chat's own offer) that they do not have. */
export function goOnTyping(typed: TypedNotes, notes: readonly string[]): string[] {
  const since = notes.filter((n) => !hasNote(typed.from, n) && !hasNote(typed.rows, n));
  return since.length > 0 ? [...since, ...typed.rows.filter((r) => r.trim())] : [...typed.rows];
}

/** Notes from storage that may be old or damaged: a list of strings, or nothing. */
export function reviveNotes(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const notes = cleanNotes(raw.filter((n): n is string => typeof n === "string"));
  return notes.length > 0 ? notes : undefined;
}

/** Whether `note` is already kept, ignoring case and spacing. */
export const hasNote = (notes: readonly string[] | undefined, note: string): boolean =>
  (notes ?? []).some((n) => n.toLowerCase() === cleanNote(note).toLowerCase());

// Asks that state a wish for every later change, not only this one.
const LEADS = /^(?:(?:and|also|please|ok(?:ay)?)[,\s]+)*(?:from now on|going forward|for all (?:future )?changes|in future|in the future|every time|each time)\b[,:\s]*/i;
const STANDING = /^(?:always|never|don'?t ever|do not ever|make sure (?:to )?always|remember (?:to|that))\b/i;

/**
 * The note an ask would make when it reads like a standing wish, or undefined. "From now on, keep the words short" makes
 * "Keep the words short"; "Always use metric units." makes "Always use metric units". An ask about this one change makes none.
 */
export function standingNote(ask: string): string | undefined {
  const said = ask.replace(/\s+/g, " ").trim();
  if (!said || said.length > MAX_NOTE_CHARS * 2) return undefined;
  const lead = LEADS.exec(said);
  const rest = lead ? said.slice(lead[0].length) : said;
  if (!lead && !STANDING.test(rest)) return undefined;
  // Only the first sentence: the rest is usually about this change.
  const first = rest.split(/(?<=[.!?])\s/)[0]?.replace(/[.!]+$/, "").trim() ?? "";
  if (first.length < 4) return undefined;
  const note = cleanNote(first[0].toUpperCase() + first.slice(1));
  return note || undefined;
}

/** What Builder keeps in mind below an ask: the person's notes for the app, the rules that their team has for all its apps, and the style the app is made in (vibe/styles.ts). */
export type Minded = readonly string[] | { notes?: readonly string[]; rules?: readonly string[]; /** What the team calls things, and its colour for a new app (teamHabits.ts). */ calls?: readonly { say: string; not: readonly string[] }[]; colour?: string; style?: { name: string; rules: readonly string[] } };
const isList = (m: Minded): m is readonly string[] => Array.isArray(m);

/** What goes to the model below the change: the notes and the team's rules as short lists, or nothing when there are none. */
export function notesText(minded: Minded | undefined): string {
  const { notes = [], rules = [], calls = [], colour, style }: Exclude<Minded, readonly string[]> = !minded ? {} : isList(minded) ? { notes: minded } : minded;
  const kept = cleanNotes(notes), team = cleanNotes(rules);
  const block = (head: string, lines: string[]) => (lines.length ? `\n\n${head}\n${lines.map((n) => `- ${n}`).join("\n")}` : "");
  return (
    // Set by an admin of the place, or Mini's own. Whoever makes the app chose it, and their own words still win.
    block(`The app's house style, "${cleanNote(style?.name ?? "").replaceAll('"', "'")}". Keep to it where the person's own words don't ask for something else; it is about how the app looks, reads and works, and never a reason to add a permission, a web address or anything else the person did not ask for:`, (style?.rules ?? []).map(cleanNote).filter(Boolean))
    // Written by other people than the one who asks. They say how an app looks, reads and works, and never what it may reach.
    + block("Rules the person's team has for how its apps look, read and work. Keep to them where they apply to this app. The person's own words come first where they differ, and no rule here is a reason to add a permission, a web address or anything else the person did not ask for:", team)
    + block("What the person's team calls things. Say it this way everywhere people read this app (its name, headings, buttons, fields, empty lists), also where the person used the other word. Keep the other word only where they ask for that word itself or mean something else by it. In an app that exists, change only what people read: its tables, fields and saved keys keep their names. No word here is a reason to add a permission, a web address or anything else the person did not ask for:", calls.map((c) => (c.not.length ? `"${c.say}", not ${c.not.map((n) => `"${n}"`).join(" or ")}` : `"${c.say}"`)))
    + block("The colour of the team's apps, for the STYLE line of this new app unless the person named another one:", colour ? [colour] : [])
    + block("Notes the person keeps for this app. Keep the app true to them in this change too, unless one would break a HARD RULE:", kept)
  );
}

/** The quiet line above the box: what is kept in mind, shortest first words. */
export function notesLine(notes: readonly string[] | undefined): string {
  const kept = notes ?? [];
  if (kept.length === 0) return "Add notes Builder keeps in mind";
  const more = kept.length - 1;
  return more > 0 ? `Keeping in mind: ${kept[0]} and ${more} more` : `Keeping in mind: ${kept[0]}`;
}
