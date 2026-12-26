// "Add from this page" (Labs, `labsPageOffers`; docs/design/page-offers.md): from what a page answered (core/pageOffersScript.ts)
// to the things in it that another app keeps, and to exactly what is handed to that app. Pure.
//
// The answer comes from a page that may lie, be broken or be huge: everything is checked for its kind, stripped of markup, cut to a
// size, and only ever drawn or sent as plain text. Nothing is guessed. A date, a time or a name the page does not give stays empty,
// and the app that receives it asks. What the page shows people wins over what it says for search engines.
//
// What is sent is the data of the standard intents (docs/CONTRACT.md § 3.8), written so that the receivers' own forms fill in:
// Cookbook reads a recipe from its headings, People a card from its lines, Trips a place from "Venue:" and "Address:".
import { sourceUrl } from "@mini/sdk";
import type { IntentDataMap } from "@mini/types";
import type { PageBill } from "../shop/core/bill";
import { moneyText } from "./compareValues";
import { cellText, type PageTable } from "./pageTables";

export const OFFER_LIMITS = { events: 20, contacts: 12, places: 12, recipes: 5, tables: 20, title: 160, line: 300, about: 1500, ingredients: 100, steps: 60, step: 1000 } as const;

interface Named { title: string; /** The title stands on the page for people to see, so the way back can go to it. */ seen?: true }
export interface EventOffer extends Named {
  kind: "event";
  /** Unix ms when the page gives a zone; else the local time or day as the page writes it, `2026-03-28T10:00` or `2026-03-28`. */
  start?: number | string; end?: number | string;
  where?: string; about?: string;
  /** It is over, going by the day (or the time) it ends. */
  past?: true;
  status?: "cancelled" | "postponed";
  /** What the page shows and what it says for search engines are two different times; this is the one it shows. */
  shownTime?: true;
}
export interface RecipeOffer extends Named { kind: "recipe"; serves?: number; makes?: string; minutes?: number; ingredients: string[]; steps: string[]; about?: string }
/** `site`: the page's own address for them, when it is on the web. */
export interface ContactOffer extends Named { kind: "contact"; name?: string; role?: string; company?: string; emails: string[]; phones: string[]; address?: string; site?: string; business: boolean }
export interface PlaceOffer extends Named { kind: "place"; name?: string; sort: "stay" | "sight" | "venue"; address: string; phone?: string }
/** A subscription or a bill, as shop/core/bill.ts read it. Its title is the service. */
export interface BillOffer extends Named { kind: "bill"; bill: PageBill }
export interface TableOffer extends Named { kind: "table"; table: PageTable }
export type Offer = EventOffer | RecipeOffer | ContactOffer | PlaceOffer | BillOffer | TableOffer;
export type OfferKind = Offer["kind"];
/** The page they were read from. `url` is fit to hand on: no session, sign-in or campaign field. */
export interface OfferPage { url: string; title: string }
/** `more`: how many events were left out. */
export interface PageOffers { page: OfferPage; offers: Offer[]; more: number }

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null);
const all = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", deg: "°", frac12: "½", frac14: "¼", frac34: "¾" };
const code = (n: number): string => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "");
/** Page text as plain lines. Sites put markup into their data ("<p>Bring &amp; share</p>"): tags go, and entities become the letters they stand for. */
export function plainText(v: unknown, max: number): string {
  if (typeof v !== "string") return typeof v === "number" && Number.isFinite(v) ? String(v) : "";
  const s = v.slice(0, max * 4)
    .replace(/<(?:br|\/p|\/li|\/div|\/h[1-6])\b[^<>]{0,300}>/gi, "\n").replace(/<\/?[a-z!][^<>]{0,1000}>/gi, " ")
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}\d{0,2}));/gi, (was, dec, hex, name) => (dec ? code(Number(dec)) : hex ? code(Number.parseInt(hex, 16)) : ENTITY[String(name).toLowerCase()] ?? was));
  return cellText(s, max * 4).slice(0, max).trim();
}
const line = (v: unknown, max: number = OFFER_LIMITS.line): string => plainText(v, max).replace(/\s+/g, " ").trim();
const seenOf = (t: Rec): { seen?: true } => (t["@seen"] === 1 ? { seen: true } : {});
/** The words of a value that may be a text, a list or a thing with a name. */
const nameOf = (v: unknown, max?: number): string => { for (const x of all(v)) { const s = line(rec(x) ? rec(x)?.name : x, max); if (s) return s; } return ""; };
const fold = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const typesOf = (t: Rec): string[] => all(t["@type"]).filter((x): x is string => typeof x === "string").map((x) => x.replace(/^(?:https?:\/\/schema\.org\/|schema:)/, ""));
const webUrl = (v: unknown): string | undefined => sourceUrl(v) ?? undefined;

