// What each password manager's own export looks like, turned into one shape. Pure: the text of a file goes in, a list of
// entries comes out, in the order of the file. What Vault does with them (what is already here, what is left out) is
// transferCore.ts. The column names and the JSON shape are written from memory of each tool's export, so a file is read
// by the names it has and never by the place of a column.
import { parseCsv } from "./csv";
import { TAG_MAX, TAGS_MAX, sameTag, typedTag } from "./orderCore";

export type ImportFormat = "chrome" | "firefox" | "apple" | "bitwarden" | "1password" | "lastpass" | "dashlane" | "keepass" | "proton" | "nordpass" | "roboform" | "other";

/** One entry of a file. `kind: "other"` is a card, an identity or anything else Vault has no kind for: what is in it stands in `extras`. */
export interface FileEntry {
  /** Its line in a CSV file, or its place in a JSON file, counted from 1. */
  line: number;
  kind: "login" | "note" | "other";
  name: string;
  /** Every address, the main one first. */
  sites: string[];
  username: string;
  password: string;
  totp: string;
  notes: string;
  /** Lines that have no field of their own in Vault, such as a second sign-in name. They go into the notes. */
  extras: string[];
  /** The folders, groups or tags it was in, as Vault writes a tag. */
  tags: string[];
  /** Its cells do not stand under the column names, so none of them can be trusted. */
  misread?: boolean;
}
export interface FileRead {
  format: ImportFormat;
  /** What an entry is called in this kind of file. */
  word: "row" | "item";
  entries: FileEntry[];
  /** A quoted field that never closes: the line it starts on. What comes after it was not read. */
  unclosedAt?: number;
  /** What the file has that Vault does not keep, in words: "passkeys". */
  leftBehind: string[];
}
export type FileResult = { ok: true; file: FileRead } | { ok: false; error: string };

/** The vault holds 10,000 items, so a file with more is the wrong file. */
export const MAX_ENTRIES = 10_000;
const TOO_MANY = "This file has more than 10,000 entries, which is more than a vault can hold. Split it and import the parts.";

const LABEL: Record<ImportFormat, string> = {
  chrome: "Chrome or a browser like it", firefox: "Firefox", apple: "Apple Passwords", bitwarden: "Bitwarden", "1password": "1Password",
  lastpass: "LastPass", dashlane: "Dashlane", keepass: "KeePass", proton: "Proton Pass", nordpass: "NordPass", roboform: "RoboForm", other: "a CSV file",
};
export const formatLabel = (format: ImportFormat): string => LABEL[format];

// ------------------------------------------------------------------ folders

/** What a tool calls the place that holds everything, or nothing: it says nothing about an item. */
const NO_FOLDER = /^(?:root|\(none\)|no folder|none)$/i;
/** A folder as a tag: "Work/Email" with the folders it is in, or its own name alone where that is too long. */
export function folderTag(path: string): string {
  const parts = path.split(/[\\/]/).map((p) => typedTag(p)).filter(Boolean);
  if (parts[0] && NO_FOLDER.test(parts[0])) parts.shift();
  const whole = parts.join("/");
  return whole.length <= TAG_MAX ? whole : parts.at(-1) ?? "";
}
/** Each once, and no more than an item can have. */
const tagsOf = (names: readonly string[]): string[] => names.map(folderTag).filter((t, i, all) => t && all.findIndex((o) => sameTag(o, t)) === i).slice(0, TAGS_MAX);

// ------------------------------------------------------------------ CSV

