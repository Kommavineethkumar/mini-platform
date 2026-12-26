// "Open in Reader" for a PDF that is on the web: the one a tab shows, or the one a link leads to. Reader gets the file itself and
// saves it in the workspace (web.pdf, apps/reader/src/home/useWebPdf.ts); a PDF that was downloaded goes the other way
// (live.ts openDownloadInReader), from Downloads.
//
// This is a place the Browser sends tab data out (docs/design/cross-app-flow.md): the PDF's address goes to Reader, and the tab's
// id for Kin. So it follows the rule of every other exit: never from a private tab, whose rows are not shown and which is refused
// again here; and not from an agent's tab, which is not the person's reading. Shown only while Reader is installed and on.
import { computed, effect, signal } from "@preact/signals";
import { isPdfAddress, mayBePdf, PDF_PAGE_SCRIPT } from "./core/pdfPage";
import { isWebUrl } from "./core/url";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged, type PageActionSource } from "./integrations";
import { quietToast } from "./live";
import { isVisible, mini } from "./mini";
import { blockFor } from "./orgPolicy";
import { evalIn, pages } from "./pages";
import { tabs } from "./state";

export const READER_APP = "dev.mini.reader";
export const OPEN_PDF_LABEL = "Open in Reader";
export const OPEN_LINKED_PDF_LABEL = "Open PDF in Reader";
export const OPEN_PDF_ITEM = "menu:openPdf";
const PRIVATE = "Private pages are not shared with other apps.";

type RowTab = { id: string; url: string; private?: boolean; agent?: boolean };

// ---------------------------------------------------------------- is Reader here?

const reader = signal<{ workspace?: string; here: boolean }>({ here: false });
const FRESH_MS = 30_000;
let asked: { at: number; workspace?: string } | undefined;
const workspaceNow = (): string | undefined => mini.context?.workspace;

/** Look for Reader in the list of actions every app can read; absent and turned off look the same. Never throws. */
export async function lookForReader(maxAge = FRESH_MS): Promise<void> {
  const workspace = workspaceNow();
  if (asked && asked.workspace === workspace && Date.now() - asked.at < maxAge) return;
  const mine = { at: Date.now(), workspace };
  asked = mine;
  try {
    const list: unknown = await mini.actions.list({ apps: [READER_APP] });
    if (mine === asked) reader.value = { workspace, here: Array.isArray(list) && list.some((a) => (a as { appId?: unknown } | null)?.appId === READER_APP) };
  } catch { if (mine === asked) asked = undefined; }
}
const readerHere = (): boolean => reader.value.here && reader.value.workspace === workspaceNow();

// ---------------------------------------------------------------- does the tab show a PDF?

/** What the page in front said it is, for the visit it was asked in. */
const said = signal<{ source: PageActionSource; pdf: boolean } | null>(null);

/** The PDF a tab shows, by its address, or null. */
export function pdfInTab(tab: RowTab | null | undefined): string | null {
  if (!tab || tab.private || tab.agent || !isWebUrl(tab.url) || !readerHere()) return null;
  const s = said.value;
  const pdf = s && s.source.tabId === tab.id && s.source.url === tab.url ? s.pdf : isPdfAddress(tab.url);
  return pdf ? tab.url : null;
}
/** The PDF a link on a tab's page leads to, or null. */
export function pdfInLink(tab: RowTab | null | undefined, link: string | undefined): string | null {
  return tab && !tab.private && !tab.agent && readerHere() && isPdfAddress(link) ? link ?? null : null;
}

/** Ask the page in front what it is, once each time it has loaded, and only when its address has "pdf" in it. */
async function askPage(tabId: string): Promise<void> {
  const source = capturePageActionSource(tabId);
  if (!source || source.private) return;
  const type = await evalIn<unknown>(tabId, PDF_PAGE_SCRIPT).catch(() => "");
  // No answer (an engine that draws a PDF outside any page): the address stands.
  if (typeof type === "string" && type && isCurrentPageActionSource(source)) said.value = { source, pdf: /^application\/(x-)?pdf$/i.test(type) };
}

/** Know about Reader and the page in front before a menu opens or a line is drawn. */
export function startOpenPdf(): () => void {
  const offs = [
    mini.on("context", () => { void lookForReader(); }),
    mini.on("visibility", (visible: boolean) => { if (visible) void lookForReader(5_000); }),
  ];
  const front = computed(() => {
    const id = tabs.value.activeId, tab = tabs.value.tabs.find((t) => t.id === id), page = id ? pages.value[id] : undefined;
    return id && tab && !tab.private && !tab.agent && mayBePdf(tab.url) && page?.wvId && !page.loading ? `${id} ${page.loadCompletion ?? 0} ${tab.url}` : null;
  });
  const stop = effect(() => {
    const at = front.value;
    if (!at || !isVisible()) return;
    void lookForReader();
    void askPage(at.slice(0, at.indexOf(" ")));
  });
  const first = setTimeout(() => { if (isVisible()) void lookForReader(); }, 2500);
  return () => { stop(); clearTimeout(first); for (const off of offs) off?.(); };
}

// ---------------------------------------------------------------- the line above a PDF

/** The PDFs whose line the person put away, for as long as this Browser view is open. */
const hushed = signal<readonly string[]>([]);
export const pdfNoteFor = (tab: RowTab | null | undefined): string | null => { const url = pdfInTab(tab); return url && !hushed.value.includes(`${tab?.id} ${url}`) ? url : null; };
export const hushPdfNote = (tabId: string, url: string): void => { hushed.value = [`${tabId} ${url}`, ...hushed.value].slice(0, 100); };

// ---------------------------------------------------------------- the press

/** Hand the address of a PDF to Reader, on the person's press in that tab. `link`: one the page leads to, else the tab's own. */
export function openPdfInReader(tabId: string, link?: string, captured?: PageActionSource): void {
  const tab = tabs.peek().tabs.find((t) => t.id === tabId);
  if (!tab) return;
  if (tab.private) { quietToast(PRIVATE); return; }
  if (captured && !isCurrentPageActionSource(captured)) { quietToast(pageActionChanged); return; }
  const url = link ?? tab.url;
  if (tab.agent || !isWebUrl(url)) return;
  const no = blockFor(url);
  if (no) { quietToast(`${no.title}. ${no.text}`); return; }
  mini.ui.openView({ app: READER_APP, view: "main", slot: "pane", params: { web: { url, at: Date.now() }, kinFrom: tab.id } });
  if (!link) hushPdfNote(tab.id, tab.url);
}

/** Tests: forget what was learned. */
export function resetOpenPdf(): void { asked = undefined; reader.value = { here: false }; said.value = null; hushed.value = []; }
