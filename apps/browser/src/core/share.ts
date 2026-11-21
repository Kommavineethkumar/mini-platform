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

/** Who a page goes to: one teammate, through a Portal workspace that only the people listed can see. */
export type ShareRecipient = { name: string; workspaceId: string; workspaceName: string; members: string[] };

/**
 * "Send to a teammate": a Browser reference sent as a Portal snapshot (`POST /orgs/{org}/snapshots`), scoped
 * to a workspace so only its members can open it, with the link handed over in a direct message. The snapshot
 * is the saved part (link + excerpt). The page itself is never copied, so the teammate opens the live source
 * in their own browser, with their own sign-in. `confirm` is what the sender reads before anything is sent.
 */
export function teammateShare(
  page: { url: string; title?: string; excerpt?: string } | null | undefined,
  to: ShareRecipient,
): { confirm: string[]; request: { kind: "note"; title: string; visibility: "org"; workspaceId: string; content: string }; message: (link: string) => string } | null {
  const data = shareData(page, page?.excerpt);
  if (!data) return null;
  const title = data.title ?? data.url;
  const live = `a link to the live page “${title}” (${hostOf(data.url)})`;
  return {
    confirm: [
      data.excerpt ? `Sending: ${live}, with a saved excerpt of what you saw.` : `Sending: ${live}. Nothing from the page is saved.`,
      `To: ${to.name} — the snapshot opens only for members of ${to.workspaceName} (${to.members.join(", ")}).`,
      `The page is not copied. ${to.name} opens it in their own browser, which may ask them to sign in.`,
    ],
    request: {
      kind: "note",
      title,
      visibility: "org",
      workspaceId: to.workspaceId,
      content: `Link to a live page (not a copy): ${data.url}${data.excerpt ? `\n\nSaved excerpt, as shared:\n${data.excerpt}` : ""}`,
    },
    message: (link) => `Shared with you: “${title}”\n${link}`,
  };
}

/** A clip keeps its source and the selected text, including code whitespace. */
export function clipText(page: { title: string; url: string }, text: string): string {
  return `${page.title}\n${page.url}\n\n${text.trim()}`;
}