// Column names each export uses, lower case. The first one present wins.
const COLUMNS = {
  name: ["name", "title", "account"],
  site: ["url", "login_uri", "website", "urls", "uri", "web site", "site"],
  username: ["username", "login_username", "user", "user name", "login name", "login", "email"],
  password: ["password", "login_password", "pwd", "passwd"],
  totp: ["login_totp", "otpauth", "totp", "otpurl", "otpsecret"],
  notes: ["note", "notes", "comments", "extra"],
  type: ["type"],
  folder: ["folder", "grouping", "group", "category", "vault", "tags"],
} as const;
type Column = keyof typeof COLUMNS;
/** What a tool notes down for itself: nothing a person wrote, so it is left out without a word. */
const BOOKKEEPING = new Set(["favorite", "fav", "archived", "reprompt", "icon", "guid", "httprealm", "formactionorigin", "timecreated", "timelastused", "timepasswordchanged", "createtime", "modifytime", "created", "last modified", "matchurl"]);

function formatOf(has: (name: string) => boolean): ImportFormat {
  if (has("grouping") && has("extra")) return "lastpass";
  if (has("additional_urls") || has("cardholdername")) return "nordpass";
  if (has("vault") && has("type")) return "proton";
  if (has("login_uri") || has("login_password")) return "bitwarden";
  if (has("httprealm") || has("formactionorigin")) return "firefox";
  if (has("otpsecret") || has("otpurl") || has("username2")) return "dashlane";
  if (has("matchurl") && has("pwd")) return "roboform";
  // KeePassXC and the two CSV forms KeePass itself writes.
  if ((has("group") && has("title")) || (has("login name") && has("web site"))) return "keepass";
  if (has("title")) return has("otpauth") && !has("favorite") && !has("tags") ? "apple" : "1password";
  return has("name") && has("url") ? "chrome" : "other";
}

