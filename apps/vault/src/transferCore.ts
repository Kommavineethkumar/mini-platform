// Moving logins in and out of Vault as CSV. Pure logic: the text of a file goes in, a plan or a report comes out, and
// the one thing that touches the vault is the `create` function the caller passes to `runImport`.
//
// What Mini lets an app do decides the shape of this module (crates/mini-caps/src/vault_cap.rs): an app can list
// names, sites and usernames and can create an item, and it is never handed a saved password. So:
//  * a login already in the vault is recognised by its site and username, because its password cannot be compared;
//  * the export made here lists what Vault can read (no passwords). The export with passwords is written by Mini
//    itself (`vault/exportLogins`), never by this app; `readLoginCsv` reads that file back;
//  * nothing here returns a password except `ImportPlan.logins` (what is about to be saved). Skip lists, summaries,
//    reports and `ImportOutcome` carry line numbers, names and item ids only.
import { kindLabel, type Item } from "./core";
import { parseCsv, toCsv } from "./csv";

export type ImportFormat = "mini" | "chrome" | "firefox" | "bitwarden" | "1password" | "other";
export type SkipReason = "no_password" | "no_site" | "not_login" | "repeat" | "in_vault" | "too_long" | "unreadable" | "refused" | "not_tried";
export interface ImportLogin { line: number; name: string; site: string; username: string; password: string; totpSecret?: string; notes?: string }
/** A row that is not imported: where it is in the file, a name to recognise it by (never a secret), and why. */
export interface Skipped { line: number; label: string; reason: SkipReason }
export interface ImportPlan {
  format: ImportFormat;
  /** Rows under the header, counting one for a part of the file that could not be read. `logins + skipped`. */
  total: number;
  logins: ImportLogin[];
  skipped: Skipped[];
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
  if (ext && !["csv", "txt", "tsv"].includes(ext)) return "Vault can import a CSV file only. In your browser or password manager, choose to export as CSV.";
  if (size === 0) return "This file is empty.";
  if (size > MAX_IMPORT_BYTES) return "This file is too large to import (over 10 MB). A password export is usually much smaller.";
  return null;
}

const FORMAT_LABEL: Record<ImportFormat, string> = { mini: "Mini Vault", chrome: "Chrome", firefox: "Firefox", bitwarden: "Bitwarden", "1password": "1Password", other: "a CSV file" };
export const formatLabel = (format: ImportFormat): string => FORMAT_LABEL[format];

// Column names each export uses, lower case. The first one present wins.
const COLUMNS = {
  name: ["name", "title"],
  site: ["url", "login_uri", "website", "urls", "uri", "web site", "site"],
  username: ["username", "login_username", "user", "user name", "login", "email"],
  password: ["password", "login_password"],
  totp: ["login_totp", "otpauth", "totp"],
  notes: ["note", "notes", "comments"],
  type: ["type"],
} as const;
type Column = keyof typeof COLUMNS;

// The header row of the file Mini writes for "Export logins with passwords" (crates/mini-caps/src/vault_export.rs).
// In that file a cell a spreadsheet would run as a formula, or that starts with an apostrophe, has one apostrophe put
// in front. Only for exactly this header is it taken off again, so a password is read back as it was saved.
const OWN_HEADER = ["name", "url", "username", "password", "totp", "note"];
const unprefixed = (value: string) => (/^'[=+\-@\t\r']/.test(value) ? value.slice(1) : value);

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
const tooLong = (value: string, max: number) => value.length > max || (value.length * 3 > max && new TextEncoder().encode(value).length > max);
const shortLabel = (text: string) => (text.length > 80 ? `${text.slice(0, 80)}…` : text);

/** Read the text of a CSV export into a plan: which logins would be added and which rows are skipped, and why. */
export function readLoginCsv(text: string, existing: Item[]): ReadResult {
  const csv = parseCsv(text);
  const header = csv.rows[0];
  if (!header) return { ok: false, error: csv.unclosedAt ? "This file could not be read: a quoted field on its first line never closes." : "This file is empty." };
  const names = header.map(h => h.trim().toLowerCase());
  const at = {} as Record<Column, number>;
  for (const column of Object.keys(COLUMNS) as Column[]) at[column] = COLUMNS[column].map(alias => names.indexOf(alias)).find(i => i >= 0) ?? -1;
  const has = (name: string) => names.includes(name);
  if (at.site < 0 || at.password < 0) {
    return { ok: false, error: "This does not look like a password export. Vault needs a CSV file from Chrome, Firefox, Bitwarden or 1Password, with a column for the site and one for the password." };
  }
  const own = names.length === OWN_HEADER.length && OWN_HEADER.every((name, i) => names[i] === name);
  const format: ImportFormat = own ? "mini"
    : has("login_uri") || has("login_password") ? "bitwarden"
    : has("httprealm") || has("formactionorigin") ? "firefox"
    : has("title") ? "1password"
    : has("name") && has("url") ? "chrome"
    : "other";
  if (csv.rows.length < 2 && !csv.unclosedAt) return { ok: false, error: "This file has column names but no logins under them." };

  const taken = new Set(existing.flatMap(item => (item.kind === "login" && item.site ? [loginKey(item.site, item.username ?? "")] : [])));
  const seen = new Set<string>();
  const logins: ImportLogin[] = [];
  const skipped: Skipped[] = [];
  for (const [r, row] of csv.rows.entries()) {
    if (r === 0) continue;
    const line = csv.lines[r] ?? r + 1;
    const raw = (column: Column) => (at[column] >= 0 ? row[at[column]] ?? "" : "");
    const cell = own ? (column: Column) => unprefixed(raw(column)) : raw;
    let site = cell("site").trim();
    // Bitwarden writes every address of a login into one cell, separated by commas. The first is the main one.
    if (format === "bitwarden") site = (site.split(",")[0] ?? "").trim();
    const username = cell("username").trim();
    const password = cell("password");
    const name = cell("name").trim() || hostOf(site) || site;
    const totpSecret = cell("totp").trim();
    const notes = cell("notes").trim();
    const skip = (reason: SkipReason) => skipped.push({ line, label: shortLabel(name), reason });
    const type = cell("type").trim().toLowerCase();
    if (format === "bitwarden" && type && type !== "login") { skip("not_login"); continue; }
    if (!site) { skip("no_site"); continue; }
    if (!password.trim()) { skip("no_password"); continue; }
    if (name.length > MAX_NAME || tooLong(name, MAX_NAME) || [site, username, password, totpSecret].some(v => tooLong(v, MAX_FIELD)) || tooLong(notes, MAX_NOTES)) { skip("too_long"); continue; }
    const key = loginKey(site, username);
    if (taken.has(key)) { skip("in_vault"); continue; }
    // Within the file the password is known, so only a row that repeats all three is dropped.
    const exact = `${key}\n${password}`;
    if (seen.has(exact)) { skip("repeat"); continue; }
    seen.add(exact);
    logins.push({ line, name, site, username, password, ...(totpSecret ? { totpSecret } : {}), ...(notes ? { notes } : {}) });
  }
  if (csv.unclosedAt) skipped.push({ line: csv.unclosedAt, label: "", reason: "unreadable" });
  return { ok: true, plan: { format, total: logins.length + skipped.length, logins, skipped } };
}

