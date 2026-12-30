// Contacts in a table (.csv): the exports of Google Contacts (old and new headings) and Outlook, and any file whose first
// row says what each column is. Pure: text in, drafts out, never throws on a bad file.
//
// Two things a table cannot be trusted on are left out and counted, never guessed:
//  - a birthday such as 03/04/1990, unless another row of the same column shows which part is the day;
//  - a phone number a spreadsheet has rounded to 9.19E+11, which can no longer be told.
import { LIMITS, type FileRead } from "../types";
import { inEnglish } from "./headings";
import {
  Card, LINKED_PHOTO, TOO_MANY, addressFrom, dayOrderOf, nameFrom, nothingRead, oneLine, plainLabel, readDay,
  type AddressParts, type DayOrder, type DetailList,
} from "./vcard";

export const NO_HEADINGS = "The first row of this file does not say what its columns are. Add a row at the top with words such as Name, Email and Phone, then import it again.";

// ------------------------------------------------------------------ rows

/** The rows of a table (RFC 4180): quoted cells may hold the separator, line breaks and doubled quotes. Stops after `max` rows. */
export function rowsOf(text: string, sep: string, max = Number.POSITIVE_INFINITY): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], i = 0;
  // Once a quote is found that nothing closes, the rest is read with quotes as plain characters: one stray quote must
  // not swallow every row after it.
  let quotes = true;
  while (i < text.length && rows.length < max) {
    let cell = "", start = i;
    while (text[start] === " ") start++;
    let read = false;
    if (quotes && text[start] === '"') {
      const parts: string[] = [];
      let from = start + 1, close = text.indexOf('"', from);
      while (close >= 0 && text[close + 1] === '"') { parts.push(text.slice(from, close + 1)); from = close + 2; close = text.indexOf('"', from); }
      if (close < 0) quotes = false;
      else { parts.push(text.slice(from, close)); cell = parts.join(""); i = close + 1; read = true; }
    }
    // An unquoted cell, or what stands between a closing quote and the separator.
    const from = i;
    while (i < text.length && text[i] !== sep && text[i] !== "\n" && text[i] !== "\r") i++;
    cell += read ? text.slice(from, i).trimEnd() : text.slice(from, i);
    row.push(cell);
    if (text[i] === sep) { i++; if (i < text.length) continue; row.push(""); }
    else if (text[i] === "\r" && text[i + 1] === "\n") i += 2;
    else i++;
    if (row.some((c) => c.trim())) rows.push(row);
    row = [];
  }
  return rows;
}

// ------------------------------------------------------------------ headings

type SlotKind = DetailList | "date" | "related";
type SlotPart = "value" | "label" | "line" | keyof AddressParts;
type Field = "first" | "middle" | "last" | "prefix" | "suffix" | "name" | "nickname" | "company" | "role" | "about" | "tags" | "groups" | "birthday";
/** What a column holds. Columns of one slot belong together: "Phone 1 - Label" and "Phone 1 - Value", or a street and its town. */
type Column =
  | { is: "field"; field: Field }
  | { is: "slot"; slot: string; kind: SlotKind; part: SlotPart; label: string }
  | { is: "left"; word: string }
  | { is: "skip" };

const slot = (id: string, kind: SlotKind, part: SlotPart, label = ""): Column => ({ is: "slot", slot: id, kind, part, label });
const words = <T,>(value: T, list: string): [string, T][] => list.split(", ").map((w) => [w, value]);

