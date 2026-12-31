// Moving logins in and out of Vault as CSV. Pure logic: the text of a file goes in, a plan or a report comes out, and
// the one thing that touches the vault is the `create` function the caller passes to `runImport`.
//
// What Mini lets an app do decides the shape of this module (crates/mini-caps/src/vault_cap.rs): an app can list
// names, sites and usernames and can create an item, and it is never handed a saved password. So:
//  * a login already in the vault is recognised by its site and username, because its password cannot be compared;
//  * an export lists what Vault can read (no passwords);
//  * nothing here returns a password except `ImportPlan.logins` (what is about to be saved) and `ImportOutcome.created`
//    (for the reused-password marker). Skip lists, summaries and reports carry line numbers and names only.
import { kindLabel, type Item } from "./core";
import { toCsv } from "./csv";
import { formatLabel, readPasswordFile, type FileEntry, type ImportFormat } from "./importFormats";
import { TAGS_MAX, sameTag } from "./orderCore";

export { formatLabel, type ImportFormat };
export type SkipReason = "no_password" | "no_site" | "odd_site" | "not_login" | "empty_note" | "repeat" | "in_vault" | "note_in_vault" | "too_long" | "misread" | "unreadable" | "refused" | "not_tried";
export interface ImportLogin { line: number; name: string; site: string; username: string; password: string; totpSecret?: string; notes?: string; tags?: string[] }
export interface ImportNote { line: number; name: string; text: string; tags?: string[] }
/** A row that is not imported: where it is in the file, a name to recognise it by (never a secret), and why. */
export interface Skipped { line: number; label: string; reason: SkipReason }
export interface ImportPlan {
  format: ImportFormat;
  /** What an entry of this file is called: a CSV has rows, a JSON file has items. */
  word: "row" | "item";
  /** Entries in the file, counting one for a part of it that could not be read. `logins + notes + skipped`. */
  total: number;
  logins: ImportLogin[];
  notes: ImportNote[];
  skipped: Skipped[];
  /** What the file has and Vault does not keep: "passkeys". */
  leftBehind: string[];
  /** How many logins have something added to their notes that Vault has no field for. */
  extrasInNotes: number;
  /** How many of `notes` were no note in the file: a login without a site or a password, a card, an identity. */
  madeNotes: number;
  /** The different folders and tags that what is added was in. Each becomes a tag. */
  tags: string[];
}
export type ReadResult = { ok: true; plan: ImportPlan } | { ok: false; error: string };

/** A password export is a few hundred kilobytes at most; anything far larger is the wrong file. */
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
// The vault's own limits (crates/mini-caps/src/vault.rs), in bytes. Checked here so a row it would refuse is
// reported with the rest before anything is written.
const MAX_FIELD = 16 * 1024;
const MAX_NOTES = 256 * 1024;
const MAX_NAME = 500;

/** A reason not to read this file at all, from its name and size alone; null when it can be read. */
export function fileProblem(name: string, size: number): string | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (ext && !["csv", "txt", "tsv", "json"].includes(ext)) return "Vault can import a CSV file, or a JSON file from Bitwarden. In your browser or password manager, choose to export as CSV.";
  if (size === 0) return "This file is empty.";
  if (size > MAX_IMPORT_BYTES) return "This file is too large to import (over 10 MB). A password export is usually much smaller.";
  return null;
}

