// "Add to People" beside a selection (docs/superpowers/specs/2026-11-26-lasso-design.md, part 2): whether the selected text
// plainly holds someone's contact details, and whether People is here to take it. Pure, and run on the selection the card
// already has: nothing is kept or sent, and People learns of the text only when the person presses the button.
//
// Strict on purpose. A button that shows for an order number is worse than one that stays away from an odd phone number, which
// can still go to People through "Send to…". What the text says about the person is People's to read (apps/people core/typed.ts).
import * as MINI from "@mini/types/appIds";
import type { LassoAction } from "./lassoActions";

const PEOPLE = MINI.people;
/** The built-in's id, kept in the person's saved shortcuts. */
export const ADD_PERSON = "add-person";
/** People's "Add to People" as an intent handler (`<appId>/view:<view>`, apps/people/manifest.json `share.text`). */
export const PEOPLE_ADD = `${MINI.people}/view:main`;
/** What Settings says of it. */
export const ADD_PERSON_SUMMARY = "Opens People's Add form with the selected text. Shows when the text has an email address or a phone number, and People is on.";

/** The built-in as it goes to People. One the person edited to go elsewhere is theirs, and shows like any other shortcut. */
export const isAddPerson = (a: LassoAction): boolean => a.id === ADD_PERSON && a.run.kind === "intent" && a.run.handler === PEOPLE_ADD;

/** What is read of an installed app here. */
interface Taker { id: string; enabled: boolean; manifest: { intents?: readonly { intent: string; view?: string }[] } }
/** People is installed, on, and takes text. Never for text selected in People itself: the host leaves the sender out too. */
export const peopleTakes = (apps: readonly Taker[], from: string): boolean =>
  from !== PEOPLE && apps.some((a) => a.id === PEOPLE && a.enabled && !!a.manifest.intents?.some((d) => d.intent === "share.text" && d.view === "main"));

const MAX_TEXT = 600, MAX_LINES = 12;
/** More than this is a list of people, not one person. */
const MAX_EMAILS = 3, MAX_PHONES = 4;