const FIELDS = new Map<string, Field>([
  ...words<Field>("name", "name, full name, fullname, display name, contact, contact name, person"),
  ...words<Field>("first", "first name, firstname, first, given name, givenname, forename"),
  ...words<Field>("middle", "middle name, middle names, additional name, middle"),
  ...words<Field>("last", "last name, lastname, last, family name, familyname, surname"),
  ...words<Field>("prefix", "name prefix, prefix, salutation, honorific"),
  ...words<Field>("suffix", "name suffix, suffix"),
  ...words<Field>("nickname", "nickname, nick name, nick, known as"),
  ...words<Field>("company", "company, company name, organization, organisation, organization name, organisation name, org, employer, business name"),
  ...words<Field>("role", "job title, jobtitle, role, position, occupation, job, designation, organization title, organisation title"),
  ...words<Field>("about", "notes, note, about, comments, comment, remarks, description"),
  ...words<Field>("tags", "tags, tag, categories, category, groups, group"),
  ...words<Field>("groups", "labels, label, group membership"),
  ...words<Field>("birthday", "birthday, birth day, birthdate, birth date, date of birth, dob, bday, born"),
]);
const LEFT = new Map<string, string>([
  ...words("photo", "photo, picture, image, avatar"),
  ...words("department", "department, organization department, organisation department"),
  ...words("assistant's phone number", "assistants phone"),
]);
/** One person in a column of their own, or several children in one. */
const RELATED = new Map<string, string>([
  ...words("partner", "spouse, partner"), ...words("child", "children, child"), ...words("manager", "manager, managers name"), ...words("assistant", "assistant, assistants name"), ...words("referred by", "referred by"),
]);
/** Columns that say something about the export and not the person, or that Outlook fills in on every row. */
const SKIP = new Set(words("", "id, initials, file as, short name, priority, sensitivity, private, created, updated, modified, last modified, email type, email display name, organization type, organization symbol, organization yomi name, organization 1 symbol, organization 1 yomi name").map(([w]) => w));
const LINKS = new Map<string, string>([
  ...words("", "website, web site, websites, web page, webpage, url, link, links, homepage, home page, personal web page, blog"),
  ...words("work", "company website, business web page, work website"),
  ...["LinkedIn", "Twitter", "Facebook", "Instagram", "GitHub", "Skype"].map((w): [string, string] => [w.toLowerCase(), w]),
]);

const PHONE_WORDS = new Set("phone tel telephone mobile cell cellphone fax pager landline callback whatsapp".split(" "));
const FILLER = new Set("number no num address primary preferred default phone tel telephone email emails phones".split(" "));
/** The words that may stand beside "phone", "email" or "address", as labels. "Email opt in" has others, and is not an email. */
const BESIDE = new Map<string, string>([
  ...words("mobile", "mobile, cell, cellphone, cellular"), ...words("fax", "fax"), ...words("work", "work, business, office, company"),
  ...words("home", "home, personal, private, house, landline"), ...words("WhatsApp", "whatsapp"), ...words("school", "school"),
  ...words("other", "other, main, alternate, alternative, secondary, second, pager, car, radio, callback, postal, mailing"),
]);
const RANK = ["mobile", "fax", "WhatsApp", "work", "home", "school", "other"];
function labelOf(tokens: string[]): string | null {
  const found = new Set<string>();
  for (const t of tokens) {
    if (FILLER.has(t) || /^\d+$/.test(t)) continue;
    const label = BESIDE.get(t);
    if (label === undefined) return null;
    found.add(label);
  }
  return RANK.find((l) => found.has(l)) ?? "";
}

const PARTS = new Map<string, SlotPart>([
  ...words<SlotPart>("line", "street, street address, line, address line"), ...words<SlotPart>("extended", "extended address, apartment, suite, unit"), ...words<SlotPart>("box", "po box, address po box"),
  ...words<SlotPart>("city", "city, town, suburb"), ...words<SlotPart>("region", "region, state, province, county, state province"),
  ...words<SlotPart>("code", "postal code, postcode, zip, zip code, zipcode, pin code, pincode"), ...words<SlotPart>("country", "country, country region"),
]);
const NUMBERED = /^(email|phone|address|website|im|event|relation|custom field|organi[sz]ation) (\d{1,3}) (.+)$/;

/** A heading as it is compared: lower case, words apart by one space. "E-mail 1 - Value" is "email 1 value". */
const headingKey = (s: string): string => oneLine(s.slice(0, 100)).toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\be mail\b/g, "email").replace(/([a-z])(\d+)$/, "$1 $2");

