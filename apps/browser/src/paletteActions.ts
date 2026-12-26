// Command bar actions for the Browser's tab menus: Close unpinned tabs, Tidy inactive tabs, Mute or unmute this site, Let agents only read this page, Copy page
// link as Markdown, Point out selected words to the team, Back to the pinned page, New tab in this group, Reopen closed tabs, Switch to your last tab, Bookmark all tabs, Bookmark this group, Read page later, Read this group later, Watch this page, Watched pages, Pause or resume playing tabs, Translate page, Compare pages, Back to where this group came from, Open pages at a set time, Have a few pages ready, Notes on this video. They are
// manifest actions answered by the Browser view (ui/Main.tsx) and run what the menu rows run, so the Undo and Bring back toasts, the
// planner's refusals for private and agent tabs, and the double-press guards are the same. Nothing here reads or names a page.
import { MiniApiError, type UiHandlerCtx } from "@mini/sdk";
import { BOOKMARK_TABS_GROUP, BOOKMARK_TABS_WINDOW, READ_GROUP_LATER_ACTION, REOPEN_ALL_ACTION, TIDY_ACTION } from "./core/sidebar";
import { addFromPage, mayAdd, offersOn } from "./offersOpen";
import { canCompare, compareOn, openCompare } from "./compareOpen";
import { goBackFrom, openLinksOn } from "./groupBack";
import { closedTabsOn } from "./closedTabsLab";
import { canCloseUnpinned, closeUnpinnedWithUndo } from "./closeUndo";
import { toggleAllMedia } from "./media";
import { handleSidebarCommand } from "./sidebar";
import { engineInfoOfTab, pages } from "./pages";
import { siteMutedFor, siteMutes } from "./siteMute";
import { loadReadPages, readOnlyFor, readPages, setReadPage } from "./agentReadPages";
import { quietToast } from "./live";
import { recentTabs } from "./core/recentTabs";
import { PRIVATE_REFUSED, canReadLater, saveTabForLater } from "./readLater";
import { askPageSet } from "./pageSetAsk";
import { laterReadyAsk } from "./laterReady";
import { lookForSchedule, takesHere } from "./pageDates";
import { readPageAloud } from "./readAloud";
import { activeTab, settings, tabs } from "./state";
import { isAway } from "./core/place";
import { activate, newTab, switchableTabs } from "./tabActions";
import type { Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { canWatch, openWatched, watchTab } from "./watchPages";
import { canMakeApi, openApis, startApi } from "./websiteApi";
import { canUseData, dataAsk, openData } from "./websiteData";
import { readingOfTab, takeNotesBeside } from "./readingNote";
import { REFUSED, TEAM_CLOSED, askTeamPage, sendPage, teamPagesStatus, teamPlace } from "./teamPages";
import { teamOffer } from "./core/teamPages";
import { askTeamLink } from "./teamLinks";
import { askOldPage } from "./teamOld";
import { askTeamPassage } from "./teamPassages";
import { askSiteNote } from "./teamSites";
import { askTeamWatch } from "./teamWatches";
import { translateOn, translateTab } from "./translateLab";
import { mayNote, openVideoNotes, videoHere, videoNotesOn } from "./videoNotesGate";

export const PALETTE_ACTION_IDS = [
  "browser.tabs.closeUnpinned.v1", "browser.tabs.tidy.v1", "browser.site.mute.v1", "browser.page.agentsRead.v1", "browser.page.copyMarkdownLink.v1",
  "browser.tabs.reopenAll.v1", "browser.tabs.recent.v1", "browser.tabs.bookmarkAll.v1", "browser.tabs.bookmarkGroup.v1", "browser.tabs.backToPin.v1",
  "browser.tabs.newInGroup.v1", "browser.media.control.v1", "browser.page.readLater.v1", "browser.tabs.readGroupLater.v1", "browser.page.translate.v1", "browser.tabs.compare.v1", "browser.tabs.groupBack.v1", "browser.tabs.pageSet.v1", "browser.page.readAloud.v1", "browser.page.use.v1", "browser.page.takeNotes.v1", "browser.page.pointOut.v1",
  "browser.page.sendTeammate.v1", "browser.page.teamAdd.v1", "browser.page.teamWatch.v1", "browser.page.teamLink.v1", "browser.page.outOfDate.v1", "browser.site.teamNote.v1",
  "browser.page.watch.v1", "browser.watched.open.v1", "browser.page.data.v1", "browser.sitedata.open.v1", "browser.page.api.v1", "browser.siteapi.open.v1",
  "browser.video.notes.v1",
  "browser.readLater.ask.v1",
] as const;
type PaletteActionId = (typeof PALETTE_ACTION_IDS)[number];

const refuse = (text: string) => new MiniApiError("conflict", text);

/** The tab in front, when something on it may be shared with the team in front. Otherwise says why not. */
function forTeam(tab: Tab | null | undefined): Tab {
  if (!tab) throw refuse("Open a web page first.");
  if (tab.agent) throw refuse("This tab is the assistant's. Open the page in a tab of your own to share something about it.");
  const offer = teamOffer(tab);
  if (typeof offer === "string") throw refuse(REFUSED[offer]);
  if (teamPagesStatus.peek() === "none") throw refuse("Switch to a workspace or project you share with others first.");
  if (teamPlace.peek().readOnly) throw refuse("You can only look here, so you can't share anything with the team.");
  if (teamPagesStatus.peek() !== "ready") throw refuse(TEAM_CLOSED);
  return tab;
}

type Done = { ok: boolean } | { muted: boolean } | { readOnly: boolean };

/**
 * One command bar action. Failures are plain sentences the shell shows as they are. When it worked there is nothing for the shell to
 * add: each of these opens what it names, moves to it, or says in its own message how it went ("Reopened 3 tabs."). The empty
 * `message` tells the shell so; without it the command bar said "Point out selected words to the team: done." over a dialog
 * where nothing had been sent yet.
 */
export async function runPaletteAction(id: PaletteActionId, ctx?: UiHandlerCtx): Promise<Done & { message: "" }> {
  return { ...(await run(id, ctx)), message: "" };
}

async function run(id: PaletteActionId, ctx?: UiHandlerCtx): Promise<Done> {
  // Only the person at the command bar. Stricter than `openAction` on purpose: these close tabs and change site rules, so an
  // assistant, another app, an outside caller or the system is refused, and so is any call that belongs to a task.
  // A call with no context at all is the person (a direct call from the view itself).
  if ((ctx && ctx.actor?.kind !== "user") || ctx?.task) throw refuse("Only you can run this from the command bar.");
  const tab = activeTab.peek();
  switch (id) {
    case "browser.tabs.closeUnpinned.v1":
      if (!canCloseUnpinned()) throw refuse("There aren't two unpinned tabs to close.");
      return { ok: await closeUnpinnedWithUndo() };
    case "browser.tabs.tidy.v1":
      if (!tab) throw refuse("Open a tab first.");
      // The same switch the menu row waits for: with it off, nothing is ever tidy, and "Nothing to tidy." would only confuse.
      if (settings.peek().tidyAfterDays < 1) throw refuse("Turn on inactive tabs in Browser settings first.");
      await handleSidebarCommand("sidebar.action", { id: tab.id, action: TIDY_ACTION });
      return { ok: true };
    case "browser.site.mute.v1": {
      if (!tab) throw refuse("Open a web page first.");
      const muted = siteMutedFor(siteMutes.peek(), tab.url);
      await handleSidebarCommand("sidebar.action", { id: tab.id, action: muted ? "unmuteSite" : "muteSite" });
      return { muted: !muted };
    }
    case "browser.page.agentsRead.v1": {
      await loadReadPages();
      const r = await setReadPage(tab ?? undefined, !readOnlyFor(readPages.peek(), tab?.url)).catch((e: unknown) => { throw refuse((e as Error).message); });
      if (!r) throw refuse(tab?.private ? "Agents can't see a private tab, so there is nothing to mark." : "Open a web page first.");
      quietToast(r.on ? "Agents can only read this page now." : "Agents can use this page again, as your rules allow.");
      return { readOnly: r.on };
    }
    case "browser.page.copyMarkdownLink.v1":
      if (!tab) throw refuse("Open a web page first.");
      await handleSidebarCommand("sidebar.action", { id: tab.id, action: "copyMarkdownLink" });
      return { ok: true };
    case "browser.tabs.backToPin.v1":
      if (!tab) throw refuse("Open a tab first.");
      // A private or agent tab has no pinned page: the planner would call it "already there", which is wrong.
      if (!tab.pinned || !tab.home || tab.private || tab.agent) throw refuse("Pin this tab first.");
      if (!isAway(tab)) throw refuse("This tab is already on its pinned page.");
      await handleSidebarCommand("sidebar.action", { id: tab.id, action: "home" });
      return { ok: true };
    case "browser.page.readLater.v1":
      // Says for itself how it went, as the key and the menu row do; only what could never be saved is refused here.
      if (tab?.private) throw refuse(PRIVATE_REFUSED);
      if (!canReadLater(tab)) throw refuse("Open a web page first.");
      return { ok: await saveTabForLater(tab?.id) };
    case "browser.page.watch.v1":
      if (tab?.private) throw refuse("Private pages are never watched.");
      if (!canWatch(tab)) throw refuse("Open a web page first.");
      watchTab(tab);
      return { ok: true };
    case "browser.watched.open.v1":
      await openWatched();
      return { ok: true };
    case "browser.page.data.v1":
      if (tab?.private) throw refuse("Private pages are never kept for later.");
      if (!tab || !canUseData(tab)) throw refuse("Open a web page first.");
      dataAsk.value = { tabId: tab.id, url: tab.url, title: tab.title };
      return { ok: true };
    case "browser.page.api.v1":
      if (tab?.private) throw refuse("Private pages are never kept for later.");
      if (!tab || !canMakeApi(tab)) throw refuse("Open a web page first.");
      await startApi(tab);
      return { ok: true };
    case "browser.siteapi.open.v1":
      await openApis();
      return { ok: true };
    case "browser.sitedata.open.v1":
      await openData();
      return { ok: true };
    case "browser.page.readAloud.v1":
      // Says for itself why a page could not be read.
      if (tab?.private) throw refuse("Private pages are not shared with other apps.");
      if (!tab || !isWebUrl(tab.url)) throw refuse("Open a web page first.");
      await readPageAloud(tab.id);
      return { ok: true };
    case "browser.tabs.readGroupLater.v1":
      if (tab?.private) throw refuse(PRIVATE_REFUSED);
      if (!tab?.group) throw refuse("Put this tab in a group first.");
      await handleSidebarCommand("sidebar.action", { id: tab.id, action: READ_GROUP_LATER_ACTION });
      return { ok: true };
    case "browser.media.control.v1":
      await toggleAllMedia();
      return { ok: true };
    case "browser.page.translate.v1":
      if (!translateOn.peek()) throw refuse("Turn on Translate a page in Labs first.");
      if (!tab || !isWebUrl(tab.url)) throw refuse("Open a web page first.");
      if (tab.private) throw refuse("Mini never sends a private tab's text to a model.");
      if (tab.agent) throw refuse("This tab is the assistant's. Open the page in a tab of your own to translate it.");
      await translateTab(tab.id);
      return { ok: true };
    case "browser.tabs.newInGroup.v1":
      await newTab({ inGroup: true });
      return { ok: true };
    case "browser.tabs.reopenAll.v1":
      if (!tab) throw refuse("Open a tab first.");
      // The menu row only shows with this lab on; without it the row would always say there is nothing to reopen.
      if (!closedTabsOn.peek()) throw refuse("Turn on Closed tabs in the sidebar in Labs first.");
      await handleSidebarCommand("sidebar.action", { id: tab.id, action: REOPEN_ALL_ACTION });
      return { ok: true };
    case "browser.tabs.bookmarkAll.v1":
      if (!tab) throw refuse("Open a web page first.");
      await handleSidebarCommand("sidebar.action", { id: tab.id, action: BOOKMARK_TABS_WINDOW });
      return { ok: true };
    case "browser.tabs.bookmarkGroup.v1":
      if (!tab) throw refuse("Open a web page first.");
      if (!tab.group) throw refuse("Put this tab in a group first.");
      await handleSidebarCommand("sidebar.action", { id: tab.id, action: BOOKMARK_TABS_GROUP });
      return { ok: true };
    case "browser.page.use.v1":
      if (!tab || !isWebUrl(tab.url)) throw refuse("Open a web page first.");
      if (tab.agent) throw refuse("This tab is the assistant's. Open the page in a tab of your own to add from it.");
      if (tab.private && !offersOn.peek()) throw refuse("Private pages are not shared with other apps.");
      // The menus know already which apps are here; the command bar can be quicker than that.
      await lookForSchedule();
      if (!mayAdd(tab, pages.peek()[tab.id], engineInfoOfTab(tab.id))) throw refuse(offersOn.peek() || takesHere() ? "Mini can't read this page here." : "Add Schedule or Trips from the Library first, or turn on Add from a page in Labs.");
      void addFromPage(tab.id);
      return { ok: true };
    case "browser.page.takeNotes.v1":
      if (tab?.private) throw refuse("Private pages are not shared with other apps.");
      if (!tab || !readingOfTab(tab)) throw refuse("Open a web page first.");
      takeNotesBeside(tab.id);
      return { ok: true };
    case "browser.page.pointOut.v1":
      // Says for itself when no words are selected.
      await askTeamPassage(forTeam(tab).id);
      return { ok: true };
    // Each shows what would be shared, as its row in the page menu does. Nothing is shared until the person presses the button there.
    case "browser.page.sendTeammate.v1": sendPage(forTeam(tab)); return { ok: true };
    case "browser.page.teamAdd.v1": askTeamPage(forTeam(tab)); return { ok: true };
    case "browser.page.teamWatch.v1": askTeamWatch(forTeam(tab)); return { ok: true };
    case "browser.page.teamLink.v1": askTeamLink(forTeam(tab)); return { ok: true };
    case "browser.page.outOfDate.v1": askOldPage(forTeam(tab)); return { ok: true };
    case "browser.site.teamNote.v1": askSiteNote(forTeam(tab)); return { ok: true };
    case "browser.tabs.compare.v1":
      if (!compareOn.peek()) throw refuse("Turn on Compare pages in Settings › Advanced › Labs first.");
      if (!canCompare()) throw refuse("Open at least two web pages first. Private tabs and the agent's tabs are never compared.");
      await openCompare();
      return { ok: true };
    case "browser.tabs.groupBack.v1":
      if (!openLinksOn.peek()) throw refuse("Turn on Open links together in Settings › Advanced › Labs first.");
      await goBackFrom(tab?.id);
      return { ok: true };
    case "browser.readLater.ask.v1":
      laterReadyAsk.value = true;
      return { ok: true };
    case "browser.tabs.pageSet.v1":
      askPageSet();
      return { ok: true };
    case "browser.video.notes.v1":
      if (!videoNotesOn.peek()) throw refuse("Turn on Notes on a video in Labs first.");
      if (!mayNote(tab) || videoHere.peek()?.tabId !== tab.id) throw refuse(tab?.agent ? "This tab is the assistant's. Open the video in a tab of your own." : "There's no long video on this page. If it hasn't loaded yet, play it first.");
      return { ok: openVideoNotes(tab) };
    case "browser.tabs.recent.v1": {
      // The tab in front just before this one, among the tabs the keyboard may switch to (the same rule as Ctrl+Tab).
      const [, last] = recentTabs(switchableTabs(), tabs.peek().activeId);
      if (!last) throw refuse("There's no other tab to switch to.");
      await activate(last.id);
      return { ok: true };
    }
  }
}
