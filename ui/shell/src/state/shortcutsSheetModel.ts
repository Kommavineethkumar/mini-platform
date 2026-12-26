// The ⌘/ shortcuts sheet (design hub settings.html#flow=SET-05), the pure half: its groups are built from the keys the command
// registry carries (the shell's default keys, the person's own from Settings › Shortcuts, the Hyper layer while it is on, and
// a palette command's `shortcut`), named by the registry's titles. Rows the registry has no command for (the palette's own
// keys, Esc, the Ctrl+Alt pane keys, "type it in the palette") stay as the sheet's hand-written table lists them. The Find
// field matches a row by its words or by its keys ("split", "⌘\", "ctrl shift ]"). No DOM here: frame/Overlays.tsx draws it.
import { DEFAULT_KEYS, appEntries, bindingOf, canonical, chordKeys, formatChord, groupOf, parseChord, spokenChord, type Binding, type CatalogEntry, type Os, type Overrides } from "./shortcutsModel";

/** A hand-written row's keys: a chord (`sc`, written the shell's way), separate key caps, or words. */
export type Keys = { sc: string } | string[] | string;
export type HandRow = readonly [string, Keys];
export type HandTable = readonly (readonly [string, readonly HandRow[]])[];

export interface SheetRow {
  name: string;
  /** The command it runs, for a row the registry gave. */
  cmd?: string;
  /** Its chords now, canonical for the platform: the keyboard key first, then the Hyper chord. */
  chords: string[];
  /** A default key the person took away in Settings › Shortcuts: the row says "No key". */
  noKey?: boolean;
  /** A hand-written row's own keys (not a registry command). */
  keys?: Keys;
  /** More words Find matches: the registry's title and keywords. */
  words: string[];
}
export type SheetGroup = [string, SheetRow[]];

export interface RegistryEntry { title: string; keywords?: readonly string[] }

export interface SheetInput {
  os: Os;
  /** Every chord in use (state/shortcuts.ts `activeBindings`). */
  bindings: readonly Binding[];
  /** Titles by command name: the bar's commands and the shell's keyed commands it leaves out. */
  registry: ReadonlyMap<string, RegistryEntry>;
  /** Keys a command carries in the registry beyond the shell's defaults (a palette command's `shortcut`), only those available now. */
  carried?: readonly { cmd: string; chord: string }[];
  /** The sheet's hand-written table, with any lab's rows already added. */
  hand: HandTable;
  /** Whether a command's row shows (a lab's key is listed only while the lab is on). */
  shown?: (cmd: string) => boolean;
  /** An app's name, for a key the person gave to "Open <app>". */
  appName?: (appId: string) => string | undefined;
}

/** The hand-written groups that are the registry's groups under another name. */
const HAND_GROUP: Readonly<Record<string, string>> = { General: "The bar and Mini", Workspace: "Workspaces" };
/** The sheet's order: the registry's groups, with the palette's keys and the pane keys beside their neighbours. App names follow. */
export const SHEET_ORDER: readonly string[] = ["The bar and Mini", "Palette", "Layout", "Panes", "Arrange", "Workspaces", "Windows", "Voice and page selection", "More"];

