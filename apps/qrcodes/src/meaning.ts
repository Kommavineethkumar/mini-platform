// What the text in a code means, in plain words, before anything is opened: what it is, the parts a person should see, what to be
// careful about, and the same code as something this app can make. Pure. Nothing here opens, calls, pays or joins.
import { asLink, contentOf, type Fields, type Kind, MAX_BYTES, rupees, type Security } from "./core";
import { daysOf, momentOf, zoneHere } from "./event";

export interface Fact { label: string; value: string; /** Shown only when the person asks: a password. */ secret?: true }
export interface Meaning { kind: Kind; /** For the picture beside it when it is none of the kinds this app makes. */ other?: "event" | "place" | "key" | "money"; title: string; facts: Fact[]; warnings: string[]; fields: Fields; /** A web address, when it is one. */ link?: string; /** The form cannot say all that is in the code: made again, it keeps its text as it is. */ whole?: true }

const cut = (s: string, most: number): string => { const all = [...s]; return all.length > most ? `${all.slice(0, most - 1).join("")}…` : s; };
const facts = (...all: [string, string | undefined, true?][]): Fact[] => all.flatMap(([label, value, secret]) => (value?.trim() ? [{ label, value, ...(secret ? { secret } : {}) }] : []));
const decoded = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };
/** The parts after a "?": a plus is a plus in these, not a space, and what is given twice counts once, the first time. */
function asked(q: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of q.split("&")) { const at = part.indexOf("="), key = decoded(at < 0 ? part : part.slice(0, at)).toLowerCase(); if (key && !out.has(key)) out.set(key, at < 0 ? "" : decoded(part.slice(at + 1))); }
  return out;
}
/** "T:WPA;S:Home\;1;;" in its parts: a mark behind a backslash belongs to the words. `quoted`: some makers put a Wi-Fi name in quotation marks,
 *  which are none of it; those of a name itself stand behind a backslash. */
function marked(body: string, quoted = false): Map<string, string> {
  const out = new Map<string, string>();
  for (const [, key = "", value = ""] of body.matchAll(/([A-Za-z]+):((?:\\[\s\S]|[^;\\])*)(?:;|$)/g)) if (!out.has(key.toUpperCase())) out.set(key.toUpperCase(), (quoted ? value.replace(/^"((?:\\[\s\S]|[^"\\])*)"$/, "$1") : value).replace(/\\([\s\S])/g, "$1"));
  return out;
}

/** Whether a code says more than the parts named here, which are the ones the form has. */
const beyond = (parts: Map<string, string>, known: string): boolean => [...parts].some(([k, v]) => v.trim() && !known.split(" ").includes(k));

/** The words of a card or an event: a backslash with an n is a new line, and with anything else only that. Read in one go, for “\\n” is a backslash and an n. */
const unmarked = (s: string): string => s.replace(/\\([\s\S])/g, (_, c: string) => (c === "n" || c === "N" ? " " : c)).trim();
/** The parts between semicolons that stand by themselves. */
const partsOf = (s: string): string[] => [...s.matchAll(/((?:\\[\s\S]|[^;])*)(?:;|$)/g)].map((m) => unmarked(m[1] ?? ""));

const SHORT = new Set("bit.ly tinyurl.com t.co goo.gl is.gd ow.ly buff.ly cutt.ly rb.gy t.ly shorturl.at rebrand.ly tiny.cc bl.ink lnkd.in s.id v.gd qrco.de qr.net me-qr.com".split(" "));
function linkWarnings(u: URL): string[] {
  const out: string[] = [], host = u.hostname;
  if (u.username || u.password) out.push(`The words before the @ are not the site. This opens ${host}.`);
  if (/(^|\.)xn--/.test(host)) out.push("The site's name has letters that can look like others. Check it before you open it.");
  if (/^[\d.]+$/.test(host) || host.startsWith("[")) out.push("The site is a number, not a name. Few real sites are.");
  if (SHORT.has(host.replace(/^www\./, ""))) out.push("This is a short link. Where it leads shows only once it is open.");
  if (/\.(?:apk|exe|msi|dmg|pkg|scr|bat|mobileconfig)$/i.test(u.pathname)) out.push("This leads to a file that installs something.");
  if (u.protocol === "http:") out.push("This site is not encrypted. Others on the network can read what you send it.");
  return out;
}
const SETTINGS_CODE = "This number holds a code that changes the phone's settings. Do not call it unless you know what it does.";

