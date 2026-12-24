// What is typed in the link field, as the place a link goes to: a web or mail address, or a note. No view.
import { safeUrl } from "../core";
import type { Target } from "./model";

const EMAIL = /^[^\s@/:]+@[^\s@/:]+\.[^\s@/:.]{2,}$/;
const DOMAIN = /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,}(?::\d+)?(?:[/?#]\S*)?$/u;
const LOCAL = /^localhost(?::\d+)?(?:[/?#]\S*)?$/i;

/** The address in `typed`, whole and safe to press, or null. "example.com" and "maya@example.com" need nothing before them. */
export function addressIn(typed: string): string | null {
  const s = typed.trim().replace(/^<|>$/g, "");
  const full = /^(?:https?:|mailto:)/i.test(s) ? s : EMAIL.test(s) ? `mailto:${s}` : DOMAIN.test(s) ? `https://${s}` : LOCAL.test(s) ? `http://${s}` : "";
  // A bracket would end the link early.
  return safeUrl(full)?.replace(/\(/g, "%28").replace(/\)/g, "%29") ?? null;
}

/** Where `typed` goes: `[[a note]]`, an address, or the title of a note there is. */
export function targetIn(typed: string, titles: readonly string[]): Target | null {
  const s = typed.trim(), note = /^\[\[([^[\]|\n]+)(?:\]\])?$/.exec(s)?.[1]?.trim();
  if (note) return { note: titles.find((t) => t.toLowerCase() === note.toLowerCase()) ?? note };
  const exact = titles.find((t) => t.trim().toLowerCase() === s.toLowerCase());
  if (exact && /^[^[\]|\n]+$/.test(exact)) return { note: exact.trim() };
  const url = addressIn(s);
  return url ? { url } : null;
}

/** What to look for among the titles, or "" for an address that is plainly one. */
export const titleQuery = (typed: string): string => (/^\s*(?:https?:|mailto:)/i.test(typed) ? "" : typed.replace(/^\s*\[\[/, "").replace(/\]\]\s*$/, "").trim());
