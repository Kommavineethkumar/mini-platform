// Intents the Browser sends and takes (CONTRACT § 3.8). Pure.
import { hostOf, isWebUrl } from "./url";

/** "Share page…": the `share.url` data for a tab, or null for pages that are not on the web (start page, history …). */
export function shareData(tab: { url: string; title?: string } | null | undefined, excerpt?: string): { url: string; title?: string; excerpt?: string } | null {
  if (!tab || !isWebUrl(tab.url)) return null;
  // Always a title: handlers such as "Add as a task" need one. The page's own, else its site.
  const title = (tab.title ?? "").trim() || hostOf(tab.url) || tab.url;
  const ex = (excerpt ?? "").replace(/\s+/g, " ").trim();
  return { url: tab.url, title: title.slice(0, 300), ...(ex ? { excerpt: ex.slice(0, 600) } : {}) };
}

/** The URL an `open.url` intent asks the Browser to open, when it is one the Browser shows (http, https). */
export function openUrlOf(intent: { intent: string; data: unknown } | null | undefined): string | null {
  if (!intent || intent.intent !== "open.url") return null;
  const url = (intent.data as { url?: unknown } | null)?.url;
  return typeof url === "string" && isWebUrl(url) ? url : null;
}

/** A clip keeps its source and the selected text, including code whitespace. */
export function clipText(page: { title: string; url: string }, text: string): string {
  return `${page.title}\n${page.url}\n\n${text.trim()}`;
}