// ---------------------------------------------------------------- times

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:[.,]\d{1,9})?)?\s?(Z|[+-]\d{2}:?\d{2})?)?$/i;
/** `day` and `time` are what the page writes; `at` is the moment, known only with a zone. */
interface When { day: string; time?: string; at?: number }
/** A date as schema.org and `<time>` write it, or null. "28/3" and "next Saturday" are not read: they can mean two things. */
export function readWhen(v: unknown): When | null {
  const m = typeof v === "string" ? ISO.exec(v.trim()) : null;
  if (!m) return null;
  const [, y, mo, d, h, min, zone] = m, day = `${y}-${mo}-${d}`, real = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(real.getTime()) || real.toISOString().slice(0, 10) !== day || Number(y) < 1900) return null;
  if (h === undefined || min === undefined) return { day };
  if (Number(h) > 23 || Number(min) > 59) return null;
  const at = zone ? Date.parse(`${day}T${h}:${min}:00${zone.toUpperCase() === "Z" ? "Z" : zone.includes(":") ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`}`) : Number.NaN;
  return { day, time: `${h}:${min}`, ...(Number.isNaN(at) ? {} : { at }) };
}
const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const written = (w: When): number | string => w.at ?? (w.time ? `${w.day}T${w.time}` : w.day);
/** The moment on this device's clock: what "over" and "next" go by. A day alone starts at midnight. */
export const momentOf = (v: number | string): number => (typeof v === "number" ? v : new Date(v.includes("T") ? v : `${v}T00:00`).getTime());

/** Whether two times plainly are not the same: another moment, another day, or another hour where neither has a zone. */
function disagree(a: When, b: When): boolean {
  if (a.at !== undefined && b.at !== undefined) return a.at !== b.at;
  if (a.at === undefined && b.at === undefined) return a.day !== b.day || (!!a.time && !!b.time && a.time !== b.time);
  // One has a zone and the other does not: no two clocks on earth are further apart than this.
  const wall = (w: When) => Date.parse(`${w.day}T${w.time ?? "12:00"}Z`), at = (a.at ?? b.at) as number, other = a.at === undefined ? a : b;
  return Math.abs(at - wall(other)) > (other.time ? 14 : 26) * 3_600_000;
}
/** A start and an end that fit together. Midnight to midnight, or midnight and no end, is how sites write "a day, no time". */
function span(from: When | null, to: When | null): { start?: number | string; end?: number | string } {
  let a = from, b = to;
  if (!a) return {};
  if (a.time === "00:00" && (b?.time ?? "00:00") === "00:00") { a = { day: a.day }; b = b && { day: b.day }; }
  const start = written(a), end = b && !!b.time === !!a.time ? written(b) : undefined;
  // An end that is not later (the same day again, or a slip) says nothing.
  const fits = end !== undefined && typeof end === typeof start && momentOf(end) > momentOf(start);
  return { start, ...(fits ? { end } : {}) };
}

// ---------------------------------------------------------------- places and people

/** An address in one line, from a text or a schema.org PostalAddress. */
function addressOf(v: unknown): string {
  for (const x of all(v)) {
    const a = rec(x);
    if (!a) { const s = plainText(x, OFFER_LIMITS.line).split("\n").map((l) => l.trim().replace(/,$/, "")).filter(Boolean).join(", "); if (s) return s; continue; }
    const parts = [a.streetAddress, a.addressLocality, a.addressRegion, a.postalCode, a.addressCountry].map((p) => (typeof p === "string" ? addressOf(p) : nameOf(p, 120))).filter(Boolean);
    // A country alone is no address to go to.
    if (parts.length > 1 || a.streetAddress) return [...new Set(parts)].join(", ").slice(0, OFFER_LIMITS.line);
  }
  return "";
}
/** Where an event is: the place's name and address, or "Online" with the address on the web. */
function whereOf(v: unknown): string {
  const out: string[] = [];
  for (const x of all(v).slice(0, 4)) {
    const p = rec(x);
    if (!p) { const s = addressOf(x); if (s) out.push(s); continue; }
    if (typesOf(p).includes("VirtualLocation")) { const url = webUrl(p.url); out.push(url ? `Online, ${url}` : "Online"); continue; }
    const name = line(p.name), address = typesOf(p).includes("PostalAddress") ? addressOf(p) : addressOf(p.address);
    const both = name && address && !fold(address).includes(fold(name)) ? `${name}, ${address}` : address || name;
    if (both) out.push(both);
  }
  return [...new Set(out)].join("; ").slice(0, OFFER_LIMITS.line);
}

const MAIL = /^[^\s@<>"',;:()[\]\\]{1,64}@[^\s@<>"',;:()[\]\\]{1,190}\.[^\s@<>"',;:()[\]\\.]{2,63}$/;
const mailOf = (v: unknown): string => { const s = line(v, 300).replace(/^mailto:/i, "").split(/[?,]/)[0]?.trim() ?? ""; return MAIL.test(s) ? s : ""; };
const digits = (s: string): string => s.replace(/\D/g, "");
const phoneOf = (v: unknown): string => {
  const s = line(v, 80).replace(/^tel:/i, "").replace(/;.*$/, "").trim(), n = digits(s).length;
  return /^\+?[\d\s().\-/\u2010-\u2013]+$/.test(s) && n >= 5 && n <= 15 ? s : "";
};
/** The same line, written with and without the country in front. */
const samePhone = (a: string, b: string): boolean => { const x = digits(a), y = digits(b).replace(/^0+/, ""), z = x.replace(/^0+/, ""); return x === digits(b) || (Math.min(y.length, z.length) >= 7 && (z.endsWith(y) || y.endsWith(z))); };
const uniq = (list: string[], same: (a: string, b: string) => boolean): string[] => list.filter((x, i) => !!x && !list.slice(0, i).some((y) => same(x, y))).slice(0, 5);
const sameMail = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** What an app for trips calls it. Everything else with an address is a business, or simply somewhere. */
const STAY = /^(?:LodgingBusiness|Hotel|Motel|Resort|Hostel|BedAndBreakfast|VacationRental|Campground|Apartment|Accommodation)$/;
const SIGHT = /^(?:TouristAttraction|TouristDestination|Museum|ArtGallery|Park|Beach|Zoo|Aquarium|AmusementPark|LandmarksOrHistoricalBuildings|LandmarkOrHistoricalBuilding|PlaceOfWorship|Church|Mosque|HinduTemple|BuddhistTemple|Synagogue|Mountain|Waterfall|Castle|NationalPark)$/;
const VENUE = /^(?:Place|CivicStructure|EventVenue|MusicVenue|StadiumOrArena|PerformingArtsTheater|MovieTheater|Landform)$/;

function contactOf(t: Rec): ContactOffer | null {
  const points = all(t.contactPoint).map(rec).filter((p): p is Rec => !!p).slice(0, 5), person = typesOf(t).includes("Person");
  const name = line(t.name, 120) || (person ? line([t.givenName, t.familyName].filter((x) => typeof x === "string").join(" "), 120) : "");
  const emails = uniq([...all(t.email), ...points.flatMap((p) => all(p.email))].map(mailOf), sameMail), phones = uniq([...all(t.telephone), ...points.flatMap((p) => all(p.telephone))].map(phoneOf), samePhone);
  const role = nameOf(t.jobTitle, 120) || nameOf(t.hasOccupation, 120), company = person ? nameOf(t.worksFor, 120) || nameOf(t.affiliation, 120) : "", address = addressOf(t.address), site = all(t.url).map(webUrl).find(Boolean);
  if (!name) return null;
  // Every article names its author, and every shop itself: someone counts once there is a way to reach them, or the page is about them.
  if (!emails.length && !phones.length && !address && !(person && t["@main"] === 1 && (role || company))) return null;
  return { kind: "contact", title: name, name, emails, phones, business: !person, ...seenOf(t), ...(role ? { role } : {}), ...(company ? { company } : {}), ...(address ? { address } : {}), ...(site ? { site } : {}) };
}

// ---------------------------------------------------------------- recipes

/** "PT1H15M" and "P0DT45M" as minutes. */
function minutesOf(v: unknown): number {
  const m = /^P(?:(\d{1,3})D)?(?:T(?:(\d{1,3})H)?(?:(\d{1,4})M)?(?:\d+(?:\.\d+)?S)?)?$/i.exec(typeof v === "string" ? v.trim() : "");
  return m ? Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
}
/** The steps in order, from a text, a list of texts, HowToStep or HowToSection. */
function stepsOf(v: unknown, depth = 0): string[] {
  if (depth > 3) return [];
  return all(v).flatMap((x) => {
    const s = rec(x);
    if (!s) return plainText(x, OFFER_LIMITS.step * 4).split("\n").map((l) => l.replace(/^\s*(?:step\s*)?\d{1,2}\s*[.):]\s*/i, "").trim());
    return s.itemListElement ? stepsOf(s.itemListElement, depth + 1) : [line(s.text, OFFER_LIMITS.step) || line(s.name, OFFER_LIMITS.step)];
  }).map((l) => l.slice(0, OFFER_LIMITS.step)).filter(Boolean).slice(0, OFFER_LIMITS.steps);
}
function recipeOf(t: Rec): RecipeOffer | null {
  const title = line(t.name, OFFER_LIMITS.title);
  if (!title) return null;
  const said = [...all(t.recipeYield), ...all(t.yield)].map((y) => line(y, 60)).filter(Boolean);
  // "8" and "8 servings" are people; "1 tart" and "24 biscuits" are not.
  const serves = said.map((y) => Number(/^(?:serves\s+)?(\d{1,2})(?:\s*(?:servings?|portions?|people|persons?))?$/i.exec(y)?.[1] ?? 0)).find((n) => n > 0);
  const makes = said.find((y) => /\p{L}/u.test(y) && !/^serves\s+\d+$|^\d+\s*(?:servings?|portions?|people|persons?)$/i.test(y));
  const minutes = minutesOf(t.totalTime) || minutesOf(t.prepTime) + minutesOf(t.cookTime), about = line(t.description, 600);
  const ingredients = [...all(t.recipeIngredient), ...(t.recipeIngredient ? [] : all(t.ingredients))].map((i) => line(i, 200)).filter(Boolean).slice(0, OFFER_LIMITS.ingredients);
  return { kind: "recipe", title, ingredients, steps: stepsOf(t.recipeInstructions), ...seenOf(t), ...(serves ? { serves } : {}), ...(makes ? { makes } : {}), ...(minutes > 0 && minutes <= 14_400 ? { minutes } : {}), ...(about ? { about } : {}) };
}

// ---------------------------------------------------------------- the whole page

interface Shown { links: { mail: string; phone: string; text: string; name: string; role: string; block: number; foot: boolean }[]; addresses: { address: string; name: string; block: number; beside: boolean; foot: boolean }[] }

/** Words over a contact that name the part of the page, not who it is. */
const NO_NAME = /^(?:(?:contact|email|e-mail|mail|phone|call|telephone|tel|address|visit|find|write to|reach|follow|about|book|opening hours|location|questions?|enquiries|get in touch|contact details|contact information|kontakt|contacto|contatti|contatto|nous contacter|impressum)\b.{0,20})$/i;
const personName = (s: string): string => (s && !NO_NAME.test(s) && !/[@:]|https?/i.test(s) && !phoneOf(s) ? s : "");

/** `<address>` holds who to write to as often as where they are, so mail, phone and "By Ann" lines go, and what is left must look like a place. */
function shownAddress(text: string): string {
  const lines = plainText(text, 600).split("\n").map((l) => l.trim().replace(/,$/, "")).filter((l) => l && !l.includes("@") && !phoneOf(l.replace(/^[^\d+(]{0,20}[:.]\s*/, "")) && !/^(?:by|written by|posted by)\b/i.test(l) && !NO_NAME.test(l));
  const one = lines.join(", ");
  return one.length >= 8 && (/\d/.test(one) || one.split(",").length >= 3) ? one.slice(0, OFFER_LIMITS.line) : "";
}
function shownOf(raw: Rec): Shown {
  const num = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) ? v : -1);
  return {
    links: all(raw.links).slice(0, 60).flatMap((x) => {
      const l = rec(x), href = l && typeof l.href === "string" ? l.href : "";
      let to = "";
      try { to = decodeURIComponent(href); } catch { to = href; }
      const mail = /^mailto:/i.test(to) ? mailOf(to) : "", phone = /^tel:/i.test(to) ? phoneOf(to) : "";
      return l && (mail || phone) ? [{ mail, phone, text: line(l.text, 120), name: personName(line(l.name, 120)), role: line(l.role, 120), block: num(l.block), foot: l.foot === 1 }] : [];
    }),
    addresses: all(raw.addresses).slice(0, 20).flatMap((x) => { const a = rec(x), address = a ? shownAddress(typeof a.text === "string" ? a.text : "") : ""; return a && address ? [{ address, name: personName(line(a.name, 120)), block: num(a.block), beside: a.beside === 1, foot: a.foot === 1 }] : []; }),
  };
}
/** The people and businesses the page shows with a mail or phone link, one for each part of the page that holds them. */
function shownContacts(s: Shown, site: string, host: string): ContactOffer[] {
  return [...new Set(s.links.map((l) => l.block))].flatMap((block) => {
    const links = s.links.filter((l) => l.block === block), emails = uniq(links.map((l) => l.mail), sameMail);
    // A number as the page writes it for people reads better than the one behind the link.
    const phones = uniq(links.map((l) => (l.phone && phoneOf(l.text) && samePhone(l.text, l.phone) ? l.text : l.phone)), samePhone), address = s.addresses.find((a) => a.block === block)?.address;
    const linked = links.map((l) => (l.mail ? personName(l.text) : "")).find(Boolean) ?? "";
    // A nameless mail address at the site's own domain is the site's own.
    const own = !!site && emails.some((m) => { const d = m.split("@")[1]?.toLowerCase() ?? ""; return !!d && (host === d || host.endsWith(`.${d}`)); });
    const name = links.find((l) => l.name)?.name || (/\s/.test(linked) ? linked : "") || (own ? site : ""), role = links.find((l) => l.role && l.role !== name)?.role;
    const title = name || emails[0] || phones[0];
    return title ? [{ kind: "contact" as const, title, emails, phones, business: false, ...(links.some((l) => l.name && l.name === name) || (!!linked && linked === name) ? { seen: true as const } : {}), ...(name ? { name } : {}), ...(role ? { role } : {}), ...(address ? { address } : {}) }] : [];
  });
}
/** Hidden data about someone the page also shows: the page's own mail address and phone win where the two differ. */
function corrected(c: ContactOffer, shown: readonly ContactOffer[]): ContactOffer {
  const it = shown.find((s) => (s.name && fold(s.name) === fold(c.title)) || s.emails.some((m) => c.emails.some((n) => sameMail(m, n))) || s.phones.some((p) => c.phones.some((q) => samePhone(p, q))));
  if (!it) return c;
  return { ...c, emails: it.emails.length ? it.emails : c.emails, phones: it.phones.length ? it.phones : c.phones, ...(it.address ? { address: it.address } : {}), ...(!c.role && it.role ? { role: it.role } : {}) };
}

const STATUS = (v: unknown): EventOffer["status"] => { const s = all(v).map(String).join(" "); return /EventCancelled/i.test(s) ? "cancelled" : /EventPostponed/i.test(s) ? "postponed" : undefined; };

/** What a page answered, as things to hand on: checked, best first, each once. Null when it is no answer. */
export function readOffers(raw: unknown, tables: readonly PageTable[], now: number, bill: PageBill | null = null): (PageOffers & { url: string }) | null {
  const r = rec(raw);
  if (r?.v !== 1 || r.failed === true || typeof r.url !== "string") return null;
  const url = r.url.slice(0, 8192), page: OfferPage = { url: sourceUrl(url) ?? "", title: line(r.title, 200) }, h1 = line(r.h1, OFFER_LIMITS.title), site = line(r.site, 120);
  let host = "";
  try { host = new URL(url).hostname.toLowerCase(); } catch { /* no address: nothing is taken for the site's own */ }
  const things = all(r.things).slice(0, 200).map(rec).filter((t): t is Rec => !!t), shown = shownOf(r), today = localDay(now);

  // ---- events
  const isEvent = (t: Rec) => typesOf(t).some((x) => /Event$|^Festival$/.test(x));
  const dated = things.filter(isEvent).flatMap((t) => { const title = line(t.name, OFFER_LIMITS.title); return title ? [{ t, title, from: readWhen(t.startDate), to: readWhen(t.endDate), shownTime: false }] : []; });
  for (let i = dated.length - 1; i > 0; i--) if (dated.slice(0, i).some((e) => fold(e.title) === fold(dated[i]?.title ?? "") && JSON.stringify(e.from) === JSON.stringify(dated[i]?.from))) dated.splice(i, 1);
  // The times beside the main heading are about the one event of a page. One that has passed is more likely when the page was written.
  const times = all(r.times).slice(0, 6).map(readWhen).filter((w): w is When => !!w && (w.at !== undefined ? localDay(w.at) : w.day) >= today);
  const main = dated.length === 1 ? dated[0] : dated.find((e) => h1 && fold(e.title) === fold(h1));
  const [first, second] = times;
  if (first && main && (!main.from || disagree(main.from, first))) Object.assign(main, { from: first, to: second ?? null, shownTime: !!main.from });
  else if (first && !dated.length && h1) dated.push({ t: { "@seen": 1 }, title: h1, from: first, to: second ?? null, shownTime: false });
  const besideHeading = shown.addresses.find((a) => a.beside)?.address;
  const events = dated.map(({ t, title, from, to, shownTime }): EventOffer => {
    const s = span(from, to), where = whereOf(t.location) || (dated.length === 1 ? besideHeading ?? "" : ""), about = plainText(t.description, OFFER_LIMITS.about), status = STATUS(t.eventStatus), last = s.end ?? s.start;
    // A day alone is over when the day is; a time without an end, too: it may still be on.
    const over = last !== undefined && (typeof s.end === "number" || String(s.end ?? "").includes("T") ? momentOf(last) < now : (typeof last === "number" ? localDay(last) : last.slice(0, 10)) < today);
    return { kind: "event", title, ...s, ...seenOf(t), ...(where ? { where } : {}), ...(about ? { about } : {}), ...(over ? { past: true as const } : {}), ...(status ? { status } : {}), ...(shownTime ? { shownTime: true as const } : {}) };
  });
  const once = new Map<string, EventOffer>();
  for (const e of events) { const k = `${fold(e.title)}|${e.start === undefined ? "" : momentOf(e.start)}`; if (!once.has(k)) once.set(k, e); }
  // The next one first, then those with no date, then what is over, the latest first.
  const at = (e: EventOffer) => (e.start === undefined ? Number.MAX_SAFE_INTEGER : momentOf(e.start)), list = [...once.values()];
  const sorted = [...list.filter((e) => !e.past).sort((a, b) => at(a) - at(b)), ...list.filter((e) => e.past).sort((a, b) => at(b) - at(a))];

  // ---- recipes
  const recipes = things.filter((t) => typesOf(t).includes("Recipe")).map(recipeOf).filter((x): x is RecipeOffer => !!x).filter((x, i, l) => l.findIndex((y) => fold(y.title) === fold(x.title)) === i);

  // ---- people, businesses and places
  const inside = (address: string, s: string | undefined) => { const a = fold(address), b = fold(s ?? ""); return !!b && (b.includes(a) || a.includes(b)); };
  const seen = shownContacts(shown, site, host), contacts: ContactOffer[] = [], places: PlaceOffer[] = [];
  for (const t of things) {
    const types = typesOf(t);
    if (isEvent(t) || types.includes("Recipe")) continue;
    const sort = types.some((x) => STAY.test(x)) ? "stay" : types.some((x) => SIGHT.test(x)) ? "sight" : types.some((x) => VENUE.test(x)) ? "venue" : null, address = addressOf(t.address), name = line(t.name, 120);
    if (sort && address) { const phone = all(t.telephone).map(phoneOf).find(Boolean); if (!places.some((p) => fold(p.address) === fold(address)) && !sorted.some((e) => inside(address, e.where))) places.push({ kind: "place", title: name || address, sort, address, ...seenOf(t), ...(name ? { name } : {}), ...(phone ? { phone } : {}) }); continue; }
    // The company behind the site is on every one of its pages, in data nobody sees; it counts where the page shows it.
    const c = contactOf(t), kept = c && corrected(c, seen);
    if (!kept || (kept.business && t["@seen"] !== 1 && kept === c)) continue;
    if (!contacts.some((x) => fold(x.title) === fold(kept.title))) contacts.push(kept);
  }
  const known = (s: ContactOffer) => [...contacts].some((c) => s.emails.some((m) => c.emails.some((n) => sameMail(m, n))) || s.phones.some((p) => c.phones.some((q) => samePhone(p, q))) || (!!s.name && fold(s.name) === fold(c.title))) || places.some((p) => !!p.phone && s.phones.some((q) => samePhone(p.phone ?? "", q)));
  const body = new Set(shown.links.filter((l) => !l.foot).map((l) => l.block)), blocks = [...new Set(shown.links.map((l) => l.block))];
  const inBody = shownContacts({ ...shown, links: shown.links.filter((l) => body.has(l.block)) }, site, host);
  for (const s of inBody) if (!known(s)) contacts.push(s);
  // What stands at the foot of every page of a site is offered only when the page has nothing of its own.
  if (!contacts.length && !places.length && !sorted.length && !recipes.length && blocks.length) contacts.push(...seen.slice(0, 3));
  for (const a of shown.addresses) {
    if (a.foot && (sorted.length || recipes.length || contacts.length || places.length)) continue;
    if (contacts.some((c) => inside(a.address, c.address)) || places.some((p) => inside(a.address, p.address)) || sorted.some((e) => inside(a.address, e.where))) continue;
    places.push({ kind: "place", title: a.name || a.address, sort: "venue", address: a.address, ...(a.name ? { name: a.name, seen: true as const } : {}) });
  }

  const T = OFFER_LIMITS, offers: Offer[] = [...recipes.slice(0, T.recipes), ...sorted.slice(0, T.events), ...(bill ? [{ kind: "bill" as const, title: line(bill.title, 120) || page.title || host, bill }] : []), ...contacts.slice(0, T.contacts), ...places.slice(0, T.places), ...tables.slice(0, T.tables).map((table): TableOffer => ({ kind: "table", title: table.name, table }))];
  return { url, page, offers, more: Math.max(0, sorted.length - T.events) };
}

// ---------------------------------------------------------------- in words

const plural = (n: number, one: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;
const long = (m: number): string => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`);

