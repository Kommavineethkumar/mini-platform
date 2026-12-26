// Whom a step goes to, and whether that is somebody a rule names (person-rule-check.ts). Pure.
//
// An address can be written in many ways ("mailto:…", in quotes, with "+news", in a header), so everything is put in one form
// before it is compared, and an address that stands where nobody expects a recipient still counts as a doubt, never as nothing.
import { foldLatin } from "./languages/shared";
import type { Command } from "./ready-hooks";

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export const fold = (s: string) => foldLatin(s.normalize("NFKC")).toLowerCase();
const wordsOf = (s: string) => fold(s).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

// ---------------------------------------------------------------- addresses and numbers

/** One form for the many ways to write the same: full-width signs, marks nobody sees, a scheme in front. */
const plain = (s: string) => s.normalize("NFKC").replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "");
const SCHEME = /^(?:mailto|smtp|sip|tel|sms|whatsapp|callto|facetime|imessage|xmpp):(?:\/\/)?/i;
const LOCAL = "[\\p{L}\\p{M}\\p{N}._%+~'-]";
/** Starts only where an address can start, and every part has a bound, so that a long text without one costs one look. */
const MAIL = new RegExp(`(?<!${LOCAL})${LOCAL}{1,64}@(?:[\\p{L}\\p{M}\\p{N}-]{1,63}\\.){1,8}\\p{L}[\\p{L}\\p{N}-]{1,62}(?![\\p{L}\\p{N}@-])`, "gu");
const PHONE = /^\+?[\d\s().-]{7,}$/;
const digits = (s: string) => s.replace(/\D/g, "");
export const isPhone = (s: string) => PHONE.test(s) && digits(s).length >= 7;
const mailsIn = (s: string): string[] => (s.includes("@") ? [...s.matchAll(MAIL)].map((m) => m[0].replace(/^'+/, "")).filter((m) => !m.startsWith("@")) : []);
export const isMail = (s: string) => s.length <= 254 && mailsIn(s)[0] === s;
/** An address or a number that can stand beside a name. */
export const isAddress = (s: string): boolean => isMail(s) || isPhone(s);
/** "Slee+news@X.com" reaches slee@x.com. */
const mailbox = (s: string) => {
  const [name, at = ""] = fold(s).replace(/\+[^@]*(?=@)/, "").split("@");
  // Gmail does not look at dots.
  return /^(?:gmail|googlemail)\.com$/.test(at) ? `${name.replace(/\./g, "")}@gmail.com` : `${name}@${at}`;
};

/** Whether an address or a number is one that the rule has. "@acme.com" is everybody there. */
const isAt = (said: string, at: string): boolean => {
  if (at.startsWith("@")) return fold(said).endsWith(fold(at)) || fold(said).endsWith(`.${fold(at).slice(1)}`);
  return at.includes("@") ? mailbox(said) === mailbox(at) : isPhone(at) && isPhone(said) && digits(said).slice(-9) === digits(at).slice(-9);
};

// ---------------------------------------------------------------- whom a rule names

/** "Sam", an address or a number by itself, or "Sam <slee@acme.com>", which says that this one is Sam's. */
export interface Named { name?: string; at: string[] }
export function namedIn(people: readonly string[]): Named[] {
  const out: Named[] = [];
  for (const p of people) {
    const m = /^(.*?)\s*<([^<>]+)>$/.exec(p.trim()), name = m ? m[1].trim() : p.includes("@") || isPhone(p) ? "" : p.trim(), at = m ? m[2].trim() : name ? "" : p.trim();
    const had = name ? out.find((x) => x.name && fold(x.name) === fold(name)) : undefined;
    if (had) { if (at) had.at.push(at); } else out.push({ ...(name ? { name } : {}), at: at ? [at] : [] });
  }
  return out;
}
/** The names in a rule with no address and no number of theirs beside them. */
export const withoutAddress = (people: readonly string[]): string[] => namedIn(people).flatMap((n) => (n.name && !n.at.length ? [n.name] : []));

/** Whether words name this person: every word of their name. */
export function hasName(said: string, person: string): boolean {
  const has = wordsOf(said), want = wordsOf(person);
  // Names in a script without spaces stand inside longer words ("王伟先生").
  return want.length > 0 && want.every((w) => has.includes(w) || (w.length > 1 && /^\p{Script=Han}+$/u.test(w) && has.some((h) => h.includes(w))));
}
const SCRIPTS = ["Latin", "Han", "Hiragana", "Katakana", "Hangul", "Devanagari", "Tamil", "Cyrillic", "Arabic", "Greek", "Hebrew", "Thai", "Bengali", "Telugu", "Kannada", "Malayalam", "Gujarati", "Gurmukhi"].map((s) => new RegExp(`\\p{Script=${s}}`, "u"));
/** Whether a name on an address may be this person said another way: "S. Lee", "Samuel" for Sam Lee. "Bob Lee" is not. */
export function mayBeSame(shown: string, person: string): boolean {
  // Mueller is Müller.
  const flat = (s: string) => wordsOf(s).map((w) => w.replace(/([aou])e/g, "$1"));
  const a = flat(shown), b = flat(person), [few, many] = a.length <= b.length ? [a, b] : [b, a];
  if (!few.length) return true;
  // The same name in another script cannot be told apart: Wang Wei is 王伟.
  if (!SCRIPTS.some((s) => s.test(shown) && s.test(person))) return true;
  // "slee" and "saml" are how Sam Lee signs in.
  if (few.length === 1 && many.length > 1) { const h = few[0], [f, l] = [many[0], many[many.length - 1]]; if (h.length > 2 && [f + l, l + f, f[0] + l, l + f[0], f + l[0]].includes(h)) return true; }
  const fits = (x: string, y: string) => x === y || (x.length === 1 || y.length === 1 ? x[0] === y[0] : Math.min(x.length, y.length) > 2 && (x.startsWith(y) || y.startsWith(x)));
  return few.every((x) => many.some((y) => fits(x, y)));
}

// ---------------------------------------------------------------- whom a step goes to

/** Somebody a step goes to: a name, an address or a number, or a name with one. */
export interface Recipient {
  name?: string; at?: string;
  /** An id: it stands for somebody nobody can read. */
  id?: true;
  /** A "name" that stands where it may be the name of anything. */
  bare?: true;
  /** Two readings: "Lee, Sam <…>" is one person, "Bob, Sam <…>" is two. */
  loose?: true;
}
export interface Recipients {
  told: Recipient[];
  /** Addresses in fields that do not say what they are for. */
  stray: Recipient[];
  /** Short texts in such fields, any of which may be a name. */
  names: string[];
  /** The account it is made with, or so it seems. */
  account: Recipient[];
  /** Something names a recipient in a way that is not read here: a whole message in one field, a list too long to finish. */
  hidden: boolean;
}

/** A field's name in one form: "ccAddresses", "cc-addresses" and "h:cc" are cc_addresses, cc_addresses and cc. */
const keyOf = (k: string) => k.replace(/^h:/i, "").replace(/([a-z\d])([A-Z])/g, "$1_$2").replace(/[^\p{L}\p{N}]+/gu, "_").toLowerCase().replace(/^_|_$/g, "");
const KEY = /^(?:(?:to|ccs?|bccs?)(?:_(?!date|time|day)\w+)?|(?:\w+_)?(?:to|with)|recipients?|attendees?|guests?|invitees?|people|persons?|participants?|members?|contacts?|who|e?mails?|address(?:es)?|names?|mentions?|assignees?|reviewers?|collaborators?|notify|group|team|target|dm|phone(?:_?numbers?)?|users?|channel|chat|conversation|handle|display_?name|\w*(?:recipient|attendee|guest|invitee|participant)\w*|\w*(?:e?mails?|phone))$/;
/** Who sends, and what the message holds: nobody it goes to. */
const NOT_WHOM = /^(?:from|from_\w+|\w*sender\w*|(?:in_)?reply_to\w*|references|\w*message_id|list_\w+|\w*_ts|\w*timestamp|\w*unsubscribe\w*|\w*recipient_type|phone_number_id|signature|attachments?|files?|author\w*|owner\w*|me|self|organi[sz]er|creator|created_by|calendar\w*|user_google_email|medium|via|provider)$/;
/** The account a call is made with, as a rule. It is whom it goes to only when nothing else is. */
const ACCOUNT = /^(?:user_?\w*e?mail|account\w*|user_id|user_?name)$/;
const TEXT = /^(?:\w*(?:body|html|text|content|markdown)\w*|message|subject|title|summary|description|notes?|comment|caption|snippet|quoted\w*|plain)$/;
/** Whole messages in one field, with their "To:" inside. */
const RAW = /^(?:raw|mime|rfc822|eml)$/;
/** The talk a message belongs to. Beside somebody it is addressed to, it says nothing more. */
const TALK = /^(?:\w*(?:conversation|thread|chat|topic|parent))_ids?$|^conversation$/;
const BARE = /^(?:names?|display_?name)$/;
const NAME = /^(?:(\w+)_)?name$/, AT = /^(?:(\w+)_)?(?:e?mail|address|phone|phone_number|number)$/, ADDRESS = /(?:^|_)address(?:es)?$/;
const MEDIUM = /^(?:e-?mail|mail|sms|text|whatsapp|slack|telegram|signal|push|phone|call|chat|dm|teams|individual)$/i;
const ID_LIKE = /^(?:(?:[A-Za-z]{1,8}[_:-])?(?=[^\s@]*\d)[0-9A-Za-z_-]{8,}|[UCDGW][A-Z0-9]{7,})$/;
/** "17:00" in a field called "to" is no name. */
const WHEN = /^\d{1,4}[-:.]\d\d(?:\D|$)/;
const MOST = 2000, LONG_TEXT = 320, MOST_TEXT = 100_000;

/** A name on an address that says nothing: the address again, or a user name ("slee", "SLee"). */
const says = (name: string, at: string): boolean => !!name && !isMail(name) && !isPhone(name) && !(!/\s/.test(name) && fold(name).replace(/[^\p{L}\p{N}]/gu, "") === fold(at).split("@")[0].replace(/[^\p{L}\p{N}]/gu, "") && !/^\p{Lu}\p{Ll}+$/u.test(name));
/** "15550109999@c.us" is a number on WhatsApp. */
const numberOf = (at: string) => { const m = /^(\d{7,15})@(?:c\.us|s\.whatsapp\.net)$/i.exec(at); return m ? `+${m[1]}` : at; };
const one = (name: string, at: string, loose = false): Recipient => ({ at: numberOf(at), ...(says(name, at) ? { name } : {}), ...(loose ? { loose: true as const } : {}) });

/** The people in one text: "Sam Lee <slee@x.com>, bob@x.com". */
function peopleIn(typed: string): Recipient[] {
  // "Lee, Sam" in quotes is one name.
  const text = plain(typed).replace(/"([^"]{0,200})"/g, (_, q: string) => (mailsIn(q).length ? ` ${q} ` : q.replace(/[,;|&\n/]/g, " ")));
  const parts = text.split(/[,;|\n]|\s&\s|(?<![:/])\/(?!\/)|\s(?:and|und|et|y)\s/i).map((x) => x.trim()).filter(Boolean);
  const long = text.length > LONG_TEXT, out: Recipient[] = [];
  // A whole message in a field called "email" is no list of names; the addresses in it may be one.
  const list = !long || parts.filter((x) => x.includes("@")).length * 2 >= parts.length;
  let before = "";
  for (const part of parts) {
    const mails = mailsIn(part), last = before;
    before = "";
    if (mails.length === 1 && list) {
      const name = part.replace(mails[0], " ").replace(/\?\S*$/, "").replace(/\b(?:mailto|smtp|sip):|[<>()[\]"']/gi, " ").replace(/\s+/g, " ").trim();
      const shown = name.length <= 80 ? name : "";
      if (last && shown) { out[out.length - 1] = one(`${last}, ${shown}`, mails[0], true); } else out.push(one(shown, mails[0]));
    } else if (mails.length) out.push(...mails.map((at) => one("", at)));
    else if (list) {
      const bare = part.replace(SCHEME, "").replace(/^[<("'[\s]+|[>)"'\]\s]+$/g, ""), m = /^(.*?)\s*[<(]\s*(\+?[\d\s().-]{7,}?)$/.exec(bare);
      if (!bare || /^me$/i.test(bare)) continue;
      if (isPhone(bare)) out.push({ at: bare });
      else if (m && isPhone(m[2])) out.push(one(m[1], m[2]));
      else { out.push({ name: bare }); if (!/\s/.test(bare)) before = bare; }
    }
  }
  return out;
}

export function recipientsOf(input: unknown): Recipients {
  const told: Recipient[] = [], stray: Recipient[] = [], account: Recipient[] = [], names: string[] = [], talk: Recipient[] = [];
  let hidden = false, seen = 0;
  const cut = () => { if (told.length + stray.length + names.length < MOST && seen < 20_000) return false; hidden = true; return true; };
  /** A text in a field that does not say what it is for: an address in it is a doubt, and so is a name alone. */
  const wonder = (v: string) => {
    if (v.length > MOST_TEXT) hidden ||= v.includes("@");
    const s = plain(v.slice(0, MOST_TEXT)).replace(/(^|\n)[ \t]{0,20}(?:to|cc|bcc)[ \t]{0,20}:/gi, "$1"), number = s.replace(SCHEME, "").trim(), mails = mailsIn(s);
    if (mails.length) stray.push(...(mails.length === 1 ? peopleIn(s).filter((r) => r.at) : mails.map((at) => one("", at))));
    else if (isPhone(number) && !WHEN.test(number) && (number.startsWith("+") || /[\s()-]/.test(number))) stray.push({ at: number });
    else if (s.length <= 80) names.push(s.trim());
  };
  const say = (v: string | number, key: string, inWhom: boolean, into: Recipient[]) => {
    const text = String(v), s = text.slice(0, MOST_TEXT), word = text.trim();
    if (!word || WHEN.test(word) || MEDIUM.test(word)) return;
    if (text.length > MOST_TEXT) hidden = true;
    // An id in a field for ids is no number to call, unless it is written as one.
    const id = (/(?:^|_)ids?$/.test(key) && !/^\+|@/.test(word)) || /^\d{1,6}$/.test(word), got = peopleIn(s);
    // A sentence in a field called "email" is the mail, and "5 Main St" is a place.
    if (got.every((r) => !r.at) && ((/mails?$/.test(key) && word.split(/\s+/).length > 4) || (ADDRESS.test(key) && !id))) return;
    for (const r of got) {
      const isId = id || (!r.at && ID_LIKE.test(r.name ?? ""));
      (isId && TALK.test(key) ? talk : into).push(isId ? { name: r.name ?? r.at, id: true } : { ...r, ...(BARE.test(key) && !inWhom && !r.at ? { bare: true as const } : {}) });
    }
  };
  const walk = (v: unknown, key: string, whom: boolean, inWhom: boolean, depth: number) => {
    seen++;
    if (cut()) return;
    if (depth > 12) { hidden = true; return; }
    if (typeof v === "string" || (typeof v === "number" && whom)) { if (whom) say(v, key, inWhom, told); else if (typeof v === "string") wonder(v); }
    else if (Array.isArray(v)) for (const x of v) walk(x, key, whom, inWhom, depth + 1);
    else if (isRecord(v)) {
      const fields = Object.entries(v).map(([k, x]) => [keyOf(k), x, k] as const);
      // A mail's own headers: { name: "From", value: "me@acme.com" }. And a part of its text: { type: "text/html", value: "…" }.
      if ("value" in v && ((typeof v.name === "string" && NOT_WHOM.test(keyOf(v.name))) || (typeof v.type === "string" && v.type.startsWith("text/")))) return;
      // { name: "Bob", email: "b1@acme.com" } is one person, and so are { to_name, to_email } and { "b1@acme.com": "Bob" }.
      const paired = new Set<string>();
      for (const [k, x] of fields) {
        const m = AT.exec(k), before = (m?.[1] ?? "").replace(/^(?:display|full)$/, "");
        if (!m || typeof x !== "string" || NOT_WHOM.test(k) || ACCOUNT.test(k)) continue;
        const got = peopleIn(x), other = fields.find(([n, y]) => { const w = NAME.exec(n); return !!w && !paired.has(n) && typeof y === "string" && (w[1] ?? "").replace(/^(?:display|full)$/, "") === before; });
        if (got.length !== 1 || !got[0].at || !other) continue;
        told.push(one((other[1] as string).trim(), got[0].at));
        paired.add(k).add(other[0]);
      }
      for (const [k, x, raw] of fields) {
        if (paired.has(k) || NOT_WHOM.test(k)) continue;
        if (RAW.test(k)) { if (typeof x === "string" && x.trim()) hidden = true; continue; }
        if (typeof x === "string" && TEXT.test(k)) continue;
        if (ACCOUNT.test(k)) { for (const y of Array.isArray(x) ? x : [x]) if (typeof y === "string" || typeof y === "number") say(y, k, true, account); continue; }
        const at = raw.includes("@") ? mailsIn(plain(raw))[0] : undefined;
        if (at) { (whom ? told : stray).push(one(typeof x === "string" ? x.trim() : "", at)); continue; }
        walk(x, k, KEY.test(k) || KEY.test(k.replace(/_?(?:ids?|list)$/, "")), inWhom || whom, depth + 1);
      }
    }
  };
  walk(input, "", false, false, 0);
  const somebody = told.some((r) => !r.bare);
  return { told: somebody ? told : [...told, ...talk, ...account], stray, names, account: somebody ? account : [], hidden };
}

/** Where a calendar's guests stand: "attendees", "guest_emails", "required_attendees", "invite". */
const GUESTS = /^(?:\w+_)?(?:attendees?|guests?|invitees?|invited|invites?|participants?)(?:_(?:list|e?mails?|names?|ids?|address(?:es)?|to_(?:add|invite)))?$|^(?:people|persons?|contacts?|with)$/;
/** Fields that hold the person's own address in a call to a calendar. */
const OWN_MAIL = /^(?:calendar(?:_id)?|user_google_email|organi[sz]er(?:_e?mail)?|host_e?mail)$/;

/**
 * Whom an event invites: a calendar mails its guests, whatever the call is named. A name counts only where guests stand, an
 * address anywhere. How many come ("guests": 4) is nobody, and neither is the person, who is on their own event, unless the rule
 * names them (`named`): an event may be made on Sam's calendar.
 */
export function guestsOf(input: unknown, addressOnly: boolean, named: (r: Recipient) => boolean): Recipients {
  const guests: unknown[] = [], mailed: string[] = [], own: string[] = [];
  const mails = (v: unknown): string[] => (typeof v === "string" ? mailsIn(plain(v.slice(0, MOST_TEXT))) : isRecord(v) ? mails(v.email ?? v.address ?? v.emailAddress) : []);
  const walk = (v: unknown, depth: number) => {
    if (depth > 12) return;
    if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (isRecord(v)) for (const [raw, x] of Object.entries(v)) {
      const k = keyOf(raw);
      if (OWN_MAIL.test(k) || ACCOUNT.test(k)) own.push(...mails(x));
      else if (GUESTS.test(k)) {
        for (const g of Array.isArray(x) ? x : typeof x === "boolean" ? [] : [x]) { guests.push(g); if (isRecord(g) && (g.self === true || g.organizer === true)) own.push(...mails(g)); }
      }
      else if (KEY.test(k) && !NOT_WHOM.test(k) && (typeof x === "string" || Array.isArray(x))) mailed.push(...(Array.isArray(x) ? x : [x]).filter((y): y is string => typeof y === "string" && y.includes("@")));
      else walk(x, depth + 1);
    }
  };
  walk(input, 0);
  const all = recipientsOf(input), got = recipientsOf({ attendees: [...guests, ...mailed] });
  // A guest who is only an id ({ id: "U0ABCDE123" }) is somebody, and nobody can read who.
  const blank = !addressOnly && guests.some((g) => isRecord(g) && Object.keys(g).length > 0 && !recipientsOf({ attendees: [g] }).told.length);
  const count = (r: Recipient) => !r.at && /^\d{1,6}$/.test(r.name ?? ""), mine = (r: Recipient) => !!r.at && !named(r) && own.some((o) => mailbox(o) === mailbox(r.at!));
  return { told: got.told.filter((r) => !count(r) && !mine(r) && (!addressOnly || r.at)), stray: all.stray.filter((r) => !mine(r)), names: [], account: [], hidden: all.hidden || got.hidden || blank };
}

const decoded = (w: string) => { if (!/%[0-9a-f]{2}/i.test(w)) return w; try { return decodeURIComponent(w); } catch { return w; } };
/** Whom a command writes to: the addresses and numbers in its words, and the words themselves. */
export function inCommand(c: Command): { at: Recipient[]; words: string[]; hidden: boolean } {
  const words = c.words.slice(1).map((w) => plain(decoded(w.slice(0, 20_000)))), piece = (w: string) => w.split(/[=&"'{}:,[\]]+/);
  return {
    at: words.flatMap((w) => [...(w.includes("@") ? mailsIn(w).map((at) => one("", at)) : []), ...[w.replace(SCHEME, ""), ...piece(w)].filter((x) => isPhone(x.trim()) && digits(x).length >= 9).slice(0, 50).map((x) => ({ at: x.trim() }))]),
    words: [...words, ...words.filter((w) => w.includes("=") && !/\s/.test(w)).map((w) => w.slice(w.lastIndexOf("=") + 1))],
    // Taken from a file or another command: whom it goes to is not in the words.
    hidden: words.some((w) => /[$`]|^@|=@|^\d*<[^@]*$|^--[\w-]*file(?:=|$)/.test(w)) || (/^(?:sendmail|msmtp)$/.test(c.program) && words.includes("-t")),
  };
}

// ---------------------------------------------------------------- the two together

/** What Mini could not make out, to say so in the question. */
export interface WhoDoubt { address?: string; who?: string }

/** Several people under one name: "Sam's team". */
const GROUP = /['’]s\b|\b(?:team|group|family|list|everyone|everybody|all|staff|friends?|channel)\b/i;

export function whoIs(people: readonly string[], doubt: WhoDoubt) {
  const who = namedIn(people);
  const hasMail = (n: Named) => n.at.some((x) => x.includes("@")), hasPhone = (n: Named) => n.at.some(isPhone);
  const known = (r: Recipient): boolean => !!r.at && who.some((n) => n.at.some((x) => isAt(r.at!, x)));
  const local = (at: string) => (at.includes("@") ? at.split("@")[0] : "");
  const named = (r: Recipient): boolean => who.some((n) => n.name && ((r.name && hasName(r.name, n.name)) || (r.at && hasName(local(r.at), n.name))));
  /** An address that is not known to be somebody else's may be theirs ("slee@acme.com" is Sam Lee). */
  const maybe = (r: Recipient): boolean => {
    if (!r.at) return /\p{L}/u.test(r.name ?? "") && who.some((n) => n.name && mayBeSame(r.name!, n.name));
    const mail = r.at.includes("@"), of = who.find((n) => n.name && !(mail ? hasMail(n) : hasPhone(n)) && (!r.name || mayBeSame(r.name, n.name)));
    if (!of) return false;
    doubt.address = r.at.slice(0, 60); doubt.who = of.name;
    return true;
  };
  return {
    /** "Never to Sam": whether this is Sam. */
    is: (r: Recipient) => known(r) || named(r),
    maybe,
    /** "Only to Sam": whether this is surely Sam (true), surely not (false), or nobody can tell. */
    only: (r: Recipient): boolean | "unclear" => {
      if (known(r)) return true;
      // Of an address that is not Sam's, only the name in front may still say Sam.
      if (r.at) {
        const mail = r.at.includes("@"), of = who.find((n) => n.name);
        if (!named(r) && !maybe(r)) return !mail && !r.name && !who.some(hasPhone) ? "unclear" : false;
        // "sam@x.com" says Sam itself, where no other address of Sam's is known.
        if (mail && !r.loose && !who.some(hasMail) && who.some((n) => n.name && hasName(local(r.at!), n.name) && (!r.name || hasName(r.name, n.name)))) return true;
        // "bob@x.com" is hardly Sam's; "slee@x.com" may be.
        if (mail && !r.name && !named(r) && !who.some((n) => wordsOf(n.name ?? "").some((w) => !/\p{Script=Latin}/u.test(w) || wordsOf(local(r.at!)).some((x) => x[0] === w[0])))) return false;
        doubt.address = r.at.slice(0, 60); doubt.who = of?.name;
        return "unclear";
      }
      return named(r) ? (GROUP.test(r.name ?? "") ? "unclear" : true) : maybe(r) ? "unclear" : false;
    },
    /** Whether a word is the person's name and nothing else. */
    exactly: (w: string) => who.some((n) => n.name && fold(w).trim() === fold(n.name)),
    mentioned: (w: string) => who.some((n) => n.name && hasName(w, n.name)),
  };
}