/** The sheet's groups: every command with a key (or a default key taken away), then the hand-written rows no command covers. */
export function buildSheet(input: SheetInput): SheetGroup[] {
  const { os } = input;
  const shown = input.shown ?? (() => true);
  // A hand-written row written with one of the shell's default keys is that command's row: it keeps the sheet's words for it.
  // Matched as written, not per platform: off a Mac Ctrl+Alt+\ (split a pane) and Mod+Alt+\ (peek) are one chord, not one row.
  const defaultCmdByKey = new Map<string, string>();
  for (const [cmd, k] of Object.entries(DEFAULT_KEYS)) if (!defaultCmdByKey.has(k)) defaultCmdByKey.set(k, cmd);
  const handName = new Map<string, string>();
  const leftover: [string, HandRow][] = [];
  for (const [g, rows] of input.hand) {
    for (const row of rows) {
      const k = row[1];
      const cmd = typeof k === "object" && !Array.isArray(k) ? defaultCmdByKey.get(k.sc) : undefined;
      if (cmd) { if (!handName.has(cmd)) handName.set(cmd, row[0]); }
      else leftover.push([HAND_GROUP[g] ?? g, row]);
    }
  }
  const byCmd = new Map<string, Binding[]>();
  for (const b of input.bindings) byCmd.set(b.cmd, [...(byCmd.get(b.cmd) ?? []), b]);
  const order = [...new Set([...Object.keys(DEFAULT_KEYS), ...input.bindings.map((b) => b.cmd)])];
  const groups = new Map<string, SheetRow[]>();
  const add = (g: string, r: SheetRow) => { groups.set(g, [...(groups.get(g) ?? []), r]); };
  const used = new Set<string>();
  for (const cmd of order) {
    if (!shown(cmd)) continue;
    const reg = input.registry.get(cmd);
    const app = cmd.startsWith("open:") ? input.appName?.(cmd.slice(5)) : undefined;
    const name = handName.get(cmd) ?? reg?.title ?? (app ? `Open ${app}` : undefined);
    if (!name) continue;
    const bs = byCmd.get(cmd) ?? [];
    const chords = [...bs.filter((b) => b.slot === "key"), ...bs.filter((b) => b.slot === "hyper")].map((b) => b.chord);
    if (!chords.length && !(cmd in DEFAULT_KEYS)) continue;
    for (const c of chords) used.add(c);
    const words = [reg?.title ?? "", ...(reg?.keywords ?? []), app ?? ""].filter(Boolean);
    add(app ? app : groupOf(cmd), { name, cmd, chords, ...(chords.length ? {} : { noKey: true }), words });
  }
  for (const k of input.carried ?? []) {
    const c = canonical(k.chord, os);
    if (!c || used.has(c) || !shown(k.cmd)) continue;
    const reg = input.registry.get(k.cmd);
    if (!reg) continue;
    used.add(c);
    add(groupOf(k.cmd), { name: reg.title, cmd: k.cmd, chords: [c], words: [...(reg.keywords ?? [])] });
  }
  for (const [g, [name, keys]] of leftover) add(g, { name, chords: [], keys, words: [] });
  const rank = (g: string) => { const i = SHEET_ORDER.indexOf(g); return i < 0 ? SHEET_ORDER.length : i; };
  return [...groups].sort(([a], [b]) => rank(a) - rank(b) || (rank(a) === SHEET_ORDER.length ? a.localeCompare(b) : 0));
}

/** The keys of the app in front, as the person has them now: the sheet's first group. None for an app that has no keys of its own. */
export function appSheetGroup(app: { id: string; name: string } | undefined, overrides: Overrides, os: Os): SheetGroup[] {
  const rows = appEntries(app ? [app] : []).map((e): SheetRow => {
    const chord = bindingOf(e.fixed ? {} : overrides, e.cmd, "key", { os, hyper: false });
    return { name: e.title, cmd: e.cmd, chords: chord ? [chord] : [], ...(chord ? {} : { noKey: true }), words: [e.keywords.join(" ")] };
  });
  return app && rows.length ? [[`In ${app.name}`, rows]] : [];
}

/** The person's own commands and the rows of the bar they gave a key (`row:<id>`): those with a key first. */
export function ownSheetGroup(entries: readonly CatalogEntry[], overrides: Overrides, os: Os): SheetGroup[] {
  const rows = entries.map((e): SheetRow => {
    const chord = bindingOf(overrides, e.cmd, "key", { os, hyper: false });
    return { name: e.title, cmd: e.cmd, chords: chord ? [chord] : [], ...(chord ? {} : { noKey: true }), words: e.keywords.filter((k) => !k.includes(":")) };
  });
  return rows.length ? [["Your commands", [...rows.filter((r) => r.chords.length), ...rows.filter((r) => !r.chords.length)]]] : [];
}