/** "Sat 28 Mar, 10:00 to 12:00", with the year when it is not this one. */
export function whenLine(e: Pick<EventOffer, "start" | "end">, now: number, locale?: string): string {
  if (e.start === undefined) return "No date given on the page";
  const timed = (v: number | string) => typeof v === "number" || v.includes("T"), year = new Date(now).getFullYear();
  const day = (v: number | string) => { const d = new Date(momentOf(v)); return new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() === year ? {} : { year: "numeric" }) }).format(d); };
  const time = (v: number | string) => new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(new Date(momentOf(v)));
  const a = day(e.start), from = timed(e.start) ? `${a}, ${time(e.start)}` : a;
  if (e.end === undefined) return timed(e.start) ? from : `${from}, no time given`;
  const b = day(e.end);
  return `${from} to ${timed(e.end) ? (b === a ? time(e.end) : `${b}, ${time(e.end)}`) : b}`;
}

const PERIOD = (p: { every: number; unit: string }): string => (p.every === 1 ? `every ${p.unit}` : `every ${p.every} ${p.unit}s`);
const paid = (p: { amount: number; currency: string; guessed?: true }): string => {
  let digits = 2;
  try { digits = new Intl.NumberFormat("en", { style: "currency", currency: p.currency }).resolvedOptions().maximumFractionDigits ?? 2; } catch { /* not a currency here */ }
  return moneyText(p.amount / 10 ** digits, p.currency);
};
/** What a bill's row says: one price in full, or how many there are to choose from in Bills. */
function billLines({ prices, due, next, said, trial }: PageBill, now: number, locale?: string): string[] {
  const [first] = prices, when = next ? whenLine({ start: next }, now, locale).replace(/, no time given$/, "") : said ?? "";
  return [
    first ? (prices.length === 1 ? `${paid(first)} ${PERIOD(first)}` : `${prices.length} prices on this page. You choose yours in Bills.`) : due ? `${paid(due)} to pay` : "",
    trial && "until" in trial ? `Free trial until ${when}` : when && (due ? `Due ${when}` : `Next payment ${when}`),
  ].filter((x): x is string => !!x);
}

