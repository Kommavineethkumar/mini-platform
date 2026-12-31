// The rest of the places people ask the time of. The shared list (`@mini/types/zones`) knows abbreviations, IANA names and the big
// cities; here are the cities that share another one's clock, the countries that have a single one, and names written with their
// accents. A country with several clocks (the US, Canada, Australia, Brazil …) is left out: any one answer would be a guess. Pure.
import { resolveZone, titleCase, type Zone } from "@mini/types/zones";

const SHARED: Record<string, string> = {
  "America/New_York": "boston|miami|atlanta|philadelphia|washington|washington dc|baltimore|pittsburgh|charlotte|orlando|tampa|cleveland|brooklyn",
  "America/Chicago": "dallas|houston|austin|san antonio|minneapolis|new orleans|nashville|st louis|milwaukee|kansas city",
  "America/Denver": "salt lake city|albuquerque|boulder",
  "America/Los_Angeles": "san diego|las vegas|portland|san jose|oakland|sacramento|palo alto|silicon valley",
  "America/Toronto": "ottawa|montreal|quebec|quebec city", "America/Vancouver": "victoria bc", "America/Edmonton": "calgary",
  "America/Sao_Paulo": "rio de janeiro|brasilia", "America/Mexico_City": "guadalajara", "America/Bogota": "colombia|medellin", "America/Lima": "peru", "America/Argentina/Buenos_Aires": "argentina",
  "Europe/London": "uk|united kingdom|england|scotland|wales|great britain|britain|manchester|birmingham|edinburgh|glasgow|liverpool|leeds|cambridge|oxford",
  "Europe/Dublin": "ireland", "Europe/Paris": "france|lyon|marseille|toulouse",
  "Europe/Berlin": "germany|munich|munchen|muenchen|hamburg|frankfurt|cologne|koln|stuttgart|dusseldorf|leipzig",
  "Europe/Rome": "italy|milan|milano|naples|florence|venice|turin", "Europe/Amsterdam": "netherlands|the netherlands|holland|rotterdam|the hague|utrecht|eindhoven",
  "Europe/Brussels": "belgium|antwerp", "Europe/Zurich": "switzerland|geneva|basel|bern|lausanne", "Europe/Vienna": "austria|wien", "Europe/Madrid": "barcelona|valencia|seville", "Europe/Lisbon": "porto",
  "Europe/Stockholm": "sweden|gothenburg|malmo", "Europe/Oslo": "norway|bergen", "Europe/Copenhagen": "denmark", "Europe/Helsinki": "finland", "Europe/Warsaw": "poland|krakow|gdansk|wroclaw",
  "Europe/Prague": "czechia|czech republic|brno", "Europe/Budapest": "hungary", "Europe/Bucharest": "romania", "Europe/Sofia": "bulgaria", "Europe/Athens": "greece", "Europe/Kiev": "kyiv|ukraine|lviv|odesa|kharkiv",
  "Europe/Istanbul": "turkey|turkiye|ankara", "Europe/Moscow": "st petersburg|saint petersburg",
  "Asia/Kolkata": "hyderabad|pune|ahmedabad|jaipur|surat|lucknow|kochi|goa|gurgaon|gurugram|noida|calcutta|bombay|madras|visakhapatnam|vizag|vijayawada", "Asia/Colombo": "sri lanka", "Asia/Kathmandu": "nepal", "Asia/Dhaka": "bangladesh", "Asia/Karachi": "pakistan|lahore|islamabad",
  "Asia/Dubai": "uae|united arab emirates|abu dhabi|sharjah", "Asia/Riyadh": "saudi arabia|jeddah|mecca", "Asia/Qatar": "doha", "Asia/Jerusalem": "israel|tel aviv", "Africa/Cairo": "egypt|alexandria",
  "Asia/Shanghai": "china|shenzhen|guangzhou|hangzhou|chengdu|wuhan", "Asia/Taipei": "taiwan", "Asia/Tokyo": "japan|osaka|kyoto|yokohama|nagoya|sapporo|fukuoka", "Asia/Seoul": "korea|south korea|busan",
  "Asia/Bangkok": "thailand|phuket|chiang mai", "Asia/Ho_Chi_Minh": "vietnam|hanoi|ho chi minh city|saigon", "Asia/Manila": "philippines|cebu", "Asia/Kuala_Lumpur": "malaysia|penang", "Asia/Makassar": "bali",
  "Australia/Sydney": "canberra", "Australia/Brisbane": "gold coast", "Pacific/Auckland": "new zealand|wellington|christchurch", "Pacific/Honolulu": "hawaii",
  "Africa/Lagos": "nigeria|abuja", "Africa/Nairobi": "kenya", "Africa/Johannesburg": "south africa|cape town|durban|pretoria", "Africa/Accra": "ghana", "Africa/Casablanca": "morocco", "Africa/Addis_Ababa": "ethiopia",
};
export const ZONES: readonly string[] = Object.keys(SHARED);
const byName = new Map(Object.entries(SHARED).flatMap(([zone, names]) => names.split("|").map((n): [string, string] => [n, zone])));

const LETTER: Record<string, string> = { ø: "o", ł: "l", ß: "ss", ı: "i", đ: "d", æ: "ae" };
const plain = (s: string): string => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[øłßıđæ]/g, (c) => LETTER[c]).replace(/\s+/g, " ").trim();
const short = (key: string): boolean => /^(?:uk|uae)$/.test(key);
const named = (s: string): string => titleCase(s.trim().replace(/\s+/g, " ")).replace(/(^|\s)(\p{Ll})/gu, (_m, a: string, b: string) => a + b.toUpperCase());

/** A place from what a person types: all that the shared list knows, then the names above, with accents or without. */
export function placeZone(name: string): Zone | null {
  if (name.length > 40) return null;
  const known = resolveZone(name);
  if (known) return known;
  const key = plain(name), zone = byName.get(key) ?? resolveZone(key)?.zone;
  return zone ? { zone, label: short(key) ? key.toUpperCase() : named(name) } : null;
}
