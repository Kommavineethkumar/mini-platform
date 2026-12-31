// Contact files (.vcf): reading vCard 2.1, 3 and 4 as phones and address books write them, and writing 3, which all of them read.
// Pure. Only the fields the app keeps are looked at; pictures and everything else are stepped over.
import { type Contact, notesOf, type Raw, tidy } from "./incoming";
import { everyText, fullDate, isDay, isMonthDay } from "./days";
import { type Detail, detailsOf } from "./core";
import type { Whole } from "./worker";

/** Everything the app keeps that a contact file has no place for, as JSON. Other address books leave it alone. */
const OWN = "X-MINI-KEEPINTOUCH";
const WANTED = new Set(["FN", "N", "NICKNAME", "ORG", "BDAY", "ANNIVERSARY", "X-ANNIVERSARY", "X-ABDATE", "X-ABLABEL", "X-ANDROID-CUSTOM", "TEL", "EMAIL", "ADR", "NOTE", "CATEGORIES", "KIND", "X-ADDRESSBOOKSERVER-KIND", OWN]);

interface Prop { name: string; group: string; /** In capitals: `TYPE=CELL`, or `CELL` alone as old files have it. */ params: string[]; value: string }

/** Where the name and its parameters end: the first colon that is not inside quotes. */
function colon(line: string): number {
  let quoted = false;
  for (let i = 0; i < line.length; i++) { const c = line[i]; if (c === '"') quoted = !quoted; else if (c === ":" && !quoted) return i; }
  return -1;
}

function quotedPrintable(value: string, charset: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < value.length; i++) {
    const hex = value[i] === "=" ? value.slice(i + 1, i + 3) : "";
    if (/^[0-9a-f]{2}$/i.test(hex)) { bytes.push(Number.parseInt(hex, 16)); i += 2; } else bytes.push(...new TextEncoder().encode(value[i] ?? ""));
  }
  return bytesToText(new Uint8Array(bytes), charset);
}
/** In the encoding a file names, else as UTF-8, else as the old Windows one, in which every byte is a letter. */
export function bytesToText(bytes: Uint8Array, charset = ""): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  for (const name of [charset || "utf-8", "utf-8"]) { try { return new TextDecoder(name, { fatal: true }).decode(bytes); } catch { /* not that one */ } }
  return new TextDecoder("windows-1252").decode(bytes);
}

/** The properties of each card in the file, the wanted ones only. A card inside a card (an assistant's) is skipped. */
function cards(text: string): Prop[][] {
  const lines = text.split(/\r\n|\n|\r/), out: Prop[][] = [];
  let card: Prop[] | null = null, inner = 0, before = "";
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i] ?? "";
    // The rest of a long value that is not wanted.
    if (card && /^[ \t]/.test(line)) continue;
    const at = colon(line);
    if (at < 0) continue;
    const [head = "", ...params] = line.slice(0, at).toUpperCase().split(";").map((p) => p.trim()), dot = head.lastIndexOf(".");
    const name = head.slice(dot + 1);
    if (name === "BEGIN" && /^\s*vcard\s*$/i.test(line.slice(at + 1))) {
      // One that never ended is kept as far as it goes.
      if (card && before === "AGENT") { inner++; continue; }
      card = [];
      out.push(card);
      continue;
    }
    if (name === "END") { if (inner) inner--; else card = null; continue; }
    before = name;
    if (!card || inner || !WANTED.has(name)) continue;
    const printable = params.some((p) => p === "QUOTED-PRINTABLE" || p === "ENCODING=QUOTED-PRINTABLE");
    // A long value goes on in lines that start with a space; a quoted-printable one also after a "=" at the end.
    const pieces = [line.slice(at + 1)];
    for (;;) {
      const next = lines[i + 1], last = pieces[pieces.length - 1] ?? "";
      if (next === undefined) break;
      if (printable && last.endsWith("=") && !/^END:VCARD/i.test(next)) { pieces[pieces.length - 1] = last.slice(0, -1); pieces.push(next); } else if (/^[ \t]/.test(next)) pieces.push(next.slice(1)); else break;
      i++;
    }
    line = pieces.join("");
    const charset = params.find((p) => p.startsWith("CHARSET="))?.slice(8).replace(/"/g, "") ?? "";
    card.push({ name, group: dot > 0 ? head.slice(0, dot) : "", params, value: printable ? quotedPrintable(line.replace(/=$/, ""), charset) : line });
  }
  return out;
}