function numbered(kind: string, n: string, part: string): Column | null {
  const id = `${kind} ${n}`;
  const isLabel = part === "type" || part === "label";
  switch (kind) {
    case "email": return isLabel ? slot(id, "emails", "label") : part === "value" || part === "address" ? slot(id, "emails", "value") : part === "display name" ? { is: "skip" } : null;
    case "phone": return isLabel ? slot(id, "phones", "label") : part === "value" ? slot(id, "phones", "value") : null;
    case "website": return isLabel ? slot(id, "links", "label") : part === "value" ? slot(id, "links", "value") : null;
    case "im": return part === "service" ? slot(id, "links", "label") : part === "value" ? slot(id, "links", "value") : { is: "skip" };
    case "event": return isLabel ? slot(id, "date", "label") : part === "value" ? slot(id, "date", "value") : null;
    case "relation": return isLabel ? slot(id, "related", "label") : part === "value" ? slot(id, "related", "value") : { is: "skip" };
    case "custom field": return part === "value" ? { is: "left", word: "other details" } : { is: "skip" };
    case "address": {
      if (isLabel) return slot(id, "addresses", "label");
      if (part === "formatted" || part === "value") return slot(id, "addresses", "value");
      const p = PARTS.get(part);
      return p ? slot(id, "addresses", p) : null;
    }
    default: {
      const field = FIELDS.get(`organization ${part}`);
      return field ? { is: "field", field } : part === "department" ? { is: "left", word: "department" } : { is: "skip" };
    }
  }
}

function columnOf(key: string, titleIsPrefix: boolean): Column | null {
  if (key === "title") return { is: "field", field: titleIsPrefix ? "prefix" : "role" };
  const field = FIELDS.get(key);
  if (field) return { is: "field", field };
  const left = LEFT.get(key);
  if (left) return { is: "left", word: left };
  if (SKIP.has(key) || /\b(yomi|phonetic)\b/.test(key)) return { is: "skip" };
  if (key === "anniversary" || key === "wedding anniversary") return slot(key, "date", "value", key === "anniversary" ? "Anniversary" : "Wedding anniversary");
  const related = RELATED.get(key);
  if (related) return slot(key, "related", "value", related);
  const link = LINKS.get(key.replace(/ \d+$/, ""));
  if (link !== undefined) return slot(key, "links", "value", link);
  const m = NUMBERED.exec(key);
  if (m) { const c = numbered(m[1].replace("organisation", "organization"), m[2], m[3]); if (c) return c; }

  const tokens = key.split(" ").map((t) => (t === "contact" && key !== "contact" ? "phone" : t));
  if (tokens.includes("email") || tokens.includes("emails")) {
    const label = labelOf(tokens);
    return label === null ? null : slot(key, "emails", "value", label);
  }
  if (tokens.some((t) => PHONE_WORDS.has(t) || t === "phones")) {
    const label = labelOf(tokens);
    return label === null ? null : slot(key, "phones", "value", label);
  }
  if (key === "number") return slot(key, "phones", "value");
  // "Home Street", "Business Street 2", "City", "Address line 1", "Work Address".
  const bare = key.replace(/ \d+$/, "");
  const first = BESIDE.get(tokens[0]);
  const rest = first ? bare.slice(tokens[0].length + 1) : bare;
  const part = PARTS.get(rest) ?? PARTS.get(rest.replace(/^address /, "")) ?? (rest === "address" ? "line" : undefined);
  return part ? slot(`address ${first ?? ""}`, "addresses", part, first ?? "") : null;
}