/** The lines under a row's name. */
export function detailLines(o: Offer, now: number, locale?: string): string[] {
  switch (o.kind) {
    case "event": return [`${o.status === "cancelled" ? "Cancelled. " : o.status === "postponed" ? "Postponed. " : ""}${whenLine(o, now, locale)}`, ...(o.where ? [o.where] : []), ...(o.shownTime ? ["The page's hidden data says another time. This is the one the page shows."] : [])];
    case "recipe": return [[o.serves ? plural(o.serves, "serving") : o.makes ? `Makes ${o.makes}` : "", o.minutes ? long(o.minutes) : "", o.ingredients.length ? plural(o.ingredients.length, "ingredient") : ""].filter(Boolean).join(", ")].filter(Boolean);
    case "contact": return [[o.role, o.company].filter(Boolean).join(", "), [...o.emails, ...o.phones].filter((x) => x !== o.title).join(", "), o.address ?? ""].filter(Boolean);
    case "place": return o.name ? [o.address, ...(o.phone ? [o.phone] : [])] : o.phone ? [o.phone] : [];
    case "bill": return billLines(o.bill, now, locale);
    case "table": return [`${plural(o.table.columns.length, "column")}, ${plural(o.table.rows.length, "row")}${o.table.cut.rows || o.table.cut.cols ? ", cut to what Mini reads at once" : ""}`];
  }
}
/** Whether a row holds these words, for the filter. Accents and case do not matter. */
export function matches(o: Offer, typed: string, now: number): boolean {
  const flat = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase(), hay = flat([o.title, ...detailLines(o, now)].join(" "));
  return flat(typed).split(/\s+/).every((w) => hay.includes(w));
}