const URLS = /\b(?:[a-z][a-z0-9+.-]{1,12}:\/\/|www\.)\S+/gi;
/** Code, a command or data: an address in it is a value, not a person. */
const CODE = /[{}`\\]|=>|\w\(\)|"\s?:|<\/|;[^\S\n]*$|(?:^|\s)[\w.[\]-]+ ?[=!]=? ?\S|^\s*(?:\$ |(?:sudo|ssh|scp|rsync|git|curl|npm|pip|docker) \S)/m;

const EMAILS = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}_%+'-][\p{L}\p{N}._%+'-]{0,63}@(?:[\p{L}\p{N}][\p{L}\p{N}-]{0,61}\.)+\p{L}{2,24}(?![\p{L}\p{N}_-]|:[\w.~-]*\/)/gu;
/** "logo@2x.png" is a file. */
const FILE_END = /\.(?:png|jpe?g|gif|svg|webp|js|ts|tsx|css|json|html|pdf)$/i;
/** Addresses nobody reads. */
const NO_ONE = /^(?:no|do[-_.]?not)[-_.]?reply|^(?:mailer-daemon|postmaster)@/i;

/** A run of digits and what stands between them in a phone number. Its digits and its marks never overlap, so it cannot be made slow. */
const NUMBERS = /[(+]{0,2}\d+(?:[ ()./-]{1,4}\d+)*/g;
const PHONE_WORD = "telephone|telefon|telefono|teléfono|téléphone|tel|tél|phone|ph|mobile|mobil|mob|móvil|portable|handy|cellphone|cell|whatsapp|call|direct|landline|fax|電話番号|電話|携帯電話|携帯";
/** The word just before a number that says it is one to call: "Tel.", "Phone no:", "Mobile (work):", "M:". */
const LABEL = new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:(?:${PHONE_WORD})\\.?(?: ?(?:no|nr|number)\\b\\.?)?(?: ?\\([\\p{L} ]{1,12}\\))? ?[:.–-]?|[tmpcdohw] ?:) ?$`, "iu");
const LABEL_WORDS = new RegExp(`(?<!\\p{L})(?:${PHONE_WORD}|e-?mail|mail|mailto|web|no|nr|number|ext|work|home|office)(?!\\p{L})`, "giu");
/** A word a little before a number that says it counts or names something else. */
const OTHER_NUMBER = /(?:(?:^|[^\p{L}])(?:order|invoice|inv|bill|receipt|ref|reference|tracking|awb|consignment|parcel|shipment|dhl|ups|fedex|usps|account|acct|acc|a\/c|iban|bic|swift|ifsc|upi|utr|txn|transaction|gstin?|vat|tax|pan|aadhaar|ssn|isbn|issn|ean|upc|sku|barcode|serial|s\/n|model|part|ticket|case|booking|pnr|policy|customer|member(?:ship)?|card|id|po|version|build|total|amount|price|rs|inr|usd|eur|gbp|jpy)(?:'s)?|rechnung\p{L}*|bestell\p{L}*|kunden\p{L}*|konto\p{L}*|steuer\p{L}*|sendung\p{L}*|注文番号|注文|請求書?番号|請求書?|追跡番号|口座番号)(?![\p{L}])[^\d\n]{0,14}$/iu;
const MONEY = /[$€£₹¥] ?$/;
const AFTER = /^(?:[A-Za-z0-9_%@=]|[,.:]\d| ?(?:[€$£₹¥%]|(?:usd|eur|inr|gbp|jpy|円)(?![A-Za-z])))/i;
const EXTENSION = /^ ?(?:x|ext\.?) ?\d{1,6}(?!\w)/i;

const DATE = /(?<!\d)(?:\d{1,2}([./-])\d{1,2}\1(?:19|20)\d\d|(?:19|20)\d\d([./-])\d{1,2}\2\d{1,2})(?!\d)/;
const FOUR_BYTES = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/** Numbers written the way people write them at home, by shape. A bare run of digits counts only where such numbers are written so. */
const NATIONAL: readonly RegExp[] = [
  /^(?:1[ .-]?)?(?:\([2-9]\d\d\) ?|[2-9]\d\d[ .-])[2-9]\d\d[ .-]\d{4}$/, // US and Canada: (415) 555-0142, 415.555.0142
  /^0?[6-9]\d{4}[ -]?\d{5}$/, // Indian mobiles: 98765 43210, 9876543210
  /^0?[6-9]\d(?:\d[ -]\d{3}[ -]\d{4}|\d\d[ -]\d{3}[ -]\d{3})$/, // the same in threes: 987-654-3210, 9876 543 210
  /^0[1-9]([ .-])\d\d(?:\1\d\d){3}$/, // in pairs: 01 23 45 67 89
  /^\(?0[1-9]\d{0,4}\)?(?: ?[/-] ?| ?)\d{3,8}(?:[ -]\d{2,5}){0,3}$/, // with the 0 in front: 030 1234567, 0171/1234567, 03-1234-5678, (080) 2345 6789
  /^\(?0[1-9]\d{1,4}\)?(?: ?[/-] ?| )\d\d(?:[ -]\d\d){2,3}$/, // 0711 12 34 56
];

function isPhone(number: string, labelled: boolean, otherNumber: boolean): boolean {
  const digits = number.replace(/\D/g, "").length;
  if (digits < 8 || digits > 15 || DATE.test(number) || FOUR_BYTES.test(number)) return false;
  if (/^\(?\+[1-9]/.test(number) || /^00[1-9]\d{0,2}[ (/-]/.test(number)) return true;
  if (labelled) return true;
  return !otherNumber && digits >= 9 && digits <= 12 && NATIONAL.some((shape) => shape.test(number));
}

/** The phone numbers in `text`, and `text` without them. */
function takePhones(text: string): { count: number; rest: string } {
  let count = 0;
  const rest = text.replace(NUMBERS, (whole: string, at: number) => {
    const line = text.slice(Math.max(0, at - 40), at).split("\n").pop() ?? "", next = text.slice(at + whole.length, at + whole.length + 12);
    const labelled = LABEL.test(line);
    // Part of a longer word or number ("INV-2026", "10:30", "1,234"), or money.
    if (/[A-Za-z0-9_#@=]$|\d[.,:]$/.test(line) || MONEY.test(line) || (!labelled && /[A-Za-z0-9][-/]$/.test(line))) return whole;
    if (AFTER.test(next) && !EXTENSION.test(next)) return whole;
    const other = OTHER_NUMBER.test(line);
    // Two numbers with a slash or a dash between them: "98765 43210 / 98400 12345".
    const found = isPhone(whole, labelled, other) ? 1 : whole.split(/ ?\/ ?| - /).filter((n, i, all) => all.length > 1 && isPhone(n, labelled && i === 0, other)).length;
    count += found;
    return found ? " " : whole;
  });
  return { count, rest };
}

/** The selected text plainly holds someone's contact details: short, an email address or a phone number, and some words besides. */
export function aboutPerson(selected: string): boolean {
  if (selected.length > MAX_TEXT * 2) return false; // no need to look closer at a page
  // Full-width digits and marks as plain ones, one kind of dash, one space (a wide gap between numbers is two columns).
  const text = selected.normalize("NFKC").replace(/\r\n?/g, "\n").replace(/[‐-―−]/g, "-").replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "")
    .replace(/(?<=\d)[^\S\n]{2,}(?=\d)|(?<=\d)\t(?=\d)/g, "\n").replace(/[^\S\n]+/g, " ").trim();
  if (text.length >= MAX_TEXT || text.split("\n").filter((l) => l.trim()).length > MAX_LINES) return false;
  const open = text.replace(URLS, " ");
  if (CODE.test(open)) return false;
  let emails = 0;
  const noEmails = open.replace(EMAILS, (address) => { if (!FILE_END.test(address) && !NO_ONE.test(address)) emails++; return " "; });
  const { count: phones, rest } = takePhones(noEmails);
  if ((!emails && !phones) || emails > MAX_EMAILS || phones > MAX_PHONES) return false;
  // Something besides the details and their labels: a name, usually. One character can be a whole name in Chinese or Japanese.
  return /\p{L}[\p{L}\p{M}]|\p{Script=Han}/u.test(rest.replace(LABEL_WORDS, " "));
}