/** The columns of a heading row. A heading nobody knows is null: what it holds is counted, not kept. */
function columnsOf(row: string[]): (Column | null)[] {
  const keys = row.map(headingKey);
  // In Outlook "Title" is Mr or Dr, and the work title has a column of its own.
  const titleIsPrefix = keys.some((k) => k === "job title" || k === "jobtitle" || k === "organization title");
  let foreign = false;
  const columns = keys.map((k): Column | null => {
    if (!k) return { is: "skip" };
    const known = columnOf(k, titleIsPrefix), english = known ? null : inEnglish(k), column = known ?? (english ? columnOf(english, titleIsPrefix) : null);
    if (!known && column) foreign = true;
    return column;
  });
  // "Vorname; Name" and "Nome; Cognome": the word for a whole name is also the one for the half that has no other.
  const has = (f: Field) => columns.some((c) => c?.is === "field" && c.field === f);
  const half: Field | null = !foreign ? null : has("first") && !has("last") ? "last" : has("last") && !has("first") ? "first" : null;
  if (half) for (const [i, c] of columns.entries()) if (c?.is === "field" && c.field === "name") columns[i] = { is: "field", field: half };
  // "Address 1" and "Address 2" beside a town are two lines of one address; with no town they are two addresses.
  const towns = new Set(columns.map((c) => (c?.is === "slot" && c.kind === "addresses" && !["line", "extended", "box"].includes(c.part) ? c.slot : "")));
  return columns.map((c, i) => (c?.is === "slot" && c.part === "line" && /\baddress \d+$/.test(keys[i]) && !towns.has(c.slot) ? { ...c, slot: keys[i] } : c));
}

/** Whether a row of columns could hold a person: a name, an email, a phone or a company. */
const holdsPeople = (columns: (Column | null)[]): boolean => columns.some((c) =>
  c?.is === "field" ? ["name", "first", "last", "nickname", "company"].includes(c.field) : c?.is === "slot" && c.part === "value" && (c.kind === "emails" || c.kind === "phones"));

/** The separator with which the first row makes the most headings that are known. */
function separatorOf(text: string): string {
  let best = ",", most = 0;
  for (const sep of [",", ";", "\t"]) {
    const [row] = rowsOf(text, sep, 1);
    const known = row ? columnsOf(row).filter((c) => c && c.is !== "skip").length : 0;
    if (known > most) { best = sep; most = known; }
  }
  return best;
}

// ------------------------------------------------------------------ rows into cards

interface Slot { kind: SlotKind; label: string; parts: Map<SlotPart, string[]>; column: number }

const split = (s: string, at: RegExp): string[] => s.split(at).map((v) => v.trim()).filter(Boolean);

function fillSlot(card: Card, s: Slot, orders: (DayOrder | undefined)[]): void {
  const written = s.parts.get("label")?.[0] ?? "";
  // "SMTP" and "EX" are how Outlook sends mail, not a label.
  const label = /^(smtp|ex)$/i.test(written.trim()) ? s.label : written ? plainLabel(written) : s.label;
  const values = s.parts.get("value") ?? [];
  if (s.kind === "date") {
    // Outlook writes 0/0/00 for no day.
    for (const v of values) if (!/^0+[/.-]0+[/.-]0+$/.test(v.trim())) card.day(readDay(v, orders[s.column]), label || "Date");
    return;
  }
  if (s.kind === "related") {
    for (const v of values) for (const each of split(v, s.label === "child" ? /:::|[;,\n]/ : /:::|\n/)) card.related(each, written || s.label);
    return;
  }
  if (s.kind === "addresses") {
    const one = (p: SlotPart) => s.parts.get(p)?.join(", ");
    const parts: AddressParts = { box: one("box"), extended: one("extended"), street: s.parts.get("line")?.join("\n"), city: one("city"), region: one("region"), code: one("code"), country: one("country") };
    const line = addressFrom(parts);
    if (line) card.detail("addresses", line, label);
    else for (const v of values) for (const each of v.split(" ::: ")) card.detail("addresses", each, label);
    return;
  }
  for (const cell of values) {
    // What keeps a spreadsheet from making a sum of a number, ="098400" and '+91…, is not part of it.
    const v = s.kind === "phones" ? cell.replace(/^\s*="([^"]*)"\s*$/, "$1").replace(/^\s*'(?=[\d+(])/, "") : cell;
    if (s.kind === "phones" && /^\s*\d(\.\d+)?E\+?\d+\s*$/i.test(v)) { card.leave("unclear phone number"); continue; }
    // An email cannot hold a space, a comma or a semicolon, so a cell with one holds several. A number and a link can.
    for (const each of split(v, s.kind === "emails" ? /:::|[;,\s]+/ : /:::|\n/)) card.detail(s.kind, each, label);
  }
}