/** What an offer says as plain text: what Copy puts on the clipboard, and for recipes, people and places what the receiving app reads. */
export function offerText(o: Exclude<Offer, TableOffer>, page: OfferPage, now: number, locale?: string): string {
  switch (o.kind) {
    case "event": return [o.title, whenLine(o, now, locale), o.where, page.url].filter(Boolean).join("\n");
    case "recipe": return [
      o.title, ...(o.serves ? [`Serves ${o.serves}`] : []), ...(o.minutes ? [`Total time: ${o.minutes} min`] : []), ...(page.url ? [`Source: ${page.url}`] : []),
      ...(o.ingredients.length ? ["", "Ingredients", ...o.ingredients.map((i) => `- ${i}`)] : []), ...(o.steps.length ? ["", "Method", ...o.steps.map((s, i) => `${i + 1}. ${s}`)] : []),
      // In the notes, so "1 tart" is not read as one person.
      ...(o.makes || o.about ? ["", "Notes", ...(o.makes ? [`Makes ${o.makes}`] : []), ...(o.about ? [o.about] : [])] : []),
    ].join("\n");
    case "contact": return [o.name, o.role, o.company, ...o.emails, ...o.phones.map((p) => `Phone: ${p}`), o.address && `Address: ${o.address}`, o.site ?? page.url].filter(Boolean).join("\n");
    case "bill": return [o.title, ...(o.bill.prices.length > 1 ? o.bill.prices.map((p) => `${p.plan ? `${p.plan}: ` : ""}${paid(p)} ${PERIOD(p)}`) : billLines(o.bill, now, locale).slice(0, 1)), ...billLines(o.bill, now, locale).slice(1), page.url].filter(Boolean).join("\n");
    case "place": return [o.name && `${{ stay: "Accommodation", sight: "Attraction", venue: "Venue" }[o.sort]}: ${o.name}`, `Address: ${o.address}`, o.phone && `Phone: ${o.phone}`, page.url].filter(Boolean).join("\n");
  }
}

