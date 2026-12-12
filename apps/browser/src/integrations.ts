import { mini } from "./mini";
import { evalIn, pages } from "./pages";
import { tabs } from "./state";
import { clipText } from "./core/share";
import { citedPageOf, citedTabOf } from "./core/kinCited";
import { quietToast } from "./live";

export const readPageSelection = (tabId: string) => evalIn<string>(tabId, 'String(window.getSelection?.() ?? "").trim().slice(0, 4000)');
export type PageAction = "askPage" | "askSelection" | "notePage" | "noteSelection" | "editor" | "recipe" | "speak";
export function capturePageActionSource(tabId: string) {
  const tab = tabs.value.tabs.find(t => t.id === tabId);
  if (!tab) return undefined;
  const page = pages.value[tabId];
  const { account, workspace, project } = mini.context ?? {};
  return {
    tabId, url: tab.url, private: !!tab.private, wvId: page?.wvId, loading: !!page?.loading,
    loadStart: page?.loadStart, loadCompletion: page?.loadCompletion, account, workspace, project,
  };
}
export type PageActionSource = NonNullable<ReturnType<typeof capturePageActionSource>>;
export function isCurrentPageActionSource(source: PageActionSource) {
  const now = capturePageActionSource(source.tabId);
  // A reload can preserve both URL and webview ID while replacing the document.
  return !!now && Object.keys(source).every(key => now[key as keyof PageActionSource] === source[key as keyof PageActionSource]);
}
export const pageActionChanged = "The page or workspace changed. Select the content again.";

export async function sharePageAction(tabId: string, action: PageAction, selected?: string, captured?: PageActionSource) {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  // A private page is never handed to another app: its address, title and text would outlive the private tab in the
  // Agent's chat, the Notes or the Editor's draft. Nothing is read from the page either.
  if (tab.private) { quietToast("Private pages are not shared with other apps."); return; }
  const source = captured ?? capturePageActionSource(tabId);
  if (!source || source.tabId !== tabId || !isCurrentPageActionSource(source)) { quietToast(pageActionChanged); return; }
  try {
    if (action === "recipe") { mini.ui.openView({ app: "dev.mini.recipes", view: "main", slot: "pane", params: { recipeId: "summarise-page", inputs: { url: tab.url } } }); return; }
    if (source.loading) { quietToast("Wait for this page to finish loading before sharing."); return; }
    const title = tab.title || tab.url;
    const text = action === "askPage" || action === "notePage"
      ? await evalIn<string>(tabId, 'String(document.body?.innerText ?? "").slice(0, 4000)').catch(() => "") : selected ?? await readPageSelection(tabId).catch(() => "");
    if (!isCurrentPageActionSource(source)) { quietToast(pageActionChanged); return; }
    if (["askSelection", "noteSelection", "editor", "speak"].includes(action) && !text) { quietToast("Select some text on the page first."); return; }
    if (action === "speak") {
      if (text.length > 2000) { quietToast("Select up to 2,000 characters to read aloud."); return; }
      try { await mini.call("voice.speak.v1", { text }); } catch { quietToast("Voice is unavailable right now."); }
      return;
    }
    if (action === "editor") { mini.ui.openView({ app: "dev.mini.editor", view: "main", slot: "pane", params: { draft: { text, title, sourceUrl: tab.url } } }); return; }
    // Kin: a page or selection saved to Notes names its tab (the id), so the note cites it and the tab shows "Cited in" the
    // note, and the page the tab shows now (origin and path), so the rail says so only while the tab still shows it; an
    // agent-driven tab is saved with no link (core/kinCited.ts).
    const kinFrom = citedTabOf(tab);
    const kinPage = kinFrom ? citedPageOf(tab) : undefined;
    const result = action === "askPage" || action === "askSelection"
      ? await mini.intents.send({ intent: "ask.agent", data: { prompt: action === "askPage" ? `Help me understand ${title}` : `Explain this selection from ${title}`, attachments: [{ kind: "page", title, url: tab.url, text }] } })
      : await mini.intents.send({ intent: "create.note", data: { title, text: clipText({ title, url: tab.url }, text), ...(kinFrom ? { kinFrom } : {}), ...(kinPage ? { kinPage } : {}) } });
    if (!result.ok && result.status === "error") quietToast(result.error?.message ?? "No app is available for this action.");
  } catch (e) { quietToast((e as Error).message); }
}
