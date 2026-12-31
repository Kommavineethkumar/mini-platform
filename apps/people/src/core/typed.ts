// "Type or paste what you know": one line ("Asha Rao, asha@example.com, 4 May") or a whole email signature, read as the parts of a
// card. Pure and deterministic, with no model behind it. The box marks each part as what it was read as, and nothing is kept
// before the person has seen it.
//
// How a text is read. What can be told by its shape is taken first (junk lines, links, emails, tags, a birthday, phones,
// addresses) and cut out of a copy of the text that keeps its length, so places stay true. What is left is split at commas,
// lines and bars, and each piece is a role, a company, the name (the first plain piece), or a note. When a piece could be two
// things it goes to the note: a wrong note is seen and moved, a wrong company is not.
//
// The words it knows (months, labels, roles, sign-offs) are English. Shapes work in any language, and so do ISO dates.
// Expressions run on one short piece, or step through the text once: none can be made slow by what is pasted.
import { LIMITS, type Detail, type Draft, type TypedKind, type TypedPart, type TypedRead, type YearDay } from "../types";
import { addressLine, emptyDraft, oneLine } from "./clean";
import { isRealDay, MONTHS, readDay } from "./days";
import { emailKey, fold, isFullName, nameKey, nameWords, phoneKey, plainDigits } from "./keys";

/** Stands for what was cut out. Private-use characters are taken out of what was typed first. */
const CUT = "\uE000";
const SP = "[^\\S\\n]";
const set = (words: string): Set<string> => new Set(words.split(" "));

// ---------------------------------------------------------------- labels: "Tel:", "M:", "Work"
/** A label's word, and what it says of the detail. "" is a label that only names the kind of detail. */
type Labels = Record<string, string>;
const PLACE_LABELS: Labels = { work: "work", office: "work", off: "work", business: "work", home: "home", personal: "personal", private: "personal", other: "other" };
const PHONE_LABELS: Labels = {
  ...PLACE_LABELS, tel: "phone", telephone: "phone", ph: "phone", phone: "phone", number: "", no: "", call: "", contact: "", mobile: "mobile", mob: "mobile", cell: "mobile", cellphone: "mobile", cellular: "mobile",
  landline: "home", res: "home", residence: "home", direct: "direct", ddi: "direct", did: "direct", switchboard: "switchboard", fax: "fax", whatsapp: "WhatsApp", toll: "", free: "", ext: "extension", extension: "extension",
  t: "phone", p: "phone", m: "mobile", c: "mobile", o: "work", w: "work", d: "direct", h: "home", r: "home", f: "fax",
};
const EMAIL_LABELS: Labels = { ...PLACE_LABELS, email: "", "e-mail": "", mail: "", mailto: "", id: "", contact: "", e: "" };
const LINK_LABELS: Labels = {
  ...PLACE_LABELS, web: "", website: "", site: "", url: "", link: "", blog: "blog", portfolio: "portfolio", linkedin: "LinkedIn", twitter: "Twitter", x: "X", instagram: "Instagram", insta: "Instagram", ig: "Instagram",
  facebook: "Facebook", fb: "Facebook", github: "GitHub", telegram: "Telegram", youtube: "YouTube", mastodon: "Mastodon", threads: "Threads", w: "",
};
const HANDLE_LABELS = set("linkedin twitter x instagram insta ig facebook fb github telegram youtube mastodon threads");
const ALL_LABELS = new Set([...Object.keys(PHONE_LABELS), ...Object.keys(EMAIL_LABELS), ...Object.keys(LINK_LABELS), "address"].filter((w) => w.length > 1));

// ---------------------------------------------------------------- words that tell a piece
const ROLE = set("designer engineer developer programmer manager director head lead chief ceo cto cfo coo cmo cpo cio founder cofounder co-founder president vp officer analyst consultant teacher professor lecturer doctor dentist nurse surgeon physician physiotherapist therapist psychologist vet veterinarian pharmacist lawyer attorney solicitor advocate accountant auditor architect assistant associate coordinator specialist editor writer author journalist producer photographer illustrator artist musician plumber electrician carpenter mechanic gardener builder contractor sales marketing hr intern student partner owner proprietor chef driver researcher scientist administrator recruiter trainer coach technician secretary receptionist supervisor executive representative agent broker banker translator librarian tester qa sde swe realtor tutor principal babysitter nanny landlord");
/** Words that come before a role and belong to it: "Senior", "Vice", "Product". */
const ROLE_BEFORE = set("senior junior sr jr staff principal vice deputy assistant associate managing executive regional global general chief head lead product project program software hardware frontend backend web data machine learning quality test security network systems system cloud sales marketing finance financial legal human resources customer client account art creative graphic ux ui visual interior industrial civil mechanical electrical chemical medical research operations technical business brand content social media office school family tax estate real primary freelance independent & and of");
/** A piece with one of these is a sentence about someone, not a name, a role or a company. */
const PROSE = set("is was were are his her their who with likes like loves needs wants met meet know knows knew call ask lives live from since until about because");
/** "Ravi's brother" can be what someone is called, and is never a role or a company. */
const KIN = set("wife husband son daughter brother sister mother father mum dad uncle aunt cousin friend friends neighbour neighbor");
/** A first word that says a piece is not a name. */
const NOT_NAME = set("met meet likes like loves call ask knows know lives live works work worked working from please see visit has had wants needs allergic prefers moved born birthday anniversary wedding date sent updated since until via the for at in on to not no if and but speaks plays owes hates vegetarian vegan retired nice great");
/** Words beside a day that make it some other day than a birthday. */
const OTHER_DAY = set("met meet meeting since until anniversary wedding married due on by from to joined started start starts lunch dinner call trip date sent updated last next expires renewal event party died death lunch arrives leaves back valid interview exam deadline talk talked spoke");
/** Before "at", these say something other than where someone works. */
const NOT_WORK = set("met meet studied study saw friend friends used was were lives live lunch dinner worked colleague knows know talk talked spoke party event stayed stays joined left call meeting see seen arrives born");
const COMPANY_END = /(?:^|[\s,])(?:inc|llc|ltd|limited|gmbh|corp|corporation|llp|plc|pvt|co|s\.?a|b\.?v|ag|pty|university|college|hospital|clinic|school|studios?|bank|technologies|solutions|labs|group|foundation|institute|consulting|partners|associates|ventures|holdings|industries|agency|media)\.?$/i;
const COMPANY_START = /^(?:university|college|bank|institute|school|hospital|ministry) of\s/i;
/** After a comma, still the company's name: "Northwind, Inc." */
const COMPANY_TAIL = /^,?\s{0,2}(?:inc|llc|ltd|limited|gmbh|corp|llp|plc|pvt)\b/i;
const DEPARTMENT = /\b(?:department|dept|team|division|unit|desk)\b/i;
const NO_PLACE = /^(?:the|a|an|home|work|school|my|our|his|her|their|this|that|least|once|night|noon|all)\b|^\d+(?::\d+)?\s*(?:am|pm)?$/i;
const PRONOUNS = set("he him his she her hers they them theirs ze zir xe xem any all");
const SIGN_OFF = set("best kind kindest warm warmest regards rgds wishes many thanks thank you with and & sincerely yours truly faithfully cheers cordially respectfully in advance again all the so much take care mit freundlichen grussen viele grusse cordialement saludos atentamente");
const SIGN_OFF_CORE = set("best regards rgds wishes thanks thank sincerely cheers cordially respectfully faithfully truly care grussen grusse cordialement saludos atentamente");
/** What is left of a line once its details are out, and says nothing by itself. */
const LEFTOVER = new Set([...ALL_LABELS, ...set("and & or is his her their my on at the by me number birthday bday reach also via or either to for")]);
const SHORT_FORMS = set("mrs mr ms dr prof smt shri kum rev st jr sr inc ltd pvt corp co llc no dept ave blvd rd");

