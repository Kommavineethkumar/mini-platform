// What a QR code can be for, and the exact text each kind puts in it, escaped the way phones read it. Pure.
import type { HomeTone } from "@mini/kit";
import { type Design, designOf, styledQr } from "./design";
import { type EventFields, eventText, sayDay, zoneHere } from "./event";
import { problem } from "./problem";

export { type Problem, problem } from "./problem";

export const KINDS = ["text", "wifi", "contact", "phone", "email", "sms", "event", "upi"] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_WORDS: Record<Kind, string> = { text: "Link or text", wifi: "Wi-Fi", contact: "Contact card", phone: "Phone number", email: "Email", sms: "Text message", event: "Event", upi: "UPI payment" };
export const KIND_ICONS: Record<Kind, string> = { text: "link", wifi: "globe", contact: "user", phone: "phone", email: "mail", sms: "chat", event: "cal", upi: "bag" };
/** The colour each kind has in the list. */
export const KIND_TONES: Record<Kind, HomeTone> = { text: "blue", wifi: "teal", contact: "violet", phone: "green", email: "orange", sms: "pink", event: "red", upi: "amber" };

export const SECURITIES = ["wpa", "wep", "none"] as const;
export type Security = (typeof SECURITIES)[number];

/** What a person fills in. Each kind uses a few of them; all are optional here, and `contentOf` says what is missing. */
export interface Fields extends EventFields {
  text?: string;
  network?: string; password?: string; security?: Security; /** A network that does not show its name: a phone has to be told to look for it. */ hidden?: boolean;
  person?: string; company?: string; phone?: string; email?: string; website?: string; job?: string; address?: string;
  subject?: string; message?: string;
  upi?: string; payee?: string; amount?: string; note?: string;
}
export type TextField = Exclude<keyof Fields, "security" | "allDay" | "hidden">;
const USED: Record<Kind, readonly TextField[]> = {
  text: ["text"], wifi: ["network", "password"], contact: ["person", "phone", "email", "company", "website", "job", "address"], phone: ["phone"],
  email: ["email", "subject", "message"], sms: ["phone", "message"], event: ["title", "day", "lastDay", "starts", "ends", "zone", "place"], upi: ["upi", "payee", "amount", "note"],
};

/** The most a code holds, in bytes: what the kit's encoder can draw, which phones still read from a screen. */
export const MAX_BYTES = 271;
export const NAME_MAX = 80;
export const CODES_MAX = 500;

const line = (v: string | undefined) => (v ?? "").replace(/[\r\n]+/g, " ").trim();
const bytes = (s: string) => new TextEncoder().encode(s).length;
const uri = encodeURIComponent;

/** The fields a kind uses, as text, without the ones left empty. A password keeps its spaces: they are part of it. */
export function fieldsFor(kind: Kind, given: Fields): Fields {
  const out: Fields = {};
  for (const k of USED[kind]) {
    const v = given[k];
    if (typeof v !== "string") continue;
    const clean = k === "password" ? v : k === "message" || k === "text" ? v.trim() : line(v);
    if (clean) out[k] = clean;
  }
  if (kind === "wifi") {
    out.security = SECURITIES.find((s) => s === given.security) ?? "wpa";
    if (out.security === "none") delete out.password;
    if (given.hidden === true) out.hidden = true;
  }
  // Whole days have no times, and an event with times has its end for its last day. The zone is kept, so that the code stays the same wherever it is opened.
  if (kind === "event") {
    if (given.allDay === true) { out.allDay = true; delete out.starts; delete out.ends; delete out.zone; }
    else { delete out.lastDay; out.zone ??= zoneHere(); }
  }
  return out;
}