const bare = (s: string): string => s.replace(/\\([\s\S])/g, (_m, c: string) => (c === "n" || c === "N" ? "\n" : c));
/** The parts of a value between marks that are not escaped. */
function split(value: string, mark: ";" | ","): string[] {
  const out: string[] = [];
  let from = 0;
  for (let i = 0; i <= value.length; i++) {
    if (value[i] === "\\") { i++; continue; }
    if (i >= value.length || value[i] === mark) { out.push(bare(value.slice(from, i)).trim()); from = i + 1; }
  }
  return from <= value.length && value.endsWith("\\") ? [...out, bare(value.slice(from))] : out;
}

/** `1986-03-14`, `19860314`, `--0314` or a day with a time, as the app keeps it. Undefined for anything else. */
export function vcardDate(value: string, noYear?: string): string | undefined {
  const m = /^(?:(\d{4})[-/]?|--)(\d{2})[-/]?(\d{2})(?:[T ].*)?$/.exec(value.trim());
  if (!m) return undefined;
  const md = `${m[2]}-${m[3]}`, day = `${m[1]}-${md}`;
  // Apple writes a year nobody gave as 1604, and says so.
  if (!m[1] || m[1] === noYear || m[1] === "1604" || m[1] === "0000") return isMonthDay(md) ? md : undefined;
  return isDay(day) ? day : undefined;
}
const dateIn = (p: Prop): string | undefined => vcardDate(p.value, p.params.find((x) => x.startsWith("X-APPLE-OMIT-YEAR="))?.slice(18));