const REASON_ORDER: SkipReason[] = ["no_password", "no_site", "not_login", "repeat", "in_vault", "too_long", "unreadable", "refused", "not_tried"];
const rows = (n: number, one: string, many: string) => `${n} ${n === 1 ? `row ${one}` : `rows ${many}`}`;
const loginsWord = (n: number, one: string, many: string) => `${n} ${n === 1 ? `login ${one}` : `logins ${many}`}`;

/** The skipped rows as one plain sentence per reason, in a fixed order. No row content beyond counts and a line number. */
export function skipSummary(skipped: Skipped[]): { reason: SkipReason; count: number; text: string }[] {
  return REASON_ORDER.flatMap(reason => {
    const of = skipped.filter(s => s.reason === reason);
    const n = of.length;
    if (!n) return [];
    const text = reason === "no_password" ? rows(n, "has no password", "have no password")
      : reason === "no_site" ? rows(n, "has no site address", "have no site address")
      : reason === "not_login" ? rows(n, "is not a login (a note, card or identity)", "are not logins (notes, cards or identities)")
      : reason === "repeat" ? rows(n, "is repeated in this file", "are repeated in this file")
      : reason === "in_vault" ? loginsWord(n, "is already in your vault (same site and username)", "are already in your vault (same site and username)")
      : reason === "too_long" ? rows(n, "has a field that is too long for the vault", "have a field that is too long for the vault")
      : reason === "unreadable" ? `The file could not be read from line ${of[0]?.line} on: a quoted field never closes`
      : reason === "refused" ? rows(n, "was not accepted by Mini", "were not accepted by Mini")
      : loginsWord(n, "was not added because the import stopped", "were not added because the import stopped");
    return [{ reason, count: n, text }];
  });
}

export type NewLogin = { kind: "login"; name: string; site: string; username: string; password: string; totpSecret?: string; notes?: string };
export interface ImportOutcome {
  total: number;
  added: number;
  /** Every row that was not added: the plan's skips, rows Mini refused, and rows not reached after a stop. */
  skipped: Skipped[];
  /** Names of logins saved without their 2FA setup key, because Mini did not accept the key. */
  withoutTotp: string[];
  /** Why the import ended early (the vault locked, the person said no, the vault is full): the error as thrown. */
  stopped?: unknown;
  /** The ids of what was saved, so the caller can say how many of them share a password. Never a password. */
  created: string[];
}

const isInvalid = (error: unknown) => typeof error === "object" && error !== null && (error as { code?: unknown }).code === "invalid_input";

/**
 * Save the plan's logins one at a time. A row Mini calls invalid is skipped and the import carries on; any other
 * failure stops it, because the next row would fail the same way. Either way `added + skipped.length === total`.
 */
export async function runImport(plan: ImportPlan, create: (item: NewLogin) => Promise<{ id: string }>, onProgress?: (done: number, of: number) => void): Promise<ImportOutcome> {
  const out: ImportOutcome = { total: plan.total, added: 0, skipped: [...plan.skipped], withoutTotp: [], created: [] };
  for (const [i, login] of plan.logins.entries()) {
    const { line, name, site, username, password, totpSecret, notes } = login;
    const base: NewLogin = { kind: "login", name, site, username, password, ...(notes ? { notes } : {}) };
    try {
      let made: { id: string };
      try {
        made = await create(totpSecret ? { ...base, totpSecret } : base);
      } catch (error) {
        // A 2FA key Mini cannot read should not cost the person the login itself.
        if (!totpSecret || !isInvalid(error)) throw error;
        made = await create(base);
        out.withoutTotp.push(shortLabel(name));
      }
      out.added++;
      out.created.push(made.id);
    } catch (error) {
      if (!isInvalid(error)) {
        out.stopped = error;
        for (const rest of plan.logins.slice(i)) out.skipped.push({ line: rest.line, label: shortLabel(rest.name), reason: "not_tried" });
        return out;
      }
      out.skipped.push({ line, label: shortLabel(name), reason: "refused" });
    }
    onProgress?.(i + 1, plan.logins.length);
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
