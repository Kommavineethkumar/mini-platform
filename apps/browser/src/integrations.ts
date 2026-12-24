import { sendBack, sendTextRequest, sendTo } from "@mini/sdk/sendTo";
import { shareData } from "./core/share";
import { mini } from "./mini";
import { evalIn, pages } from "./pages";
import { tabs } from "./state";
import { citedPageOf, citedTabOf } from "./core/kinCited";
import { quietToast } from "./live";
import { recipesFor } from "./recipeThis";
import { askCollecting, askCollectingSoon, collectingNote } from "./collectNote";

export const readPageSelection = (tabId: string) => evalIn<string>(tabId, 'String(window.getSelection?.() ?? "").trim().slice(0, 4000)');
/** How much of a page's text "Save page to Notes" reads for the sheet's "Whole page" choice. */
export const NOTE_PAGE_TEXT = 20_000;
export type PageAction = "askPage" | "askSelection" | "notePage" | "noteSelection" | "collectSelection" | "sendSelection" | "editor" | "recipe" | "speak";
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

/**
 * One key for the words selected on a page (`KEEP_PASSAGE_KEY`): into the note passages are collected in, or, before there is one, into
 * Notes' sheet, where the person picks it.
 */
export async function keepPassage(tabId: string, selected?: string): Promise<void> {
  const source = capturePageActionSource(tabId);
  if (source && !source.private) await askCollecting();
  await sharePageAction(tabId, collectingNote.peek() ? "collectSelection" : "noteSelection", selected || undefined, source);
}

export async function sharePageAction(tabId: string, action: PageAction, selected?: string, captured?: PageActionSource) {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  // A private page is never handed to another app: its address, title and text would outlive the private tab in the
  // Agent's chat, the Notes or the Editor's draft. Nothing is read from the page either.
  if (tab.private) { quietToast("Private pages are not shared with other apps."); return; }
  const source = captured ?? capturePageActionSource(tabId);
  if (!source || source.tabId !== tabId || !isCurrentPageActionSource(source)) { quietToast(pageActionChanged); return; }
  try {
    if (action === "recipe") { mini.ui.openView(recipesFor(tab)); return; }
    if (source.loading) { quietToast("Wait for this page to finish loading before sharing."); return; }
    const title = tab.title || tab.url;
    let text: string;
    if (action === "askPage") {
      const read = await evalIn<unknown>(tabId, 'String(document.body?.innerText ?? "").slice(0, 4000)').catch(() => undefined);
      if (typeof read !== "string") {
        quietToast(isCurrentPageActionSource(source)
          ? "Browser couldn’t read this page for Agent. Try again after it loads, or ask about a selection."
          : pageActionChanged);
        return;
      }
      text = read;
    } else if (action === "notePage") {
      const read = await evalIn<unknown>(tabId, `String(document.body?.innerText ?? "").slice(0, ${NOTE_PAGE_TEXT})`).catch(() => undefined);
      if (typeof read !== "string") {
        quietToast(isCurrentPageActionSource(source)
          ? "Browser couldn’t read this page for Notes. Try again after it loads, or save a selection."
          : pageActionChanged);
        return;
      }
      text = read;
    } else {
      const read = selected ?? await readPageSelection(tabId).catch(() => undefined);
      if (typeof read !== "string") {
        quietToast(isCurrentPageActionSource(source)
          ? "Browser couldn’t read this selection. Try again, or select the text again."
          : pageActionChanged);
        return;
      }
      text = read;
    }
    if (!isCurrentPageActionSource(source)) { quietToast(pageActionChanged); return; }
    if (["askSelection", "noteSelection", "collectSelection", "sendSelection", "editor", "speak"].includes(action) && !text) { quietToast("Select some text on the page first."); return; }
    if (action === "speak") {
      if (text.length > 2000) { quietToast("Select up to 2,000 characters to read aloud."); return; }
      try { await mini.call("voice.speak.v1", { text }); } catch { quietToast("Voice is unavailable right now."); }
      return;
    }
    if (action === "editor") { mini.ui.openView({ app: "dev.mini.editor", view: "main", slot: "pane", params: { draft: { text, title, sourceUrl: tab.url } } }); return; }
    if (action === "collectSelection") {
      // One press: the passage joins the note the row named. Mini's notice says where it went, or why it did not.
      const page = shareData(tab), note = collectingNote.peek();
      if (page && note) await mini.intents.send({ intent: "collect.text", data: { text, title: page.title, url: page.url, app: "Browser", note: note.id } });
      return;
    }
    if (action === "sendSelection") {
      // "Send to…": the selected words and the page they are from, as a highlight's own Send to… has them, to an app the person picks.
      const page = shareData(tab), req = sendTextRequest({ text, title });
      if (req && page) await sendTo(mini, { ...req, data: { ...req.data, url: page.url, sourceTitle: page.title, app: "Browser", ...sendBack({ view: "main", params: { url: page.url } }) } });
      return;
    }
    // Kin: a page or selection saved to Notes names its tab (the id), so the note cites it and the tab shows "Cited in" the
    // note, and the page the tab shows now (origin and path), so the rail says so only while the tab still shows it; an
    // agent-driven tab is saved with no link (core/kinCited.ts).
    const kinFrom = citedTabOf(tab);
    const kinPage = kinFrom ? citedPageOf(tab) : undefined;
    if (action === "notePage" || action === "noteSelection") {
      // "Save to Notes": Notes' capture sheet opens with what was read, and nothing is saved until the person presses Save
      // there. They choose what is kept (the selection as a clip, a bookmark, the page's text) and which note it goes to.
      // The shell stamps `kinFrom` with this app's id, so Notes knows the tab is the Browser's.
      const capture = action === "notePage"
        ? { url: tab.url, title, text, ...(text.length >= NOTE_PAGE_TEXT ? { textCut: true } : {}), app: "Browser", prefer: "page" }
        : { url: tab.url, title, selection: text, app: "Browser", prefer: "clip" };
      mini.ui.openView({ app: "dev.mini.notes", view: "capture", slot: "pane", params: { capture, ...(kinFrom ? { kinFrom } : {}), ...(kinPage ? { kinPage } : {}) } });
      askCollectingSoon();
      return;
    }
    const result = await mini.intents.send({ intent: "ask.agent", data: { prompt: action === "askPage" ? `Help me understand ${title}` : `Explain this selection from ${title}`, attachments: [{ kind: "page", title, url: tab.url, text }] } });
    if (!result.ok) {
      if (result.status === "none") quietToast("No Agent app is available for this action.");
      else if (result.status === "denied") quietToast(result.error?.message ?? "Browser wasn’t allowed to hand this to Agent.");
      else if (result.status === "error") quietToast(result.error?.message ?? "No app is available for this action.");
    }
  } catch (e) { quietToast((e as Error).message); }
}