function link(text: string, u: URL): Meaning {
  return { kind: "text", title: `A link to ${u.hostname.replace(/^www\./, "")}`, facts: facts(["Site", u.host], ["Address", text]), warnings: linkWarnings(u), fields: { text }, link: u.href };
}
function wifi(text: string): Meaning | null {
  const p = marked(text.slice(5), true), network = p.get("S");
  if (!network) return null;
  const type = (p.get("T") ?? "").toUpperCase(), password = p.get("P") ?? "", security: Security = !password || type === "NOPASS" ? "none" : type === "WEP" ? "wep" : "wpa";
  const hidden = /^true$/i.test(p.get("H") ?? ""), whole = beyond(p, "T S P H") || !/^(?:|NOPASS|WEP|WPA|WPA2|WPA\/WPA2)$/.test(type);
  return { ...(whole ? { whole } : {}), kind: "wifi", title: `Wi-Fi: ${cut(network, 40)}`, facts: facts(["Network", network], ["Security", { wpa: "Password (WPA)", wep: "Password (WEP, old and easy to break)", none: "No password" }[security]], ["Shows its name", hidden ? "No, it is a hidden network" : ""], ["Password", security === "none" ? "" : password, true]),
    warnings: security === "none" ? ["This network has no password, so others near it may read what is sent."] : [], fields: { network, security, ...(security === "none" ? {} : { password }), ...(hidden ? { hidden } : {}) } };
}
function person(name: string, f: Fields, more: Fact[], whole: boolean): Meaning {
  return { ...(whole ? { whole } : {}), kind: "contact", title: `Contact: ${cut(name || f.company || "no name", 40)}`, facts: [...facts(["Name", name], ["Company", f.company], ["Job", f.job], ["Phone", f.phone], ["Email", f.email], ["Website", f.website], ["Address", f.address]), ...more], warnings: [], fields: { person: name || f.company, ...f } };
}
/** Old phones write letters beyond English as "=C3=A9", over several lines that end in "=", in letters they name. */
const unquoted = (card: string): string => card.replace(/^([^:\r\n]*;(?:ENCODING=)?QUOTED-PRINTABLE[^:\r\n]*:)((?:.*=\r?\n)*.*)$/gim, (all, head: string, body: string) => {
  const bytes: number[] = [];
  for (const [, code, plain = ""] of body.replace(/=\r?\n/g, "").matchAll(/=([\dA-F]{2})|([\s\S])/giu)) if (code) bytes.push(Number.parseInt(code, 16)); else bytes.push(...new TextEncoder().encode(plain));
  try { return head + new TextDecoder(/CHARSET=([\w-]+)/i.exec(head)?.[1] ?? "utf-8").decode(new Uint8Array(bytes)).replace(/\r?\n/g, "\\n"); } catch { return all; }
});
const CARD_PARTS = new Set("BEGIN END VERSION N FN ORG TITLE TEL EMAIL URL ADR PRODID REV UID".split(" "));
function vcard(text: string): Meaning | null {
  const rows = unquoted(text).replace(/\r?\n[ \t]/g, "").split(/\r?\n/), all = new Map<string, string[]>();
  for (const l of rows) {
    const m = /^(?:[\w-]+\.)?([\w-]+)([^:]*):(.*)$/s.exec(l);
    if (!m) continue;
    const [, key = "", , raw = ""] = m;
    all.set(key.toUpperCase(), [...(all.get(key.toUpperCase()) ?? []), raw]);
  }
  const one = (k: string) => unmarked((all.get(k)?.[0] ?? "").replace(/^(?:tel|mailto):/i, ""));
  // The family name comes first in N; a person reads it the other way round.
  const parts = partsOf(all.get("N")?.[0] ?? ""), name = one("FN") || [parts[3], parts[1], parts[2], parts[0], parts[4]].filter(Boolean).join(" ");
  const company = partsOf(all.get("ORG")?.[0] ?? "").filter(Boolean).join(", "), address = partsOf(all.get("ADR")?.[0] ?? "").filter(Boolean).join(", "), f: Fields = {};
  for (const [k, v] of [["company", company], ["job", one("TITLE")], ["address", address], ["phone", one("TEL")], ["email", one("EMAIL")], ["website", one("URL")]] as const) if (v) f[k] = v;
  if (!name && !Object.keys(f).length) return null;
  const others = (k: string) => (all.get(k) ?? []).slice(1).map((v) => unmarked(v.replace(/^(?:tel|mailto):/i, ""))).join(", ");
  const whole = [...all].some(([k, v]) => { const said = v.filter((x) => x.replace(/;/g, "").trim()); return said.length > 1 || (said.length > 0 && !CARD_PARTS.has(k)); });
  return person(name, f, facts(["Other phones", others("TEL")], ["Other emails", others("EMAIL")], ["Note", one("NOTE")]), whole);
}
function mecard(text: string): Meaning | null {
  const p = marked(text.slice(7)), [family = "", given = ""] = (p.get("N") ?? "").split(","), name = [given.trim(), family.trim()].filter(Boolean).join(" "), f: Fields = {};
  for (const [k, from] of [["company", "ORG"], ["phone", "TEL"], ["email", "EMAIL"], ["website", "URL"], ["address", "ADR"]] as const) { const v = p.get(from); if (v) f[k] = v; }
  const whole = beyond(p, "N ORG TEL EMAIL URL ADR") || (text.match(/(?:^MECARD:|;)(?:TEL|EMAIL|URL|ADR):/gi)?.length ?? 0) > ["TEL", "EMAIL", "URL", "ADR"].filter((k) => p.has(k)).length;
  return name || Object.keys(f).length ? person(name, f, facts(["Note", p.get("NOTE")]), whole) : null;
}
const lines = (s: string): string => s.replace(/\r\n?/g, "\n");
function mail(to: string, subject = "", words = "", copies = ""): Meaning {
  const message = lines(words);
  return { ...(copies ? { whole: true } : {}), kind: "email", title: `An email to ${cut(to || "someone you choose", 50)}`, facts: facts(["To", to], ["Copies to", copies], ["Subject", subject], ["Message", message]), warnings: [], fields: { email: to, ...(subject ? { subject } : {}), ...(message ? { message } : {}) } };
}
const codes = (n: string): string[] => (/[*#]/.test(n) ? [SETTINGS_CODE] : []);
function sms(phone: string, words: string): Meaning {
  const message = lines(words);
  return { kind: "sms", title: `A text message to ${cut(phone || "someone you choose", 40)}`, facts: facts(["To", phone], ["Message", message]), warnings: [...codes(phone), "Sending it may cost money, and shows your number."], fields: { phone, ...(message ? { message } : {}) } };
}
function upi(text: string): Meaning | null {
  const p = asked(text.replace(/^[^?]*\??/, "")), id = p.get("pa"), payee = p.get("pn") ?? "";
  if (!id) return null;
  let amount = "";
  try { amount = p.get("am") ? rupees(p.get("am") ?? "").replace(/\.00$/, "") : ""; } catch { amount = ""; }
  const note = p.get("tn") ?? "", whole = [...p].some(([k, v]) => v && !["pa", "pn", "am", "cu", "tn"].includes(k)) || !/^(?:INR)?$/i.test(p.get("cu") ?? "") || (!!p.get("am") && !amount);
  return { ...(whole ? { whole } : {}), kind: "upi", title: `A payment to ${cut(payee || id, 40)}`, facts: facts(["Goes to", id], ["Name given", payee], ["Amount", amount ? `₹${amount}` : "The payer types it"], ["Note", note]),
    warnings: ["Scanning this pays money out. Nobody has to scan a code or type a PIN to be paid.", "Anyone can write any name in a code. The payment app shows whose account it is."], fields: { upi: id, payee, ...(amount ? { amount } : {}), ...(note ? { note } : {}) } };
}
/** "20270501T100000" as a day and a time, with the zone it is told in. An event of whole days names the day after its last one as its end. */
function when(v: string | undefined, zone: string | undefined, ends: string | undefined = undefined): string | undefined {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d))?/.exec(v ?? "");
  if (!m) return v;
  if (m[4]) return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}${v?.endsWith("Z") ? " UTC" : zone ? ` (${zone})` : ""}`;
  const late = ends && v && v > ends ? 1 : 0, day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - late));
  return `${String(day.getUTCFullYear()).padStart(4, "0")}-${String(day.getUTCMonth() + 1).padStart(2, "0")}-${String(day.getUTCDate()).padStart(2, "0")}`;
}
/** An event as the form has it, when the form can say all that is in it: one that repeats, reminds or has a note stays the text it is. */
function again(body: string, words: Fields, starts: { value?: string; zone?: string }, ends: { value?: string; zone?: string }): Fields | null {
  const rest = body.split(/\r?\n/).filter((l) => l.trim() && !/^(?:BEGIN:VEVENT|SUMMARY|DTSTART|DTEND|LOCATION|UID|DTSTAMP|CREATED|LAST-MODIFIED|SEQUENCE)\b/i.test(l)), days = rest.length ? null : daysOf(starts, ends);
  if (!days) return null;
  const fields = { ...words, ...days };
  try { contentOf("event", fields); return fields; } catch { return null; }
}
function event(text: string): Meaning {
  // Only the event itself: a calendar around it holds days of its own, such as those the clocks change on, and so does a reminder in it.
  const own = text.replace(/\r?\n[ \t]/g, ""), body = (/^BEGIN:VEVENT[\s\S]*?(?=^END:VEVENT|(?![\s\S]))/im.exec(own)?.[0] ?? own).replace(/^BEGIN:VALARM[\s\S]*?^END:VALARM/gim, "");
  const row = (k: string) => new RegExp(`^${k}([^:\\r\\n]*):(.*)$`, "im").exec(body), get = (k: string) => { const said = row(k)?.[2]; return said && unmarked(said); }, zone = (k: string) => /;TZID="?([^;:"]+)/i.exec(row(k)?.[1] ?? "")?.[1];
  const what = get("SUMMARY") ?? "", starts = get("DTSTART"), ends = get("DTEND"), place = get("LOCATION");
  // Told in UTC, as most codes are, it is nobody's own time: what the clock here says then stands beside it.
  const here = zoneHere(), from = starts?.endsWith("Z") ? momentOf(starts, undefined, here) : null, to = ends?.endsWith("Z") ? momentOf(ends, undefined, here) : null;
  const clock = from?.time && `${from.day} ${from.time}` !== when(starts, undefined)?.replace(" UTC", "") ? `${from.day} ${from.time}${to?.time ? ` to ${to.day === from.day ? "" : `${to.day} `}${to.time}` : ""}` : undefined;
  // The body is one event without what reminds of it, so what else is there is counted in the whole text.
  const more = (own.match(/^BEGIN:(?:VEVENT|VTODO|VALARM)\b/gim)?.length ?? 0) > 1;
  const form = more ? null : again(body, { title: what, ...(place ? { place } : {}) }, { value: starts, zone: zone("DTSTART") }, { value: ends, zone: zone("DTEND") });
  return { ...(form ? { kind: "event" as const, fields: form } : { kind: "text" as const, other: "event" as const, fields: { text } }), title: `An event: ${cut(what || "no name", 40)}`, facts: facts(["Event", what], ["Starts", when(starts, zone("DTSTART"))], ["Ends", when(ends, zone("DTEND"), starts)], ["On your clock", clock], ["Place", place], ["Note", get("DESCRIPTION")]), warnings: [] };
}

/** What a code says, for whoever wants to know before a phone does it. */
export function meaningOf(raw: string): Meaning {
  const text = raw.trim(), plain = (more: Partial<Meaning> = {}): Meaning => ({ kind: "text", title: "Some text", facts: facts(["Text", text]), warnings: [], fields: { text }, ...more });
  const known = ((): Meaning | null => {
    if (/^WIFI:/i.test(text)) return wifi(text);
    if (/^BEGIN:VCARD/i.test(text)) return vcard(text);
    if (/^MECARD:/i.test(text)) return mecard(text);
    if (/^BEGIN:V(?:EVENT|CALENDAR)/i.test(text)) return event(text);
    if (/^upi:/i.test(text)) return upi(text);
    if (/^MATMSG:/i.test(text)) { const p = marked(text.slice(7)); return mail(p.get("TO") ?? "", p.get("SUB"), p.get("BODY")); }
    if (/^mailto:/i.test(text)) { const [to = "", q = ""] = text.slice(7).split(/\?(.*)/s), p = asked(q); return mail(decoded(to) || (p.get("to") ?? ""), p.get("subject"), p.get("body"), [p.get("cc"), p.get("bcc")].filter(Boolean).join(", ")); }
    const text2 = /^(?:sms|smsto|mms|mmsto):([^?:]*)(?::([\s\S]*)|\?(.*))?$/i.exec(text);
    if (text2) return sms(decoded(text2[1] ?? ""), text2[2] ?? asked(text2[3] ?? "").get("body") ?? "");
    if (/^tel:/i.test(text)) { const phone = decoded(text.slice(4)); return { kind: "phone", title: `A phone number: ${cut(phone, 30)}`, facts: facts(["Number", phone]), warnings: codes(phone), fields: { phone } }; }
    const place = /^geo:(-?[\d.]+),(-?[\d.]+)/i.exec(text);
    if (place) return plain({ other: "place", title: "A place on the map", facts: facts(["North", place[1]], ["East", place[2]], ["Name", asked(text.split("?")[1] ?? "").get("q")]) });
    if (/^otpauth/i.test(text)) return plain({ other: "key", title: "A key for sign-in codes", facts: facts(["For", decoded(text.replace(/^otpauth[^:]*:\/\/[^/]*\/?/i, "").split("?")[0] ?? "")], ["Key", text, true]), warnings: ["Whoever has this can make your sign-in codes. Show it to nobody."] });
    if (/^(?:bitcoin|ethereum|litecoin|solana|lightning):/i.test(text)) return plain({ other: "money", title: "A payment in digital money", facts: facts(["Goes to", text]), warnings: ["Such a payment cannot be taken back. Check who gets it."] });
    return null;
  })();
  if (known) {
    // Several numbers in one message, a name that is missing: what the form would refuse is made again as the text it is.
    try { contentOf(known.kind, known.fields); } catch { if (new TextEncoder().encode(text).length <= MAX_BYTES) known.whole = true; }
    return known;
  }
  const address = /^https?:\/\//i.test(text) && !/\s/.test(text) ? text : /^[^\s@]+\.[a-z]{2,}(?:[/?#]\S*)?$/i.test(text) ? asLink(text) : null;
  if (address) { try { return link(text, new URL(address)); } catch { /* Not an address after all. */ } }
  return plain();
}