/** KeePass writes a quote inside a field as \" and a backslash as \\ in its older CSV form; the reader wants quotes doubled. */
function plainQuotes(text: string): string {
  const head = text.slice(0, 200).split(/[\r\n]/, 1)[0]?.toLowerCase() ?? "";
  return head.includes('"login name"') && head.includes('"web site"') ? text.replace(/\\(["\\])/g, (_all, c: string) => (c === '"' ? '""' : c)) : text;
}

/** A cell with several addresses: a JSON list, or one after another with commas. */
function addresses(cell: string): string[] {
  const text = cell.trim();
  if (text.startsWith("[")) {
    try {
      const list: unknown = JSON.parse(text);
      if (Array.isArray(list)) return list.filter((s): s is string => typeof s === "string" && !!s.trim()).map((s) => s.trim());
    } catch { /* not a list after all */ }
  }
  return text.split(",").map((s) => s.trim()).filter(Boolean);
}

/** Fields a person added in NordPass: a JSON list of names and values. Null when the cell is something else. */
function customFields(cell: string): string[] | null {
  try {
    const all: unknown = JSON.parse(cell);
    return Array.isArray(all) ? all.map(record).filter((f) => text(f, "value")).map((f) => `${text(f, "label") || "Field"}: ${text(f, "value")}`) : null;
  } catch { return null; }
}

/**
 * RoboForm's own cell for each box it fills, one after another past the last column name: "Name$,,,txt,value" now, "name:id:value"
 * before. The sign-in name and the password stand in columns of their own, so only what is not there yet is kept.
 */
function roboFields(cells: readonly string[], known: readonly string[]): string[] {
  return cells.flatMap((cell) => {
    const now = cell.split(","), before = cell.split(":");
    const isNow = now.length > 4;
    if (!isNow && before.length < 3) return [];
    // A tick or a choice between buttons is how a form was filled, not something to remember.
    if (isNow ? /^(?:rad|chk)$/i.test(now[3] ?? "") : before[2] === "rck") return [];
    const name = (isNow ? now[0] ?? "" : before[0] ?? "").replace(/\$$/, "").trim(), value = (isNow ? now.slice(4).join(",") : before.slice(2).join(":")).trim();
    return value && !known.includes(value) ? [`${!name || name === "-no-name-" ? "Field" : name}: ${value}`] : [];
  });
}

/** What a card or an identity is made of, under words of its own. The order is the one it is read in. */
const NORD_FIELDS: [column: string, label: string][] = [["cardholdername", "Name on the card"], ["cardnumber", "Card number"], ["expirydate", "Valid until"], ["cvc", "Security code"], ["pin", "PIN"],
  ["full_name", "Name"], ["phone_number", "Phone"], ["email", "Email"], ["address1", "Address"], ["address2", "Address, second line"], ["zipcode", "Postcode"], ["city", "City"], ["state", "State"], ["country", "Country"]];

const ESCAPED = /&(amp|lt|gt);/g, RAW = /&(?!(?:amp|lt|gt);)|[<>]/;
/**
 * LastPass's Chrome extension, and its web vault where the export is shown as a page, write & < and > as &amp; &lt; and &gt;, in
 * passwords too; its other exports do not (sourceforge.net/p/keepass/bugs/1539, bitwarden.com/help/import-from-lastpass). Nothing in the
 * file says which it is. So it is put right only where no cell has one of the three by itself, and a password that really says
 * "&amp;" stays as it is beside any "A&B". A web address may hold what the others may not, so it is no sign of either.
 */
function unescaped(rows: readonly string[][], site: number): string[][] {
  const cells = rows.slice(1).flatMap((row) => row.filter((_, i) => i !== site));
  if (cells.some((c) => RAW.test(c)) || !cells.some((c) => c.search(ESCAPED) >= 0)) return [...rows];
  return rows.map((row, r) => (r ? row.map((c) => c.replace(ESCAPED, (_, name: string) => (name === "amp" ? "&" : name === "lt" ? "<" : ">"))) : row));
}

const NOTE_TYPES = ["note", "securenote", "secure_note"];
const LOGIN_TYPES = ["login", "password"];

export function readPasswordCsv(text: string): FileResult {
  const csv = parseCsv(plainQuotes(text));
  const header = csv.rows[0];
  if (!header) return { ok: false, error: csv.unclosedAt ? "This file could not be read: a quoted field on its first line never closes." : "This file is empty." };
  const names = header.map((h) => h.trim().toLowerCase());
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([column, aliases]) => [column, aliases.map((a) => names.indexOf(a)).find((i) => i >= 0) ?? -1])) as Record<Column, number>;
  if (at.site < 0 || at.password < 0) {
    return { ok: false, error: "This does not look like a password export. Vault needs a CSV file from a browser or a password manager, with a column for the site and one for the password." };
  }
  const format = formatOf((name) => names.includes(name));
  if (csv.rows.length < 2 && !csv.unclosedAt) return { ok: false, error: "This file has column names but no logins under them." };
  if (csv.rows.length - 1 > MAX_ENTRIES) return { ok: false, error: TOO_MANY };

  // Columns read below by name, and the ones this kind of file gives a meaning of its own.
  const read = new Set<string>([...BOOKKEEPING, ...COLUMNS.folder, ...(Object.keys(at) as Column[]).flatMap((c) => names[at[c]] ?? []), ...({ bitwarden: ["fields"], proton: ["email"], nordpass: ["additional_urls", ...NORD_FIELDS.map(([column]) => column)], roboform: ["rffields", "rf_fields", "rffieldsv2"], dashlane: ["username2", "username3"] } as Partial<Record<ImportFormat, string[]>>)[format] ?? []]);
  const others = names.flatMap((name, i) => (read.has(name) || names.indexOf(name) !== i ? [] : [i]));

  const folders = COLUMNS.folder.map((c) => names.indexOf(c)).filter((i) => i >= 0);
  const entries: FileEntry[] = [];
  for (const [r, row] of (format === "lastpass" ? unescaped(csv.rows, at.site) : csv.rows).entries()) {
    if (r === 0) continue;
    const cell = (column: Column): string => (at[column] >= 0 ? row[at[column]] ?? "" : "");
    const named = (name: string): string => row[names.indexOf(name)] ?? "";
    const e: FileEntry = { line: csv.lines[r] ?? r + 1, kind: "login", name: cell("name").trim(), sites: [cell("site").trim()].filter(Boolean), username: cell("username").trim(), password: cell("password"), totp: cell("totp").trim(), notes: cell("notes").trim(), extras: [], tags: [] };
    if (format !== "roboform" && row.length > names.length && row.slice(names.length).some((c) => c.trim())) e.misread = true;
    const type = cell("type").trim().toLowerCase();
    // A tool may have both a folder and tags. Several tags stand in one cell.
    e.tags = tagsOf(folders.flatMap((i) => (names[i] === "tags" || names[i] === "category" ? (row[i] ?? "").split(/[;,]/) : [row[i] ?? ""])));
    if (format === "bitwarden" || format === "proton") {
      e.sites = addresses(cell("site"));
      if (type && !LOGIN_TYPES.includes(type)) e.kind = NOTE_TYPES.includes(type) ? "note" : "other";
    }
    if (format === "bitwarden") e.extras = named("fields").split(/\r?\n/).filter((f) => f.trim());
    if (format === "proton") {
      const email = named("email").trim();
      if (!e.username) e.username = email;
      else if (email && email !== e.username) e.extras.push(`Email: ${email}`);
    }
    // Where the sign-in name is left empty and an email is given beside it, the email is what they sign in with.
    if (at.username >= 0 && names[at.username] !== "email" && ["other", "chrome", "1password"].includes(format) && !e.username) e.username = named("email").trim();
    if (format === "nordpass") {
      // A NordPass folder has a row of its own, with a name and nothing else.
      if (type === "folder") continue;
      e.sites.push(...addresses(named("additional_urls")));
      if (type) e.kind = LOGIN_TYPES.includes(type) ? "login" : NOTE_TYPES.includes(type) ? "note" : "other";
      else if (named("cardnumber").trim() || named("full_name").trim()) e.kind = "other";
      else if (e.notes && !e.password && !e.sites.length) e.kind = "note";
      e.extras.push(...NORD_FIELDS.flatMap(([column, label]) => (named(column).trim() ? [`${label}: ${named(column).trim()}`] : [])));
    }
    if (format === "roboform") e.extras.push(...roboFields(row.slice(Math.max(0, names.findIndex((n) => n.startsWith("rf")))), [e.username, e.password]));
    // LastPass keeps a secure note as a login for the made-up address http://sn.
    if (format === "lastpass" && /^https?:\/\/sn\/?$/i.test(e.sites[0] ?? "")) e.kind = "note";
    if (format === "dashlane") {
      const more = [named("username2").trim(), named("username3").trim()].filter(Boolean);
      if (!e.username) e.username = more.shift() ?? "";
      if (more.length) e.extras.push(`Other sign-in names: ${more.join(", ")}`);
    }
    for (const i of others) {
      const value = (row[i] ?? "").trim();
      if (value && !(names[i] === "email" && value === e.username)) e.extras.push(...((names[i] === "custom_fields" && customFields(value)) || [`${header[i]?.trim() || "Field"}: ${value}`]));
    }
    entries.push(e);
  }
  return { ok: true, file: { format, word: "row", entries, ...(csv.unclosedAt ? { unclosedAt: csv.unclosedAt } : {}), leftBehind: [] } };
}

// ------------------------------------------------------------------ Bitwarden JSON

const record = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
/** Only what the file itself says: a name every object inherits is not in the file. */
const own = (r: Record<string, unknown>, key: string): unknown => (Object.hasOwn(r, key) ? r[key] : undefined);
const text = (r: Record<string, unknown>, key: string): string => { const v = own(r, key); return typeof v === "string" ? v : ""; };
const list = (r: Record<string, unknown>, key: string): unknown[] => { const v = own(r, key); return Array.isArray(v) ? v : []; };

const CARD: [key: string, label: string][] = [["cardholderName", "Name on the card"], ["brand", "Brand"], ["number", "Card number"], ["code", "Security code"]];
const IDENTITY: [key: string, label: string][] = [["title", "Title"], ["firstName", "First name"], ["middleName", "Middle name"], ["lastName", "Last name"], ["username", "Username"], ["company", "Company"], ["ssn", "National insurance or tax number"], ["passportNumber", "Passport number"], ["licenseNumber", "Licence number"], ["email", "Email"], ["phone", "Phone"], ["address1", "Address"], ["address2", "Address, second line"], ["address3", "Address, third line"], ["postalCode", "Postcode"], ["city", "City"], ["state", "State"], ["country", "Country"]];
const SSH: [key: string, label: string][] = [["privateKey", "Private key"], ["publicKey", "Public key"], ["keyFingerprint", "Fingerprint"]];
/** A card, an identity or an SSH key as lines a person can read. */
function partsOf(item: Record<string, unknown>): string[] {
  const lines = (key: string, names: [string, string][]) => { const r = record(own(item, key)); return names.flatMap(([k, label]) => (text(r, k).trim() ? [`${label}: ${text(r, k).trim()}`] : [])); };
  const card = record(own(item, "card")), until = [text(card, "expMonth").trim(), text(card, "expYear").trim()].filter(Boolean).join("/");
  return [...lines("card", CARD), ...(until ? [`Valid until: ${until}`] : []), ...lines("identity", IDENTITY), ...lines("sshKey", SSH)];
}

export function readBitwardenJson(json: string): FileResult {
  let root: Record<string, unknown>;
  try { root = record(JSON.parse(json)); } catch { return { ok: false, error: "This file is damaged, so it could not be read." }; }
  if (own(root, "encrypted") === true) {
    return { ok: false, error: "This Bitwarden file is encrypted, so Vault can't read it. In Bitwarden, export again and choose .json as the file format, not .json (Encrypted). That file is readable by anyone, so delete it after the import." };
  }
  const items = list(root, "items");
  if (!items.length) return { ok: false, error: Array.isArray(own(root, "items")) ? "This file has no items in it." : "This does not look like a Bitwarden export. Vault can read a JSON file from Bitwarden only; from anywhere else, choose CSV." };
  if (items.length > MAX_ENTRIES) return { ok: false, error: TOO_MANY };
  const left = new Set<string>();
  // An item says the ids of its folder and collections; the names are in lists of their own.
  const places = new Map([...list(root, "folders"), ...list(root, "collections")].map(record).map((f): [string, string] => [text(f, "id"), text(f, "name")]));
  const entries = items.map((raw, i): FileEntry => {
    const item = record(raw), login = record(own(item, "login")), type = own(item, "type");
    const inside = [own(item, "folderId"), ...list(item, "collectionIds")].filter((id): id is string => typeof id === "string" && !!id);
    if (inside.some((id) => !places.get(id))) left.add("folders");
    if (list(login, "fido2Credentials").length) left.add("passkeys");
    return {
      line: i + 1,
      kind: type === 1 ? "login" : type === 2 ? "note" : "other",
      name: text(item, "name").trim(),
      sites: list(login, "uris").map((u) => text(record(u), "uri").trim()).filter(Boolean),
      username: text(login, "username").trim(), password: text(login, "password"), totp: text(login, "totp").trim(), notes: text(item, "notes").trim(),
      extras: [...(type === 1 || type === 2 ? [] : partsOf(item)), ...list(item, "fields").map(record).filter((f) => text(f, "value")).map((f) => `${text(f, "name") || "Field"}: ${text(f, "value")}`)],
      tags: tagsOf(inside.map((id) => places.get(id) ?? "")),
    };
  });
  return { ok: true, file: { format: "bitwarden", word: "item", entries, leftBehind: [...left].sort() } };
}

/** The file by what is in it, not by its name: Bitwarden's JSON starts with a brace, and no CSV header does. */
export const readPasswordFile = (content: string): FileResult => (/^\ufeff?\s*[{[]/.test(content) ? readBitwardenJson(content) : readPasswordCsv(content));
