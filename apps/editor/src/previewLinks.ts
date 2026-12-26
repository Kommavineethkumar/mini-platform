// Links in the Markdown preview that stay in the workspace: to another file ("notes/trip.md", "../plan.md#dates") and to a
// heading ("#dates"). Pure: App.tsx opens the file and moves the page.
import { dirname } from "./paths";

/** The address as a link inside the workspace, or null for anything with a scheme of its own ("javascript:") or a host ("//x"). */
export function localHref(href: string): string | null {
  const s = href.trim();
  return s && s !== "#" && !/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[\\/]{2}/.test(s) && !s.includes("\0") ? s : null;
}

const plain = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/** Where `href` in the file `from` goes: a path from the workspace folder ("" for this file itself) and a heading. Null when it leaves the folder. */
export function resolveLink(from: string, href: string): { path: string; heading: string } | null {
  const hash = href.indexOf("#"), before = hash < 0 ? href : href.slice(0, hash);
  const file = plain(before.split("?")[0] ?? "").replace(/\\/g, "/"), heading = hash < 0 ? "" : plain(href.slice(hash + 1));
  if (!file) return { path: "", heading };
  const out = file.startsWith("/") ? [] : dirname(from).split("/").filter(Boolean);
  for (const part of file.split("/")) {
    if (!part || part === ".") continue;
    if (part !== "..") out.push(part);
    else if (out.pop() === undefined) return null;
  }
  const path = out.join("/");
  return path ? { path: path === from ? "" : path, heading } : null;
}

/** A heading's name in a link, as GitHub and most Markdown tools write it: "What's new?" is "whats-new". */
export const slugOf = (words: string): string => words.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");

/** Which of a page's headings a link names. The second of two alike is "dates-1". -1 when none is. */
export function headingAt(headings: readonly string[], wanted: string): number {
  const name = wanted.toLowerCase(), seen = new Map<string, number>();
  return headings.findIndex((words) => {
    const slug = slugOf(words), n = seen.get(slug) ?? 0;
    seen.set(slug, n + 1);
    return (n ? `${slug}-${n}` : slug) === name;
  });
}
