// Rename tab: short names drawn only from the tab's own title and its site. "Quarterly report – Google Docs" offers "Quarterly report" and
// "Google Docs"; a long title with no separator offers its first few words. The site's own name
// (github.com offers "Github") comes last, when the title does not say it. Nothing is looked up and nothing is kept.
import { siteName } from "../core/icon";
import { tabName } from "../core/tabs";
import { displayHost, isWebUrl } from "../core/url";

const SEPARATOR = /\s+[-–—|·•:]\s+|\s*[|·•]\s*/u;
const MAX = 3;
const LONG = 32;
const WORDS = 4;

/** "Github" for https://github.com/…; "" for Mini's own pages, a bare address, this computer or a name in coded letters. */
export function siteSuggestion(url: string): string {
  if (!isWebUrl(url)) return "";
  const host = displayHost(url).replace(/:\d+$/, "");
  const name = siteName(host);
  if (!host.includes(".") || name === host || name.startsWith("xn--") || /^[\d.[]/.test(host)) return "";
  return name.charAt(0).toLocaleUpperCase() + name.slice(1);
}

export function renameSuggestions(title: string, url = ""): string[] {
  const whole = tabName(title);
  const site = siteSuggestion(url);
  if (!whole) return site ? [site] : [];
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
  // The site is always reachable: with three names from the title already, it takes the last one's place.
  const key = site.toLocaleLowerCase();
  if (site && !seen.has(key)) return [...out.slice(0, MAX - 1), site];
  return out;
}
