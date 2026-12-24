// `browser.page.compare.v1` in words and keys: which saved page a check goes by when nobody gave it a watch ID, and what the
// page is called in a sentence. Pure.
import { sha256Hex } from "@mini/sdk/sha256";
import { hostOf } from "./url";

/** The name a page's saved text goes by, made from its address. The colon keeps it apart from every ID a caller can give. */
export const watchIdOf = (url: string): string => `url:${sha256Hex(url.trim().replace(/#.*$/, "")).slice(0, 32)}`;

/** "example.com/news": enough of an address to know the page by, on one line. The rest of it may hold a key or a name. */
export function pageName(url: string): string {
  let path = "";
  try { path = new URL(url).pathname.replace(/\/+$/, ""); } catch { /* the host alone */ }
  const name = `${hostOf(url) || "The page"}${path}`;
  return name.length > 80 ? `${name.slice(0, 79)}…` : name;
}