// ---------------------------------------------------------------- days
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const YEAR = `(?:(?:,?${SP}{1,2}|[-.])(\\d{4})(?![\\d-]))?`;
const DATES = new RegExp([
  `(?<![\\d./:-])(\\d{1,2})(?:st|nd|rd|th)?(?:${SP}{1,2}|[-.])(?:of${SP})?(${MONTH})(?![\\p{L}\\p{N}])\\.?${YEAR}`,
  `(?<![\\p{L}\\p{N}])(${MONTH})\\.?${SP}{1,2}(\\d{1,2})(?:st|nd|rd|th)?(?![\\p{L}\\d:]|${SP}?[ap]m\\b|[-/]\\d)${YEAR}`,
  "(?<![\\d-])(\\d{4})-(\\d{2})-(\\d{2})(?![\\d-])",
  "(?<![\\d./-])(\\d{1,2})([./-])(\\d{1,2})\\11(\\d{4})(?![\\d./-]\\d)",
].join("|"), "giu");
const BIRTH_BEFORE = /(?:^|[^\p{L}\p{N}])(birthday|birth[ -]?date|date of birth|b-?day|b['’]day|d\.?o\.?b\.?|born|b\.|🎂)(?:\s+(?:is|on|in))?\s*[:–-]?\s*(?:on\s+)?$/iu;
const BIRTH_AFTER = /^[^\S\n]*[(]?(?:birthday|b-?day|b['’]day)(?![\p{L}])[)]?/iu;
const monthOf = (word: string): number => MONTHS.findIndex((m) => m.slice(0, 3).toLowerCase() === word.slice(0, 3).toLowerCase()) + 1;

// ---------------------------------------------------------------- addresses
const STREET = /(?:^|[\s,])(?:streets?|st|roads?|rd|avenue|ave|lane|ln|drive|dr|boulevard|blvd|way|court|ct|place|pl|square|sq|nagar|marg|salai|layout|colony|sector|highway|hwy|parkway|pkwy|terrace|close|crescent|quay|main|cross|gardens?|park|hill|row|walk|rue|via|calle|plaza|chaussée|avenida)\.?(?=$|[\s,])/i;
const STREET_FIRST = /(?:stra(?:ß|ss)e|str\.|gasse|weg|allee|platz|laan|straat|gata|vej)\s+\d{1,4}\s?[a-z]?$/i;
const NUMBERED = /^(?:no\.?\s?)?\d{1,5}[a-z]?(?:[-/]\d{1,4}[a-z]?)?\s+\S/i;
const UNIT = /^(?:(?:flat|apt|apartment|unit|suite|ste|floor|plot|door|house|block|building|tower|level|room|shop|no|p\.?\s?o\.?\s?box)\b\.?\s*(?:no\.?\s?)?[a-z]?-?\d|\d{1,2}(?:st|nd|rd|th)\s+floor|#\s?\d)/i;
const POSTCODE = /(?:^|\s)(?:\d{5,6}|\d{3} \d{3}|\d{5}-\d{4}|[a-z]{1,2}\d[a-z\d]? ?\d[a-z]{2})$|^(?:[a-z]{1,2}-)?\d{4,6}\s+\p{L}/iu;
const COUNTRY = set("india usa us uk england scotland ireland germany france spain italy netherlands canada australia singapore uae japan");
const ADDRESS_LABEL = /^(?:(home|work|office|postal|mailing|shipping|billing|permanent|current)\s+)?(?:address|addr|add)\s*[:.–-]\s*/i;

// ---------------------------------------------------------------- the text and what has been taken from it
interface Seg { from: number; to: number; text: string }

const wordsOf = (s: string): string[] => fold(s).split(/[^\p{L}\p{M}\p{N}&'’-]+/u).filter(Boolean);
const some = (s: string, words: Set<string>): boolean => wordsOf(s).some((w) => words.has(w));

class Reader {
  /** The text with what was taken cut out, the same length as what was typed. */
  open: string;
  parts: TypedPart[] = [];
  constructor(readonly src: string) { this.open = plainDigits(src).replace(/[\uE000-\uF8FF]/g, " ").replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\r]/g, " "); }

  cut(from: number, to: number): void { this.open = this.open.slice(0, from) + CUT.repeat(to - from) + this.open.slice(to); }
  part(kind: TypedKind, from: number, to: number): void { this.parts.push({ kind, text: this.src.slice(from, to), from, to }); }
  take(kind: TypedKind, from: number, to: number): string { this.part(kind, from, to); this.cut(from, to); return oneLine(this.src.slice(from, to)); }

  /** The pieces between commas, lines, bars, dashes with spaces round them, sentence ends and what was cut out. */
  pieces(): Seg[] {
    const { open } = this, found: Seg[] = [];
    const add = (a: number, b: number): void => {
      let from = a, to = b;
      while (from < to && /[\s<>*_~=:;.–—-]/.test(open[from])) from++;
      while (to > from && /[\s<>*_~=:;–—-]/.test(open[to - 1])) to--;
      if (/[\p{L}\p{N}]/u.test(open.slice(from, to))) found.push({ from, to, text: open.slice(from, to) });
    };
    const ends = /[\n,;|•·\t\uE000]|[^\S\n][-–—]{1,3}(?=\s)|[.!?](?=\s)/g;
    let from = 0;
    for (let m = ends.exec(open); m; m = ends.exec(open)) {
      if (m[0] === "," && COMPANY_TAIL.test(open.slice(m.index, m.index + 14))) continue;
      if (m[0] === "." && !this.sentenceEnd(from, m.index)) continue;
      add(from, m.index);
      from = m.index + m[0].length;
    }
    add(from, open.length);
    return found;
  }

  /** A full stop ends a piece after a whole word: not after "S." or "Dr." */
  private sentenceEnd(from: number, at: number): boolean {
    const word = /[\p{L}\p{M}\p{N}]*$/u.exec(this.open.slice(Math.max(from, at - 24), at))?.[0] ?? "";
    return word.length >= 3 && !SHORT_FORMS.has(word.toLowerCase());
  }

  /** Whether nothing but spaces, a comma and at most one line end is between two pieces. */
  near(a: Seg, b: Seg): boolean { return /^[^\S\n]*,?[^\S\n]*\n?[^\S\n]*$/.test(this.open.slice(a.to, Math.min(b.from, a.to + 20))) && b.from - a.to <= 20; }

  /** The label written just before a detail, and where it starts. Labels are cut out, but are no part of the detail. */
  labelBefore(at: number, labels: Labels): string | undefined {
    let start = at, label = "";
    for (let i = 0; i < 3; i++) {
      const lead = Math.max(0, start - 32), near = this.open.slice(lead, start);
      const m = /([\p{L}][\p{L}-]*)([^\p{L}\p{N}\n\uE000,;•·+@]{0,5})$/u.exec(near);
      const word = m ? fold(m[1]).replace(/-$/, "") : "";
      if (!m || !Object.hasOwn(labels, word)) break;
      const from = lead + m.index;
      // One letter could be an initial ("Ravi M 98765"), so it needs a colon, or to be the first thing on its line or in its piece.
      if (word.length === 1 && (i > 0 || !(/[:.)=|]/.test(m[2]) || /(?:^|[\n,;|•·\uE000])[^\S\n]*$/.test(near.slice(0, m.index))))) break;
      label ||= labels[word];
      start = from;
    }
    if (start < at) this.cut(start, at);
    return label || undefined;
  }

  /** A label after a detail: "98765 43210 (work)", "98765 43210 mobile". */
  labelAfter(at: number, labels: Labels): string | undefined {
    const m = /^([^\S\n]*[([]?[^\S\n]*)([\p{L}-]+)([^\S\n]*[)\]]?)(?=[^\S\n]*(?:[,;|\n\uE000]|$))/u.exec(this.open.slice(at, at + 32));
    const label = m && Object.hasOwn(labels, fold(m[2])) ? labels[fold(m[2])] : "";
    // One letter only in brackets: "98765 43210 (M)".
    if (!m || !label || (m[2].length === 1 && !/[([]/.test(m[1]))) return undefined;
    this.cut(at, at + m[0].length);
    return label;
  }
}

// ---------------------------------------------------------------- the steps

/** Lines that a mail program or a lawyer wrote. Taken out first, with the addresses and numbers in them. */
function dropJunk(r: Reader): void {
  const quoted = /(?:^|\n)[^\S\n]*(?:-{2,}[^\S\n]*(?:original|forwarded) message|on [^\n]{6,120} wrote:)/i.exec(r.open);
  if (quoted) r.cut(quoted.index, r.open.length);
  let at = 0;
  for (const line of r.open.split("\n")) {
    const text = line.trim();
    if (/^(?:sent from my |sent from (?:outlook|mail|yahoo|samsung)|sent via |get outlook for |>)/i.test(text)) r.cut(at, at + line.length);
    at += line.length + 1;
  }
  const legal = /\b(?:confidentiality notice|disclaimer\s*:|this (?:e-?mail|message|communication|transmission) |the (?:information|contents?) (?:contained |transmitted )?(?:in|of|with) this|if you (?:are not the intended|have received this|received this)|(?:please )?(?:consider|think of) the environment|think before (?:you )?print)/gi;
  for (let m = legal.exec(r.open); m; m = legal.exec(r.open)) {
    const blank = /\n[^\S\n]*\n/g;
    blank.lastIndex = m.index;
    const end = blank.exec(r.open)?.index ?? r.open.length;
    if (!/confidential|privileged|intended|disclaimer|recipient|unauthori[sz]ed|environment|print|virus/i.test(r.open.slice(m.index, end))) continue;
    r.cut(m.index, end);
    legal.lastIndex = end;
  }
}

/** Adds a detail once, however often it is written. */
function keep(rows: Detail[], value: string, label: string | undefined, keyOf: (s: string) => string): void {
  const same = rows.find((d) => keyOf(d.value) === keyOf(value));
  if (same) { if (!same.label && label) same.label = label; } else rows.push(label ? { value, label } : { value });
}
const full = (rows: unknown[]): boolean => rows.length >= LIMITS.details;

const SITES = /^(?:linkedin\.com|github\.com|gitlab\.com|twitter\.com|x\.com|instagram\.com|facebook\.com|fb\.com|t\.me|wa\.me|youtube\.com|medium\.com|behance\.net|dribbble\.com)\/\S/i;
const DOMAIN = /^[a-z0-9-]{2,63}(?:\.[a-z0-9-]{1,63}){0,4}\.(?:com|org|net|io|co|in|uk|dev|app|edu|gov|eu|de|fr|es|it|nl|ai|info|biz|me)(?:\/\S{0,300})?$/;

/** Links, handles and emails: one token each, told by its shape. */
function readTokens(r: Reader, draft: Draft): void {
  const tokens = /[^\s\uE000<>"“”|•·]+/g;
  for (let m = tokens.exec(r.open); m; m = tokens.exec(r.open)) {
    let from = m.index, token = m[0].replace(/^[([{'‘]+/, "");
    from += m[0].length - token.length;
    // "Web:www.example.com" and "mailto:asha@example.com": the label is left for `labelBefore`.
    const glued = /^[\p{L}-]{1,12}:(?!\/\/)/u.exec(token)?.[0].length ?? 0;
    from += glued; token = token.slice(glued);
    const comma = token.search(/[,;]/);
    // "Asha Rao,asha@example.com": what comes after the comma is a token of its own.
    if (comma >= 0 && !/^https?:/i.test(token)) { tokens.lastIndex = from + comma + 1; token = token.slice(0, comma); }
    if (token.length > LIMITS.detail) continue;
    let bare = token;
    while (bare && /[.,;:!?'’)\]}]/.test(bare[bare.length - 1]) && !(bare.endsWith(")") && bare.includes("("))) bare = bare.slice(0, -1);
    const link = /^https?:\/\/[^\s/]/i.test(bare) || /^www\.[^\s.]+\.\S/i.test(bare) || SITES.test(bare) || DOMAIN.test(bare);
    if (link && !full(draft.links)) {
      const label = r.labelBefore(from, LINK_LABELS);
      keep(draft.links, r.take("link", from, from + bare.length), label, (s) => s);
      continue;
    }
    if (!bare.includes("@")) continue;
    // Two addresses with only a slash between them are two.
    for (const piece of bare.matchAll(/[^/]+/g)) {
      const start = from + (piece.index ?? 0), text = piece[0];
      const [local, host, more] = text.split("@");
      if (more !== undefined || host === undefined) continue;
      if (local && /^[^.@].*\.[\p{L}][\p{L}\d-]+$/u.test(host) && !host.includes("..") && !full(draft.emails)) {
        const label = r.labelBefore(start, EMAIL_LABELS);
        keep(draft.emails, r.take("email", start, start + text.length), label ?? r.labelAfter(start + text.length, PLACE_LABELS), emailKey);
      } else if (!local && /^[A-Za-z0-9_.]{2,30}$/.test(host) && !full(draft.links)) {
        // "@asha_rao" is a handle after the name of a site, or by itself in small letters. "@Northwind" is where someone works.
        const before = /(?:^|[^\p{L}])([\p{L}]{1,10})[^\S\n]*[:–-]?[^\S\n]*$/u.exec(r.open.slice(Math.max(0, start - 16), start))?.[1] ?? "";
        const alone = /(?:^|[\n,;|•·\uE000])[^\S\n]*$/.test(r.open.slice(Math.max(0, start - 8), start)) && /^[^\S\n]*(?:$|[\n,;|•·\uE000])/.test(r.open.slice(start + text.length, start + text.length + 8));
        if (HANDLE_LABELS.has(fold(before)) || (alone && host === host.toLowerCase())) {
          const label = r.labelBefore(start, LINK_LABELS);
          keep(draft.links, r.take("link", start, start + text.length), label, (s) => s);
        }
      }
    }
  }
}

function readTags(r: Reader, draft: Draft): void {
  for (const m of r.open.matchAll(/(?<![\p{L}\p{N}&/#])#(\p{L}[\p{L}\p{M}\p{N}_-]*)/gu)) {
    if (m[1].length > LIMITS.tag || draft.tags.length >= LIMITS.tags) continue;
    const from = m.index ?? 0;
    r.take("tag", from, from + m[0].length);
    if (!draft.tags.some((t) => fold(t) === fold(m[1]))) draft.tags.push(m[1]);
  }
}

/** The day a match of `DATES` says, or null. `4/5/1990` could be two days, so it is none; `15/8/1990` can only be one. */
function dayOf(m: RegExpMatchArray): { day: YearDay; numbers: boolean } | null {
  const day = m[1] ? { day: Number(m[1]), month: monthOf(m[2]), y: m[3] } : m[4] ? { day: Number(m[5]), month: monthOf(m[4]), y: m[6] } : null;
  const made = (d: number, month: number, y: string | undefined, numbers: boolean) => {
    const read: YearDay = { month, day: d, ...(y ? { year: Number(y) } : {}) };
    return isRealDay(read) ? { day: read, numbers } : null;
  };
  if (day) return made(day.day, day.month, day.y, false);
  if (m[7]) return made(Number(m[9]), Number(m[8]), m[7], false);
  const a = Number(m[10]), b = Number(m[12]);
  if (a <= 12 && b <= 12 && a !== b) return null;
  return a > 12 ? made(a, b, m[13], true) : made(b, a, m[13], true);
}

function readBirthday(r: Reader, draft: Draft, today: string): void {
  const now = readDay(today);
  const passed = (d: YearDay): boolean => d.year === undefined || (d.year > 1850 && (!now || d.year < now.year || (d.year === now.year && d.month * 100 + d.day <= now.month * 100 + now.day)));
  const said: { from: number; to: number; day: YearDay; lead: number; tail: number }[] = [];
  let bare: (typeof said)[number] | undefined;
  for (const m of r.open.matchAll(DATES)) {
    const read = dayOf(m);
    if (!read || !passed(read.day)) continue;
    const from = m.index ?? 0, to = from + m[0].replace(/\.$/, "").length;
    const before = r.open.slice(Math.max(0, from - 32), from), lead = BIRTH_BEFORE.exec(before);
    const tail = lead ? 0 : BIRTH_AFTER.exec(r.open.slice(to, to + 16))?.[0].length ?? 0;
    const at = { from, to, day: read.day, lead: lead ? from - (before.length - lead.index) + lead[0].indexOf(lead[1]) : from, tail };
    if (lead || tail) said.push(at);
    // A bare date in the last year or two is more likely the day of something else.
    else if (!bare && !read.numbers && !(read.day.year && now && read.day.year >= now.year - 1) && standsAlone(r, from, to)) bare = at;
  }
  const found = said[0] ?? bare;
  if (!found) return;
  r.cut(found.lead, found.from);
  // "Ravi's birthday is 4 May" says it of Ravi.
  const whose = found.lead < found.from ? /(?<=\p{L})(?:['’]s|(?<=s)['’])\s{0,4}$/u.exec(r.open.slice(Math.max(0, found.lead - 12), found.lead)) : null;
  if (whose) r.cut(found.lead - whose[0].length, found.lead);
  r.cut(found.to, found.to + found.tail);
  r.take("birthday", found.from, found.to);
  draft.birthday = found.day;
}

/** A date is a birthday by itself when it is a piece of its own, or comes right after the name that the text starts with. */
function standsAlone(r: Reader, from: number, to: number): boolean {
  const left = /[^\n,;|•·\uE000]*$/.exec(r.open.slice(Math.max(0, from - 80), from))?.[0].trim() ?? "";
  const right = /^[^\n,;|•·\uE000]*/.exec(r.open.slice(to, to + 80))?.[0].trim() ?? "";
  // "4 May 98765 43210" goes on with a number; "4 May 90" and "May 4 at 3pm" are not what they seem.
  if (/\p{L}/u.test(right) || (/\d/.test(right) && right.replace(/\D/g, "").length < 7)) return false;
  if (!/[\p{L}\p{N}]/u.test(left)) {
    // "Anniversary: 4 May" was one piece; "anniversary, 4 May" says the same.
    const prior = /([\p{L}]+)[^\p{L}\n]*$/u.exec(r.open.slice(Math.max(0, from - 30), from))?.[1] ?? "";
    return !(OTHER_DAY.has(fold(prior)) && !/\n\s*$/.test(r.open.slice(Math.max(0, from - 30), from)));
  }
  return !/[\p{L}\p{N}]/u.test(r.open.slice(0, Math.max(0, from - left.length - 1)).replace(/\uE000/g, "")) && !some(left, OTHER_DAY) && looksLikeName(left);
}

/** Digits that are something else: a date, a span of years, a US postcode, an address of a computer, a card or ID in fours. */
const NOT_PHONE = /^(?:\d{1,2}[./-]\d{1,2}[./-](?:\d{2}|\d{4})|\d{4}[./-]\d{1,2}[./-]\d{1,2}|(?:1[89]|20)\d\d\s?[-–]\s?(?:1[89]|20)?\d\d|\d{5}-\d{4}|\d{1,3}(?:\.\d{1,3}){3}|\d{4}[ -]\d{4}[ -]\d{4}|(?:19|20)\d\d(?:0[1-9]|1[0-2])(?:[0-2]\d|3[01]))$/;

function readPhones(r: Reader, draft: Draft): void {
  const runs = /[+(]?\d[\d().\-/\u2010-\u2015 \u00a0\u2009\u202f]*/g;
  for (let m = runs.exec(r.open); m; m = runs.exec(r.open)) {
    // "98765 43210 / 98765 43211" is two numbers, and so are two with a wide gap.
    let from = m.index;
    for (const run of m[0].split(/( \/ ?|\/ | {2,}| [-–—]+ )/)) {
      const start = from;
      from += run.length;
      const first = run.search(/[+(\d]/);
      if (first < 0) continue;
      let text = run.slice(first).replace(/[^\d)]+$/, "");
      while (text.endsWith(")") && text.split(")").length > text.split("(").length) text = text.slice(0, -1).trimEnd();
      if (text.startsWith("(") && !text.includes(")")) text = text.slice(1);
      const at = start + run.indexOf(text, first), digits = text.replace(/\D/g, "").length;
      if (!digits || digits > 15 || full(draft.phones)) continue;
      const before = r.open.slice(Math.max(0, at - 32), at);
      // "AB1234567", "GST 27...", "£1,234,567": a number of something else.
      if (/[\p{L}\d@#$£€₹_=%]$/u.test(before) || /(?:^|[^\p{L}])(?:pin|zip|id|reg|vat|gst|gstin|cin|pan|room|order|invoice|ref|account|acct|a\/c|no\.? of|rs|inr|usd)[^\S\n]*[.:#]?[^\S\n]*(?:no\.?)?[^\S\n]*$/iu.test(before)) continue;
      if (/^[\p{L}%_@]|^[:,]\d/u.test(r.open.slice(at + text.length, at + text.length + 2)) && !/^(?:x|ext)/i.test(r.open.slice(at + text.length, at + text.length + 3))) continue;
      const word = /([\p{L}-]+)[^\S\n]*[:.)=|/–-]?[^\S\n]*\(?$/u.exec(before);
      const labelled = !!word && Object.hasOwn(PHONE_LABELS, fold(word[1])) && !/^(?:no|contact|call|home|work|office|off|other|private|personal|free|toll|direct)$/i.test(word[1]) && (word[1].length > 1 || /[:.]/.test(word[0]));
      const abroad = text.startsWith("+") || text.startsWith("(+");
      const enough = abroad ? digits >= 8 : labelled ? digits >= 3 : digits >= 9 || (digits >= 7 && (digits === 8 || /\D/.test(text)));
      if (!enough || (!abroad && !(labelled && digits >= 7) && NOT_PHONE.test(text))) continue;
      const ext = /^[^\S\n]*(?:,[^\S\n]*)?(?:ext(?:ension|n)?\.?|x|#)[^\S\n]*[:.]?[^\S\n]*\d{1,6}(?!\d)/i.exec(r.open.slice(at + text.length, at + text.length + 24))?.[0].length ?? 0;
      const end = at + text.length + ext;
      const label = r.labelBefore(at, PHONE_LABELS);
      const value = r.take("phone", at, end);
      keep(draft.phones, value, label ?? r.labelAfter(end, PHONE_LABELS), phoneKey);
      if (end > runs.lastIndex) runs.lastIndex = end;
    }
  }
}

const isStreet = (s: string): boolean => (NUMBERED.test(s) && STREET.test(s) && s.split(/\s+/).length >= 3) || STREET_FIRST.test(s);
const isPostal = (s: string): boolean => POSTCODE.test(s) && s.split(/\s+/).length <= 6;

function readAddresses(r: Reader, draft: Draft): void {
  const keepAddress = (from: number, to: number, label?: string): void => {
    if (to - from > LIMITS.detail || to <= from) return;
    const value = addressLine(r.src.slice(from, to));
    r.take("address", from, to);
    keep(draft.addresses, value, label, (s) => nameWords(s).join(" "));
  };
  const segs = r.pieces();
  const multi = r.open.includes("\n");
  for (let i = 0; i < segs.length && !full(draft.addresses); i++) {
    const seg = segs[i], labelled = ADDRESS_LABEL.exec(r.open.slice(seg.from, seg.from + 40));
    if (labelled || /^(?:address|addr)$/i.test(seg.text)) {
      // To the end of the line, and on while a line ends with a comma.
      let j = i;
      const labelEnd = seg.from + (labelled?.[0].length ?? seg.text.length);
      if (labelEnd >= seg.to) { j = i + 1; if (!segs[j] || !/^[\s:]*$/.test(r.open.slice(seg.to, segs[j].from))) continue; }
      const from = labelEnd >= seg.to ? segs[j].from : labelEnd;
      while (segs[j + 1] && r.near(segs[j], segs[j + 1]) && !ADDRESS_LABEL.test(r.open.slice(segs[j + 1].from, segs[j + 1].from + 40))) {
        const gap = r.open.slice(segs[j].to, segs[j + 1].from);
        if (gap.includes("\n") && !gap.includes(",") && !isPostal(segs[j + 1].text)) break;
        j++;
      }
      const end = segs[j].to, word = labelled?.[1] ? fold(labelled[1]) : "";
      r.cut(seg.from, from);
      keepAddress(from, end, word === "office" ? "work" : word || undefined);
      i = j;
      continue;
    }
    // A house number alone, a flat or a street without its number is an address only when a street or a postcode follows.
    const sure = isStreet(seg.text);
    const maybe = sure || UNIT.test(seg.text) || /^\d{1,5}[a-z]?$/i.test(seg.text) || (STREET.test(seg.text) && seg.text.split(/\s+/).length <= 5 && /^[\p{Lu}\d]/u.test(seg.text));
    if (!maybe) continue;
    let end = sure ? i : -1;
    for (let j = i + 1; j <= i + 5 && segs[j] && r.near(segs[j - 1], segs[j]); j++) {
      const text = segs[j].text, short = text.split(/\s+/).length <= 5;
      if (isStreet(text) || isPostal(text) || (end >= 0 && (UNIT.test(text) || (COUNTRY.has(fold(text)) && end === j - 1)))) end = j;
      // In a signature an address has its line to itself, so the city after the street is of it.
      else if (sure && multi && end === j - 1 && short && /^\p{Lu}/u.test(text) && !r.open.slice(segs[i].from, segs[j].from).includes("\n") && /(?:^|\n)[^\S\n]*$/.test(r.open.slice(Math.max(0, seg.from - 8), seg.from))) end = j;
    }
    if (end < 0) continue;
    keepAddress(seg.from, segs[end].to);
    i = end;
  }
}

/** One to six words, none of them prose. Small letters are fine: people type in a hurry. */
function looksLikeName(s: string): boolean {
  const words = wordsOf(s);
  return /\p{L}/u.test(s) && words.length > 0 && words.length <= 6 && s.length <= 80 && !/[=\\?!/@+]|\d{3}/.test(s) && !NOT_NAME.has(words[0]) && !words.some((w) => PROSE.has(w));
}
const startsBig = (s: string): boolean => /^[^\p{L}]*[^\P{L}\p{Ll}]/u.test(s);
const isSignOff = (s: string): boolean => { const words = wordsOf(s); return words.length <= 6 && words.every((w) => SIGN_OFF.has(w)) && words.some((w) => SIGN_OFF_CORE.has(w)); };
const isGreeting = (s: string): boolean => /^(?:hi|hello|hey|dear|good (?:morning|afternoon|evening))\b/i.test(s) && s.split(/\s+/).length <= 4;

/** Words for a desk or a shared line, which may stand where a name does: "Reception +44 20 7946 0000". */
const DESK = set("press team support info information reception switchboard enquiries inquiries help helpdesk admin accounts billing orders bookings reservations emergency headquarters hq branch store shop warehouse front general customer service services contacts");
/**
 * Whether these words could be what someone is called, rather than a label, a desk, a company, a role or a sentence. For a list,
 * where each line has to be about someone: "Ravi Plumber" can be a name there, "Plumber" alone is not. Never proof of anything.
 */
export function soundsLikePerson(name: string): boolean {
  const words = wordsOf(name);
  return looksLikeName(name) && !isSignOff(name) && !isGreeting(name) && roleAt(name) !== 0 && !COMPANY_END.test(name) && !COMPANY_START.test(name) && !DEPARTMENT.test(name) && !words.some((w) => DESK.has(w) || ALL_LABELS.has(w));
}
const ON_A_MAP = /(?:^|\s)(?:streets?|roads?|rd|avenue|ave|boulevard|blvd|nagar|marg|salai|layout|colony|sector|highway|square|terrace|crescent|quay|gardens?|buildings?|tower|floor)(?=$|\s)/i;
/** Whether a line is nothing but a whole name, with no detail beside it to say so: two to four words, each with a capital where its script has them. */
export function isBareName(line: string): boolean {
  const words = line.split(/\s+/);
  return isFullName(nameKey(line)) && words.length <= 4 && !/[^\p{L}\p{M}\s.'’-]/u.test(line) && words.every((w, i) => /^[^\p{L}]*[^\P{L}\p{Ll}]/u.test(w) || (i > 0 && w.length <= 3)) && soundsLikePerson(line) && roleAt(line) < 0 && !ON_A_MAP.test(line);
}
/** "Best regards" and "Hi Ben", which stand around a list in a mail. */
export { isGreeting, isSignOff };

/** Where a role starts in a piece, or -1: at its first role word, and the words before it that belong to it ("Senior Product"). */
function roleAt(s: string): number {
  if (s.length > 80 || some(s, PROSE) || some(s, KIN)) return -1;
  const words = [...s.matchAll(/[^\s,/]+/g)];
  if (words.length > 8) return -1;
  const plain = words.map((w) => fold(w[0]).replace(/[^\p{L}\p{M}\p{N}&-]/gu, ""));
  let i = plain.findIndex((w) => ROLE.has(w));
  if (i < 0) return -1;
  while (i > 0 && ROLE_BEFORE.has(plain[i - 1])) i--;
  return words[i].index ?? 0;
}

/** What is left, once everything with a shape is out: the name, a nickname, the role, the company, and the note. */
function readWords(r: Reader, draft: Draft): void {
  const segs = r.pieces().filter((s) => !wordsOf(s.text).every((w) => LEFTOVER.has(w)));
  const at = (seg: Seg, from: number, to: number): Seg => {
    const raw = seg.text.slice(from, to), lead = raw.length - raw.trimStart().length;
    return { from: seg.from + from + lead, to: seg.from + from + lead + raw.trim().length, text: raw.trim() };
  };
  const put = (kind: "name" | "nickname" | "company" | "role", seg: Seg): void => {
    r.part(kind, seg.from, seg.to);
    const value = oneLine(r.src.slice(seg.from, seg.to));
    draft[kind] = kind === "name" && draft.name ? `${draft.name} ${value}` : value;
  };
  const notes: { seg: Seg; index: number }[] = [];
  const hosts = new Set([...draft.emails.map((e) => e.value.split("@")[1] ?? ""), ...draft.links.map((l) => /^(?:https?:\/\/)?(?:www\.)?([^/]+)/i.exec(l.value)?.[1] ?? "")]
    .flatMap((host) => host.toLowerCase().split(".").slice(0, -1)).filter((label) => label.length >= 3 && !/^(?:www|mail|gmail|yahoo|outlook|hotmail|icloud|linkedin|github|twitter|instagram|facebook)$/.test(label)));
  /** A piece that says it is a company: it ends like one, or it is the name in the email address. */
  const isCompany = (s: string): boolean => s.length <= 80 && s.split(/\s+/).length <= 7 && startsBig(s) && !some(s, PROSE)
    && (COMPANY_END.test(s) || COMPANY_START.test(s) || hosts.has(nameWords(s).join("")) || hosts.has(nameWords(s).join("-")));

  // After "Best regards," comes the name; what is before it is the letter.
  const off = segs.findIndex((s, i) => isSignOff(s.text) && segs.slice(i + 1).some((t) => looksLikeName(t.text) && !isSignOff(t.text)));
  const evident = segs.some((s, i) => i > off && isCompany(s.text));
  let afterRole = -1;

  /** The name, with a nickname inside or after it: `Asha "Ash" Rao`, `Asha Rao (Mum)`. */
  const putName = (seg: Seg): boolean => {
    const quote = /["“”„«]([^"“”„«»]{1,40})["”“»]|\(([^()]{1,40})\)|(?<=^|\s)['‘]([^'‘’]{1,40})['’](?=\s|$)|\s(?:aka|a\.k\.a\.?|goes by)\s([^()"“”]{1,40})$/i.exec(seg.text);
    const inside = quote ? quote[1] ?? quote[2] ?? quote[3] ?? quote[4] : "";
    const before = quote ? at(seg, 0, quote.index) : seg, after = quote ? at(seg, quote.index + quote[0].length, seg.text.length) : null;
    const names = [before, after].filter((s): s is Seg => !!s && /\p{L}/u.test(s.text));
    if (!names.length || !names.every((s) => looksLikeName(s.text))) return false;
    for (const s of names) put("name", trimStop(s));
    if (quote && inside) {
      const from = quote.index + quote[0].lastIndexOf(inside), piece = at(seg, from, from + inside.length);
      if (isNickname(inside) && !draft.nickname) put("nickname", piece);
      else notes.push({ seg: piece, index: -1 });
    }
    return true;
  };

  segs.forEach((seg, index) => {
    const note = (s = seg): void => { notes.push({ seg: s, index: s === seg ? index : -1 }); };
    if (isSignOff(seg.text) || (isGreeting(seg.text) && segs.length > 1)) return;
    if (index < off) { note(); return; }

    const label = /^(name|company|organi[sz]ation|employer|works at|works for|role|title|job title|position|designation|nickname|aka|a\.k\.a\.|goes by|notes?|about)(?:\s*[:=]\s*|\s+(?=\S))/i.exec(seg.text);
    if (label && (/[:=]/.test(label[0]) || /^(?:works|nickname|aka|a\.k|goes)/i.test(label[1]))) {
      const rest = at(seg, label[0].length, seg.text.length), word = label[1].toLowerCase();
      const kind = word === "name" ? "name" : /^(?:comp|organ|empl|works)/.test(word) ? "company" : /^(?:nick|aka|a\.k|goes)/.test(word) ? "nickname" : /^(?:note|about)/.test(word) ? null : "role";
      if (rest.text && kind === "nickname" && !draft.nickname) { const bare = rest.text.replace(/^["'“‘]|["'”’]$/g, ""); const i = rest.text.indexOf(bare); put(kind, at(rest, i, i + bare.length)); return; }
      if (rest.text && kind && rest.text.length <= 80 && !draft[kind] && !(kind === "company" && NO_PLACE.test(rest.text))) { put(kind, rest); return; }
      if (kind === null && rest.text) { notes.push({ seg: rest, index }); return; }
    }

    // "Designer at Northwind", "at Northwind", "Asha at Northwind".
    const where = /(?:^|\s)(?:at\s+|@\s?)(?=\S)/i.exec(seg.text);
    if (where && !draft.company) {
      const rest = at(seg, where.index + where[0].length, seg.text.length), cutAt = rest.text.search(/\s(?:in|since|from|until|as|with|for)\s/i);
      const place = cutAt < 0 ? rest : at(rest, 0, cutAt), after = cutAt < 0 ? null : at(rest, cutAt, rest.text.length);
      const start = at(seg, 0, where.index), works = /(?:^|\s)(?:(?:he|she|they)\s+)?(?:works?|working|employed|is)(?:\s+as)?(?=\s|$)/i.exec(start.text);
      const said = works ? at(start, 0, works.index) : start, does = works ? at(start, works.index + works[0].length, start.text.length) : start;
      const role = roleAt(does.text);
      const fine = !NO_PLACE.test(place.text) && place.text.split(/\s+/).length <= 6 && place.text.length <= 80 && !some(start.text, NOT_WORK);
      let read = false;
      if (fine && role >= 0) {
        const name = at(does, 0, role), who = works ? said : name;
        const whoOk = !who.text || (!draft.name && putName(who));
        if (whoOk && !draft.role) { put("role", withoutArticle(at(does, role, does.text.length))); read = true; }
      } else if (fine && !does.text) read = !said.text || (!draft.name && putName(said));
      else if (fine && !works) {
        // No role that is known here. Before there is a name it is the name, and after that what they do: "Beekeeper at Northwind".
        if (!draft.name) read = putName(start);
        else if (!draft.role && looksLikeName(start.text) && start.text.split(/\s+/).length <= 4) { put("role", withoutArticle(start)); read = true; }
      }
      if (read) { put("company", trimStop(place)); if (after) note(after); return; }
      note();
      return;
    }

    const role = roleAt(seg.text), count = seg.text.split(/\s+/).length;
    if (role > 0 && !draft.name && !draft.role && count >= 3 && !isCompany(seg.text) && putName(at(seg, 0, role))) { put("role", at(seg, role, seg.text.length)); afterRole = index; return; }
    // One role word at the end of a name-like piece, before any name: "Asha Coach" is as likely a name.
    if (role >= 0 && !draft.role && !isCompany(seg.text) && (role === 0 || /^(?:my|our|the|an?|is|as)\b/i.test(seg.text) || (draft.name && count <= 6))) { put("role", trimStop(withoutArticle(seg))); afterRole = index; return; }
    if (!draft.company && (draft.name || COMPANY_END.test(seg.text)) && isCompany(seg.text)) { put("company", trimStop(seg)); return; }
    if (!draft.company && !evident && afterRole >= 0 && afterRole === index - 1 && !r.open.slice(segs[afterRole].to, seg.from).includes(CUT) && startsBig(seg.text) && count <= 5 && looksLikeName(seg.text) && !some(seg.text, KIN) && !DEPARTMENT.test(seg.text)) { put("company", trimStop(seg)); return; }
    // The name comes first, or with a capital: "asha@example.com, vegetarian" has none.
    if (!draft.name && (index === 0 ? !/[\p{L}\p{N}\uE000]/u.test(r.open.slice(0, seg.from)) || startsBig(seg.text) : startsBig(seg.text)) && putName(seg)) return;
    const wrapped = /^[("“'‘]([^()"“”'‘’]{1,40})[)"”'’]$/.exec(seg.text);
    if (wrapped && draft.name && !draft.nickname && !r.src.slice(0, seg.from).includes("\n") && isNickname(wrapped[1])) { put("nickname", at(seg, 1, seg.text.length - 1)); return; }
    note();
  });

  // Notes next to each other keep what was typed between them.
  const spans: { from: number; to: number; index: number }[] = [];
  for (const { seg, index } of notes.sort((a, b) => a.seg.from - b.seg.from)) {
    const last = spans[spans.length - 1];
    if (last && index >= 0 && last.index === index - 1 && !r.open.slice(last.to, seg.from).includes(CUT)) { last.to = seg.to; last.index = index; } else spans.push({ from: seg.from, to: seg.to, index });
  }
  let about = "", end = 0;
  for (const span of spans) {
    if (/[.!?]/.test(r.open[span.to] ?? "")) span.to++;
    r.part("about", span.from, span.to);
    const text = r.src.slice(span.from, span.to).split(/\r?\n/).map(oneLine).join("\n");
    about += about ? `${r.src.slice(end, span.from).includes("\n") ? "\n" : /[.!?]$/.test(about) ? " " : ", "}${text}` : text;
    end = span.to;
  }
  if (about) draft.about = about.slice(0, LIMITS.about);
}

/** Without a full stop at its end, unless a short form or an initial needs it: "Ravi K." */
function trimStop(seg: Seg): Seg {
  const word = /([\p{L}\p{M}]+)\.$/u.exec(seg.text)?.[1];
  return word && word.length >= 3 && !SHORT_FORMS.has(word.toLowerCase()) ? { from: seg.from, to: seg.to - 1, text: seg.text.slice(0, -1) } : seg;
}

function withoutArticle(seg: Seg): Seg {
  const m = /^(?:(?:is|as)\s+)?(?:my|our|the|an?)\s+(?=\S)/i.exec(seg.text);
  return m ? { from: seg.from + m[0].length, to: seg.to, text: seg.text.slice(m[0].length) } : seg;
}

/** What is in the brackets after a name is what they are called, unless it is a label, a pronoun, or more than a few words. */
function isNickname(s: string): boolean {
  const words = wordsOf(s);
  return /\p{L}/u.test(s) && !/\d|\//.test(s) && words.length > 0 && words.length <= 3 && !words.every((w) => PRONOUNS.has(w)) && !words.some((w) => ALL_LABELS.has(w) || PROSE.has(w)) && !/^(?:n[eé]e|ex|retired|deceased|late|formerly)\b/i.test(s) && roleAt(s) < 0;
}

/**
 * Reads what was typed or pasted. `today` is only used to tell a birthday from a day that is still to come. A part covers the
 * value itself: labels, brackets and "at" are outside it, and the "#" of a tag is inside. The name is empty when none is found.
 * Only the first `LIMITS.about` characters are read.
 */
export function readTyped(text: string, today: string): TypedRead {
  const r = new Reader(text.slice(0, LIMITS.about));
  const draft = { ...emptyDraft(), from: { kind: "typed" as const } };
  dropJunk(r);
  readTokens(r, draft);
  readTags(r, draft);
  readBirthday(r, draft, today);
  readPhones(r, draft);
  readAddresses(r, draft);
  readWords(r, draft);
  return { draft, parts: r.parts.sort((a, b) => a.from - b.from) };
}