function hostOf(site: string): string {
  let s = site.trim().toLowerCase();
  const scheme = s.indexOf("://");
  if (scheme >= 0) s = s.slice(scheme + 3);
  s = s.split(/[/?#]/)[0] ?? "";
  s = s.slice(s.lastIndexOf("@") + 1);
  return s.replace(/:\d+$/, "");
}
const siteKey = (site: string) => site.trim().toLowerCase().replace(/\/+$/, "");
const loginKey = (site: string, username: string) => `${siteKey(site)}\n${username.trim()}`;
/**
 * A login that the Browser saved has the name of its site alone, "shop.example", and stands for all of it: Mini would count a second one
 * there as the same login (`save_login` in vault_cap.rs), and neither could then get a new password. A browser's own export names the page.
 */
const webHost = (site: string) => /^https?:\/\/(?:[^/?#@]*@)?([^/?#]+)/i.exec(site.trim())?.[1]?.toLowerCase() ?? "";
const isHostAlone = (site: string) => /^[^\s:/?#@]+$/.test(site.trim());
const tooLong = (value: string, max: number) => value.length > max || (value.length * 3 > max && new TextEncoder().encode(value).length > max);
const shortLabel = (text: string) => (text.length > 80 ? `${text.slice(0, 80)}…` : text);

/** Addresses that are not a place to sign in: a script, a file, a page of the browser itself. An app's own (androidapp:) stays. */
const ODD_SITE = /^\s*(javascript|vbscript|data|blob|file|about|chrome|edge|view-source):/i;

/** What the file had already, and the login it became. */
type Seen = Map<string, ImportLogin | undefined>;

/** Read the text of an export into a plan: what would be added and which entries are skipped, and why. */
export function readLoginFile(text: string, existing: Item[]): ReadResult {
  const read = readPasswordFile(text);
  if (!read.ok) return read;
  const { format, word, entries, unclosedAt, leftBehind } = read.file;
  const taken = new Set(existing.flatMap(item => (item.kind === "login" && item.site ? [loginKey(item.site, item.username ?? "")] : [])));
  const takenHosts = new Set(existing.flatMap(item => (item.kind === "login" && item.site && item.username?.trim() && isHostAlone(item.site) ? [loginKey(item.site, item.username)] : [])));
  const takenNotes = new Set(existing.flatMap(item => (item.kind === "note" ? [item.name.trim().toLowerCase()] : [])));
  const seen: Seen = new Map();
  const plan: ImportPlan = { format, word, total: 0, logins: [], notes: [], skipped: [], leftBehind, extrasInNotes: 0, madeNotes: 0, tags: [] };
  for (const entry of entries) {
    const reason = entry.misread ? "misread" : entry.kind === "note" ? planNote(entry, plan, takenNotes, seen) : entry.kind === "login" ? planLogin(entry, plan, taken, takenHosts, takenNotes, seen) : planAsNote(entry, plan, takenNotes, seen, "not_login");
    if (reason) plan.skipped.push({ line: entry.line, label: shortLabel(entry.name || hostOf(entry.sites[0] ?? "") || (entry.sites[0] ?? "")), reason });
  }
  if (unclosedAt) plan.skipped.push({ line: unclosedAt, label: "", reason: "unreadable" });
  for (const tag of [...plan.logins, ...plan.notes].flatMap(e => e.tags ?? [])) if (!plan.tags.some(t => sameTag(t, tag))) plan.tags.push(tag);
  plan.total = plan.logins.length + plan.notes.length + plan.skipped.length;
  return { ok: true, plan };
}

function planLogin(entry: FileEntry, plan: ImportPlan, taken: Set<string>, takenHosts: Set<string>, takenNotes: Set<string>, seen: Seen): SkipReason | null {
  const { line, username, password, totp } = entry;
  const web = entry.sites.filter(s => !ODD_SITE.test(s));
  const [site, ...otherSites] = web;
  if (!site) return entry.sites.length ? "odd_site" : planAsNote(entry, plan, takenNotes, seen, "no_site");
  if (!password.trim()) return planAsNote(entry, plan, takenNotes, seen, "no_password");
  const name = entry.name || hostOf(site) || site;
  const extras = [...(otherSites.length ? [`Other addresses: ${otherSites.join(", ")}`] : []), ...entry.extras];
  const notes = [entry.notes, ...extras].filter(Boolean).join("\n");
  if (tooLong(name, MAX_NAME) || [site, username, password, totp].some(v => tooLong(v, MAX_FIELD)) || tooLong(notes, MAX_NOTES)) return "too_long";
  const key = loginKey(site, username);
  if (taken.has(key) || takenHosts.has(loginKey(webHost(site), username))) return "in_vault";
  // Within the file the password is known, so only a row that repeats all three is dropped.
  const exact = `${key}\n${password}`;
  if (seen.has(exact)) { addTo(seen.get(exact), totp, notes, entry.tags); return "repeat"; }
  if (extras.length) plan.extrasInNotes++;
  const login: ImportLogin = { line, name, site, username, password, ...(totp ? { totpSecret: totp } : {}), ...(notes ? { notes } : {}), ...(entry.tags.length ? { tags: entry.tags } : {}) };
  seen.set(exact, login);
  plan.logins.push(login);
  return null;
}

/** A login that is in the file twice is added once, with what only the second one had: a 2FA key, notes, a folder. */
function addTo(login: ImportLogin | undefined, totp: string, notes: string, tags: string[]): void {
  if (!login) return;
  if (totp && !login.totpSecret) login.totpSecret = totp;
  const both = [login.notes, notes].filter(Boolean).join("\n");
  if (notes && !login.notes?.includes(notes) && !tooLong(both, MAX_NOTES)) login.notes = both;
  const more = tags.filter(tag => !login.tags?.some(t => sameTag(t, tag)));
  if (more.length) login.tags = [...(login.tags ?? []), ...more].slice(0, TAGS_MAX);
}

/**
 * What Vault has no kind for is kept as a note a person can read, instead of being left behind: a password without a site (a router, a
 * door), an entry with only notes, a card, an identity. One that holds nothing but a name, a site or a sign-in name is left out for `reason`.
 */
function planAsNote(entry: FileEntry, plan: ImportPlan, taken: Set<string>, seen: Seen, reason: SkipReason): SkipReason | null {
  const password = entry.password.trim() ? entry.password : "";
  if (!password && !entry.totp && !entry.notes && !entry.extras.length) return reason;
  const lines = [...entry.sites.map(s => `Site: ${s}`), ...(entry.username ? [`Username: ${entry.username}`] : []), ...(password ? [`Password: ${password}`] : []), ...(entry.totp ? [`2FA setup key: ${entry.totp}`] : []), ...entry.extras];
  const skipped = planNote({ ...entry, name: entry.name || (entry.sites[0] && hostOf(entry.sites[0])) || entry.username || "Imported item", notes: lines.join("\n"), extras: entry.notes ? [entry.notes] : [] }, plan, taken, seen);
  if (!skipped) plan.madeNotes++;
  return skipped;
}

/** Mini never hands a note's text back, so one already in the vault is known by its name. */
function planNote(entry: FileEntry, plan: ImportPlan, taken: Set<string>, seen: Seen): SkipReason | null {
  const name = entry.name || "Secure note", text = [entry.notes, ...entry.extras].filter(Boolean).join("\n");
  if (!text) return "empty_note";
  if (tooLong(name, MAX_NAME) || tooLong(text, MAX_NOTES)) return "too_long";
  if (taken.has(name.toLowerCase())) return "note_in_vault";
  const exact = `note\n${name}\n${text}`;
  if (seen.has(exact)) return "repeat";
  seen.set(exact, undefined);
  plan.notes.push({ line: entry.line, name, text, ...(entry.tags.length ? { tags: entry.tags } : {}) });
  return null;
}

/** "3 logins", "2 secure notes" or "3 logins and 2 secure notes". */
export function itemWords(logins: number, notes: number): string {
  const l = `${logins} ${logins === 1 ? "login" : "logins"}`, n = `${notes} ${notes === 1 ? "secure note" : "secure notes"}`;
  return !notes ? l : !logins ? n : `${l} and ${n}`;
}

const REASON_ORDER: SkipReason[] = ["no_password", "no_site", "odd_site", "not_login", "empty_note", "repeat", "in_vault", "note_in_vault", "too_long", "misread", "unreadable", "refused", "not_tried"];
const loginsWord = (n: number, one: string, many: string) => `${n} ${n === 1 ? `login ${one}` : `logins ${many}`}`;

/** The skipped rows as one plain sentence per reason, in a fixed order. No row content beyond counts and a line number. */
export function skipSummary(skipped: Skipped[], word: ImportPlan["word"] = "row"): { reason: SkipReason; count: number; text: string }[] {
  const rows = (n: number, one: string, many: string) => `${n} ${n === 1 ? `${word} ${one}` : `${word}s ${many}`}`;
  return REASON_ORDER.flatMap(reason => {
    const of = skipped.filter(s => s.reason === reason);
    const n = of.length;
    if (!n) return [];
    const text = reason === "no_password" ? rows(n, "has no password", "have no password")
      : reason === "no_site" ? rows(n, "has no site address", "have no site address")
      : reason === "not_login" ? rows(n, "is a card, an identity or something else with nothing in it that Vault can read", "are cards, identities or other things with nothing in them that Vault can read")
      : reason === "odd_site" ? rows(n, "has an address that is not a website", "have an address that is not a website")
      : reason === "empty_note" ? rows(n, "is a note with nothing in it", "are notes with nothing in them")
      : reason === "note_in_vault" ? `${n} ${n === 1 ? "note has the name of one" : "notes have the names of ones"} already in your vault`
      : reason === "repeat" ? rows(n, "is repeated in this file", "are repeated in this file")
      : reason === "in_vault" ? loginsWord(n, "is already in your vault (same site and username)", "are already in your vault (same site and username)")
      : reason === "too_long" ? rows(n, "has a field that is too long for the vault", "have a field that is too long for the vault")
      : reason === "misread" ? rows(n, "has more cells than the file has columns, so its password could be read wrongly", "have more cells than the file has columns, so their passwords could be read wrongly")
      : reason === "unreadable" ? `The file could not be read from line ${of[0]?.line} on: a quoted field never closes`
      : reason === "refused" ? rows(n, "was not accepted by Mini", "were not accepted by Mini")
      : rows(n, "was not added because the import stopped", "were not added because the import stopped");
    return [{ reason, count: n, text }];
  });
}

export type NewItem = { kind: "login"; name: string; site: string; username: string; password: string; totpSecret?: string; notes?: string } | { kind: "note"; name: string; text: string };
/** What Mini answers for a saved item. `updatedAt` is what a later take-back compares with. */
export interface Made { id: string; updatedAt?: unknown }
export interface ImportOutcome {
  total: number;
  added: number;
  word: ImportPlan["word"];
  /** Every entry that was not added: the plan's skips, entries Mini refused, and entries not reached after a stop. */
  skipped: Skipped[];
  /** Names of logins saved without their 2FA setup key, because Mini did not accept the key. */
  withoutTotp: string[];
  /** How many items were saved without the tag of their folder, because Mini did not take it. */
  withoutTags: number;
  /** Why the import ended early (the vault locked, the person said no, the vault is full): the error as thrown. */
  stopped?: unknown;
  /** The logins that were saved, for the reused-password marker. The caller fingerprints these and lets them go. */
  created: { id: string; password: string }[];
}

const isInvalid = (error: unknown) => typeof error === "object" && error !== null && (error as { code?: unknown }).code === "invalid_input";

/**
 * Save the plan's logins and notes one at a time. An entry Mini calls invalid is skipped and the import carries on; any
 * other failure stops it, because the next one would fail the same way. Either way `added + skipped.length === total`.
 * `onMade` hears of each saved item at once, so that what was added is known even when this never gets to its end.
 * `tag` puts a tag on items once they are all there. One it cannot put on costs nobody an item: it is counted.
 */
export async function runImport(plan: ImportPlan, create: (item: NewItem) => Promise<Made>, onProgress?: (done: number, of: number) => void, onMade?: (made: Made, kind: NewItem["kind"]) => void, tag?: (ids: string[], name: string) => Promise<unknown>): Promise<ImportOutcome> {
  const tagged = new Map<string, { name: string; ids: string[] }>();
  const out = await addAll(plan, create, onProgress, (made, entry) => {
    for (const name of entry.tags ?? []) {
      const at = tagged.get(name.toLowerCase());
      if (at) at.ids.push(made.id); else tagged.set(name.toLowerCase(), { name, ids: [made.id] });
    }
    onMade?.(made, "text" in entry ? "note" : "login");
  });
  const without = new Set<string>();
  let open = true; // a vault that locked takes none of the rest either
  if (tag) for (const { name, ids } of tagged.values()) {
    for (let i = 0; i < ids.length; i += TAG_AT_ONCE) {
      const some = ids.slice(i, i + TAG_AT_ONCE);
      try { if (open) { await tag(some, name); continue; } } catch (error) { open = isInvalid(error); }
      for (const id of some) without.add(id);
    }
  }
  return { ...out, withoutTags: without.size };
}
const TAG_AT_ONCE = 200;

async function addAll(plan: ImportPlan, create: (item: NewItem) => Promise<Made>, onProgress: ((done: number, of: number) => void) | undefined, onMade: (made: Made, entry: ImportLogin | ImportNote) => void): Promise<ImportOutcome> {
  const out: ImportOutcome = { total: plan.total, added: 0, word: plan.word, skipped: [...plan.skipped], withoutTotp: [], withoutTags: 0, created: [] };
  const all = [...plan.logins, ...plan.notes];
  for (const [i, entry] of all.entries()) {
    try {
      let made: Made;
      if ("text" in entry) made = await create({ kind: "note", name: entry.name, text: entry.text });
      else {
        const { name, site, username, password, totpSecret, notes } = entry;
        const base: NewItem = { kind: "login", name, site, username, password, ...(notes ? { notes } : {}) };
        try {
          made = await create(totpSecret ? { ...base, totpSecret } : base);
        } catch (error) {
          // A 2FA key Mini cannot read should not cost the person the login itself.
          if (!totpSecret || !isInvalid(error)) throw error;
          made = await create(base);
          out.withoutTotp.push(shortLabel(name));
        }
        out.created.push({ id: made.id, password });
      }
      out.added++;
      onMade(made, entry);
    } catch (error) {
      if (!isInvalid(error)) {
        out.stopped = error;
        for (const rest of all.slice(i)) out.skipped.push({ line: rest.line, label: shortLabel(rest.name), reason: "not_tried" });
        return out;
      }
      out.skipped.push({ line: entry.line, label: shortLabel(entry.name), reason: "refused" });
    }
    onProgress?.(i + 1, all.length);
  }
  return out;
}

// A cell that starts like a formula would be run by a spreadsheet that opens the file; a leading apostrophe makes it text.
const plainCell = (value: string) => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);

/** The list as CSV: what Vault can read, which is everything but the secrets. Starts with a byte-order mark so spreadsheets read it as UTF-8. */
export function exportCsv(items: Item[]): string {
  const body = items.map(item => [item.name, kindLabel(item.kind), item.site ?? "", item.username ?? "", item.hasTotp ? "yes" : "no"].map(plainCell));
  return `﻿${toCsv([["name", "kind", "site", "username", "two_factor"], ...body])}`;
}

export function exportFileName(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `vault-list-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.csv`;
}