function fillCard(card: Card, row: string[], columns: (Column | null)[], orders: (DayOrder | undefined)[]): void {
  const fields = new Map<Field, string>();
  const slots = new Map<string, Slot>();
  for (let i = 0; i < row.length; i++) {
    const cell = row[i].trim();
    if (!cell) continue;
    const column = columns[i];
    // A cell past the last heading is as unknown as one under a heading nobody knows.
    if (!column) { card.leave("other details"); continue; }
    if (column.is === "skip") continue;
    if (column.is === "left") { card.leave(column.word === "photo" && /^https?:/i.test(cell) ? LINKED_PHOTO : column.word); continue; }
    if (column.is === "slot") {
      let s = slots.get(column.slot);
      if (!s) { s = { kind: column.kind, label: column.label, parts: new Map(), column: i }; slots.set(column.slot, s); }
      if (column.part === "value") s.column = i;
      const held = s.parts.get(column.part);
      if (held) held.push(cell); else s.parts.set(column.part, [cell]);
      continue;
    }
    const { field } = column;
    if (field === "birthday") { if (!/^0+[/.-]0+[/.-]0+$/.test(cell)) card.day(readDay(cell, orders[i])); }
    else if (field === "tags") for (const t of split(cell, cell.includes(":::") ? /:::/ : /[;,\n]/)) card.tag(t);
    else if (field === "groups") for (const t of split(cell, /:::/)) card.tag(t);
    else if (field === "about") fields.set(field, fields.has(field) ? `${fields.get(field)}\n${cell}` : cell);
    else if (!fields.has(field)) fields.set(field, cell);
    else if (fields.get(field) !== cell) card.leave(field === "company" ? "second company" : "other details");
  }
  const get = (f: Field) => fields.get(f) ?? "";
  card.text("name", get("name") || nameFrom({ prefix: get("prefix"), given: get("first"), middle: get("middle"), family: get("last"), suffix: get("suffix") }));
  for (const f of ["nickname", "company", "role"] as const) card.text(f, get(f));
  card.about(get("about"));
  for (const s of slots.values()) fillSlot(card, s, orders);
}

/** Which way round each day column is written, from the rows that show it. A column that shows both ways is not trusted. */
function dayOrders(rows: string[][], columns: (Column | null)[]): (DayOrder | undefined)[] {
  return columns.map((c, i) => {
    const days = c?.is === "field" ? c.field === "birthday" : c?.is === "slot" && c.kind === "date" && c.part === "value";
    if (!days) return undefined;
    const seen = new Set<DayOrder>();
    for (const row of rows) { const order = dayOrderOf(row[i] ?? ""); if (order) seen.add(order); }
    return seen.size === 1 ? [...seen][0] : undefined;
  });
}

/** Whether the first row of a pasted table says what its columns are: two headings or more that are known, and most of them. */
export function hasHeadings(text: string): boolean {
  const [row] = rowsOf(text, separatorOf(text), 1);
  if (!row || row.some((c) => /@|\d{5}/.test(c))) return false;
  const columns = columnsOf(row), known = columns.filter((c) => c && c.is !== "skip").length;
  return known >= 2 && known * 2 > row.filter((c) => c.trim()).length && holdsPeople(columns);
}

export function readCsv(text: string, fileName: string): FileRead {
  let body = text.replace(/^\uFEFF/, "");
  // Excel's own first line, which names the separator and is no row of the table.
  const named = /^sep=(.)\r?\n/i.exec(body);
  if (named) body = body.slice(named[0].length);
  const sep = named ? named[1] : separatorOf(body);
  // One row over the limit is enough to know that there are too many.
  const [headings, ...rows] = rowsOf(body, sep, LIMITS.people + 2);
  if (!headings) return nothingRead("This file is empty.");
  const columns = columnsOf(headings);
  if (!holdsPeople(columns)) return nothingRead(NO_HEADINGS);
  if (rows.length > LIMITS.people) return nothingRead(TOO_MANY);
  const read = nothingRead();
  const orders = dayOrders(rows, columns);
  for (const row of rows) {
    const card = new Card(read, fileName);
    fillCard(card, row, columns, orders);
    card.done();
  }
  return read;
}