/** The zero of each script that people write phone numbers in, from Arabic to Thai, and the wide ones of a Japanese keyboard. */
const ZEROS = [0x660, 0x6f0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xe50, 0xff10];
const plainDigits = (s: string): string => s.replace(/\p{Nd}/gu, (c) => { const at = c.codePointAt(0) ?? 0, zero = ZEROS.find((z) => at >= z && at < z + 10); return zero === undefined ? c : String(at - zero); });
/** A number a phone can dial. The (0) in +44 (0)20 is for calls within the country: behind the country code it reaches nobody. */
function dial(v: string | undefined): string {
  const raw = line(v);
  if (!raw) throw problem("Enter a phone number.");
  const kept = plainDigits(raw).replace(/^((?:\+|00)[\d\s]+)\(0\)/, "$1").replace(/[\s().\-/]/g, "");
  if (!/^\+?[\d*#]{2,20}$/.test(kept)) throw problem("Enter the phone number in digits, like +44 20 7946 0958.");
  return kept;
}
function address(v: string | undefined): string {
  const raw = line(v);
  if (!raw) throw problem("Enter an email address.");
  if (!/^[^\s@,;:<>"]+@[^\s@,;:<>"/?&]+\.[^\s@,;:<>"/?&.]+$/.test(raw)) throw problem("Enter a full email address, like ana@example.com.");
  return raw;
}
const mailbox = (a: string) => a.split("@").map(uri).join("@");

/** "1,25,000" and "99.5" as "125000.00" and "99.50". Rupees and paise, nothing else. */
export function rupees(v: string): string {
  const raw = v.replace(/^₹\s*/, "").trim(), plain = /^\d{1,3}(,\d{2,3})*,\d{3}(\.\d{1,2})?$/.test(raw) ? raw.replace(/,/g, "") : raw;
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(plain) || Number(plain) === 0) throw problem("Enter the amount in rupees, like 250 or 99.50.");
  const [whole = "0", part = ""] = plain.split(".");
  return `${Number(whole)}.${part.padEnd(2, "0")}`;
}

const wifiText = (v: string) => v.replace(/[\\;,":]/g, "\\$&");
const cardText = (v: string) => v.replace(/[\\;,]/g, "\\$&");

function wifi(f: Fields): string {
  if (!f.network) throw problem("Enter the name of the Wi-Fi network.");
  if (bytes(f.network) > 32) throw problem("A Wi-Fi name is at most 32 characters. Check the name.");
  const hidden = f.hidden ? "H:true;" : "";
  if (f.security === "none") return `WIFI:T:nopass;S:${wifiText(f.network)};${hidden};`;
  const password = f.password ?? "";
  if (!password) throw problem("Enter the Wi-Fi password, or choose “No password”.");
  if (/[\r\n]/.test(password)) throw problem("The Wi-Fi password has a line break in it. Enter it on one line.");
  if (f.security === "wpa" && !/^(.{8,63}|[\da-f]{64})$/i.test(password)) throw problem("This kind of Wi-Fi password has 8 to 63 characters. Check the password.");
  return `WIFI:T:${f.security === "wep" ? "WEP" : "WPA"};S:${wifiText(f.network)};P:${wifiText(password)};${hidden};`;
}

function contact(f: Fields): string {
  if (!f.person) throw problem("Enter the person's name.");
  if (!f.phone && !f.email && !f.website && !f.company && !f.address) throw problem("Add a phone number, an email address, a company or a website.");
  // The whole name goes in one part: which word is the family name differs from place to place, so it is not guessed.
  return ["BEGIN:VCARD", "VERSION:3.0", `N:;${cardText(f.person)};;;`, `FN:${cardText(f.person)}`,
    f.company && `ORG:${cardText(f.company)}`, f.job && `TITLE:${cardText(f.job)}`, f.phone && `TEL:${dial(f.phone)}`, f.email && `EMAIL:${address(f.email)}`, f.website && `URL:${asLink(f.website) ?? f.website}`,
    // As written, in the part for the street: which word is the town differs from place to place.
    f.address && `ADR:;;${cardText(f.address)};;;;`,
    "END:VCARD"].filter(Boolean).join("\r\n");
}

function query(parts: Record<string, string | undefined>): string {
  const all = Object.entries(parts).flatMap(([k, v]) => (v ? [`${k}=${uri(v)}`] : []));
  return all.length ? `?${all.join("&")}` : "";
}

function upi(f: Fields): string {
  if (!f.upi) throw problem("Enter the UPI ID that gets the money.");
  if (!/^[a-z0-9._-]{2,256}@[a-z][a-z0-9.-]{1,64}$/i.test(f.upi)) throw problem("Enter a full UPI ID, like asha@okbank.");
  if (!f.payee) throw problem("Enter the name of who gets the money.");
  const amount = f.amount ? rupees(f.amount) : undefined;
  return `upi://pay?pa=${f.upi}&pn=${uri(f.payee)}${amount ? `&am=${amount}` : ""}&cu=INR${f.note ? `&tn=${uri(f.note)}` : ""}`;
}

/** The text a code of this kind holds. Throws a plain sentence when something is missing, wrong or too long. */
export function contentOf(kind: Kind, given: Fields): string {
  const f = fieldsFor(kind, given), text = build(kind, f), over = bytes(text) - MAX_BYTES;
  if (over > 0) throw problem(`That is too long for one QR code. Shorten it by about ${tooMany(text)} characters${kind === "text" ? ", or put it online and use its link" : ""}.`, "invalid_input");
  return text;
}
/** How many characters stand past what fits. */
function tooMany(text: string): number {
  let size = 0, over = 0;
  for (const c of text) { size += bytes(c); if (size > MAX_BYTES) over++; }
  return over;
}
function build(kind: Kind, f: Fields): string {
  switch (kind) {
    case "wifi": return wifi(f);
    case "contact": return contact(f);
    case "phone": return `tel:${dial(f.phone).replace(/#/g, "%23")}`;
    case "email": return `mailto:${mailbox(address(f.email))}${query({ subject: f.subject, body: f.message?.replace(/\r?\n/g, "\r\n") })}`;
    case "sms": return `SMSTO:${dial(f.phone)}:${f.message ?? ""}`;
    case "event": return eventText(f, cardText, (text) => bytes(text) <= MAX_BYTES);
    case "upi": return upi(f);
    default:
      if (!f.text) throw problem("Enter a link or some text.");
      return f.text;
  }
}

/** What the view was opened with to make a code of: some text, or a link or text that another app sent. */
export function givenText(params: unknown): string {
  const p = params as { text?: unknown; intent?: unknown; data?: { url?: unknown; text?: unknown } | null } | null | undefined;
  const t = p?.intent === "share.url" ? p.data?.url : p?.intent === "share.text" ? p.data?.text : p?.text;
  return typeof t === "string" ? t.trim() : "";
}

/** Whether the fields still have nothing in them, so nothing is wrong yet either. */
export const isBlank = (kind: Kind, f: Fields): boolean => USED[kind].every((k) => k === "zone" || !f[k]?.trim());

/** "example.com/menu" with https:// in front, or null when it is no bare web address. Phones open a link only when it starts so. */
export function asLink(text: string): string | null {
  const t = text.trim();
  return /^(?:[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}-]*[\p{L}\p{M}\p{N}])?\.)+[a-z]{2,24}(?:[/?#]\S*)?$/iu.test(t) ? `https://${t}` : null;
}

/** A text that is an email address, a phone number or a UPI ID alone, as the kind of code that does something with it. Order numbers,
 *  dates and the number of a computer in a network are left alone: a phone number begins with + here, or has 10 to 12 digits. */
export function asKind(text: string): { kind: "email" | "phone" | "upi"; fields: Fields; words: string } | null {
  const t = text.trim();
  if (/^[^\s@,;:<>"]+@[^\s@,;:<>"/?&]+\.[^\s@,;:<>"/?&.]+$/.test(t)) return { kind: "email", fields: { email: t }, words: "Make it an email code" };
  if (/^[a-z0-9._-]{2,256}@[a-z][a-z0-9-]{1,64}$/i.test(t)) return { kind: "upi", fields: { upi: t }, words: "Make it a payment code" };
  const digits = t.replace(/\D/g, "").length;
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(t) || /^(?:\d{4}[-.]\d\d?[-.]\d\d?|\d\d?[-.]\d\d?[-.]\d{4})\s/.test(t)) return null;
  return /^\+?[\d\s().-]+$/.test(t) && !t.includes("\n") && digits <= (t.startsWith("+") ? 15 : 12) && digits >= (t.startsWith("+") ? 7 : 10) ? { kind: "phone", fields: { phone: t }, words: "Make it a phone code" } : null;
}

const isLink = (f: Fields): boolean => /^https?:\/\//i.test(f.text ?? "");
/** What a phone does with the code, for whoever holds the screen up. */
export function scanLine(kind: Kind, f: Fields): string {
  if (kind === "upi") return "Scan it with a payment app to pay.";
  const does = { wifi: "to join the Wi-Fi", contact: "to save the contact", phone: "to call the number", email: "to write the email", sms: "to write the message", event: "to put the event in the calendar", text: isLink(f) ? "to open the link" : "to read the text" }[kind];
  return `Point a phone's camera at it ${does}.`;
}
/** The part of a code that someone without a camera at hand asks for. */
export function partToCopy(kind: Kind, f: Fields): { label: string; text: string } | null {
  const [label, text] = { wifi: ["Copy the password", f.password], contact: ["Copy the phone number", f.phone], phone: ["Copy the number", f.phone], email: ["Copy the address", f.email], sms: ["Copy the message", f.message], event: ["Copy the place", f.place], upi: ["Copy the UPI ID", f.upi], text: [isLink(f) ? "Copy the link" : "Copy the text", f.text] }[kind];
  return label && text ? { label, text } : null;
}

/** One muted line about a code. A Wi-Fi password is never in it. */
export function detailOf(kind: Kind, f: Fields): string {
  const cut = (s: string | undefined, n = 80) => { const all = [...line(s)]; return all.length > n ? `${all.slice(0, n - 1).join("")}…` : all.join(""); };
  switch (kind) {
    case "wifi": return `Wi-Fi · ${cut(f.network)}`;
    case "contact": return `Contact · ${cut(f.phone ?? f.email ?? f.company ?? f.website)}`;
    case "phone": return `Phone · ${cut(f.phone)}`;
    case "email": return `Email · ${cut(f.email)}`;
    case "sms": return `Text message · ${cut(f.phone)}`;
    case "event": return `Event · ${f.day ? sayDay(f.day) : ""}${f.place ? ` · ${cut(f.place)}` : ""}`;
    case "upi": return `UPI payment · ${cut(f.upi)}${f.amount ? ` · ₹${rupees(f.amount).replace(/\.00$/, "")}` : ""}`;
    default: return /^https?:\/\//i.test(f.text ?? "") ? `Link · ${cut(f.text?.replace(/^https?:\/\//i, ""))}` : `Text · ${cut(f.text)}`;
  }
}
/** A name to begin with, when the code is saved. */
export function nameFor(kind: Kind, f: Fields): string {
  const text = line(f.text), host = /^https?:\/\/([^/?#\s]+)/i.exec(text)?.[1];
  const best = { wifi: `Wi-Fi ${line(f.network)}`, contact: f.person, phone: f.phone, email: f.email, sms: `Text ${line(f.phone)}`, event: f.title, upi: `Pay ${line(f.payee)}`, text: host ?? text }[kind];
  return [...line(best)].slice(0, 40).join("").trim();
}

// ---------------------------------------------------------------- saved codes

export interface Code { v: 1; id: string; name: string; kind: Kind; fields: Fields; made: number; /** How it looks; a plain black and white one has none. */ design?: Design }
export interface CodeRow { id: string; name: string; kind: Kind; detail: string }

export function newCode(id: string, name: unknown, kind: Kind, given: Fields, made: number, look?: unknown): Code {
  const design = designOf(look);
  styledQr(contentOf(kind, given), design);
  const fields = fieldsFor(kind, given), chosen = typeof name === "string" ? line(name) : "";
  if ([...chosen].length > NAME_MAX) throw problem(`Use a name of at most ${NAME_MAX} characters.`);
  return { v: 1, id, name: chosen || nameFor(kind, fields), kind, fields, made, ...(design ? { design } : {}) };
}

/** A stored value as a code, or null when it is none, or one that can not be drawn any more. */
export function readCode(value: unknown): Code | null {
  const v = value as Partial<Code> | null;
  if (!v || typeof v !== "object" || typeof v.id !== "string" || !v.id || typeof v.name !== "string") return null;
  const kind = kindOf(v.kind);
  if (!kind || !v.fields || typeof v.fields !== "object") return null;
  let text: string;
  try { text = contentOf(kind, v.fields); } catch { return null; }
  return { v: 1, id: v.id, name: v.name, kind, fields: fieldsFor(kind, v.fields), made: Number(v.made) || 0, ...lookOf(v.design, text) };
}
const KNOWN = new Set<string>([...Object.values(USED).flat(), "security", "allDay"]);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** A changed code as it goes into storage: what the change left alone stays as it is stored, also what cannot be read here, like a look of a newer version. */
export function codeOver(stored: unknown, was: Code, now: Code): Code {
  const raw = stored as Record<string, unknown> & { fields: object }, fields = { ...now.fields } as Record<string, unknown>, before = was.fields as Record<string, unknown>;
  if (was.kind === now.kind) for (const [k, v] of Object.entries(raw.fields)) if (same(before[k], fields[k]) && (k in fields || !KNOWN.has(k))) fields[k] = v;
  const { design, ...rest } = now, look = raw.design !== undefined && same(was.design, design) ? raw.design as Design : design;
  const { design: _look, ...left } = raw;
  return { ...left, ...rest, fields, ...(look ? { design: look } : {}) };
}
/** A look that cannot be drawn any more is let go of; what the code says is worth more. Without one there is nothing to try: what is not too long can be drawn. */
function lookOf(stored: unknown, text: string): { design?: Design } {
  try { const design = designOf(stored); if (!design) return {}; styledQr(text, design); return { design }; } catch { return {}; }
}
export const kindOf = (v: unknown): Kind | null => KINDS.find((k) => k === v) ?? null;
export const rowOf = (c: Code): CodeRow => ({ id: c.id, name: c.name, kind: c.kind, detail: detailOf(c.kind, c.fields) });
export const newestFirst = (a: Code, b: Code): number => b.made - a.made || a.name.localeCompare(b.name);

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
export function search(rows: readonly CodeRow[], query: string): CodeRow[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return rows.filter((r) => { const hay = fold(`${r.name} ${KIND_WORDS[r.kind]} ${r.detail}`); return words.every((w) => hay.includes(w)); });
}
export function findByName(all: readonly Code[], name: unknown): Code {
  const want = typeof name === "string" ? fold(name) : "";
  if (!want) throw problem("Say which code: give its name or its id.");
  const same = all.filter((c) => fold(c.name) === want), hits = same.length ? same : all.filter((c) => fold(c.name).includes(want));
  const [first] = hits;
  if (!first) throw problem(`No saved QR code is called “${line(String(name)).slice(0, NAME_MAX)}”.`, "not_found");
  if (hits.length > 1) throw problem(`Several fit: ${hits.slice(0, 5).map((c) => `“${c.name}” (${c.id})`).join(", ")}. Give the id.`, "conflict");
  return first;
}
export const countText = (n: number): string => `${n} saved ${n === 1 ? "code" : "codes"}`;

/** A file name every computer takes. */
export function fileName(name: string, ending: "png" | "svg"): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what a file name may not hold
  const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "");
  return `${clean ? `QR code ${clean}` : "QR code"}.${ending}`;
}