/** What the app in front does with each of Mini's own keys that it has too: there the press is the app's. */
export function takenHere(app: { id: string } | undefined, overrides: Overrides, os: Os): ReadonlyMap<string, string> {
  const rows = appEntries(app ? [{ id: app.id, name: "" }] : []), out = new Map<string, string>();
  for (const e of rows) { const c = bindingOf(e.fixed ? {} : overrides, e.cmd, "key", { os, hyper: false }); if (c) out.set(c, e.title); }
  return out;
}

/** Key text with spaces and plus signs gone, lower case: "Ctrl + Shift + ]" and "ctrl shift ]" both read "ctrlshift]". */
const squash = (s: string) => s.toLowerCase().replace(/[\s+]+/g, "");
const MOD_WORDS = /\b(cmd|command|ctrl|control|alt|option|opt|shift|mod|hyper|super|win|meta)\b/i;
const KEY_SYMBOLS = /[⌘⌃⌥⇧↵⇥⌫⌦↑↓←→]/;

/** Does the text look like keys rather than words: a modifier's symbol or name, a plus between keys, F1 to F12, or one punctuation key? */
export function looksLikeKeys(q: string): boolean {
  const t = q.trim();
  if (!t) return false;
  if (KEY_SYMBOLS.test(t) || MOD_WORDS.test(t)) return true;
  if (/\S\s*\+\s*\S/.test(t)) return true;
  if (/^f([1-9]|1[0-2])$/i.test(t)) return true;
  return t.length === 1 && !/[a-z0-9]/i.test(t);
}

/** Every way the sheet might be asked for a chord on `os`: as drawn, as spoken, the shell's spelling, and ⌘ and Ctrl by name. */
export function keyForms(chord: string, os: Os): string[] {
  const forms = [formatChord(chord, os), chordKeys(chord, os).join(""), spokenChord(chord, os), chord];
  if (/\bMod\b/.test(chord)) forms.push(chord.replace(/\bMod\b/g, os === "mac" ? "Cmd" : "Ctrl"), chord.replace(/\bMod\b/g, os === "mac" ? "Command" : "Control"));
  return forms.map(squash);
}

/** Is `query` this chord, typed out: "alt+b" is Alt+B, and not Ctrl+Alt+Backslash, which only reads like it. */
export const isChordTyped = (chord: string, query: string, os: Os): boolean => !!query.trim() && keyForms(chord, os).includes(squash(query));

/** The forms of a hand-written row's keys. */
function handForms(k: Keys | undefined, os: Os): string[] {
  if (k === undefined) return [];
  if (Array.isArray(k)) return [squash(k.join(""))];
  if (typeof k === "string") return [];
  const c = canonical(k.sc, os);
  return c && parseChord(c) ? keyForms(c, os) : [squash(k.sc)];
}

/** The groups with only the rows that match `query`, by words (every word typed) or, when it reads as keys, by their keys. */
export function filterSheet(groups: readonly SheetGroup[], query: string, os: Os): SheetGroup[] {
  const q = query.trim().toLowerCase();
  if (!q) return groups.map(([g, rows]): SheetGroup => [g, [...rows]]);
  const words = q.split(/\s+/).filter(Boolean);
  const keyQ = looksLikeKeys(q) ? squash(q) : "";
  const forms = (r: SheetRow) => [...r.chords.flatMap((c) => keyForms(c, os)), ...handForms(r.keys, os)];
  // Keys typed to the end show what they do, and nothing that only reads like them.
  const whole = !!keyQ && MOD_WORDS.test(q) && groups.some(([, rows]) => rows.some((r) => forms(r).includes(keyQ)));
  const hit = (g: string, r: SheetRow) => {
    if (whole) return forms(r).includes(keyQ);
    if (keyQ && forms(r).some((f) => f.includes(keyQ))) return true;
    const hay = [r.name, g, ...r.words, typeof r.keys === "string" ? r.keys : ""].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  return groups.map(([g, rows]): SheetGroup => [g, rows.filter((r) => hit(g, r))]).filter(([, rows]) => rows.length > 0);
}
