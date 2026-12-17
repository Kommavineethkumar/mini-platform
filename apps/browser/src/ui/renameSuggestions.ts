// Rename tab: short names drawn only from the tab's own title. "Quarterly report – Google Docs" offers "Quarterly report" and
// "Google Docs"; a long title with no separator offers its first few words. Nothing is looked up and nothing is kept.
import { tabName } from "../core/tabs";

const SEPARATOR = /\s+[-–—|·•:]\s+|\s*[|·•]\s*/u;
const MAX = 3;
const LONG = 32;
const WORDS = 4;

export function renameSuggestions(title: string): string[] {
  const whole = tabName(title);
  if (!whole) return [];
  const seen = new Set([whole.toLocaleLowerCase()]);
  const out: string[] = [];
  const add = (v: string) => {
    const clean = tabName(v);
    const key = clean.toLocaleLowerCase();
    if (!clean || seen.has(key) || out.length >= MAX) return;
    seen.add(key);
    out.push(clean);
  };
  for (const part of whole.split(SEPARATOR)) add(part);
  if (!out.length && Array.from(whole).length > LONG) {
    const words = whole.split(" ");
    if (words.length > WORDS) add(words.slice(0, WORDS).join(" "));
  }
  return out;
}