// ---------------------------------------------------------------- what is sent

const utf8 = new TextEncoder();
/** `s` cut to a number of bytes, as the host counts them, never inside a character. */
export function cutBytes(s: string, max: number): string {
  if (utf8.encode(s).length <= max) return s;
  let out = "", n = 0;
  for (const c of s) { n += utf8.encode(c).length; if (n > max) break; out += c; }
  return out;
}
export type OfferSend =
  | { intent: "create.event"; data: IntentDataMap["create.event"] }
  /** What the bill's reader said, and the page (CONTRACT § 3.8). Bills opens its form with it. */
  | { intent: "create.bill"; data: PageBill & { url: string } }
  /** `url` and `app` say where the text is from: Cookbook and Notes read them. */
  | { intent: "share.text"; data: IntentDataMap["share.text"] & { url: string; app: string } }

/** The way back to the page at the thing's own words (CONTRACT § 3.8): the Browser's view params, never content of the page beyond its name. */
const back = (page: OfferPage, o: Offer) => ({ back: { view: "main", params: { url: page.url, ...(o.seen ? { quote: cutBytes(o.title, 600) } : {}) } } });

/**
 * What goes to the app that keeps such a thing: the intent, and exactly the fields its receivers read. Null for a table (no app takes
 * one from another app yet), a cancelled event, and a page with no address fit to hand on.
 */
