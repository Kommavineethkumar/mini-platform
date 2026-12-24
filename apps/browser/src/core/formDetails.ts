// "Fill in with my details": what the person saved (one or more sets, such as Home and Work) and how each detail is written into a
// field. Pure. The sets are stored values, so they are checked again on every read: known keys, plain text, bounded.
import { countryName, isCountry, regionOf } from "./formPlaces";

export const DETAIL_KEYS = ["given", "family", "email", "phone", "line1", "line2", "city", "region", "postcode", "country", "organization"] as const;
export type DetailKey = (typeof DETAIL_KEYS)[number];
export type DetailSet = { id: string; label: string } & Record<DetailKey, string>;
export interface MyDetails { v: 1; sets: DetailSet[] }

export const DETAIL_LIMITS = { sets: 4, label: 24, text: 200, id: 40 } as const;
export const NO_DETAILS: MyDetails = { v: 1, sets: [] };

/** One line of plain text: nothing a person cannot see (control and direction characters), and not longer than a field holds. */
const line = (v: unknown, max: number): string =>
  typeof v === "string" ? Array.from(v.slice(0, max * 8).replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").trim()).slice(0, max).join("").trim() : "";

export function cleanSet(raw: unknown): DetailSet | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = line(r.id, DETAIL_LIMITS.id);
  if (!id) return null;
  const out = { id, label: line(r.label, DETAIL_LIMITS.label) || "My details" } as DetailSet;
  for (const k of DETAIL_KEYS) out[k] = line(r[k], DETAIL_LIMITS.text);
  if (!isCountry(out.country)) out.country = "";
  return out;
}

export const isEmptySet = (s: DetailSet): boolean => DETAIL_KEYS.every((k) => !s[k]);

export function readDetails(raw: unknown): MyDetails {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { sets?: unknown }).sets) ? (raw as { sets: unknown[] }).sets : [];
  const sets: DetailSet[] = [];
  for (const one of list.slice(0, DETAIL_LIMITS.sets)) {
    const s = cleanSet(one);
    if (s && !isEmptySet(s) && !sets.some((x) => x.id === s.id)) sets.push(s);
  }
  return { v: 1, sets };
}

export const newSet = (id: string, label: string): DetailSet => cleanSet({ id, label }) as DetailSet;

/** What stops a set from being saved, by field. An address with no @ would only be sent back by the site later. */
export function detailProblems(s: DetailSet): Partial<Record<DetailKey, string>> {
  return s.email && !/^[^\s@]+@[^\s@]+$/.test(s.email.trim()) ? { email: "Type an email address such as ann@example.com." } : {};
}

/** The parts of a form Mini fills in. */
export type FieldKind = "name" | "given" | "family" | "email" | "tel" | "telNational" | "organization" | "address" | "line1" | "line2" | "city" | "region" | "postcode" | "country";

/** A family name comes first, with no space, where the name is written in Chinese, Japanese or Korean characters. */
const EAST_ASIAN = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー\s]+$/u;
export function fullName(s: Pick<DetailSet, "given" | "family">): string {
  if (s.given && s.family && EAST_ASIAN.test(s.given + s.family)) return s.family + s.given;
  return [s.given, s.family].filter(Boolean).join(" ");
}

export interface FieldShape {
  /** The most characters the field takes, when it says. */
  max?: number;
  multiline?: boolean;
  /** `type="number"`: digits only. */
  digits?: boolean;
  /** The form has a field of its own for the second address line. */
  hasLine2?: boolean;
  /** The form has no field for the city or the postcode, so a large address box is meant for the whole address. */
  wholeAddress?: boolean;
}

const some = (...v: (string | undefined)[]) => [...new Set(v.filter((x): x is string => !!x))];
/** The national part of a number, where it can be known: as typed without a country code, or the ten digits after +1. */
function nationalPhone(phone: string): string {
  if (!phone.startsWith("+")) return phone;
  const d = phone.replace(/\D/g, "");
  return /^1\d{10}$/.test(d) ? d.slice(1) : "";
}

/** The ways to write a saved detail, the first that fits the field first. Empty: nothing saved for it. */
function writings(kind: FieldKind, s: DetailSet, f: FieldShape): string[] {
  switch (kind) {
    case "name": return some(fullName(s));
    case "given": case "family": case "email": case "organization": case "city": return some(s[kind]);
    case "tel": return some(s.phone, s.phone.replace(/(?!^\+)\D/g, ""), s.phone.replace(/\D/g, ""));
    case "telNational": { const n = nationalPhone(s.phone); return some(n, n.replace(/\D/g, "")); }
    case "address": {
      if (f.multiline) {
        const region = regionOf(s.region, s.country);
        const rest = f.wholeAddress ? [s.city, [region.code ?? region.name, s.postcode].filter(Boolean).join(" "), s.country && countryName(s.country)] : [];
        return s.line1 ? some([s.line1, s.line2, ...rest].filter(Boolean).join("\n")) : [];
      }
      return s.line1 ? some(f.hasLine2 ? s.line1 : [s.line1, s.line2].filter(Boolean).join(", "), s.line1) : [];
    }
    case "line1": return some(s.line1);
    case "line2": return some(s.line2);
    case "region": { const r = regionOf(s.region, s.country); return some(r.name, r.code); }
    case "postcode": return some(s.postcode, s.postcode.replace(/\s/g, ""));
    case "country": return s.country ? some(countryName(s.country), s.country) : [];
  }
}

/** What to write for `kind`: the texts that fit, best first; "blank" when nothing is saved for it; "nofit" when no way to write it fits. */
export function textsFor(kind: FieldKind, s: DetailSet, f: FieldShape = {}): string[] | "blank" | "nofit" {
  const all = writings(kind, s, f);
  if (!all.length) return "blank";
  const fit = all.filter((t) => (!f.max || t.length <= f.max) && (!f.digits || /^\d+$/.test(t)));
  return fit.length ? fit : "nofit";
}