/** What a number or an address is for, as files name it. Anything else they say of one ("VOICE", "INTERNET") tells nothing. */
const TYPES: readonly [RegExp, string][] = [[/^(?:CELL|MOBILE|IPHONE)$/, "mobile"], [/^HOME$/, "home"], [/^WORK$/, "work"], [/^MAIN$/, "main"], [/^FAX$/, "fax"], [/^PAGER$/, "pager"], [/^SCHOOL$/, "school"]];
const typesOf = (p: Prop): string[] => p.params.filter((x) => !x.includes("=") || x.startsWith("TYPE=")).flatMap((x) => x.replace(/^TYPE=/, "").replace(/"/g, "").split(",")).map((t) => t.trim());
/** All of them with their labels: the preferred one, else a mobile number, else the first in front, and the others as they come. `labels`: the file's own words, by group. */
function details(props: readonly Prop[], labels: readonly Prop[]): Detail[] {
  const first = props.find((x) => /\bPREF\b/.test(x.params.join(";"))) ?? props.find((x) => typesOf(x).some((t) => /^(?:CELL|MOBILE)$/.test(t))) ?? props[0];
  const all = props.map((p) => {
    const types = typesOf(p), own = label(p.group ? labels.find((l) => l.group === p.group)?.value : undefined), value = bare(p.value).trim().replace(/^(tel|mailto):/i, "");
    const says = own || TYPES.filter(([r]) => types.some((t) => r.test(t))).map(([, word]) => word).join(" ");
    return { p, d: { value, ...(says ? { label: says } : {}) } };
  }).sort((a, b) => Number(b.p === first) - Number(a.p === first)).map(({ d }) => d);
  // One mobile number is what a number is, and is written so (below): that it is one goes without saying.
  return all.length === 1 && all[0]?.label === "mobile" ? [{ value: all[0].value }] : all;
}
function addressOf(value: string): string {
  const [box = "", extra = "", street = "", city = "", region = "", code = "", country = ""] = split(value, ";");
  return [[box, extra, street].filter(Boolean).join(", "), [city, region, code].filter(Boolean).join(" "), country].filter(Boolean).join("\n");
}
/** Apple's own labels look like `_$!<Anniversary>!$_`. */
const label = (s: string | undefined): string => bare(s ?? "").replace(/^_\$!<|>!\$_$/g, "").trim();
const MARRIED = "Anniversary";

function rawOf(props: readonly Prop[]): Raw | null {
  const all = (name: string) => props.filter((p) => p.name === name && p.value.trim()), one = (name: string) => all(name)[0];
  // A list of people is not one of them.
  if ([one("KIND"), one("X-ADDRESSBOOKSERVER-KIND")].some((p) => /^group$/i.test(p?.value.trim() ?? ""))) return null;
  const [last = "", first = "", middle = ""] = split(one("N")?.value ?? "", ";");
  const name = [bare(one("FN")?.value ?? ""), [first, middle, last].filter(Boolean).join(" "), split(one("NICKNAME")?.value ?? "", ",")[0], split(one("ORG")?.value ?? "", ";").filter(Boolean).join(", ")].find((n) => n?.trim());
  const custom = all("X-ANDROID-CUSTOM").map((p) => split(p.value, ";")).filter(([kind]) => kind?.endsWith("contact_event"));
  const event = (type: string) => custom.filter(([, , t]) => t === type);
  const dates = [
    ...[one("ANNIVERSARY") ?? one("X-ANNIVERSARY")].flatMap((p) => { const date = p && dateIn(p); return date ? [{ title: MARRIED, date }] : []; }),
    ...all("X-ABDATE").flatMap((p) => { const date = dateIn(p); return date ? [{ title: label(all("X-ABLABEL").find((l) => l.group && l.group === p.group)?.value) || MARRIED, date }] : []; }),
    ...[...event("1"), ...event("0")].flatMap(([, on = "", , title = ""]) => { const date = vcardDate(on); return date ? [{ title: title || MARRIED, date }] : []; }),
  ];
  const bday = all("BDAY").map(dateIn).find(Boolean) ?? vcardDate(event("3")[0]?.[1] ?? "");
  const raw: Raw = {
    name, birthday: bday, dates, phones: details(all("TEL"), all("X-ABLABEL")), emails: details(all("EMAIL"), all("X-ABLABEL")), address: addressOf(one("ADR")?.value ?? ""), notes: all("NOTE").flatMap((p) => notesOf(bare(p.value))),
    // Google marks its own groups with a star; "My contacts" is everybody.
    circles: all("CATEGORIES").flatMap((p) => split(p.value, ",")).filter((c) => c && !/^(\* )?(my ?contacts|starred)$/i.test(c)),
  };
  const own = one(OWN);
  if (own) { try { const { mobile, ...rest } = JSON.parse(bare(own.value)) as Raw & { mobile?: boolean }, one = raw.phones as Detail[]; return { ...raw, notes: [], dates: [], ...rest, ...(mobile && one.length === 1 && one[0] ? { phones: [{ label: "mobile", ...one[0] }] } : {}), name: raw.name }; } catch { /* the rest of the card still says enough */ } }
  return raw;
}

export const isVcard = (text: string): boolean => /^\s*BEGIN\s*:\s*VCARD/im.test(text);
export function readVcards(text: string, today: string): { people: Contact[]; unnamed: number } {
  const people: Contact[] = [];
  let unnamed = 0;
  for (const props of cards(text)) {
    const raw = rawOf(props);
    if (!raw) continue;
    const person = tidy(raw, today);
    if (person) people.push(person); else unnamed++;
  }
  return { people, unnamed };
}

// ---------------------------------------------------------------- writing

const marked = (s: string): string => s.replace(/[\\;,]/g, "\\$&").replace(/\n/g, "\\n");
const byteLength = (c: string): number => { const n = c.codePointAt(0) ?? 0; return n < 0x80 ? 1 : n < 0x800 ? 2 : n < 0x10000 ? 3 : 4; };
/** Lines of at most 75 bytes, never cut inside a character. */
function fold(line: string): string {
  let out = "", used = 0;
  for (const c of line) { const n = byteLength(c); if (used + n > 75) { out += "\r\n "; used = 1; } out += c; used += n; }
  return out;
}
const dashed = (date: string): string => (date.length === 5 ? `--${date}` : date);

/** What someone else's address book can only show as text. */
function noteText(p: Whole): string {
  const list = (title: string, lines: string[]) => (lines.length ? [`${title}:`, ...lines] : []);
  return [
    ...(p.how ? [p.how] : []), ...p.notes.map((n) => n.text), ...(p.every ? [`Talk ${everyText(p.every)}`] : []),
    ...list("Gift ideas", p.gifts.map((g) => `${g.idea}${g.given ? ` (given ${fullDate(g.given)})` : ""}`)),
    ...list("Promises", (p.promises ?? []).map((x) => `${x.text}${x.done ? ` (done ${fullDate(x.done)})` : x.by ? ` (for ${fullDate(x.by)})` : ""}`)),
    ...list("Talked", [...p.talks].reverse().map((t) => `${fullDate(t.date)}${t.note ? `: ${t.note}` : ""}`)),
  ].join("\n");
}
/** The words for a label that every address book knows. "work fax" is two of them. */
const KNOWN: Record<string, string> = { mobile: "CELL", home: "HOME", work: "WORK", main: "MAIN", fax: "FAX", pager: "PAGER" };
/** Numbers or addresses, the first one marked as preferred when there are several. A label of the person's own goes the way Apple writes one, which others read too. */
function writeDetails(name: "TEL" | "EMAIL", list: readonly Detail[], group: () => string): string[] {
  const plain = name === "TEL" ? "CELL" : "INTERNET";
  return list.flatMap(({ value, label: said = "" }, i) => {
    const words = said.split(" "), known = words.every((w) => KNOWN[w]) && TYPES.filter(([, w]) => words.includes(w)).map(([, w]) => w).join(" ") === said ? words.map((w) => KNOWN[w] ?? "") : [], at = said && !known.length ? group() : "";
    const types = [...known, ...(name === "EMAIL" ? [plain] : known.length ? [] : [list.length === 1 && !said ? plain : "VOICE"]), ...(list.length > 1 && !i ? ["PREF"] : [])];
    return [`${at ? `${at}.` : ""}${name};${types.map((t) => `TYPE=${t}`).join(";")}:${marked(value)}`, ...(at ? [`${at}.X-ABLABEL:${marked(said)}`] : [])];
  });
}
export function writeVcards(people: readonly Whole[]): string {
  return people.map((p) => {
    const words = p.name.split(" "), last = words.length > 1 ? (words.pop() ?? "") : "", note = noteText(p);
    const own = { mobile: p.phones?.length === 1 && p.phones[0]?.label === "mobile" ? true : undefined, how: p.how, every: p.every, dates: p.dates, notes: p.notes.map((n) => n.text), gifts: p.gifts.map(({ idea, given }) => ({ idea, given })), promises: (p.promises ?? []).map(({ text, by, done }) => ({ text, by, done })), talks: p.talks.map(({ date, note: said }) => ({ date, note: said })) };
    const phones = detailsOf(p, "phone"), emails = detailsOf(p, "email");
    let groups = p.dates?.length ?? 0;
    const group = () => `item${++groups}`;
    return [
      "BEGIN:VCARD", "VERSION:3.0", `FN:${marked(p.name)}`, `N:${marked(last)};${marked(words.join(" "))};;;`,
      ...(p.birthday ? [`BDAY:${dashed(p.birthday)}`] : []),
      ...(p.dates ?? []).flatMap((d, i) => [`item${i + 1}.X-ABDATE:${dashed(d.date)}`, `item${i + 1}.X-ABLABEL:${marked(d.title)}`]),
      ...writeDetails("TEL", phones, group), ...writeDetails("EMAIL", emails, group), ...(p.address ? [`ADR;TYPE=HOME:;;${marked(p.address)};;;;`] : []),
      ...(p.circles ? [`CATEGORIES:${p.circles.map(marked).join(",")}`] : []), ...(note ? [`NOTE:${marked(note)}`] : []),
      `${OWN}:${marked(JSON.stringify(own))}`, "END:VCARD",
    ].map((l) => `${fold(l)}\r\n`).join("");
  }).join("");
}