export function sendOf(o: Offer, page: OfferPage, now: number, as: "own" | "place" = "own"): OfferSend | null {
  if (!page.url || o.kind === "table" || (o.kind === "event" && o.status === "cancelled")) return null;
  if (o.kind === "event") {
    const notes = [o.status === "postponed" ? "The page says this was postponed." : "", o.where ? `Where: ${o.where}` : "", o.about ?? "", `From: ${page.title ? `${page.title}, ` : ""}${page.url}`].filter(Boolean).join("\n\n");
    return { intent: "create.event", data: { title: cutBytes(o.title, 500), notes: cutBytes(notes, 20_000), ...(o.start !== undefined ? { start: o.start } : {}), ...(o.end !== undefined ? { end: o.end } : {}), url: page.url, ...back(page, o) } };
  }
  if (o.kind === "bill") return { intent: "create.bill", data: { ...o.bill, title: cutBytes(o.title, 500), url: page.url } };
  const it = as === "place" && o.kind === "contact" && o.address ? { kind: "place" as const, title: o.title, sort: "venue" as const, address: o.address, ...(o.name ? { name: o.name } : {}), ...(o.phones[0] ? { phone: o.phones[0] } : {}) } : o;
  return { intent: "share.text", data: { text: offerText(it, page, now), title: cutBytes(o.title, 500), url: page.url, app: "Browser", ...back(page, o) } };
}
