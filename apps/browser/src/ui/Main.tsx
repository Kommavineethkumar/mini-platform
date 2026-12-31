import type { Attributes } from "preact";
import { computed, effect, signal, untracked, useComputed } from "@preact/signals";
import type { CollectionCard } from "../core/collections";
import type { ReaderLinks } from "./ReaderLink";
import { readerFinder } from "../typesetFind";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Chip, Icon, IconButton, MenuGroup, MenuItem, MenuSep, Pill, Spinner, formatShortcut, isApplePlatform, useListMotion, useMakeApp, useMenuGroups } from "@mini/kit";
import { isHistoryShortcut } from "../core/history";
import { isReadable, type Article } from "../core/reader";
import { bookmarkAddressTaken, findBookmark, folderNamed } from "../core/bookmarks";
import { toolbarPlaceStep } from "../core/pagePlace";
import { gravityOn } from "../gravity";
import { pagePlace } from "../pagePlaceRun";

import { repeatSaid } from "@mini/types/snoozeRepeat";
import { backWords } from "../core/snooze";
import { mayWait, snoozeSaid, WHEN_CHANGED } from "../core/snoozeChange";
import { snoozeAsked } from "../snoozeRuns";
import { askPageSet, pageSetAsk } from "../pageSetAsk";
import { saySetsReady, startPageSets } from "../pageSets";
import { nextSaid, setName, setTimes } from "../core/pageSets";
import { SnoozeAsk } from "./SnoozeAsk";
import { SnoozeBackBar } from "./SnoozeBack";
import { leadTimes } from "../core/loadAhead";
import { loadAhead, loadSoonBack, startLoadAhead } from "../loadAhead";
import { findTab, isUntouchedBlank, sameSnooze, tabSummary } from "../core/tabs";
import { liveTabs } from "../liveTabs";
import { KV, type Bookmark, type Tab } from "../core/types";
import { PAGE_NOT_OPEN, PAGE_OPENING, usePageNotOpen, usePageOpening } from "../pageNotOpen";
import { displayUrl, hostOf, isInternal, isWebUrl, internalPage, pageTitle, securityOf } from "../core/url";
import { agentSiteOf } from "../core/agentStorageRows";
import { openAction } from "../agent";
import type { MiniApiError, UiHandlerCtx } from "@mini/sdk";
import { isVisible, iframeRect, mini, onSidebar, onSlot, sidebarGuess, standalone } from "../mini";
import { READER_JUMP_MS, readerJump } from "../highlights";
import { readerLeave } from "../readerLeave";
import { pageContainerRect, acceptEngine, alwaysEngine, anchorIn, cover, control, declineEngine, engineInfoOfTab, evalIn, fetchArticle, findIn, frameRef, iframeSrc, inspectTab, mode, onFrameLoad, onShellRect, pages, pageStill, navigate, retryPage, scheduleBounds, setContainer, startPageEffects, takePage, useBuiltIn, visible, owners } from "../pages";
import { badgeFor, shortName, siteOf, usable } from "../engines/model";
import { automationOf, currentEngine, engineById, engines as engineList, engineBusy } from "../engines/registry";
import { reportsUnsupported } from "../core/automation";
import { accessRequests } from "../access";
import { quietToast } from "../live";
import { sayBookmarkRemoved, watchBookmarkPutBack } from "../bookmarkActions";
import { canCloseDuplicateTabs, canCloseUnpinned, closeDuplicatesWithUndo, closeTabWithUndo, closeUnpinnedWithUndo } from "../closeUndo";
import { PALETTE_ACTION_IDS, runPaletteAction } from "../paletteActions";
import { startReadPages } from "../agentReadPages";
import { canAddCard, collectPage, collecting } from "../collectCard";
import { startCollections } from "../collections";
import { startHistoryWhere } from "../historyWhere";
import { noteTrailSaved, startProjectTrail } from "../projectTrail";
import { startWatchesPages, watchesPages } from "../watchesPages";
import { laterReadyAsk, startLaterReady } from "../laterReady";
import { laterReading, learnArticle, markTabRead, saveTabForLater, startReadLater, waitingRow } from "../readLater";
import { WATCHED_LABEL, canWatch, openWatched, startWatched, tableAsk, watchAsk, watchLabel, watchTab, watchesAny } from "../watchPages";
import { signedAsk, startSigned } from "../signedWatch";
import { APIS_LABEL, MAKE_API_LABEL, canMakeApi, hasApis, listening, openApis, startApi, startApis } from "../websiteApi";
import { DATA_LABEL, USE_DATA_LABEL, canUseData, dataAsk, hasData, openData, startSaved } from "../websiteData";
import { closeRewrite, openRewrite, rewriteFor } from "../rewrite";
import { cancelDownload, downloads, downloadsUnseen, dismissToast, followSavedDownloads, forgetAnswer, forgetSiteAnswers, prompts, queuePrompt, permissionSiteKey, sitePerms, toasts } from "../live";
import { activeTab, backByThisView, bm, bookmarks, dispatch, history, homeUrl, instanceId, mutateBookmarks, ready, readSavedPublicTab, refreshTabs, searchChoice, settings, tabs, takeOpenedSets, uid, wakeSnoozed } from "../state";
import { dropWakeScheduleIfIdle, handleSidebarCommand, registerSidebarCommands, startSidebarPublisher } from "../sidebar";
import { activate, closedCount, closedList, closePrivateTabs, closeTab, copyAndToast, loadClosed, newTab, openFolderAsGroup, openTab, openToolTab, reopenClosedGroup, reopenClosedTab, reopenClosedWindow, switchableTabs, showAnotherTab } from "../tabActions";
import { elementView } from "../elementView";
import { canCompare, compareOn, openCompare } from "../compareOpen";
import { goBackFrom, groupBackWords } from "../groupBack";
import { handleOpenLinksIntent } from "../openLinksIntent";
import { TYPED_ROW, mayKeepTyped, openTypedList, typedList, typedOffer, typedOn, typedPanel, watchTypedLab } from "../typedGate";
import { detailsDialog, detailsOffer, detailsOn, detailsPanel, detailsRow, openDetails, watchDetailsLab } from "../detailsGate";
import { goToMoment, openVideoNotes, toggleVideoNotes, videoChip, videoHere, videoNotesOn, videoPanelOpen, watchVideoNotesLab } from "../videoNotesGate";
import { startSiteZoom, zoomTab } from "../siteZoom";
import type { SiteCard } from "../core/siteCards";
import { piecesOn } from "../pieces/piece";
import { pieceMoving, pieces, piecesLabOn } from "../pieces/piecesLab";
import { cardEditAsked, cardPartsAsked, cardShown, mayHaveCard, siteCardsOn, startSiteCards } from "../siteCards";
import { findTabs } from "../findInTabs";
import { FindInTabs, BookmarkDialog, BookmarksPage, HistoryPage, AgentStorageView, CutQuick, AuthDialog, PageDialog, FailedNote, LoginOfferPanel, EngineItems, LookAgainLinksPanel, PageContextMenu, HandsLayer } from "../later";
import type { TabHit } from "./FindInTabs";
import { tellBookmarked } from "../tellRoutines";
import { bookmarkedToast, type BookmarkChoice, type BookmarkRemoveProblem, type BookmarkSaveProblem } from "./BookmarkDialog";
import { closedGroupRows, closedToday } from "../core/closed";
import { groupNameLine, SNOOZE_CHANGE, SNOOZE_STOP } from "../core/sidebar";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { useBrought } from "@mini/bring/brought";
import { broughtBookmarks, StartPage, type StartSearchDraft } from "./Pages";
import { canPlace, type Owners } from "../core/ownership";
import { IdentityChip } from "./IdentityChip";
import { AgentStorageSection } from "./AgentStorageSection";
import { ForgetSite } from "./ClearData";
import { historyFor, identityOf, labelOf, sameIdentity, type LinkPlan } from "../core/identity";
import { openIn, planFor, refreshProfiles } from "../profiles";
import { handleOpenUrlIntent } from "../openUrlIntent";
import { goToOpenPage, type HandoffMeta, tabAgain } from "../viewHandoff";
import { peekFromIntent } from "../peekLink";
import type { OpenedBy } from "../core/kinOpened";
import { APP_ID } from "../widgets";
import { heldTabs as profileHeld, newTabIdentity, profiles } from "../profileState";
import { Omnibox, type OmniApi } from "./Omnibox";
import type { ReaderPrefs } from "./Reader";
import { ReaderControls } from "./ReaderControls";
import { LoadBar } from "./LoadBar";
import { BarDryRunView, useBarDryRun, type BarLike } from "./BarDryRun";
import { useBarFill, type FillBarLike } from "./barFill";
import { activeLoad, activeShellPage, type ShellPage } from "../pageSelectors";
import { incomingPacketRevision } from "../packetRevisionLink";
import { walkthroughOn } from "./walkthroughState";
import { teamFound } from "../teamFound";
import { startTeamGroups, teamGroupAsk } from "../teamGroups";
import { startTeamTakes, teamTakeAsk } from "../teamTakes";
import { startTeamReplies, teamReplyAsk } from "../teamReplies";
import { startTeamWants, teamFindAsk, teamWantAsk } from "../teamWants";
import { askTeamPassage, startTeamPassages, teamLineFor, teamPassageAsk } from "../teamPassages";
import { copyPassage } from "../copyPassage";
import { pickLabel, pickTab } from "../teamPicks";
import { askTeamLink, teamLinkAsk } from "../teamLinks";
import { askOldPage, oldNoteFor, startTeamOld, teamOldAsk } from "../teamOld";
import { askSiteNote, siteNotesFor, startTeamSites, teamSiteAsk } from "../teamSites";
import { askTeamWatch, startTeamWatches, teamWatchAsk } from "../teamWatches";
import { askTeamPage, canAskTeamPage, sendPage, startTeamPages, teamAsk, teamLinks } from "../teamPages";
import { lazyModule } from "./lazy";

/** Find belongs to one document, including when a reload keeps both the tab ID and the URL. */
function findDocument(tab: Tab | null | undefined, page?: ShellPage): string {
  return tab ? JSON.stringify([tab.id, tab.url, page?.wvId, page?.loadStart, page?.loadCompletion]) : "";
}

const DEFAULT_READER: ReaderPrefs = { font: "serif", size: 19, theme: "light" };
const LazyPacketSendChecks = lazyModule(() => import("./PacketSendChecks").then((m) => m.PacketSendChecks));
const LazyMarkupLayer = lazyModule(() => import("../markup/MarkupLayer").then((m) => m.MarkupLayer));
const LazyGuideBar = lazyModule(() => import("../guide/GuideBar").then((m) => m.GuideBar));
const LazyGuideEditor = lazyModule(() => import("../guide/GuideEditor").then((m) => m.GuideEditor));
const LazyCollectLayer = lazyModule(() => import("../collect/CollectLayer").then((m) => m.CollectLayer));
const LazyPacketDialog = lazyModule(() => import("./PacketDialog").then((m) => m.PacketDialog));
const LazyWalkthroughBar = lazyModule(() => import("./Walkthrough").then((m) => m.WalkthroughBar));
const LazyWalkthroughDialog = lazyModule(() => import("./Walkthrough").then((m) => m.WalkthroughDialog));
// BRW-19: mini://extensions, the v1 answer to "add an extension".
const LazyXraySection = lazyModule(() => import("./XraySection").then((m) => m.XraySection));
const LazyNoticeSection = lazyModule(() => import("./NoticeSection").then((m) => m.NoticeSection));
const LazyTranslateBar = lazyModule(() => import("./TranslateBar").then((m) => m.TranslateBar));
const LazyExtensionsPage = lazyModule(() => import("./ExtensionsPage").then((m) => m.ExtensionsPage));
// Compare pages (Labs): mini://compare, the open tabs side by side. Fetched only when such a tab is shown.
const LazyPieceDialog = lazyModule(() => import("./PieceDialog").then((m) => m.PieceDialog));
const LazyPieceStrip = lazyModule(() => import("./PieceStrip").then((m) => m.PieceStrip));
const LazyComparePages = lazyModule(() => import("./ComparePages").then((m) => m.ComparePages));
// Fill in your details (Labs): the chip while a field asks for one, the list of what goes in, and the details themselves.
// Find pages by what they said (Labs): Mini's copy of a page, and what Site information says about this one.
const LazyPageWordsCopy = lazyModule(() => import("./PageWordsCopy").then((m) => m.PageWordsCopy));
const LazyPageWordsSection = lazyModule(() => import("./PageWordsSection").then((m) => m.PageWordsSection));
const LazyDetailsChip = lazyModule(() => import("./DetailsPanel").then((m) => m.DetailsChip));
const LazyDetailsPanel = lazyModule(() => import("./DetailsPanel").then((m) => m.DetailsPanel));
const LazyDetailsDialog = lazyModule(() => import("./DetailsDialog").then((m) => m.DetailsDialog));
const LazyAnswersPage = lazyModule(() => import("./Jobs").then((m) => m.AnswersPage));
const LazyTypedChip = lazyModule(() => import("./TypedPanel").then((m) => m.TypedChip));
const LazyTypedPanel = lazyModule(() => import("./TypedPanel").then((m) => m.TypedPanel));
const LazyTypedDialog = lazyModule(() => import("./TypedDialog").then((m) => m.TypedDialog));
const LazyTypedSection = lazyModule(() => import("./TypedSection").then((m) => m.TypedSection));
// Notes on a video (Labs): the panel beside the page.
const LazyVideoNotes = lazyModule(() => import("./VideoNotes").then((m) => m.VideoNotes));
const LazyReadLaterPage = lazyModule(() => import("./ReadLater").then((m) => m.ReadLaterPage));
const LazyWatchDialog = lazyModule(() => import("./WatchDialog").then((m) => m.WatchDialog));
const LazySignedDialog = lazyModule(() => import("./SignedWatch").then((m) => m.SignedDialog));
const LazyDataDialog = lazyModule(() => import("./DataDialog").then((m) => m.DataDialog));
const LazyApiPanel = lazyModule(() => import("./ApiPanel").then((m) => m.ApiPanel));
const LazyWebsiteApis = lazyModule(() => import("./WebsiteApis").then((m) => m.WebsiteApisPage));
const LazyWebsiteData = lazyModule(() => import("./WebsiteData").then((m) => m.WebsiteDataPage));
const LazyWatchedPages = lazyModule(() => import("./WatchedPages").then((m) => m.WatchedPages));
const LazyPageUpdatesPage = lazyModule(() => import("./PageUpdates").then((m) => m.PageUpdatesPage));
const LazyTeamPageDialog = lazyModule(() => import("./TeamPageDialog").then((m) => m.TeamPageDialog));
const LazyTeamWantDialog = lazyModule(() => import("./TeamWantDialog").then((m) => m.TeamWantDialog));
const LazyTeamFindDialog = lazyModule(() => import("./TeamWantDialog").then((m) => m.TeamFindDialog));
const LazyTeamTakeDialog = lazyModule(() => import("./TeamTakeDialog").then((m) => m.TeamTakeDialog));
const LazyTeamReplyDialog = lazyModule(() => import("./TeamReplyDialog").then((m) => m.TeamReplyDialog));
const LazyTeamPassageDialog = lazyModule(() => import("./TeamPassageDialog").then((m) => m.TeamPassageDialog));
const LazyLaterReadyDialog = lazyModule(() => import("./LaterReadyDialog").then((m) => m.LaterReadyDialog));
const LazyPageSetDialog = lazyModule(() => import("./PageSetDialog").then((m) => m.PageSetDialog));
const LazyTeamGroupDialog = lazyModule(() => import("./TeamGroupDialog").then((m) => m.TeamGroupDialog));
const LazyTeamLinkDialog = lazyModule(() => import("./TeamLinkDialog").then((m) => m.TeamLinkDialog));
const LazyTeamSiteNote = lazyModule(() => import("./TeamSiteNote").then((m) => m.TeamSiteNote));
const LazyWatchTable = lazyModule(() => import("./WatchTable").then((m) => m.WatchTable));
const LazyTeamWatchDialog = lazyModule(() => import("./TeamWatchDialog").then((m) => m.TeamWatchDialog));
const LazyTeamSiteDialog = lazyModule(() => import("./TeamSiteDialog").then((m) => m.TeamSiteDialog));
const LazyTeamOldNote = lazyModule(() => import("./TeamOldNote").then((m) => m.TeamOldNote));
const LazyTeamOldDialog = lazyModule(() => import("./TeamOldDialog").then((m) => m.TeamOldDialog));
const LazyTeamPageNote = lazyModule(() => import("./TeamPageNote").then((m) => m.TeamPageNote));
const LazyReaderView = lazyModule(() => import("./Reader").then((m) => m.ReaderView));
const LazyTypesetView = lazyModule(() => import("./Typeset").then((m) => m.TypesetView));
const LazyRewriteView = lazyModule(() => import("./Rewrite").then((m) => m.RewriteView));
const LazyAddProfileDialog = lazyModule(() => import("./Identity").then((m) => m.AddProfileDialog));
const LazyClearProfileDialog = lazyModule(() => import("./Identity").then((m) => m.ClearProfileDialog));
const LazyPageLinksPanel = lazyModule(() => import("./PageLinks").then((m) => m.PageLinksPanel));
const LazyIdentityPanel = lazyModule(() => import("./Identity").then((m) => m.IdentityPanel));
const LazyLinkAskDialog = lazyModule(() => import("./Identity").then((m) => m.LinkAskDialog));
const LazyPracticeDialog = lazyModule(() => import("./PracticeDialog").then((m) => m.PracticeDialog));
// Page checks (Labs): the recording bar and the panel under the page, and its rows in More. Loaded only while the switch is on.
const LazyPageChecks = lazyModule(() => import("../pagecheck/ui/PageCheck").then((m) => m.PageCheckSurface));
const LazyPageCheckItems = lazyModule(() => import("../pagecheck/ui/PageCheck").then((m) => m.PageCheckItems));
// Calls this page makes (Labs): the same place under the page, loaded only while its switch is on.
const LazyPageCalls = lazyModule(() => import("../pagecalls/ui/PageCalls").then((m) => m.PageCallsSurface));
const LazyPageCallsItem = lazyModule(() => import("../pagecalls/ui/PageCalls").then((m) => m.PageCallsItem));
const LazyWatchPartBar = lazyModule(() => import("./WatchPartBar").then((m) => m.WatchPartBar));
const LazyCardPartsBar = lazyModule(() => import("./CardPartsBar").then((m) => m.CardPartsBar));
// Hide parts of a site (Labs): the bar while parts are pointed at, and the list of what is hidden.
const LazyHidePartsBar = lazyModule(() => import("./HidePartsBar").then((m) => m.HidePartsBar));
const LazyHiddenPanel = lazyModule(() => import("./HiddenParts").then((m) => m.HiddenPanel));
const LazyHiddenSection = lazyModule(() => import("./HiddenParts").then((m) => m.HiddenSection));
const LazyWatchOffer = lazyModule(() => import("./WatchOffer").then((m) => m.WatchOffer));
const LazySiteCardDialog = lazyModule(() => import("./SiteCardDialog").then((m) => m.SiteCardDialog));
const LazyDesignPickDialog = lazyModule(() => import("./DesignPickDialog").then((m) => m.DesignPickDialog));
const LazySiteSearches = lazyModule(() => import("./SiteSearches").then((m) => m.SiteSearchesDialog));
// Add from a page (Labs): fetched only once the person asks for it.
const LazyPageOffersDialog = lazyModule(() => import("./PageOffersDialog").then((m) => m.PageOffersDialog));
const LazyPageAnswerDialog = lazyModule(() => import("./PageAnswerDialog").then((m) => m.PageAnswerDialog));
const LazyCollectionsPage = lazyModule(() => import("./Collections").then((m) => m.CollectionsPage));
const LazyCollectDialog = lazyModule(() => import("./CollectDialog").then((m) => m.CollectDialog));
const LazyPageFilesDialog = lazyModule(() => import("./PageFilesDialog").then((m) => m.PageFilesDialog));
const LazyPageTablesDialog = lazyModule(() => import("./PageTablesDialog").then((m) => m.PageTablesDialog));
const LazyDownloadsPopover = lazyModule(() => import("./Downloads").then((m) => m.DownloadsPopover));
import { AskedFromNote, FileBar, PermissionBar, TaskPermissions } from "./Prompts";
import { askWhereOn } from "../askWhere";
import { permissionName } from "../core/askAnchor";
import { AccessBar, ControlBar, PersonalTabBar } from "./ControlBar";
import { BlockedNote, EngineAskNote, LinkWarnNote, PageNote, SlowNote, StartingNote } from "./PageNotes";
import { allowWarned, warnedTabs } from "../linkWarn";
import { FrameRefusedNote } from "./FrameRefusedNote";
import { openRefusedOutside, refusedFor, unsureFor } from "../frameRefused";
import { crashedAgain } from "../core/pageFailure";
import { blockedTabs, blockFor } from "../orgPolicy";
import { waitingHere } from "../sitesWait";
import { startSitesWait } from "../sitesWaitLive";
import { SiteWaitCard } from "./SiteWaitCard";
import { TabsNoteOffer } from "./TabsNoteOffer";
import { EngineAgeNote } from "./EngineAgeNote";
import { watchOffer } from "../watchOfferNow";
import { tabsNoteOffer } from "../tabsNoteOffer";
import { Popup, SiteTile, anchorBelow, titleOf } from "./common";
import { focusPageSearch } from "./pageSearch";
import { useRecentTabs } from "./useRecentTabs";
import { LoginOfferChip } from "./LoginOffer";
import { VAULT_LOOKING, VAULT_WAITING, vaultGlance, vaultRefusal } from "../core/loginOffer";
import { loginOffer } from "../loginOffer";
import { countLabel, countSentence } from "../core/pageLinks";
import { pageLinksBeside, pageLinksFor } from "../pageLinks";
import { LoginSaveChip, LoginSaveNeverRow, LoginSavePanel } from "./LoginSave";
import { saveOffer } from "../loginSave";
import { canSavePdf, printFromCommand, printLabel } from "../printPage";
import { refreshOrigin, refreshesOnSave, setRefreshOnSave, showLocalTab } from "../refreshOnSave";
import { RegionLasso } from "./RegionLasso";
import { startRegionLasso } from "../regionLasso";
import { canLassoRegion } from "../core/regionLasso";
import { markUp, markupOn } from "../markup/door";
import { guideBegun, guideOn, makeGuide } from "../guide/door";
import { codeOfPart, offersPartCode } from "../partcode/door";
import { lookOfPage, offersPageLook } from "../pagelook/door";
import { offersPageWords, wordsOfPage } from "../pagewords/door";
import { canCollect, collectBegun, collectFrom, collectOn } from "../collect/door";
import { TabStrip } from "./TabStrip";
import { EngineProgress } from "./EngineControl";
import { PipItem } from "./PipItem";
import { noticeMark, noticesOn } from "../noticesLab";
import { hiddenHere, hiddenTitle, hiddenWords, hideAsked, hidePartsOn, mayHideParts, watchHideParts } from "../hidePartsLab";
import { PageActions, layoutLabel } from "./PageActions";
import { siteKey, tabGetsLayout } from "../siteLayout";
import { editSite, siteEditCount } from "../siteLayoutLive";
import { openKeptAbout } from "../keptAbout";
import { canTakeFiles, filesTab } from "../pageFiles";
import { takeNotesBeside } from "../readingNote";
import { FOLLOW_SITE_LABEL, articleMenuOpened, canFollow, followSite } from "../articles";
import { readPageAloud } from "../readAloud";
import { OPEN_PDF_ITEM, OPEN_PDF_LABEL, openPdfInReader, pdfInTab } from "../openPdf";
import { PdfNote } from "./PdfNote";
import { answerPanel, canAsk, endLost } from "../pageAnswer/ask";
import { canTakeTables, tablesTab } from "../pageTables";
import { addFromPage, mayAdd, offersTab } from "../offersOpen";
import { addPageBooking } from "../pageBooking";
import { addPageDates, canTakeBooking, canTakeDates } from "../pageDates";
import { allSitesFor, canAddSite, siteFor, siteMenuLabel, siteSearchPanel, startSiteSearches } from "../siteSearches";
import { siteSuggestions, siteTarget } from "../core/siteSearch";
import { LookAgainChip, LookAgainPanel, ReloadControl, lookingText } from "./LookAgain";
import { chipCount } from "../core/lookAgainSeen";
import { LookAgainLinksChip } from "./LookAgainLinks";
import { LookAgainPage } from "./LookAgainPage";
import { dismissLookAgain, openAtChange, openNewTabAtChange, reloadOrLookAgain } from "../lookAgainReload";
import { bandRowChanges, showTabChanges } from "../lookAgainBar";
import { barChipText, barChipTitle, opensAtChange } from "../core/lookAgainBar";
import { changePanel, closeChanges, dismissPlaceReturn, hasKeptReading, lookAgainOn, lookingAgainFor, noteFor, openChanges, placeReturnFor } from "../lookAgain";
import { changeLabel } from "../core/lookAgain";
import { returnLabel, returnQuietText } from "../core/lookAgainPlace";
import { PeekBar, dismissPeek, startPeek } from "./Peek";
import type { PageMenu } from "./PageContextMenu";
import { onPageMenuAsked } from "../pageMenuAsked";
import { ReaderSelectionMenu } from "./ReaderSelectionMenu";
import { pendingSwitches, requestEngine, startPendingSwitches } from "../engines/switch";
import { focusSurface } from "../engines/offscreen";
import { isAway } from "../core/place";
import { agentStorageShortcut, backToPinShortcut, findInTabsShortcut, inspectShortcut, markdownLinkShortcut, newTabInGroupShortcut, readLaterShortcut, sendPageShortcut } from "../engines/input";
import { SAVE_LATER_KEY, SEND_PAGE_KEY } from "../core/tabMenuKeys";
import { allowTabDrop, dropTab } from "../tabDrag";
import { OffscreenPages } from "./Offscreen";
import { downloadStatus, inProgress } from "../core/downloads";
import { followDownloads } from "../downloadActivity";
import { DownloadLanding } from "./Landing";
import { JobStrip } from "./Jobs";
import { jobs, startJob, startJobs } from "../jobs";
import { SavingFiles } from "./SavingFiles";
import { FILES_ITEM, FILES_LABEL } from "../core/toolbar";
import { mayTranslate, translateOn, translateTab } from "../translateLab";
import { miniIsDark, watchDarkPages } from "../darkPagesLab";
import { keptCopy, mayRead, pageWordsOn, watchPageWords } from "../pageWordsLab";
import { DarkPageItem, DarkPageSection, darkOffer, setDarkPage } from "./DarkPageItem";
import { AGENT_PAGE_TEXT_MAX, askParams, pageAskParams, shareData } from "../core/share";
import { addressSuggestions, enterPick, isCurrentTabPick, pasteAndGo, resolveCommit } from "../core/omnibox";
import { BOOKING_ITEM, DATES_ITEM } from "../core/toolbar";
import { PAGE_LINKS_ITEM } from "../core/toolbar";
import { TAKE_NOTES_ITEM, VIDEO_NOTES_ITEM, VIDEO_NOTES_LABEL, VIDEO_NOTES_ROW, HIDDEN_ITEM, TYPED_ITEM, TYPED_LIST_ROW, REFRESH_ITEM, REFRESH_LABEL, REFRESH_SUB, DETAILS_ITEM, DETAILS_ROW, FOLLOW_SITE_ITEM, GROUP_BACK_ITEM, KEPT_ABOUT_ITEM, LAYOUT_ITEM, MENU_GROUPS, PACK_CHECKS_ITEM, PACK_ITEM, OFFERS_ITEM, OFFERS_LABEL, READ_ALOUD_ITEM, ANSWER_ITEM, ANSWER_LABEL, backGroup, TABLES_ITEM, TABLES_LABEL, LOGIN_OFFER_ITEM, NOTICE_ITEM, LOGIN_SAVE_ITEM, LOOK_AGAIN_CHANGES_ITEM, LOOK_AGAIN_ITEM, PART_CODE_ITEM, PLACE_ITEM, SITE_SEARCH_ITEM, popupAt, suggestionRows, toolbarState, type ToolbarInput } from "../core/toolbar";
import { downloadsLabel } from "../core/toolbar";
import { COLLECT_ITEM, COLLECTIONS_ITEM, COLLECT_LABEL } from "../core/toolbar";
import { APIS_ITEM, DATA_ITEM, MAKE_API_ITEM, USE_DATA_ITEM, WATCHED_ITEM, WATCH_PAGE_ITEM } from "../core/toolbar";
import { bandPressed, keyOnControl, occlusionHolders, postShell, setPageBack } from "../shell";
import { signedInThrough } from "../signIns";
import { SEND_TO, sendBack } from "@mini/sdk/sendTo";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged, sharePageAction, type PageAction, type PageActionSource } from "../integrations";

type ReaderSource = { url: string; wvId?: string; loadStart?: number; loadCompletion?: number };
type ReaderState = { source: ReaderSource } & ({ state: "loading" } | { state: "ready"; article: Article & { url: string }; position: { top: number } });
const readers = signal<Record<string, ReaderState>>({});
const setReader = (id: string, r: ReaderState | null) => {
  const { [id]: _o, ...rest } = readers.value;
  readers.value = r ? { ...rest, [id]: r } : rest;
};
const readerFor = (id: string): ReaderState | undefined => {
  const r = readers.value[id];
  if (!r) return;
  const t = tabs.value.tabs.find((tab) => tab.id === id);
  const p = pages.value[id];
  if (t && sameDoc(r.source.url, t.url) && !p?.loading && p?.wvId === r.source.wvId
    && p?.loadStart === r.source.loadStart && p?.loadCompletion === r.source.loadCompletion) return r;
};

// Active-tab selectors: Main reads these instead of the whole `pages` / `blockedTabs` / `readers` records, so a change
// to another tab (or a progress tick) does not re-render the shell. Each keeps its previous value while unchanged.
const readerRewrite = (tab: Tab | null | undefined, reader: ReaderState | undefined) =>
  settings.value.labsRewrite && tab && !tab.private && reader?.state === "ready" && !internalPage(tab.url)
    ? rewriteFor(tab.id, reader.article) : undefined;

/** Said about one page, so it goes when that page does. */
const READER_WAITS = "Wait for the page to load before opening Reader.";
const NOT_ARTICLE = "This page doesn't look like an article, so there's nothing to simplify.";

type FindView = "page" | "opening" | "reader" | "typeset" | "rewrite";
function findViewOf(reader: ReaderState | undefined, rewriteFront: boolean, typeset?: boolean): FindView {
  if (!reader) return "page";
  if (reader.state === "loading") return "opening";
  return rewriteFront ? "rewrite" : typeset ? "typeset" : "reader";
}
/** The tab shows a saved copy on the Read later page: an article of Reader's, with Reader's own finder. */
const savedCopyOpen = (t: Tab | null | undefined): boolean => !!t && internalPage(t.url) === "readlater" && !!laterReading.value[t.id];
const runningDownloads = computed(() => inProgress(downloads.value));
const activeReader = computed(() => { const t = activeTab.value; return t ? readerFor(t.id) : undefined; });
const activeBlocked = computed(() => { const t = activeTab.value; return t ? blockedTabs.value[t.id] : undefined; });
// A look-alike warning (linkWarn.ts) holds the tab like the policy does, but only when the policy has not already stopped it.
const activeWarned = computed(() => { const t = activeTab.value; return t && !blockedTabs.value[t.id] ? warnedTabs.value[t.id] : undefined; });
const activeEngine = computed(() => { const t = activeTab.value; return t ? engineInfoOfTab(t.id) : undefined; });

// Nobody could say whether this framed page shows (frameRefused.ts). Offer an exit in the existing banner, never an overlay.
function opaquePreviewSource() {
  if (mode.value !== "iframe" || window.origin !== "null") return;
  const tab = activeTab.value, page = activeShellPage.value;
  if (!tab || tab.private || tab.agent || tab.profile || tab.sleeping || tab.snoozedUntil || activeReader.value || activeBlocked.value || activeWarned.value) return;
  if (!page?.loadCompletion || page.loading || page.wvId || page.failed || page.elsewhere || page.askEngine || page.starting) return;
  if (!isWebUrl(tab.url) || iframeSrc.value[tab.id] !== tab.url || !unsureFor(tab.id, tab.url) || blockFor(tab.url)) return;
  return untracked(() => capturePageActionSource(tab.id));
}

/** The load bar is the only part of the shell that draws progress, so it alone re-renders on a tick. */
function ActiveLoadBar() {
  const { loading, progress } = activeLoad.value;
  const page = activeShellPage.value;
  return <LoadBar loading={loading || !!page?.starting} progress={progress} completion={page?.loadCompletion} title={activeTab.value ? titleOf(activeTab.value) : undefined} />;
}

const readerExcerpt = (id: string, limit: number) => {
  const r = readerFor(id);
  return r?.state === "ready" ? r.article.text.slice(0, limit) : undefined;
};

/** Whether Mini's own sidebar is drawn beside this view (null = not known). Decides the compact tab strip. */
const shellSidebar = signal<boolean | null>(null);

/** The shell carries this view's bar in the top band (`toolbar.hosted`): the in-pane bar and tab strip step aside. */
const hostedBar = signal<{ on: boolean; tabs: boolean }>({ on: false, tabs: false });

type ReaderMenuSource = { tabId: string; visit: ReaderState & { state: "ready" }; retired: boolean };
type Menu = null | { kind: "more" | "site" | "cuts" | "hidden" | "reader" | "downloads" | "engine" | "identity" | "login" | "loginSave" | "pageLinks"; x: number; y: number; pageSource?: PageActionSource; readerSource?: ReaderMenuSource };

const currentReaderMenu = (source: ReaderMenuSource) =>
  !source.retired && activeTab.value?.id === source.tabId && readerFor(source.tabId) === source.visit;

type HeldPersonalScope = { source: PageActionSource; profile?: string; reason: string };

const SNOOZED_BATCH = 6;
const snoozedMenuScope = () => {
  const c = mini.context;
  return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]);
};

function SnoozedMenuItems({ rows, isCurrent, onChoose }: { rows: readonly Tab[]; isCurrent(): boolean; onChoose(): void }) {
  const scope = useRef(snoozedMenuScope());
  const live = () => isCurrent() && scope.current === snoozedMenuScope();
  const [limit, setLimit] = useState(SNOOZED_BATCH);
  const requested = useRef(limit);
  const group = useRef<HTMLDivElement>(null);
  const moreLabel = useRef<HTMLSpanElement>(null);
  const revealFocus = useRef<{ trigger: HTMLButtonElement; tab: Tab }>();
  useLayoutEffect(() => {
    const review = revealFocus.current;
    revealFocus.current = undefined;
    if (!review || !live() || (document.activeElement !== review.trigger && document.activeElement !== document.body) ||
        !sameSnooze(tabs.peek().tabs.find(t => t.id === review.tab.id), review.tab)) return;
    [...(group.current?.querySelectorAll<HTMLElement>("[data-snoozed-tab]") ?? [])]
      .find(el => el.dataset.snoozedTab === review.tab.id)?.closest("button")?.focus();
  }, [limit]);
  const showMore = () => {
    const next = rows[limit];
    if (!next || !live() || requested.current !== limit) return;
    const trigger = moreLabel.current?.closest("button");
    if (trigger && document.activeElement === trigger) revealFocus.current = { trigger, tab: next };
    requested.current = limit + SNOOZED_BATCH;
    setLimit(requested.current);
  };
  const waking = useRef(false);
  const [wakeProblem, setWakeProblem] = useState<Tab>();
  const bringBack = async (tab: Tab) => {
    const get = () => tabs.peek().tabs.find(row => row.id === tab.id);
    if (waking.current || !live() || !sameSnooze(get(), tab)) return;
    waking.current = true;
    setWakeProblem(undefined);
    let wakeStarted = false;
    const currentScope = () => scope.current === snoozedMenuScope();
    const unconfirmed = () => {
      if (currentScope()) quietToast("Browser couldn’t confirm this tab was brought back. Check Snoozed tabs before trying again.");
    };
    try {
      await refreshTabs();
      if (!live() || !sameSnooze(get(), tab)) return;
      const { url, profile, openedAt, snoozedUntil } = tab;
      wakeStarted = true;
      onChoose();
      // The tab store can retry after a concurrent update. Carry the reviewed reminder into that reducer too.
      await dispatch({ type: "unsnooze", id: tab.id, now: Date.now(), expected: { url, profile, openedAt, snoozedUntil } });
      // Dispatch can preserve optimistic state after a storage error. Check the saved tab without replacing that live state.
      if (!currentScope()) return;
      const saved = await readSavedPublicTab(tab.id);
      if (!saved || saved.url !== url || saved.profile !== profile || saved.openedAt !== openedAt || saved.snoozedUntil) unconfirmed();
    } catch {
      if (wakeStarted) unconfirmed();
      else if (live() && sameSnooze(get(), tab)) setWakeProblem(tab);
    } finally { waking.current = false; }
  };
  return <div ref={group} role="group" aria-label="Snoozed tabs">
    {wakeProblem && rows.some(t => t.id === wakeProblem.id && sameSnooze(t, wakeProblem)) &&
      <p role="alert" class="muted">Couldn’t check this snoozed tab. Try again.</p>}
    {rows.slice(0, limit).map(t => (
      <MenuItem key={t.id} icon="clock" sub={snoozeSaid(t)} onClick={() => void bringBack(t)}>
        <span data-snoozed-tab={t.id}>{titleOf(t)}</span>
      </MenuItem>
    ))}
    {rows.length > limit && <MenuItem icon="more" onClick={showMore}><span ref={moreLabel}>Show more snoozed tabs</span></MenuItem>}
  </div>;
}

function moreAddressCurrent(source: PageActionSource): boolean {
  const tab = activeTab.peek(), scope = mini.context;
  return tab?.id === source.tabId && tab.url === source.url && !!tab.private === source.private &&
    scope?.account === source.account && scope?.workspace === source.workspace && scope?.project === source.project;
}

function bookmarkReviewScope(): string {
  const { account, org, workspace, project } = mini.context ?? {};
  return JSON.stringify([account, org, workspace, project]);
}

const ownsStartDraft = (tab: Tab | null | undefined, held: Owners): tab is Tab =>
  !!tab && tab.url === "mini://newtab" && !tab.private && !tab.agent && !tab.peek && !tab.snoozedUntil &&
  canPlace(held, tab.id, instanceId(), Date.now());

let markMounted!: () => void;
/** Resolves once Main's page effects are running: hand-offs wait for it (main.tsx subscribes before the handshake). */
export const mainMounted = new Promise<void>((resolve) => { markMounted = resolve; });

/** Set once the person puts the preview-mode note away on this device. */
const PREVIEW_NOTE_KEY = "mini.browser.previewNote.dismissed";

/** `say`: a line on the shell's toast with one button (linkNotice.ts), shared with the view's hand-offs so that only the newest button runs. */
export function Main({ say }: Attributes & { say?: HandoffMeta["say"] }) {
  const omni = useRef<OmniApi | null>(null);
  const idleBlank = useRef<string | null>(null);
  const [addressRequest, requestAddress] = useState<{ id: string | null }>();
  const commandRef = useRef<(name: string) => void>(() => {});
  const toolbarCommit = useRef(0);
  const toolbarRef = useRef<{ item(id: string, anchor: unknown): Promise<void>; suggest(text: string, scope?: string): Promise<{ rows: unknown[] }>; commit(a: { text: string; row: unknown; scope?: string; alt: boolean; meta: boolean; shift: boolean }): Promise<void>; paste(text: string): boolean }>({ item: async () => {}, suggest: async () => ({ rows: [] }), commit: async () => {}, paste: () => false });
  const shortcutRef = useRef<(e: KeyboardEvent) => void>(() => {});
  const recent = useRecentTabs();
  const [menu, paintMenu] = useState<Menu>(null);
  const menuNow = useRef<Menu>(null);
  const setMenu = useCallback((next: Menu | ((current: Menu) => Menu)) => {
    menuNow.current = typeof next === "function" ? next(menuNow.current) : next;
    paintMenu(menuNow.current);
  }, []);
  const [pageMenu, setPageMenu] = useState<PageMenu | null>(null);
  // The preview-mode note can be put away for good on this device; it also waits while another note is showing.
  const [previewNoteDismissed, setPreviewNoteDismissed] = useState(() => { try { return localStorage.getItem(PREVIEW_NOTE_KEY) === "1"; } catch { return false; } });
  const dismissPreviewNote = () => { setPreviewNoteDismissed(true); try { localStorage.setItem(PREVIEW_NOTE_KEY, "1"); } catch { /* the note simply returns next time */ } };
  // The More menu shows its daily rows at rest; "More…" reveals the rest in place, and every new opening starts folded again. The group
  // opened last in it is open again next time (the kit's menuGroup.tsx).
  const menuGroups = useMenuGroups("browser");
  const [moreAll, setMoreAll] = useState(false);
  const moreRevealed = useRef<HTMLSpanElement>(null);
  const focusMoreRevealed = useRef(false);
  useBrought((take) => onBroughtFiles(mini, take), ([first]) => { if (first) { broughtBookmarks.value = first.file; void openInternal("bookmarks").catch(toastErr); } });
  useEffect(() => { if (menu?.kind !== "more") setMoreAll(false); }, [menu?.kind]);
  useLayoutEffect(() => {
    if (!moreAll || !focusMoreRevealed.current) return;
    focusMoreRevealed.current = false;
    let el = moreRevealed.current?.nextElementSibling;
    while (el && el.getAttribute("role") !== "menuitem") el = el.nextElementSibling;
    if (!(el instanceof HTMLElement)) return;
    // The held Enter that revealed these actions is not a second choice.
    const ignoreHeldEnter = (e: KeyboardEvent) => { if (e.key === "Enter" && e.repeat) e.preventDefault(); };
    const owner = el.closest<HTMLElement>("[role=menu]");
    owner?.addEventListener("keydown", ignoreHeldEnter);
    el.focus();
    return () => owner?.removeEventListener("keydown", ignoreHeldEnter);
  }, [moreAll, menu?.kind]);
  const [bookmarkAsk, setBookmarkAsk] = useState<{ url: string; title: string; private?: boolean; scope: string; visit: number;
    edit?: { bookmark: Bookmark };
  } | null>(null);
  const bookmarkVisit = useRef(0);
  // Unsent Start input belongs to the same visit in this pane, never to session storage.
  const startDrafts = useRef(new Map<string, { profile?: string; openedAt?: number; draft: StartSearchDraft }>());
  const [startEpoch, setStartEpoch] = useState(0);
  useLayoutEffect(() => effect(() => {
    const current = tabs.value.tabs, held = owners.value;
    for (const [id, saved] of startDrafts.current) {
      const t = current.find(row => row.id === id);
      if (!ownsStartDraft(t, held) || t.profile !== saved.profile || t.openedAt !== saved.openedAt) startDrafts.current.delete(id);
    }
  }), []);
  useLayoutEffect(() => {
    let scope = bookmarkReviewScope();
    return mini.on("context", () => {
      const next = bookmarkReviewScope();
      if (scope !== next) {
        scope = next;
        bookmarkVisit.current++;
        startDrafts.current.clear();
        setStartEpoch(epoch => epoch + 1);
      }
    });
  }, []);
  const [packetOpen, setPacketOpen] = useState(false);
  const [pointedOut, setPointedOut] = useState(false);
  const [practised, setPractised] = useState(false);
  const [partWatchAsked, setPartWatchAsked] = useState(false);
  const [packetChecksOpen, setPacketChecksOpen] = useState(false);
  const packetRevision = incomingPacketRevision.value;
  // Prompt 33: add a project profile, clear one, or ask where a project link should open.
  const [profileDialog, setProfileDialog] = useState<null | { kind: "add" } | { kind: "clear"; key: string } | { kind: "ask"; url: string; ask: Extract<LinkPlan, { ask: unknown }>["ask"]; openedBy?: OpenedBy }>(null);
  const heldTransfers = useRef<Map<string, HeldPersonalScope>>();
  const [, paintHeldTransfers] = useState(0);
  useLayoutEffect(() => {
    heldTransfers.current = new Map();
    return () => { heldTransfers.current = undefined; };
  }, []);
  const [walkthroughOpen, setWalkthroughOpen] = useState(false);
  const [agentStorageOpen, setAgentStorageOpen] = useState(false);
  const [find, setFind] = useState<{ open: boolean; text: string; idx: number; count: number; pending?: boolean; composing?: boolean; msg?: string }>({ open: false, text: "", idx: 0, count: 0 });
  // Until the person picks a look for the reader, it follows Mini: no white page in a dark window.
  const [chosenPrefs, setPrefsState] = useState<ReaderPrefs | null>(null);
  const readerTheme = miniIsDark.value ? "dark" : "light";
  const prefs = useMemo<ReaderPrefs>(() => chosenPrefs ?? { ...DEFAULT_READER, theme: readerTheme }, [chosenPrefs, readerTheme]);
  const readerPrefsEdited = useRef(false);
  const setPrefs = (p: ReaderPrefs) => {
    readerPrefsEdited.current = true;
    setPrefsState(p);
    void mini.kv.set(KV.readerPrefs, p).catch(() => {});
  };
  const [narrow, setNarrow] = useState(false);
  const [note, setNote] = useState<string | HeldPersonalScope | null>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const findOpen = useRef(find.open);
  findOpen.current = find.open;
  // A freshly visible Find input must own the next key, not wait until after paint to take focus.
  useLayoutEffect(() => { if (find.open) { findInput.current?.focus(); findInput.current?.select(); } }, [find.open]);

  /** The page gets the keyboard back after something over it closed, unless Find or a field of the Browser's is being typed in. `soft`: a key opened it, so a control it was pressed on keeps it. */
  const toPage = useRef<(soft: boolean) => void>(() => {});
  useEffect(() => { setPageBack(() => toPage.current(false)); return () => setPageBack(null); }, []);

  const tab = activeTab.value;
  useEffect(() => setNote((n) => (n === NOT_ARTICLE ? null : n)), [tab?.id, tab?.url]);
  // What went wrong with one tab says nothing of another: the words go once a tab other than the one they were said over is in front.
  const noteOver = useRef<string>();
  useEffect(() => { noteOver.current = tab?.id; }, [note]);
  useEffect(() => { if (noteOver.current !== tab?.id) setNote((n) => (typeof n === "string" ? null : n)); }, [tab?.id]);
  const startEntry = ownsStartDraft(tab, owners.peek()) ? startDrafts.current.get(tab.id) : undefined;
  const savedStart = startEntry && startEntry.profile === tab?.profile && startEntry.openedAt === tab?.openedAt ? startEntry : undefined;
  const startScopeAtRender = bookmarkReviewScope();
  const startVisitAtRender = bookmarkVisit.current;
  const keepStartDraft = (patch: Partial<StartSearchDraft>) => {
    if (!tab || bookmarkReviewScope() !== startScopeAtRender || bookmarkVisit.current !== startVisitAtRender) return;
    const current = activeTab.peek();
    if (!ownsStartDraft(current, owners.peek()) || current.id !== tab.id ||
        current.profile !== tab.profile || current.openedAt !== tab.openedAt) return;
    const previous = startDrafts.current.get(current.id);
    const draft = { text: "", scope: "web" as const, ...previous?.draft, ...patch };
    if (draft.text || draft.scope !== "web") startDrafts.current.set(current.id, { profile: current.profile, openedAt: current.openedAt, draft });
    else startDrafts.current.delete(current.id);
  };
  const info = activeShellPage.value;
  // The wait it asked for is over.
  useEffect(() => { if (!info?.loading) setNote((n) => (n === READER_WAITS ? null : n)); }, [info?.loading]);
  toPage.current = (soft) => { if (!findOpen.current && occlusionHolders().length === 0 && !(soft && keyOnControl())) focusSurface(info?.wvId); };
  // Sites that wait while you focus (Labs): the card stands in place of the page, its Reader included.
  const waits = waitingHere.value;
  const rd = waits ? undefined : activeReader.value;
  const readerLoadingStatus = rd?.state === "loading" ? "Simplifying the page" : "";
  const internal = tab ? internalPage(tab.url) : null;
  // The web, rewritten for you (Labs): the tab's rewrite of this very article, in memory only; never on a private tab.
  const rewriting = readerRewrite(tab, rd);
  const rewriteFront = !!rewriting?.front;
  const web = !!tab && isWebUrl(tab.url);
  // That a page is out of date comes before what anybody says about it.
  const oldNote = oldNoteFor(tab), teamNote = oldNote ? undefined : teamLineFor(tab), siteNotes = siteNotesFor(tab);
  useEffect(() => { if (menu?.kind === "more" && tab) void articleMenuOpened(tab.id); }, [menu?.kind, tab?.id]);
  // One answer for every place that offers Agent storage (this menu, the page menu, the toolbar menu): the view has a site to show.
  const agentStorageSite = agentSiteOf(tab).kind === "site";
  // Point it out to the Agent (Labs): only for a website, and never for a private tab or one an agent holds, whose pages are not the person's to hand over.
  const canPractice = settings.value.labsPractice === true && web && !!tab && !tab.private && !tab.agent;
  // Compare pages (Labs): offered from the person's own tabs, once two pages are open.
  const canComparePages = compareOn.value && !!tab && !tab.private && !tab.agent && canCompare();
  // Open links together (Labs): the way back to what this tab's group was opened from.
  const groupBack = groupBackWords(tab ?? undefined);
  const canWatchPart = web && !!tab && !tab.private && !tab.agent;
  const canPointOut = settings.value.labsDesignPick === true && web && !!tab && !tab.private && !tab.agent;
  // Translate a page (Labs): the page itself, so not while Reader is over it; never a private tab or an agent's.
  const canTranslate = translateOn.value && mayTranslate(tab) && !rd;
  const blockedInfo = activeBlocked.value;
  const notOpen = usePageNotOpen(activeTab.value?.id), opening = usePageOpening(activeTab.value?.id);
  const warnedInfo = activeWarned.value;
  const stopped = !!blockedInfo || !!warnedInfo;
  const covered = !!internal || !!rd || !!waits;
  // Live pieces (Labs): parts of other pages in a strip beside this one. Only where pages are drawn by the system, over this document.
  const strips = piecesLabOn.value && web && !!tab && !covered && !stopped && !tab.private && !tab.agent && !tab.peek && mode.value !== "iframe" && piecesOn(pieces.value, tab.url).length > 0;
  const engInfo = activeEngine.value;
  const canAnswer = !stopped && !standalone && canAsk(tab, info);
  const makeApp = useMakeApp();
  const canTables = !stopped && canTakeTables(tab, info, engInfo);
  const canData = !stopped && !standalone && canUseData(tab, info);
  const canApi = !stopped && !standalone && canMakeApi(tab, info);
  const canTake = !stopped && canCollect(tab, info, engInfo);
  // Add from this page: whatever it holds that an app here can keep.
  const canOffers = !stopped && mayAdd(tab, info, engInfo);
  // With the Labs switch for Save what's on this page on, that row does this job (into a folder of its own), so only one of the two shows.
  const canFiles = !stopped && !canTake && canTakeFiles(tab, info, engInfo);
  const siteSearchLabel = !stopped && canAddSite(tab) ? siteMenuLabel(tab.url) : undefined;
  const badge = web ? badgeFor(engInfo, currentEngine.value) : null;
  // Labs, What Mini does instead of this extension: the dashed piece on a store listing (browse.html#extensions). Its panel closes
  // when the switch goes off or the tab leaves the listing.
  const offscreenTab = info?.adapter === "offscreen";
  // A framed page whose site refused to be shown inside Mini: the note stands in its place, and the banner under it steps aside.
  const refusedUrl = mode.value === "iframe" && web && !covered && !stopped && !offscreenTab && tab ? refusedFor(tab.id, iframeSrc.value[tab.id]) : undefined;
  // The engine that shows pages in full where they would be framed (`mini serve`), downloaded or not.
  const fullEngine = mode.value === "iframe" && !standalone ? engineList.value.find((e) => e.available && !e.builtIn) : undefined;
  const toFullEngine = fullEngine && tab && (!tab.agent || tab.control === "person")
    ? { label: usable(fullEngine) ? `Switch to ${shortName(fullEngine)}` : `Download ${shortName(fullEngine)}`, name: shortName(fullEngine), run: () => void requestEngine(tab.id, fullEngine.id).catch((e) => quietToast((e as Error).message)) }
    : undefined;
  const preview = opaquePreviewSource();
  const previewAction = preview && (
    <Button size="sm" kind="ghost" title="If the page looks blank, try the original address in a new tab" onClick={() => {
      if (opaquePreviewSource()?.tabId === preview.tabId && isCurrentPageActionSource(preview)) openRefusedOutside(preview.url);
    }}>Open in a new tab</Button>
  );
  // Inspect Element is offered where the engine can open its inspector; an engine that says it cannot hides it (features.automation).
  const inspectable = web && !!info?.wvId && !reportsUnsupported(automationOf(engInfo?.id ?? info?.engine), "inspect");
  // A calm bar at rest: the profile chip shows for a profile other than Personal, the engine chip while an engine is busy,
  // starting or needs repair. Otherwise both are reached from More (and ⌥⌘P for the profile).
  const showIdentityChip = (tab ? identityOf(tab) : newTabIdentity.value).kind !== "personal";
  const engineNeedsRepair = engineList.value.some((e) => !!e.startError);
  const showEngineChip = engineList.value.some(engineBusy) || !!info?.starting || engineNeedsRepair;
  const engineRowInMore = engineList.value.length > 1 || engineNeedsRepair;

  // Live cards (Labs): "Live card…" in the sidebar's menu for a tab. Only the view that shows the tab opens the dialog.
  const cardAsk = cardEditAsked.value;
  useEffect(() => {
    if (!cardAsk || cardAsk.tabId !== tab?.id) return;
    cardEditAsked.value = null;
    void editCard(cardAsk.tabId, cardAsk.want, cardAsk.offer);
  }, [cardAsk, tab?.id]);

  // --- one-time wiring
  useEffect(() => {
    const stops = startPageEffects();
    stops.push(startPeek());
    stops.push(startSiteZoom());
    stops.push(watchDarkPages());
    stops.push(watchPageWords());
    stops.push(watchHideParts());
    stops.push(startSiteCards());
    // Live pieces (Labs): its code loads the first time the switch is on.
    let stopPieces: (() => void) | undefined;
    stops.push(() => stopPieces?.());
    stops.push(piecesLabOn.subscribe((on) => { if (on) void import("../pieces/pieces").then((m) => { stopPieces ??= m.startPieces(); }, () => {}); }));
    stops.push(startPendingSwitches());
    stops.push(startSitesWait());
    stops.push(onSidebar((visible) => { shellSidebar.value = visible; }));
    markMounted(); // hand-offs (subscribed in main.tsx, before the handshake) apply from here on
    stops.push(startSidebarPublisher());
    registerSidebarCommands();
    stops.push(watchDetailsLab());
    stops.push(watchTypedLab());
    stops.push(watchVideoNotesLab());
    stops.push(effect(() => { cover.value = !!(activeTab.value && (isInternal(activeTab.value.url) || activeReader.value || waitingHere.value)); }));
    let lastTitle = "";
    let lastSub = "";
    stops.push(effect(() => {
      const t = activeTab.value;
      const s = tabs.value;
      let a: string;
      let b: string;
      if (!t) {
        a = "Browser";
        b = s.tabs.length === 1 ? "1 tab" : `${s.tabs.length} tabs`;
      } else {
        const g = t.group ? s.groups.find((x) => x.id === t.group) : undefined;
        let openCount = 0;
        for (const x of s.tabs) {
          if (!x.private && !x.snoozedUntil) openCount++;
        }
        a = t.private ? "Private tab" : titleOf(t);
        b = `${t.private ? "Private" : g?.name ?? "Browser"} · ${openCount === 1 ? "1 tab" : `${openCount} tabs`}`;
      }
      if (a === lastTitle && b === lastSub) return;
      lastTitle = a;
      lastSub = b;
      try { mini.ui?.setTitle?.(a, b); } catch { /* the title is a nicety */ }
    }));
    let hadTab = false;
    stops.push(effect(() => {
      // Keep at least one tab, and always a selected one.
      if (!ready.value || !visible.value) return; // a hidden instance (agent work) never invents tabs
      const s = tabs.value;
      const open = s.tabs.filter((t) => !t.snoozedUntil);
      if (open.length === 0) { void openTab(homeUrl()).catch((e: unknown) => quietToast((e as Error).message)); return; }
      if (s.activeId && open.some((t) => t.id === s.activeId)) hadTab = true;
      // The tab this view showed was closed in another window: not that window's page, nor a private one, comes in its place.
      else if (hadTab) void untracked(showAnotherTab);
      else {
        const pick = [...open].sort((a, b) => b.lastActive - a.lastActive)[0];
        if (pick) void dispatch({ type: "activate", id: pick.id, now: Date.now() });
      }
    }));
    stops.push(effect(() => {
      // Invalidate on the first observed move, including background tabs and pending extractions.
      // Returning to the same URL does not bring the old request or article back.
      for (const id of Object.keys(readers.value)) if (!readerFor(id)) untracked(() => setReader(id, null));
    }));
    let typesetSeen = settings.peek().labsTypeset === true;
    stops.push(effect(() => {
      // Typeset Reader (Labs) flipped while Reader is open: an article read the other way has its notes and figures in the
      // wrong place, so the open Reader reads again (the tab in view) or closes (the others); one read for typesetting is not kept.
      const now = settings.value.labsTypeset === true;
      if (now === typesetSeen) return;
      typesetSeen = now;
      untracked(() => {
        const activeId = activeTab.peek()?.id;
        for (const [id, r] of Object.entries(readers.value)) {
          if (r.state === "ready" && !!r.article.typeset === now) continue;
          setReader(id, null);
          if (id === activeId) void toggleReader();
        }
      });
    }));
    stops.push(effect(() => {
      const j = readerJump.value;
      if (!j) return;
      const t = activeTab.value;
      const p = pages.value[j.tabId];
      void readers.value;
      untracked(() => {
        if (!t || t.id !== j.tabId || Date.now() - j.at > READER_JUMP_MS) { readerJump.value = null; return; }
        const r = readerFor(j.tabId);
        if (!j.started) {
          if (!p || p.loading || p.failed || p.elsewhere || p.starting || p.askEngine || !sameDoc(t.url, j.url)) return;
          if (r) { readerJump.value = null; return; } // Reader is already open there: it shows the passage itself
          readerJump.value = { ...j, started: true };
          commandRef.current("browser.reader");
        } else if (!r || r.state === "ready") readerJump.value = null; // open (it jumps), or it could not open (its note says why)
      });
    }));
    // A page opened at a passage shows the words on the page itself, so Reader over that tab steps aside (passageOpen.ts).
    stops.push(effect(() => { const id = readerLeave.value?.tabId; if (id) untracked(() => { if (readers.value[id]) { setReader(id, null); closeRewrite(id); } }); }));
    visible.value = isVisible(); // the shell reports visibility right after init, before this view mounted
    const offVis = mini.on("visibility", (v: boolean) => { visible.value = v; if (v) scheduleBounds(); });
    // Every layout change reports the page rect again: the shell's `rect` pushes (move, resize, slot, split), the
    // container's own ResizeObserver (in pages.ts), a slot change, and a coming back to visible.
    const offRect = mini.on("rect", () => {
      const next = sidebarGuess();
      if (shellSidebar.peek() !== next) shellSidebar.value = next;
      onShellRect();
    });
    const offSlot = onSlot(() => { void iframeRect().then(() => { shellSidebar.value = sidebarGuess(); scheduleBounds(); }); });
    void iframeRect().then(() => { shellSidebar.value = sidebarGuess(); scheduleBounds(); });
    const offCmd = mini.on("command", (c: { name: string }) => commandRef.current(c.name));
    stops.push(watchBookmarkPutBack(mini));
    // Top-bar actions (AK17): "New tab" and "Reader" in the strip run the same commands as the keyboard shortcuts.
    const offNewTab = mini.handle("browser.tab.new.v1", async () => { commandRef.current("browser.newTab"); return { opened: true }; });
    stops.push(mini.handle("browser.open.v1", openAction));
    // Command bar actions (Close unpinned tabs, Tidy inactive tabs, Mute or unmute this site): the menu rows' own code, person only.
    for (const id of PALETTE_ACTION_IDS) stops.push(mini.handle(id, (_input: unknown, ctx?: UiHandlerCtx) => runPaletteAction(id, ctx)));
    stops.push(startReadPages());
    stops.push(startReadLater(), startLaterReady(() => openInternal("readlater")));
    stops.push(startWatched());
    if (!standalone) stops.push(startSaved(), startApis());
    if (!standalone) stops.push(startSigned());
    stops.push(startWatchesPages());
    stops.push(startCollections());
    if (!standalone) stops.push(startJobs(), mini.activeInterval(() => void endLost(), 60_000)); // jobs given to Mini in the address field, and answers from one page
    stops.push(startProjectTrail()); // Labs, Projects: which pages belong to the project the person is in
    stops.push(startHistoryWhere()); // Labs, History by workspace: whether History shows every workspace
    stops.push(startTeamPages());
    stops.push(startTeamGroups());
    stops.push(startTeamPassages());
    stops.push(startTeamTakes());
    stops.push(startTeamReplies());
    stops.push(startTeamWants());
    stops.push(startTeamSites());
    startTeamOld();
    stops.push(startTeamWatches());
    stops.push(startSiteSearches());
    // The shell's top band draws this view's bar (docs/design/browser-chrome-in-topbar.md): it says when, and sends its presses here.
    const offHosted = mini.handle("toolbar.hosted", async (a: { on?: boolean; tabs?: boolean }) => {
      if (!a?.on) idleBlank.current = null;
      hostedBar.value = { on: !!a?.on, tabs: !!a?.tabs };
      return { ok: true };
    });
    const offTbItem = mini.handle("toolbar.item", async (a: { id?: string; anchor?: unknown; tabId?: string; byKey?: boolean; soft?: boolean }) => {
      if (typeof a?.byKey === "boolean") bandPressed(a.byKey);
      if (a?.id === "focusPage") toPage.current(a.soft === true);
      else if (a?.id === "addressEdited") {
        if (a.tabId === idleBlank.current) idleBlank.current = null;
      } else await toolbarRef.current.item(String(a?.id ?? ""), a?.anchor);
      return { ok: true };
    });
    const offTbSuggest = mini.handle("toolbar.suggest", async (a: { text?: string; scope?: unknown; tabId?: string | null }) => {
      if (a?.tabId !== undefined && a.tabId !== (activeTab.peek()?.id ?? null)) return { rows: [] };
      return toolbarRef.current.suggest(String(a?.text ?? ""), typeof a?.scope === "string" ? a.scope : undefined);
    });
    const offTbCommit = mini.handle("toolbar.commit", async (a: { text?: string; row?: unknown; scope?: unknown; alt?: boolean; meta?: boolean; shift?: boolean; tabId?: string | null }) => {
      if (a?.tabId !== undefined && a.tabId !== (activeTab.peek()?.id ?? null)) return { ok: false };
      if (idleBlank.current === activeTab.peek()?.id) idleBlank.current = null;
      await toolbarRef.current.commit({ text: String(a?.text ?? ""), row: a?.row ?? null, ...(typeof a?.scope === "string" ? { scope: a.scope } : {}), alt: !!a?.alt, meta: !!a?.meta, shift: !!a?.shift });
      return { ok: true };
    });
    // Paste and go in the band's address menu: the shell read the clipboard on the person's press and sends the text; it goes where
    // the same text typed and sent with Return would go. Refused in the same place `toolbar.commit` is: another tab is current now.
    const offTbPaste = mini.handle("toolbar.paste", async (a: { text?: unknown; tabId?: string | null }) => {
      if (typeof a?.text !== "string" || (a.tabId !== undefined && a.tabId !== (activeTab.peek()?.id ?? null))) return { ok: false };
      const ok = toolbarRef.current.paste(a.text);
      if (ok && idleBlank.current === activeTab.peek()?.id) idleBlank.current = null;
      return { ok };
    });
    const offReader = mini.handle("browser.reader.toggle.v1", async () => { commandRef.current("browser.reader"); return { toggled: true }; });
    // open.url (CONTRACT § 3.8): the shell opens this view with `{intent, data}`, or hands it to the running one.
    // A link that names a project opens in that project's profile, or asks; never in another profile's accounts.
    const offIntent = standalone ? () => {} : mini.on("intent", (i) => {
      void handleOpenUrlIntent(i as { intent: string; data: unknown }, { appId: APP_ID, planFor, peekFromIntent, showLocal: showLocalTab, ask: setProfileDialog, again: tabAgain,
        // Notes on a video (Labs): a link to a moment goes there in the tab that has the video open already.
        openIn: async (url, id, opts) => (id.kind === "personal" && await goToMoment(url)) || openIn(url, id, opts),
        ...(settings.peek().labsSameTab ? { goToOpen: async (url, id, openedBy) => (id.kind === "personal" && await goToMoment(url)) || goToOpenPage(url, id, openedBy, say) } : {}) });
      void handleOpenLinksIntent(i as { intent: string; data: unknown; from?: unknown });
    });
    // Downloads in progress show as a status item in Mini's top band; clicking it opens the downloads list. One that takes a while
    // is a live entry with its progress and Cancel instead (downloadActivity.ts), so the count steps back while that is up.
    let statusShown: string | undefined;
    const entryUp = signal(false);
    if (!standalone) {
      const follow = followDownloads({ activities: mini.activities, cancel: (id) => { void cancelDownload(id); }, shown: (on) => { entryUp.value = on; } }, `downloads.${Math.random().toString(36).slice(2, 8)}`);
      stops.push(effect(() => follow.see(downloads.value)), () => follow.stop());
    }
    if (!standalone) stops.push(effect(() => {
      const item = entryUp.value ? null : downloadStatus(downloads.value);
      if (item?.tooltip === statusShown) return;
      statusShown = item?.tooltip;
      if (item) void mini.status.set(item).catch(() => { if (statusShown === item.tooltip) statusShown = undefined; });
      else void mini.status.clear().catch(() => {});
    }));
    const offStatus = standalone ? () => {} : mini.status.onClick(() => commandRef.current("browser.downloads"));
    // The engine registry updates defaults; running pages keep their engine and state.
    const onResize = () => { setNarrow(innerWidth < 520); scheduleBounds(); };
    onResize();
    addEventListener("resize", onResize);
    mini.kv.get<ReaderPrefs>(KV.readerPrefs).then((p) => {
      // An appearance change made while startup was reading takes precedence over that older snapshot.
      if (readerPrefsEdited.current) return;
      if (p && p.font && p.theme && p.size) { const { justify, paged, ...rest } = p; setPrefsState({ ...DEFAULT_READER, ...rest, ...(typeof justify === "boolean" ? { justify } : {}), ...(typeof paged === "boolean" ? { paged } : {}) }); }
    }).catch(() => {});
    void loadClosed().catch(() => {});
    if (standalone) demoFromQuery();

    const me = instanceId();
    let lastInteract = Date.now();
    let lastFocusWrite = 0;
    const touch = () => { lastInteract = Date.now(); };
    for (const ev of ["pointerdown", "keydown", "focus"]) addEventListener(ev, touch, true);
    // Tell other views which tab this one shows.
    stops.push(effect(() => {
      const id = activeTab.value?.id ?? null;
      untracked(() => {
        if (ready.value && visible.value) {
          lastFocusWrite = Date.now();
          void mini.kv.set(KV.focus, { instance: me, tabId: id, at: lastFocusWrite }).catch(() => {});
        }
      });
    }));
    const live = liveTabs(async () => {
      await refreshTabs();
      // However many come back together (a computer that was asleep, a Monday morning), it is one notice.
      const now = Date.now(), back = await wakeSnoozed(now), mine = backByThisView(back, now);
      if (mine.length) mini.ui.toast(backWords(mine.map(titleOf)));
      saySetsReady(takeOpenedSets());
      loadAhead(back);
      loadSoonBack();
      void dropWakeScheduleIfIdle();
    }, () => { const { snoozed } = tabSummary(tabs.value.tabs); return [...snoozed.map((t) => t.snoozedUntil), ...leadTimes(snoozed, Date.now()), ...setTimes(tabs.value.sets, Date.now())]; });
    stops.push(startLoadAhead());
    const offStorage = mini.on("storage.changed", (event) => {
      if (event.appId === mini.app.id && event.workspace === mini.context.workspace && (event.key === KV.tabs || event.key === KV.private)) live.invalidate();
      if (event.appId === mini.app.id && event.workspace === mini.context.workspace && event.key === KV.profiles) void refreshProfiles();
      // Another view closed or reopened a tab, or cleared history: what this one offers to reopen follows.
      if (event.appId === mini.app.id && event.workspace === mini.context.workspace && event.key === KV.closed) void loadClosed().catch(() => {});
      if (event.appId === mini.app.id && event.workspace === mini.context.workspace && event.key === KV.downloads) void followSavedDownloads();
    });
    const offHello = mini.on("hello", () => live.invalidate());
    const offLag = mini.on("events.lagged", () => live.invalidate());
    const offReturn = mini.on("visibility", (v: boolean) => { if (v) live.invalidate(); });
    stops.push(effect(() => { tabSummary(tabs.value.tabs).snoozed; live.schedule(); }));
    stops.push(startPageSets());
    live.invalidate();
    // Backstop only: tab changes arrive as `storage.changed` (and `hello`/`events.lagged`/`visibility` re-read).
    const fallback = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      if (visible.value || tabs.value.sets || tabSummary(tabs.value.tabs).snoozedCount > 0) live.invalidate();
    }, 60_000);
    // Presence has a separate freshness contract from tab storage (15s TTL, 5s heartbeat; skipped while hidden).
    const pt = setInterval(async () => {
      if (!visible.value || (typeof document !== "undefined" && document.visibilityState === "hidden")) return;
      const now = Date.now();
      if (now - lastFocusWrite < 4500 && now - lastInteract >= 5000) return;
      try {
        const f = await mini.kv.get<{ instance: string; at: number }>(KV.focus);
        if (!f || f.instance === me || now - f.at > 15_000 || now - lastInteract < 5000) {
          lastFocusWrite = Date.now();
          await mini.kv.set(KV.focus, { instance: me, tabId: activeTab.value?.id ?? null, at: lastFocusWrite });
        }
      } catch { /* host busy: next heartbeat */ }
    }, 5000);
    // Idle sleep, the live-page budget and memory-pressure discards run in the tab manager (tabManager.ts, started with
    // the page effects); it pauses while the document is hidden.
    const onKey = (e: KeyboardEvent) => shortcutRef.current(e);
    addEventListener("keydown", onKey);
    return () => {
      stops.forEach((s) => s()); offVis(); offRect(); offSlot(); offCmd(); offNewTab(); offHosted(); offTbItem(); offTbSuggest(); offTbCommit(); offTbPaste(); offReader(); offIntent(); offStatus(); offStorage(); offHello(); offLag(); offReturn(); live.stop(); clearInterval(fallback); clearInterval(pt);
      removeEventListener("resize", onResize); removeEventListener("keydown", onKey);
      for (const ev of ["pointerdown", "keydown", "focus"]) removeEventListener(ev, touch, true);
    };
  }, []);

  // --- commands
  /** The address field: this view's own, or the one the shell draws in the top band while it carries this view's bar. */
  function focusAddress() {
    if (hostedBar.peek().on) postShell({ type: "toolbar.omnibox", op: "focus" }); else omni.current?.focus();
  }
  function openBlank(isPrivate: boolean, inGroup = false) {
    // Dispatch selects synchronously. Wait for the new tab's toolbar to render before focusing it.
    void newTab({ private: isPrivate, inGroup }).catch(toastErr);
    const id = tabs.peek().activeId;
    idleBlank.current = !isPrivate && hostedBar.peek().on ? id : null;
    requestAddress({ id });
  }
  function reusableBlank(t: Tab) {
    // Naming a Start tab makes it a deliberate destination, not an untouched blank.
    return isUntouchedBlank(t) && sameIdentity(identityOf(t), newTabIdentity.peek());
  }
  function changePageZoom(step: "in" | "out" | "reset") {
    const current = activeTab.peek();
    if (!current || current.id !== tab?.id || current.url !== tab.url || !isWebUrl(current.url)) return;
    // The tab state changes at dispatch, before the next paint. Count every press from that state.
    const factor = step === "reset" ? 1 : (current.zoom ?? 1) + (step === "in" ? 0.1 : -0.1);
    void zoomTab(current.id, factor).catch(toastErr);
  }
  function runCommand(name: string) {
    // The tabs in order, 1 to 8; 9 is the last one, as in other browsers.
    const nth = /^browser\.tab([1-9])$/.exec(name)?.[1];
    if (nth) {
      const t = nth === "9" ? switchableTabs().at(-1) : switchableTabs()[Number(nth) - 1];
      if (t) void activate(t.id);
      return;
    }
    switch (name) {
      case "browser.newTab": {
        const current = activeTab.peek();
        // Even the active blank may already be closing or belong to another pane.
        const candidate = current && reusableBlank(current) ? current.id : idleBlank.current;
        const blank = candidate && switchableTabs().find(t => t.id === candidate && reusableBlank(t));
        if (blank) {
          if (blank !== current) void activate(blank.id).catch(toastErr);
          requestAddress({ id: blank.id });
        } else openBlank(false);
        break;
      }
      case "browser.newPrivateTab": openBlank(true); break;
      // A new tab at the end of the group you are in. An idle blank is never reused: it belongs to no group.
      case "browser.newTabInGroup": openBlank(false, true); break;
      case "browser.copyMarkdownLink": {
        const t = activeTab.peek();
        if (t) void handleSidebarCommand("sidebar.action", { id: t.id, action: "copyMarkdownLink" }).catch((e) => quietToast((e as Error).message));
        break;
      }
      case "browser.sendPage": void sharePage(); break;
      case "browser.backToPin": void backToPin(); break;
      // The shell's Agent button in front of this view (flow SHL-07): the Agent opens beside the page, with it attached.
      case "browser.askAgent": {
        const current = activeTab.peek();
        const params = pageAskParams(current, current ? readerExcerpt(current.id, AGENT_PAGE_TEXT_MAX) : undefined);
        mini.ui.openView({ app: "dev.mini.agent", view: "panel", slot: "pane", params });
        break;
      }
      case "browser.downloads": {
        const el = document.querySelector('button[aria-label^="Downloads"]') ?? document.querySelector('.br-bar button[aria-label="More"]');
        setMenu({ kind: "downloads", ...(el ? anchorBelow(el, 340) : popupAt(undefined, 340, innerWidth)) });
        break;
      }
      case "browser.focusAddress": focusAddress(); break;
      case "browser.find": openFind(); break;
      case "browser.findInTabs": openFindInTabs(); break;
      case "browser.answers": void openInternal("answers").catch(toastErr); break;
      // Look again (Labs): on a page with a kept earlier reading, ⌘R looks again (reloads, then shows what changed); else it reloads.
      case "browser.reload": {
        // Keyboard commands follow the selection immediately; the previous tab may still be painted.
        const current = activeTab.peek();
        if (current) void reloadOrLookAgain(current.id, (id) => control(id, "reload")).catch(toastErr);
        break;
      }
      case "browser.closeTab": {
        if (activeTab.peek()?.peek) { void dismissPeek(); break; }
        const id = tabs.peek().activeId;
        if (id) void closeTabWithUndo(id);
        break;
      }
      case "browser.reader": void toggleReader(); break;
      case "browser.savePdf": { const t = activeTab.peek(); void printFromCommand(activeEngine.peek(), t, t ? pages.peek()[t.id] : undefined, t?.id ?? ""); break; }
      case "browser.reopenClosedTab": void reopenClosed(); break;
      case "browser.reopenWindow": void reopenWindow(); break;
      case "browser.inspect": void inspect(); break;
      case "browser.inspectPick": void inspect("pick"); break;
      // Agent storage: what agents saved for this site. The page menu, the toolbar menu and the More menu offer it only on a site; the command (command bar, app menu, ⌥⌘K) opens it on any tab, and the view says in words why a private tab or a page that is not on the web has nothing.
      case "browser.agentStorage": setMenu(null); setPageMenu(null); setAgentStorageOpen(true); break;
      case "browser.back": if (tab) void control(tab.id, "back").catch(toastErr); break;
      case "browser.forward": if (tab) void control(tab.id, "forward").catch(toastErr); break;
      case "browser.prevTab":
      case "browser.nextTab": {
        const openTabs = switchableTabs();
        const current = tabs.peek().activeId;
        const index = openTabs.findIndex(t => t.id === current);
        const prev = name === "browser.prevTab";
        const next = prev ? openTabs[index - 1] ?? openTabs.at(-1) : openTabs[index + 1] ?? openTabs[0];
        if (next && next.id !== current) void activate(next.id);
        break;
      }
      case "browser.bookmark": void toggleBookmark(); break;
      case "browser.readLater": void saveTabForLater(activeTab.peek()?.id); break;
      // BRW-18: ⌘Y (Ctrl+H off a Mac) opens History, as in other browsers.
      case "browser.history": void openInternal("history").catch(toastErr); break;
      case "browser.zoomIn": changePageZoom("in"); break;
      case "browser.zoomOut": changePageZoom("out"); break;
      case "browser.zoomReset": changePageZoom("reset"); break;
      case "browser.pinTab": void pinCurrentTab(); break;
    }
  }
  // The keyboard pins through the sidebar's own plan, so the saved spot and Undo for a place work as they do from the menu.
  async function pinCurrentTab() {
    const t = activeTab.peek();
    if (!t || t.peek) return;
    // Pinning clears a tab's group without a word; from the keyboard that would be a surprise, so ask first.
    if (!t.pinned && t.group) { quietToast("Take it out of its group first."); return; }
    const unpin = !!t.pinned;
    try {
      const r = await handleSidebarCommand("sidebar.action", unpin
        ? { id: t.id, action: "unpin" }
        : { id: t.id, action: "pin", requireUngrouped: true });
      const undo = r.undo;
      quietToast(unpin ? "Unpinned" : "Pinned", undo ? { label: "Undo", run: () => { void handleSidebarCommand("sidebar.action", { id: t.id, action: undo }).catch((e) => quietToast((e as Error).message)); } } : undefined, undo ? 10_000 : undefined);
    } catch (e) { quietToast((e as Error).message); }
  }
  // ⌘Return: the active pinned tab goes back to the page it was pinned on, by the sidebar's own "Back to …" plan (spot, Look again).
  // A tab that is not pinned is left alone, with no message: a stray press must not nag.
  async function backToPin() {
    const t = activeTab.peek();
    if (!t || t.peek || !t.pinned || !t.home) return;
    if (!isAway(t)) { quietToast("This tab is already on its pinned page."); return; }
    try { await handleSidebarCommand("sidebar.action", { id: t.id, action: "home" }); } catch (e) { quietToast((e as Error).message); }
  }
  async function reopenClosed() {
    try {
      const e = await reopenClosedTab();
      quietToast(e ? `Reopened ${pageTitle(e).slice(0, 50)}` : "No closed tabs to reopen");
    } catch {
      quietToast("Couldn’t confirm a closed tab reopened. Check your open tabs before trying again.");
    }
  }
  // The window comes back on the tab that was in front; the others it showed never closed and are in the tab list.
  async function reopenWindow() {
    try {
      const r = await reopenClosedWindow();
      quietToast(r.kind === "opened" ? (r.others > 0 ? "Reopened your window. Its other tabs are in the tab list." : "Reopened your window.")
        : r.kind === "none" ? "No closed window to reopen."
        : r.kind === "elsewhere" ? "That window’s tabs are open in another window now."
        : "Could not reopen the window. Your tabs are still here.");
    } catch {
      quietToast("Could not reopen the window. Your tabs are still here.");
    }
  }
  async function inspect(mode: "open" | "pick" = "open") {
    const t = activeTab.value;
    if (!t || !isWebUrl(t.url) || !inspectable) return;
    try { await inspectTab(t.id, { mode }); } catch (e) { setNote((e as Error).message); }
  }
  function stepHistory(direction: "back" | "forward") {
    const current = activeTab.peek();
    if (current) void control(current.id, direction).catch(toastErr);
  }
  function shortcut(e: KeyboardEvent) {
    if (e.defaultPrevented || e.isComposing) return;
    if (recent.onKeyDown(e)) return;
    if (e.key === "Escape" && e.keyCode !== 229 && tab?.peek && !menu && !pageMenu && !find.open && !document.querySelector('[role="dialog"], [role="menu"]')) {
      e.preventDefault();
      if (!e.repeat) void dismissPeek();
      return;
    }
    if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.key === "PageUp" || e.key === "PageDown")) {
      e.preventDefault(); runCommand(e.key === "PageUp" ? "browser.prevTab" : "browser.nextTab"); return;
    }
    if (agentStorageShortcut(e)) { e.preventDefault(); runCommand("browser.agentStorage"); return; }
    if (findInTabsShortcut(e)) { e.preventDefault(); if (!e.repeat) runCommand("browser.findInTabs"); return; }
    if (markdownLinkShortcut(e)) { e.preventDefault(); if (!e.repeat) runCommand("browser.copyMarkdownLink"); return; }
    if (sendPageShortcut(e)) { e.preventDefault(); if (!e.repeat) runCommand("browser.sendPage"); return; }
    if (readLaterShortcut(e)) { e.preventDefault(); if (!e.repeat) runCommand("browser.readLater"); return; }
    if (newTabInGroupShortcut(e)) { e.preventDefault(); if (!e.repeat) runCommand("browser.newTabInGroup"); return; }
    if (backToPinShortcut(e) && !document.querySelector('[role="dialog"]')) { e.preventDefault(); runCommand("browser.backToPin"); return; }
    const inspection = inspectShortcut(e);
    if (inspection) { e.preventDefault(); runCommand(inspection === "pick" ? "browser.inspectPick" : "browser.inspect"); return; }
    if ((e.altKey || e.metaKey) && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
      if (e.shiftKey || (e.target instanceof Element && e.target.closest("input, textarea, [contenteditable]"))) return;
      e.preventDefault(); stepHistory(e.key === "ArrowLeft" ? "back" : "forward"); return;
    }
    const mod = e.metaKey || e.ctrlKey;
    // ⇧⌘G only while the find bar is up: elsewhere it is the shell's.
    if (!e.altKey && ((e.key === "F3" && !mod) || (mod && e.key.toLowerCase() === "g" && (!e.shiftKey || showFind)))) {
      e.preventDefault(); if (!e.repeat) findAgain(e.shiftKey); return;
    }
    if (!mod) return;
    // Mod+Shift+L is the shell's Look panel (the SDK forwards it from this frame); it is no longer "focus the address bar".
    if (e.shiftKey && !e.altKey && (e.key.toLowerCase() === "l" || e.code === "KeyL")) return;
    if (!e.altKey && !e.shiftKey && /^[1-9]$/.test(e.key)) {
      e.preventDefault();
      runCommand(`browser.tab${e.key}`);
      return;
    }
    if (e.metaKey && !e.altKey && e.shiftKey && ["BracketLeft", "BracketRight"].includes(e.code)) {
      e.preventDefault(); runCommand(e.code === "BracketLeft" ? "browser.prevTab" : "browser.nextTab"); return;
    }
    if (!e.altKey && e.key.toLowerCase() === "j" && (isApplePlatform() ? e.metaKey && e.shiftKey && !e.ctrlKey : e.ctrlKey && !e.shiftKey && !e.metaKey)) {
      e.preventDefault(); runCommand("browser.downloads"); return;
    }
    if (isHistoryShortcut(e, isApplePlatform())) { e.preventDefault(); runCommand("browser.history"); return; }
    const k = e.key.toLowerCase();
    // Mod+Alt+P: the profile panel (Option changes `key` on a Mac, so the physical key counts too). With the bar in the shell's band there is no chip here.
    if ((k === "p" || e.code === "KeyP") && e.altKey && !e.shiftKey) { e.preventDefault(); openAtBar("identity", ".br-bar .id-chip", 300); }
    else if ((k === "p" || e.code === "KeyP") && e.shiftKey && !e.altKey) { e.preventDefault(); if (!e.repeat) runCommand("browser.pinTab"); }
    // ⌥⇧⌘T: reopen the window closed last (Option changes `key` on a Mac, so the physical key counts).
    else if (e.code === "KeyT" && e.shiftKey && e.altKey) { e.preventDefault(); if (!e.repeat) runCommand("browser.reopenWindow"); }
    // Print or Save page as PDF (one command): taken only where the page's engine can, so the key is left alone everywhere else.
    else if ((k === "p" || e.code === "KeyP") && !e.shiftKey && !e.altKey) { const t = activeTab.peek(); if (t && canSavePdf(activeEngine.peek(), t, pages.peek()[t.id])) { e.preventDefault(); if (!e.repeat) runCommand("browser.savePdf"); } }
    else if (k === "t" && e.shiftKey) { e.preventDefault(); if (!e.repeat) runCommand("browser.reopenClosedTab"); }
    else if (k === "t") { e.preventDefault(); runCommand("browser.newTab"); }
    else if (k === "n" && e.shiftKey) { e.preventDefault(); if (!e.repeat) runCommand("browser.newPrivateTab"); }
    else if (k === "w" && !e.shiftKey) { e.preventDefault(); if (!e.repeat) runCommand("browser.closeTab"); }
    else if (k === "l") { e.preventDefault(); runCommand("browser.focusAddress"); }
    else if (k === "f" && !e.shiftKey) { e.preventDefault(); runCommand("browser.find"); }
    // BRW-07: ⇧⌘R toggles Reader, as in other browsers; ⌥⌘R, its older key, still does (Option changes `key` on a Mac, so the code counts).
    else if ((k === "r" || e.code === "KeyR") && (e.shiftKey || e.altKey)) { e.preventDefault(); if (!e.repeat) runCommand("browser.reader"); }
    else if (k === "r") { e.preventDefault(); runCommand("browser.reload"); }
    // Not with Shift: ⇧⌘D is no bookmark, and the shell may keep it here (Zoom out to the desk, a lab).
    else if (k === "d" && !e.shiftKey) { e.preventDefault(); void toggleBookmark(); }
    else if (e.key === "[") { e.preventDefault(); stepHistory("back"); }
    else if (e.key === "]") { e.preventDefault(); stepHistory("forward"); }
    else if (e.key === "=" || e.key === "+") { e.preventDefault(); changePageZoom("in"); }
    else if (e.key === "-") { e.preventDefault(); changePageZoom("out"); }
    else if (e.key === "0") { e.preventDefault(); changePageZoom("reset"); }
  }
  commandRef.current = runCommand;
  shortcutRef.current = shortcut;
  /** A page that did not open says so in its own place (FailedNote), so the same words are not put below it as well. */
  const toastErr = (e: unknown) => { const { message } = e as Error; if (!message || pages.value[activeTab.value?.id ?? ""]?.failed !== message) setNote(message); };
  /** History's "Reopen" on a closed group: says what came back, or why nothing did. */
  const reopenGroupFromHistory = async (id: string) => {
    try {
      const back = await reopenClosedGroup(id);
      if (!back.length) { mini.ui.toast("This group has no closed tabs to bring back."); return; }
      const name = groupNameLine(back[0]?.entry.group?.name ?? "");
      mini.ui.toast(`Reopened group${name ? ` “${name}”` : ""} (${back.length} ${back.length === 1 ? "tab" : "tabs"}).`);
    } catch {
      mini.ui.toastError("Could not confirm which closed tabs this group has. Check your open tabs before trying again.");
    }
  };

  // --- page actions
  const bookmarked = tab ? findBookmark(bookmarks.value, tab.url) : undefined;
  /** The page in front waits on the Read later list: the menus offer "Mark as read" instead of saving it again. */
  const toRead = !!waitingRow(tab);
  const refreshHere = web && refreshOrigin(tab) !== null;
  const readLaterRow = web && !tab?.private && (toRead
    ? <MenuItem icon="check" onClick={() => { setMenu(null); void markTabRead(tab); }}>Mark as read</MenuItem>
    : <MenuItem icon="book" shortcut={formatShortcut(SAVE_LATER_KEY)} onClick={() => { setMenu(null); void saveTabForLater(tab?.id); }}>Read page later</MenuItem>);
  async function toggleBookmark() {
    if (bookmarkAsk) return;
    const t = activeTab.value;
    if (!t || !isWebUrl(t.url)) return;
    const ex = findBookmark(bookmarks.value, t.url);
    // BRW-16: a saved page opens the same sheet to edit it, with Remove.
    // A bookmark saved from a private tab is marked so it is never handed to another app as a kept thing (core/kept.ts).
    if (ex) { editBookmarkAsked(ex); return; }
    setBookmarkAsk({ url: t.url, scope: bookmarkReviewScope(), visit: bookmarkVisit.current, title: t.title || hostOf(t.url), ...(t.private ? { private: true } : {}) });
  }
  /** The sheet for a saved bookmark, from the star or from its row on the Bookmarks page. */
  function editBookmarkAsked(saved: Bookmark) {
    if (bookmarkAsk) return;
    setBookmarkAsk({ url: saved.url, scope: bookmarkReviewScope(), visit: bookmarkVisit.current, title: saved.title, edit: { bookmark: { ...saved } } });
  }
  const bookmarkAskInScope = (ask: NonNullable<typeof bookmarkAsk>) =>
    ask.scope === bookmarkReviewScope() && ask.visit === bookmarkVisit.current;
  async function removeBookmarkAsked(ask: NonNullable<typeof bookmarkAsk>): Promise<BookmarkRemoveProblem | undefined> {
    const edit = ask.edit;
    if (!edit) return;
    const inScope = () => bookmarkAskInScope(ask);
    if (!inScope()) return "bookmark-changed";
    const reviewed = edit.bookmark;
    const workspace = mini.context?.workspace;
    let removed = false, index = 0;
    await mutateBookmarks((s) => {
      index = s.items.findIndex(item => item.id === reviewed.id);
      // This also runs against a fresher list after a rejected compare-and-swap.
      const [current, duplicate] = s.items.filter(item => item.id === reviewed.id);
      removed = inScope() && !!current && !duplicate && current.url === reviewed.url && current.title === reviewed.title &&
        current.folder === reviewed.folder && current.addedAt === reviewed.addedAt && current.private === reviewed.private;
      return removed ? bm.remove(s, reviewed.id) : s;
    });
    if (!removed) return "bookmark-changed";
    setBookmarkAsk((current) => current === ask ? null : current);
    if (inScope()) sayBookmarkRemoved({ item: reviewed, index, workspace });
  }
  async function saveBookmark(ask: NonNullable<typeof bookmarkAsk>, choice: BookmarkChoice) {
    if (!bookmarkAskInScope(ask)) return "context-changed" as const;
    let problem: BookmarkSaveProblem | undefined;
    const folderId = uid("f");
    let filed = choice.folder;
    await mutateBookmarks((s) => {
      if (!bookmarkAskInScope(ask)) { problem = "context-changed"; return s; }
      const edited = ask.edit?.bookmark;
      const current = edited ? s.items.find((item) => item.id === edited.id) : findBookmark(s, ask.url);
      // Add is not permission to edit a bookmark saved by another view while this dialog was open.
      const changed = edited
        ? current?.title !== edited.title || current.folder !== edited.folder || current.url !== edited.url
        : !!current;
      problem = changed ? "bookmark-changed"
        : choice.folder !== null && !s.folders.some((folder) => folder.id === choice.folder) ? "folder-missing"
          : edited && choice.url && bookmarkAddressTaken(s, edited.id, choice.url) ? "address-taken" : undefined;
      if (problem) return s;
      // The new folder and the bookmark in it are one change, so neither is kept without the other.
      const made = choice.newFolder ? folderNamed(s, folderId, choice.newFolder) : { state: s, folder: choice.folder };
      filed = made.folder;
      return edited ? bm.edit(made.state, edited.id, { ...choice, folder: filed }) : bm.add(made.state, { id: uid("b"), url: ask.url, title: choice.title, folder: filed, at: Date.now(), private: !!ask.private });
    });
    if (!bookmarkAskInScope(ask)) return "context-changed" as const;
    if (problem) return problem;
    const folder = filed ? bookmarks.value.folders.find((f) => f.id === filed)?.name ?? null : null;
    if (!ask.edit && !ask.private) noteTrailSaved(activeTab.peek(), tabs.peek().tabs, ask.url);
    setBookmarkAsk((current) => current === ask ? null : current);
    mini.ui.toast(bookmarkedToast(choice.title, folder));
    tellBookmarked(ask, choice.title);
  }

  /** What Reader last said over the page. It goes once Reader is asked again, whatever comes of that. */
  const readerSaid = useRef("");
  const readerSays = (text: string) => { readerSaid.current = text; setNote(text); };
  async function toggleReader() {
    const t = activeTab.value;
    if (!t || !isWebUrl(t.url)) return;
    if (readerFor(t.id)) { setReader(t.id, null); closeRewrite(t.id); return; }
    const p = pages.value[t.id];
    if (p?.loading) { readerSays(READER_WAITS); return; }
    setNote((n) => (n === readerSaid.current ? null : n));
    const request: ReaderState = { state: "loading", source: { url: t.url, wvId: p?.wvId, loadStart: p?.loadStart, loadCompletion: p?.loadCompletion } };
    setReader(t.id, request);
    try {
      // Typeset Reader (Labs): the article is read for typesetting (notes moved out, figures kept). Still only on this device.
      const article = settings.peek().labsTypeset ? await fetchArticle(t.id, { typeset: true }) : await fetchArticle(t.id);
      if (readerFor(t.id) !== request) return;
      if (!sameDoc(article.url, t.url)) { setReader(t.id, null); return; }
      if (!isReadable(article)) {
        setReader(t.id, null);
        // A background result can settle its own Reader request, not the notice on the tab in front.
        if (activeTab.peek()?.id === t.id) readerSays(NOT_ARTICLE);
        return;
      }
      setReader(t.id, { state: "ready", article, source: request.source, position: { top: 0 } });
      learnArticle(t, article);
    } catch (e) {
      if (readerFor(t.id) !== request) return;
      setReader(t.id, null);
      if (activeTab.peek()?.id === t.id) readerSays((e as Error).message);
    }
  }

  /** The words searched for last in this view, for Find next once the bar is closed. Never a private tab's. */
  const lastFind = useRef("");
  /** Find next and Find previous (F3, ⌘G): the next match of the words in the bar, or, with no bar up, of the ones searched for last. */
  function findAgain(backwards: boolean) {
    const words = showFind ? findInput.current?.value : "";
    if (words) { void runFind(words, backwards); return; }
    if (openFind() && lastFind.current) typeFind(lastFind.current);
  }
  /** Whether the find bar is up now. */
  function openFind(): boolean {
    // History, Bookmarks, Extensions and the new tab page have a search of their own: Find goes to it.
    // A saved copy open on the Read later page is an article, and brings Reader's own finder.
    if (!web && !savedCopyOpen(tab)) { focusPageSearch(); return false; }
    if (!findIsCurrent()) return false;
    if (findView === "opening" || (findInReader && !readerFinder.peek())) {
      quietToast("Reader is still opening. Try Find again when it’s ready.");
      return false;
    }
    if (findView === "rewrite") {
      quietToast("Find doesn’t search a rewritten article. Go back to the original to use it.");
      return false;
    }
    setFind((f) => ({ ...f, open: true }));
    if (find.open) { findInput.current?.focus(); findInput.current?.select(); }
    return true;
  }
  /** Find in all tabs (ui/FindInTabs.tsx), from the word in the find bar when that is open. */
  function openFindInTabs() {
    if (findTabs.peek()) return;
    setMenu(null); setPageMenu(null);
    findTabs.value = { text: (find.open && findInput.current?.value) || "" };
  }
  /** A result was pressed: its tab comes to the front, and the find bar opens there once it is the one drawn. */
  const findLanding = useRef<(TabHit & { there?: boolean }) | null>(null);
  const [, landFind] = useState(0);
  function goToHit(hit: TabHit) {
    findTabs.value = null;
    if (!tabs.peek().tabs.some((t) => t.id === hit.tabId)) { quietToast("That tab was closed."); return; }
    findLanding.current = { ...hit };
    landFind((n) => n + 1);
    if (activeTab.peek()?.id !== hit.tabId) void activate(hit.tabId).catch((e) => { findLanding.current = null; toastErr(e); });
  }
  const findSeq = useRef(0);
  const findComposing = useRef(false);
  const findTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const findPage = findDocument(tab, info);
  const findView = savedCopyOpen(tab) ? "reader" : findViewOf(rd, rewriteFront, settings.value.labsTypeset);
  const findInReader = findView === "reader" || findView === "typeset"; // both views bring their own finder
  const findTarget = useRef({ id: tab?.id, page: findPage, view: findView });
  const showFind = find.open && findTarget.current.page === findPage && findTarget.current.view === findView;
  function findIsCurrent() {
    const current = activeTab.peek();
    if (!current || current.id !== tab?.id || findDocument(current, pages.peek()[current.id]) !== findPage) return false;
    const currentReader = readerFor(current.id);
    if (savedCopyOpen(current)) return findView === "reader";
    return findViewOf(currentReader, !!readerRewrite(current, currentReader)?.front, settings.peek().labsTypeset) === findView;
  }
  function typeFind(text: string, composing = findComposing.current) {
    findSeq.current++;
    setFind((f) => ({ ...f, text, idx: 0, count: 0, pending: !composing && !!text, composing, msg: undefined }));
    if (findTimer.current) clearTimeout(findTimer.current);
    findTimer.current = composing ? null : setTimeout(() => void runFind(text, false, true), 140);
  }
  /** `nth`: start over from the top and go to that match, for a result of Find in all tabs. */
  async function runFind(text: string, backwards = false, fresh = false, nth = 0) {
    if (findComposing.current || !tab || !findIsCurrent()) return;
    const local = findInReader ? readerFinder.peek() : null;
    if (findView !== "page" && !local) return;
    fresh = fresh || findTimer.current !== null;
    if (findTimer.current) clearTimeout(findTimer.current);
    findTimer.current = null;
    const seq = ++findSeq.current;
    if (text && !tab.private) lastFind.current = text;
    try {
      // With the Reader in front, find searches the article shown, not the page behind it.
      const look = (t: string) => (local ? local(t, backwards) : findIn(tab.id, t, backwards));
      if (nth) await look("");
      let r = await look(text);
      for (let i = 1; i < Math.min(nth, r.count) && seq === findSeq.current && findIsCurrent(); i++) r = await look(text);
      if (seq !== findSeq.current || !findIsCurrent()) return;
      // A match can pull focus into the page. Restore Find there, not over another focused Browser control.
      const focused = document.activeElement;
      if (focused !== findInput.current &&
        (!focused || focused === document.body || focused.closest(".br-page iframe"))) {
        findInput.current?.focus({ preventScroll: true });
      }
      setFind((f) => {
        let idx = r.count === 0 ? 0 : typeof r.index === "number" ? r.index : fresh ? Math.max(1, Math.min(nth, r.count)) : backwards ? (f.idx <= 1 ? r.count : f.idx - 1) : f.idx >= r.count ? 1 : f.idx + 1;
        if (r.count === 0) idx = 0;
        return { ...f, count: r.count, idx, pending: false, msg: undefined };
      });
    } catch (e) { if (seq === findSeq.current && findIsCurrent()) setFind((f) => ({ ...f, msg: (e as MiniApiError).message, count: 0, idx: 0, pending: false })); }
  }
  function stepFind(backwards = false) {
    // A match button can still show the previous results until the new input paints.
    if (findInput.current?.value === find.text) void runFind(find.text, backwards);
  }
  function clearFind() {
    findComposing.current = false;
    findSeq.current++;
    if (findTimer.current) clearTimeout(findTimer.current);
    findTimer.current = null;
    setFind({ open: false, text: "", idx: 0, count: 0 });
  }
  useEffect(() => () => {
    findSeq.current++;
    if (findTimer.current) clearTimeout(findTimer.current);
  }, []);
  // Retire the old surface before a visible Reader/page transition can take a new Find command.
  useLayoutEffect(() => {
    const previous = findTarget.current;
    findTarget.current = { id: tab?.id, page: findPage, view: findView };
    // Find results belong to the visible surface, even when Reader and the page share an address.
    if ((previous.page === findPage && previous.view === findView) || !find.open) return;
    clearFind();
    // On navigation in this tab, the old document is gone; do not clear matches in its replacement.
    if (previous.id && previous.id !== tab?.id) {
      readerFinder.peek()?.("", false);
      void findIn(previous.id, "").catch(() => {});
    }
  }, [findPage, findView]);
  // Find in all tabs: the pressed tab is in front, so open its find bar on the words, at the match.
  useEffect(() => {
    const hit = findLanding.current;
    if (!hit || !tab) return;
    // Gone on to another tab before the page had loaded: the find bar does not open later, out of the blue.
    if (tab.id !== hit.tabId) { if (hit.there) findLanding.current = null; return; }
    hit.there = true;
    // A tab that was not loaded is loading now: its find bar waits for the page.
    if (!hit.nth && (!info?.wvId || info.loading) && !info?.failed) return;
    findLanding.current = null;
    if (!web || !findIsCurrent() || (findView !== "page" && !findInReader)) return;
    findComposing.current = false;
    if (findTimer.current) clearTimeout(findTimer.current);
    setFind({ open: true, text: hit.text, idx: 0, count: 0, pending: true });
    findInput.current?.focus();
    void runFind(hit.text, false, true, Math.max(1, hit.nth));
  });
  useEffect(() => () => { findTabs.value = null; }, []);
  function closeFind() {
    const from = document.activeElement;
    clearFind();
    if (!tab || !findIsCurrent()) return;
    if (findView !== "page" && !findInReader) return;
    if (findInReader) readerFinder.peek()?.("", false);
    void findIn(tab.id, "").catch(() => {});
    if (from && from !== document.body && !from.closest(".find-bar")) return;
    const closed = findSeq.current;
    setTimeout(() => {
      const page = pages.peek()[tab.id];
      const focused = document.activeElement;
      if (findOpen.current || findSeq.current !== closed || !findIsCurrent() ||
          (focused && focused !== document.body && focused !== from)) return;
      focusSurface(page?.wvId);
    }, 0);
  }

  /** `atChange` (Labs, Look again): the address bar's row wore a change count, so open the page at the change. */
  function go(url: string, atChange = false) {
    const t = activeTab.value;
    if (!t) { void openTab(url).catch(toastErr); return; }
    setReader(t.id, null);
    if (atChange) { void openAtChange(t.id, url, () => navigate(t.id, url)).catch(toastErr); return; }
    void navigate(t.id, url).catch(toastErr);
  }
  // Unlike the start tiles, the address draft can survive redirects within the same reviewed tab.
  function paneAddressCurrent() {
    const current = activeTab.peek();
    return !hostedBar.peek().on && current?.id === tab?.id && current?.profile === tab?.profile &&
      current?.private === tab?.private && current?.agent === tab?.agent;
  }
  function goFromStart(source: Tab | null, url: string, atChange = false) {
    const current = activeTab.peek();
    if (current?.id !== source?.id || current?.url !== source?.url ||
        current?.private !== source?.private || current?.profile !== source?.profile) return;
    go(url, atChange);
  }
  const sharingPages = useRef(new Set<string>());
  /** "Send to…": hand the page to whichever app the person picks (share.url, CONTRACT § 3.8), with the way back to it here. */
  async function sharePage(source?: PageActionSource) {
    const t = activeTab.peek();
    const reviewed = source ?? (t ? capturePageActionSource(t.id) : undefined);
    const current = () => !!reviewed && activeTab.peek()?.id === reviewed.tabId && isCurrentPageActionSource(reviewed);
    if (source && !current()) { quietToast(pageActionChanged); return; }
    const data = shareData(t, t ? readerExcerpt(t.id, 2000) : undefined);
    if (!data) { if (t?.private) quietToast("Private pages are not shared with other apps."); return; }
    if (!reviewed) return;
    const key = JSON.stringify(reviewed);
    const pending = sharingPages.current;
    if (pending.has(key)) return;
    pending.add(key);
    try {
      const res = await mini.intents.send({ intent: "share.url", choose: true, data: { ...data, ...sendBack({ view: "main", params: { url: data.url } }) } });
      if (res.ok || !current()) return;
      if (res.status === "none") quietToast("No Mini app is available to share this page.");
      else if (res.status === "denied") quietToast(res.error?.message ?? "Browser wasn’t allowed to share this page.");
      else if (res.status === "error") quietToast(res.error?.message ?? "Browser couldn’t share this page.");
    } catch (e) { if (current()) quietToast((e as Error).message); }
    finally { pending.delete(key); }
  }
  /** A Browser of its own beside this one, with its own copy of the page: asked for by address alone, the shell hands it to the
   *  Browser that is open, which goes to it in place. A private tab's page never leaves for an ordinary one: it gets a private tab here. */
  const beside = (url: string) => {
    if (tab?.private) void openTab(url, { private: true, after: tab.id }).catch(toastErr);
    else mini.ui.openView({ view: "main", slot: "pane", newInstance: true, params: { url, fresh: true } });
  };
  const ask = (q: string, article?: Article & { url: string }) => {
    const params = askParams(q, article, activeTab.value);
    if (!params) { quietToast("Private pages are not shared with other apps."); return; }
    mini.ui.openView({ app: "dev.mini.agent", view: "panel", slot: "pane", params });
  };

  const zoomed = tab?.zoom ?? 1;
  const agentDriving = !!tab?.agent && tab.control !== "person";
  // A window showing one element of a page (elementPop.ts) has no bars of its own: the element is the whole window.
  const onlyElement = elementView.value;
  const hosted = hostedBar.value;
  const stripMode = settings.value.tabStrip;
  // Horizontal tab strip below the topbar is disabled when hosted inside the shell (only shown in standalone
  // or when explicitly set to "always"), preventing vertical page shift and greyish bar flicker on sidebar toggle.
  const showStrip = !onlyElement && (stripMode === "always" || (stripMode === "auto" && standalone && !hosted.tabs));
  const allTabs = tabs.value.tabs;
  const summary = tabSummary(allTabs);
  const snoozed = summary.snoozedCount > 1 ? summary.snoozed.slice().sort((a, b) => a.snoozedUntil! - b.snoozedUntil!) : summary.snoozed;
  const backCount = snoozed.length + (tabs.value.sets?.length ?? 0);
  const waiting = tab ? prompts.value.filter((p) => p.tabId === tab.id) : [];
  const perm = waiting.find((p) => p.kind === "permission");
  const auth = waiting.find((p) => p.kind === "auth");
  const pageDialog = waiting.find((p) => p.kind === "dialog");
  const fileAsk = waiting.find((p) => p.kind === "file");
  // Explicit Find closure owns its own scoped restore. Do not run a second restore from this dialog/engine effect.
  useEffect(() => { if (!pageDialog && !auth && !findOpen.current && !agentDriving) focusSurface(info?.wvId, { passive: true }); }, [pageDialog?.requestId, auth?.requestId, info?.wvId, agentDriving]);
  useEffect(() => { setPageMenu(null); }, [tab?.id]);
  // The Downloads list hears no press on the sidebar, so it would stay open over the next page. The More menu stays: a press
  // there says that the page changed, and never shares the new one.
  const putDownloadsAway = () => setMenu((m) => m?.kind === "downloads" ? null : m);
  const shownTab = useRef(tab?.id);
  useEffect(() => {
    if (shownTab.current && shownTab.current !== tab?.id) putDownloadsAway();
    shownTab.current = tab?.id;
  }, [tab?.id]);
  const askAccess = accessRequests.value;
  const tabHost = tab ? hostOf(tab.url) : "";
  const unseen = downloadsUnseen.value, busy = runningDownloads.value;
  // Opens a panel under its own toolbar control, or under More when that control is folded away at rest.
  function openAtBar(kind: NonNullable<Menu>["kind"], selector: string, width: number) {
    const el = document.querySelector(selector) ?? document.querySelector('.br-bar button[aria-label="More"]');
    setMenu({ kind, ...(el ? anchorBelow(el, width) : popupAt(undefined, width, innerWidth)) });
  }
  const open = (kind: NonNullable<Menu>["kind"], el: Element, width: number) => setMenu(menu?.kind === kind ? null : {
    kind, ...anchorBelow(el, width), ...(kind === "more" && tab ? { pageSource: capturePageActionSource(tab.id) } : {}),
  });
  function openReaderSettings(pos: { x: number; y: number }, toggle = false) {
    if (!tab || rd?.state !== "ready") return;
    const readerSource = { tabId: tab.id, visit: rd, retired: false };
    if (!currentReaderMenu(readerSource)) return;
    setMenu((m) => toggle && m?.kind === "reader" ? null : { kind: "reader", ...pos, readerSource });
  }
  const openedReaderMenu = menu?.kind === "reader" ? menu.readerSource : undefined;
  const closeReaderSettings = () => {
    if (openedReaderMenu) setMenu((m) => m?.readerSource === openedReaderMenu ? null : m);
  };
  useLayoutEffect(() => {
    if (!openedReaderMenu) return;
    const off = effect(() => {
      if (currentReaderMenu(openedReaderMenu)) return;
      openedReaderMenu.retired = true;
      setMenu((m) => m?.readerSource === openedReaderMenu ? null : m);
    });
    return () => { off(); openedReaderMenu.retired = true; };
  }, [openedReaderMenu]);

  // --- the shell's top band: what it shows of this view, and what its presses do (docs/design/browser-chrome-in-topbar.md)
  const closed = closedCount.value;
  // Look again's change chip, for the band to draw by its pill while it carries the bar (the in-pane chip stepped aside with it).
  // Only while hosted, so the chip is never in both places at once.
  const changeNote = hosted.on ? noteFor(tab) : undefined;
  // Back at a place (Look again on the way back): the band's chip says it in the place's words.
  const placeBack = hosted.on ? placeReturnFor(tab) : undefined;
  // BRW-31: a sign-in field has focus on the page in front (loginOffer.ts): offer the Vault's saved logins beside the address.
  const offer = loginOffer.value && loginOffer.value.tabId === tab?.id ? loginOffer.value : null;
  // Fill in your details (Labs): one offer at a time, so a saved login goes first.
  const detailsHere = !offer && detailsOffer.value && detailsOffer.value.tabId === tab?.id ? detailsOffer.value : null;
  // Keep what you type (Labs): after those two, which are about the field in hand.
  const typedBack = !offer && !detailsHere && typedOffer.value && typedOffer.value.tabId === tab?.id ? typedOffer.value : null;
  // Notes on a video (Labs): the page in front has a long video, and its panel is open beside it.
  const videoNow = videoNotesOn.value && videoHere.value?.tabId === tab?.id ? videoHere.value : null;
  // A sign-in form was sent on this tab (loginSave.ts): offer to keep that login in Vault. Never drawn on a private tab.
  const saving = saveOffer.value && saveOffer.value.tabId === tab?.id && !tab.private ? saveOffer.value : null;
  // What links to this page (Labs, pageLinks.ts): the person's own things in other apps, counted beside the address.
  const linked = pageLinksFor(tab);
  // Gravity (Labs), Pins as places: the page bar's own "Pin this place" (the hub's button beside the address). The same step the
  // page's right-click menu offers first, run only on a press, with the same Undo (core/pagePlace.ts, pagePlaceRun.ts).
  const placeStep = gravityOn.value && tab ? toolbarPlaceStep(tab) : null;
  const pressPlace = () => {
    const t = activeTab.peek(), step = gravityOn.peek() && t ? toolbarPlaceStep(t) : null;
    const source = t && capturePageActionSource(t.id);
    if (!source || !step) return;
    void pagePlace().then((p) => {
      if (!gravityOn.peek()) return;
      if (activeTab.peek()?.id !== source.tabId || !isCurrentPageActionSource(source)) {
        quietToast("The page changed. Try the place action again.");
        return;
      }
      return p.press(source.tabId, step.action);
    }).catch(toastErr);
  };
  // Hide parts of a site (Labs): only where Mini draws the page itself, and not over Reader.
  const canHideParts = hidePartsOn.value && web && !rd && mode.value !== "iframe" && mayHideParts(tab), hidden = web ? hiddenHere(tab?.id) : null;
  const canPicture = mode.value !== "iframe" && !!tab && canLassoRegion(tab);
  /** A page that shows here, for what is only offered on one the person is building. */
  const mine = !standalone && mode.value !== "iframe" ? tab : undefined;
  const canMarkPage = markupOn.value && canPicture, canGuide = guideOn.value && canPicture;
  const darkNow = rd ? undefined : darkOffer(tab);
  const toolbarInput: ToolbarInput = {
    noConnection: notOpen || opening,
    tabId: tab?.id ?? null,
    url: tab?.url ?? "", title: tab?.title ?? "", isPrivate: !!tab?.private, agentHeld: !!tab?.agent, agentDriving, web, agentStorage: agentStorageSite,
    color: waits ? undefined : info?.color,
    canBack: info?.canBack, canForward: info?.canForward, loading: !!info?.loading,
    engineBadge: badge?.label, engineName: shortName(engInfo), tabCount: summary.visibleNonPrivateCount + (tab && !tab.peek && !tab.snoozedUntil && tab.private ? 1 : 0),
    bookmarked: !!bookmarked, waitsToBeRead: toRead, watchesPages: watchesPages.value, reader: rd ? (rd.state === "ready" ? "ready" : "loading") : "off", zoom: zoomed,
    downloadsBusy: busy, downloadsUnseen: unseen, closedCount: closed, inspectable, print: canSavePdf(engInfo, tab, info) ? printLabel(engInfo) : undefined, standalone, canShare: !!shareData(tab), teamPage: canAskTeamPage(tab), pick: pickLabel(tab),
    walkthroughOn: walkthroughOn(),
    designPick: canPointOut,
    partCode: mode.value !== "iframe" && !covered && offersPartCode(tab),
    pageWords: mode.value !== "iframe" && !covered && offersPageWords(tab),
    pageLook: mode.value !== "iframe" && !covered && offersPageLook(tab),
    practice: canPractice,
    pageChecks: !settings.value.labsPageChecks ? undefined : web && tab && !tab.private && !tab.agent ? "record" : "list",
    pageCalls: settings.value.labsPageCalls,
    translate: canTranslate,
    refreshOnSave: refreshHere ? refreshesOnSave(tab) : undefined,
    darkPage: darkNow,
    comparePages: canComparePages,
    groupBack,
    detailsRow: detailsOn.value ? detailsRow(tab) : undefined,
    detailsOffer: detailsHere ? { host: detailsHere.host } : undefined,
    typedRow: typedOn.value ? TYPED_ROW : undefined,
    typedOffer: typedBack ? { host: typedBack.host } : undefined,
    videoNotes: videoNow ? { chip: videoChip(videoNow.n), open: videoPanelOpen(tab), ...(videoNow.framed ? { framed: true } : {}) } : undefined,
    watchPart: canWatchPart,
    liveCard: siteCardsOn.value && !!tab && mayHaveCard(tab),
    pieces: piecesLabOn.value,
    lassoRegion: !!tab && canLassoRegion(tab),
    followSite: canFollow(tab),
    makeApp,
    openPdf: !!pdfInTab(tab),
    markPage: canMarkPage,
    makeGuide: canGuide,
    collect: canTake,
    addCard: canAddCard(tab),
    tables: canTables,
    useData: canData,
    makeApi: canApi,
    offers: canOffers,
    pageAnswer: canAnswer,
    files: canFiles,
    siteSearch: siteSearchLabel,
    watchPage: !standalone && canWatch(tab) ? watchLabel(tab.url) : undefined,
    watchedPages: watchesAny(),
    savedData: hasData.value,
    savedApis: hasApis.value,
    layout: tab && tabGetsLayout(tab) && siteKey(tab.url) ? layoutLabel(siteEditCount(tab.url)) : undefined,
    canSnooze: !!tab && !tab.agent && !tab.private,
    canWait: !!tab && mayWait(tab),
    ...(tab?.snoozeRepeat && !tab.agent && !tab.private ? { repeats: repeatSaid(tab.snoozeRepeat) } : {}),
    snoozed: snoozed.map((t) => ({ id: t.id, title: titleOf(t), until: snoozeSaid(t) })),
    ...(tabs.value.sets ? { sets: tabs.value.sets.map((x) => ({ id: x.id, name: setName(x), next: nextSaid(x, Date.now()) })) } : {}),
    hasPrivateTabs: summary.hasPrivate,
    canCloseUnpinned: canCloseUnpinned(),
    canCloseDuplicates: canCloseDuplicateTabs(),
    answers: jobs.value.length > 0,
    hosted: hosted.on, hostedTabs: hosted.tabs, tabStrip: stripMode,
    identity: labelOf(tab ? identityOf(tab) : newTabIdentity.value, profiles.value),
    lookAgain: !!tab && web && hasKeptReading(tab),
    saidNo: noticeMark(tab?.id),
    hideParts: canHideParts,
    hiddenParts: hidden ? { title: hiddenTitle(hidden), text: hiddenWords(hidden) } : undefined,
    loginOffer: offer ? { host: offer.host } : undefined,
    loginSave: saving ? { host: saving.host, update: saving.kind === "update" } : undefined,
    pageLinks: linked ? { label: countLabel(linked), sentence: countSentence(linked) } : undefined,
    place: placeStep ? { label: placeStep.label, active: placeStep.active } : undefined,
    changes: changeNote && tab ? { label: placeBack?.state === "changed" ? returnLabel(changeNote) : changeLabel(changeNote, Date.now()), count: chipCount(changeNote), open: changePanel.value === tab.id } : undefined,
  };
  const toolbarObj = !standalone && ready.value ? toolbarState(toolbarInput) : null;
  const toolbarJson = toolbarObj ? JSON.stringify(toolbarObj) : "";
  const toolbarObjRef = useRef(toolbarObj);
  toolbarObjRef.current = toolbarObj;
  useEffect(() => { if (!standalone && ready.value && toolbarObjRef.current) postShell({ type: "toolbar.state", state: toolbarObjRef.current }); }, [toolbarJson, ready.value, standalone]);
  useEffect(() => {
    const id = addressRequest?.id;
    if (id && id === tab?.id && id === tabs.peek().activeId) focusAddress();
  }, [addressRequest]);
  useEffect(() => () => { postShell({ type: "toolbar.state", state: null }); }, []);
  // Look again from the band: its chip lives in the bar that stepped aside, so what it found ("Nothing changed since 10:00.") is a toast.
  const looked = hosted.on && tab ? lookingAgainFor(tab) : undefined;
  useEffect(() => {
    if (!looked || looked.state === "reading" || !tab) return;
    quietToast(lookingText(looked, Date.now()));
    dismissLookAgain(tab.id);
  }, [looked?.seq, looked?.state]);
  // The same for a return to a place that found nothing to show ("Nothing changed since you were here on Tue.").
  useEffect(() => {
    if (!placeBack || placeBack.state === "changed" || !tab) return;
    quietToast(returnQuietText(placeBack.state, placeBack.since, Date.now()));
    dismissPlaceReturn(tab.id);
  }, [placeBack?.seq, placeBack?.state]);
  // A job keeps its words and its answer, so a private tab starts none; an agent's tab is the agent's.
  const canJob = !standalone && !tab?.private && !tab?.agent;
  const openAnswerPage = (u: string) => void openTab(u, { after: activeTab.peek()?.id }).catch(toastErr);
  const suggestFor = (text: string) => addressSuggestions(text, tab, {
    tabs: tabs.value.tabs, groups: tabs.value.groups, history: historyFor(history.value, tab), bookmarks: bookmarks.value.items, engine: searchChoice.value, team: teamFound.value, sites: allSitesFor(tab), links: teamLinks.value, linked: pageLinksBeside(tab), jobs: canJob,
  });
  toolbarRef.current = {
    // Labs, Look again: the band's rows wear the same "2 changes since Tue" as this view's own field, which stepped aside for it.
    suggest: async (text, scope) => {
      if (activeTab.peek()?.id !== tab?.id) return { rows: [] };
      if (scope !== undefined) {
        const site = siteFor(tab, scope);
        return { rows: site ? suggestionRows(text, siteSuggestions(text, site, historyFor(history.value, tab))) : [] };
      }
      const found = suggestFor(text);
      if (!text.trim()) return { rows: suggestionRows(text, found) };
      const now = Date.now();
      const notes = new Map([...(await bandRowChanges(found, tab))].map(([i, c]) => [i, { text: barChipText(c, now), title: barChipTitle(c, now) }]));
      if (activeTab.peek()?.id !== tab?.id) return { rows: [] };
      // The row a plain Enter would open, so the band's footer only promises "open at the change" when Enter does that.
      return { rows: suggestionRows(text, found, notes, enterPick(text, found, 0, false, searchChoice.value)) };
    },
    paste: (text) => {
      const p = pasteAndGo(text, searchChoice.value, tab?.agent ? undefined : teamLinks.value);
      if (p.kind === "go") { go(p.url); return true; }
      quietToast(p.kind === "long" ? "The clipboard has too much text to open or search." : "The clipboard has no text to open.");
      return false;
    },
    commit: async ({ text, row, scope, alt, meta, shift }) => {
      const r = row && typeof row === "object" ? (row as Record<string, unknown>) : null;
      const given = r && typeof r.url === "string" && typeof r.kind === "string"
        ? { kind: r.kind as "tab" | "bookmark" | "history" | "url" | "search" | "ask" | "job" | "site" | "team", title: String(r.title ?? ""), url: r.url, label: String(r.label ?? ""), score: 0, tabId: typeof r.tabId === "string" ? r.tabId : undefined }
        : undefined;
      if (scope !== undefined) {
        const site = siteFor(tab, scope);
        // The words were meant for that site: they are not sent anywhere else when it is no longer on the list.
        if (!site) { quietToast("That site’s search is no longer on your list."); return; }
        toolbarCommit.current++;
        const url = siteTarget(text, site, given);
        if (alt) beside(url); else go(url);
        return;
      }
      const pick = given ?? enterPick(text, suggestFor(text), 0, false, searchChoice.value);
      const c = resolveCommit(text, pick, { alt, meta, shift }, searchChoice.value, tab?.id);
      if (!c) return;
      const commit = ++toolbarCommit.current;
      // Read again here rather than trusting a note on the row: what opens at the change is what Mini holds now.
      const at = !!pick && c.kind !== "ask" && c.kind !== "job" && !(c.kind === "open" && c.forced) && opensAtChange((await bandRowChanges([pick], tab)).get(0), { alt, meta });
      const current = activeTab.peek();
      if (commit !== toolbarCommit.current || current?.id !== tab?.id) return;
      if (c.kind === "switch" && (!pick || !isCurrentTabPick(pick, current, tabs.peek().tabs))) return;
      // What is typed next is for the page: at once in a tab that has one, else when the new one comes up (the effect on `wvId`).
      if (c.kind === "switch" || (c.kind === "open" && !c.beside)) toPage.current(false);
      if (c.kind === "ask") ask(text.trim());
      else if (c.kind === "job") void startJob(c.query);
      else if (c.kind === "switch") void activate(c.tabId).then(() => { if (at) showTabChanges(c.tabId); });
      else if (c.beside) beside(c.url); else go(c.url, at);
    },
    item: async (id, anchor) => {
      const pop = (kind: NonNullable<Menu>["kind"], width: number) => setMenu({ kind, ...popupAt(anchor, width, innerWidth) });
      switch (id) {
        case "back": case "forward": case "reload": case "stop": if (tab) await control(tab.id, id).catch(toastErr); break;
        // The band's Reload when it reads Look again: the same as the bar's own button (Option-click there sends plain "reload").
        case LOOK_AGAIN_ITEM: if (tab) void reloadOrLookAgain(tab.id, (t) => control(t, "reload")).catch(toastErr); break;
        // The band's change chip: the same as the bar's own chip (open the diff panel, which counts as seeing the changes; again closes it).
        case LOOK_AGAIN_CHANGES_ITEM: if (tab) { if (changePanel.peek() === tab.id) closeChanges(); else openChanges(tab.id); } break;
        case "site": pop("site", 300); break;
        case "bookmark": await toggleBookmark(); break;
        case "readLater": if (toRead) await markTabRead(tab); else await saveTabForLater(tab?.id); break;
        case "reader": await toggleReader(); break;
        case "readerSettings": openReaderSettings(popupAt(anchor, 280, innerWidth)); break;
        case "zoom": case "zoom:reset": changePageZoom("reset"); break;
        case "zoom:out": changePageZoom("out"); break;
        case "zoom:in": changePageZoom("in"); break;
        case "downloads": pop("downloads", 340); break;
        case "engine": pop("engine", 320); break;
        case NOTICE_ITEM: pop("site", 300); break;
        case HIDDEN_ITEM: pop("hidden", 320); break;
        case "menu:hideParts": if (tab && canHideParts) void hideParts(tab.id); break;
        case LOGIN_OFFER_ITEM: if (offer) pop("login", 300); break;
        case LOGIN_SAVE_ITEM: if (saving) pop("loginSave", 320); break;
        case PAGE_LINKS_ITEM: if (linked) pop("pageLinks", 320); break;
        case PLACE_ITEM: pressPlace(); break;
        case "identity": pop("identity", 300); break;
        case "closeTab": runCommand("browser.closeTab"); break;
        case "menu:newTab": openBlank(false); break;
        case "menu:newPrivate": runCommand("browser.newPrivateTab"); break;
        case "menu:reopen": runCommand("browser.reopenClosedTab"); break;
        case "menu:history": await openInternal("history"); break;
        case "menu:bookmarks": await openInternal("bookmarks"); break;
        case "menu:readLater": await openInternal("readlater"); break;
        case WATCHED_ITEM: await openWatched(); break;
        case DATA_ITEM: await openData(); break;
        case APIS_ITEM: await openApis(); break;
        case WATCH_PAGE_ITEM: if (canWatch(tab)) watchTab(tab); break;
        case "menu:answers": await openInternal("answers"); break;
        case "menu:updates": await openInternal("updates"); break;
        case "menu:copyLink": if (tab) await copyAndToast(tab.url, "Link copied", "Couldn't copy the link"); break;
        case "menu:share": await sharePage(); break;
        case "menu:teamPage": if (tab) askTeamPage(tab); break;
        case "menu:teamPassage": if (tab) await askTeamPassage(tab.id); break;
        case "menu:copySource": if (tab) await copyPassage(tab.id, "source"); break;
        case "menu:copyPassage": if (tab) await copyPassage(tab.id, "link"); break;
        case "menu:pickPage": if (tab) void pickTab(tab); break;
        case "menu:teamLink": if (tab) askTeamLink(tab); break;
        case "menu:teamWatch": if (tab) askTeamWatch(tab); break;
        case "menu:oldPage": if (tab) askOldPage(tab); break;
        case "menu:siteNote": if (tab) askSiteNote(tab); break;
        case "menu:sendPage": if (tab) sendPage(tab); break;
        case "menu:walkthrough": if (!walkthroughOn()) setWalkthroughOpen(true); break;
        case PACK_ITEM: setPacketChecksOpen(false); setPacketOpen(true); break;
        case PACK_CHECKS_ITEM: setPacketChecksOpen(true); break;
        case LAYOUT_ITEM: if (tab && tabGetsLayout(tab)) editSite(); break;
        case "menu:openSystem": if (tab && web) window.open(tab.url, "_blank", "noopener"); break;
        case "menu:popElement": if (tab) void popElement(tab.id); break;
        case REFRESH_ITEM: if (tab) setRefreshOnSave(tab, !refreshesOnSave(tab)); break;
        case "menu:pageChecks": case "menu:recordCheck": void import("../pagecheck/ui/PageCheck").then((m) => (id === "menu:pageChecks" ? m.showChecks() : m.beginRecording())).catch(toastErr); break;
        case GROUP_BACK_ITEM: await goBackFrom(tab?.id).catch(toastErr); break;
        case "menu:pageCalls": void import("../pagecalls/ui/PageCalls").then((m) => m.showCalls()).catch(toastErr); break;
        case "menu:compare": await openCompare().catch(toastErr); break;
        case DETAILS_ITEM: case DETAILS_ROW: { const p = popupAt(anchor, 360, innerWidth); openDetails(tab, p.x, p.y); break; }
        case TYPED_ITEM: if (tab && typedOffer.peek()?.tabId === tab.id) typedPanel.value = { tabId: tab.id, ...popupAt(anchor, 380, innerWidth) }; break;
        case TYPED_LIST_ROW: openTypedList(); break;
        case VIDEO_NOTES_ITEM: toggleVideoNotes(tab); break;
        case VIDEO_NOTES_ROW: openVideoNotes(tab); break;
        case "menu:practice": if (tab && canPractice) void practise(tab.id); break;
        case "menu:watchPart": if (tab) void pickWatched(tab.id); break;
        case "menu:cardParts": if (tab) void pickCard(tab.id); break;
        case "menu:liveCard": if (tab) void editCard(tab.id); break;
        case PART_CODE_ITEM: case "menu:partCode": if (tab) void codeOfPart(tab.id); break;
        case "menu:pageWords": if (tab) void wordsOfPage(tab.id); break;
        case "menu:pageLook": if (tab) void lookOfPage(tab.id); break;
        case "menu:designPick": if (tab && canPointOut) void pointOut(tab.id); break;
        case "menu:lassoRegion": if (tab && canLassoRegion(tab)) void startRegionLasso(tab.id); break;
        case "menu:markPage": if (tab) markUp(tab.id); break;
        case COLLECT_ITEM: void collectPage(tab?.id).catch(toastErr); break;
        case COLLECTIONS_ITEM: await openInternal("collections"); break;
        case "menu:makeGuide": if (tab) makeGuide(tab.id); break;
        case "menu:collect": if (tab) collectFrom(tab.id); break;
        case OFFERS_ITEM: if (tab && canOffers) void addFromPage(tab.id); break;
        case ANSWER_ITEM: if (tab && canAnswer) answerPanel.value = { url: tab.url, title: tab.title, tabId: tab.id }; break;
        case MAKE_API_ITEM: if (tab && canApi) await startApi(tab); break;
        case USE_DATA_ITEM: if (tab && canData) dataAsk.value = { tabId: tab.id, url: tab.url, title: tab.title }; break;
        case TABLES_ITEM: if (tab && canTables) tablesTab.value = tab.id; break;
        case DATES_ITEM: if (tab && canOffers && canTakeDates(tab, info, engInfo)) void addPageDates(tab.id); break;
        case BOOKING_ITEM: if (tab && canOffers && canTakeBooking(tab, info, engInfo)) void addPageBooking(tab.id); break;
        case FILES_ITEM: if (tab && canFiles) filesTab.value = tab.id; break;
        case SITE_SEARCH_ITEM: if (tab && siteSearchLabel) siteSearchPanel.value = { view: "page", tabId: tab.id }; break;
        case TAKE_NOTES_ITEM: if (tab) takeNotesBeside(tab.id); break;
        case KEPT_ABOUT_ITEM: if (tab) openKeptAbout(tab.id); break;
        case READ_ALOUD_ITEM: if (tab) void readPageAloud(tab.id); break;
        case OPEN_PDF_ITEM: if (tab) openPdfInReader(tab.id); break;
        case FOLLOW_SITE_ITEM: if (tab) void followSite(tab.id); break;
        case "menu:find": openFind(); break;
        case "menu:translate": if (tab && canTranslate) void translateTab(tab.id); break;
        case "menu:darkPage": if (tab) setDarkPage(tab.id, darkOffer(tab) === false); break;
        case "menu:findInTabs": openFindInTabs(); break;
        case "menu:print": runCommand("browser.savePdf"); break;
        case "menu:inspect": runCommand("browser.inspect"); break;
        case "menu:inspectPick": runCommand("browser.inspectPick"); break;
        case "menu:agentStorage": runCommand("browser.agentStorage"); break;
        case "menu:closePrivate": await closePrivateTabs(); break;
        case "menu:closeUnpinned": await closeUnpinnedWithUndo(); break;
        case "menu:closeDuplicates": await closeDuplicatesWithUndo(); break;
        default:
          if (id.startsWith("page:") && tab) void sharePageAction(tab.id, id.slice(5) as PageAction, undefined);
          else if (id.startsWith("snooze:") && tab) await handleSidebarCommand("sidebar.action", { id: tab.id, action: id }).catch((e) => setNote((e as Error).message));
          else if (id === "pageSet:new") askPageSet();
          else if (id.startsWith("pageSet:")) pageSetAsk.value = { id: id.slice(8) };
          else if (id.startsWith("unsnooze:")) await handleSidebarCommand("sidebar.action", { id: id.slice(9), action: "unsnooze" }).catch(() => {});
      }
    },
  };

  // The bar knows the pane (labs `labs.bar`): a dry run of one of the Browser's own actions, drawn from what this view holds now.
  const dryRun = useBarDryRun(() => {
    const t = activeTab.peek();
    const r = t ? readerFor(t.id) : undefined;
    const id = newTabIdentity.peek();
    return {
      tab: t ? { id: t.id, url: t.url, title: t.title, private: t.private } : null,
      reader: r ? (r.state === "ready" ? "open" : "loading") : null,
      loading: !!(t && pages.peek()[t.id]?.loading),
      bookmarks: bookmarks.peek(),
      tabs: tabs.peek().tabs,
      newTabProfile: id.kind === "project" ? labelOf(id, profiles.peek()).label : "Personal",
      blocked: (url: string) => blockFor(url, { agent: false }),
      now: Date.now(),
    };
  }, (mini as unknown as { bar?: BarLike }).bar);
  // The bar knows the pane: "Add a bookmark" in the bar's form filled in with the tab in front (core/barFill.ts).
  useBarFill(() => {
    const t = activeTab.peek();
    return t ? { url: t.url, title: t.title, private: t.private, agent: t.agent } : null;
  }, (mini as unknown as { bar?: FillBarLike }).bar);

  const handlePageContextMenu = useCallback((m: PageMenu) => { setMenu(null); setPageMenu(m); }, []);
  // The same menu on a page the built-in engine draws. A newer right-click takes the place of one that is not ready yet.
  const menuAsked = useRef(0);
  useEffect(() => onPageMenuAsked((tabId, e) => {
    const n = ++menuAsked.current;
    void import("../nativePageMenu").then((m) => m.nativePageMenu(tabId, e, pageContainerRect())).then((m) => {
      if (!m || n !== menuAsked.current) return;
      postShell({ type: "toolbar.page", op: "leave" });
      handlePageContextMenu(m);
    }).catch(() => {});
  }), []);
  const recoveringPages = useRef(new Set<{ source: PageActionSource; failure: string; engine?: string }>());
  const failedSource = info?.failed && tab ? capturePageActionSource(tab.id) : undefined;
  useLayoutEffect(() => {
    const pending = recoveringPages.current;
    return () => pending.clear();
  }, []);
  const currentFailure = (source: PageActionSource) => {
    if (activeTab.peek()?.id !== source.tabId || !isCurrentPageActionSource(source)) return;
    const latest = pages.peek()[source.tabId];
    if (latest?.failed && latest.failed === info?.failed && latest.failedEngine === info.failedEngine) return latest;
  };
  const recoverFailedPage = (run: (id: string) => Promise<unknown>) => {
    if (!failedSource) return;
    const latest = currentFailure(failedSource);
    if (!latest?.failed) return;
    const pending = recoveringPages.current;
    // Built-in recovery may leave the old failure painted while its replacement starts.
    for (const attempt of pending) {
      if (attempt.source.tabId === failedSource.tabId && attempt.failure === latest.failed &&
          attempt.engine === latest.failedEngine && isCurrentPageActionSource(attempt.source)) return;
    }
    const attempt = { source: failedSource, failure: latest.failed, engine: latest.failedEngine };
    pending.add(attempt);
    void run(failedSource.tabId).catch(e => {
      // This notice belongs to the failed visit, not to whichever page the pane shows later.
      if (pending.has(attempt) && currentFailure(attempt.source)) toastErr(e);
    }).finally(() => { pending.delete(attempt); });
  };
  const engineQuestion = info?.askEngine;
  const questionSource = engineQuestion && tab ? capturePageActionSource(tab.id) : undefined;
  const answerEngineQuestion = (run: (id: string) => Promise<unknown>) => {
    if (!engineQuestion || !questionSource || activeTab.peek()?.id !== questionSource.tabId || !isCurrentPageActionSource(questionSource)) return;
    const current = pages.peek()[questionSource.tabId]?.askEngine;
    if (current?.host !== engineQuestion.host || current.engine !== engineQuestion.engine) return;
    void run(questionSource.tabId).catch(toastErr);
  };
  const heldReason = tab && profileHeld.value[tab.id];
  const heldSource = heldReason && web && tab && !tab.private && !tab.agent ? capturePageActionSource(tab.id) : undefined;
  const heldTransfer = heldSource && heldTransfers.current?.get(heldSource.tabId);
  const checkingPersonalTab = heldTransfer && heldTransfer.profile === tab?.profile &&
    heldTransfer.reason === heldReason && isCurrentPageActionSource(heldTransfer.source);
  const visibleNote = typeof note === "string" ? note : note && note.source.tabId === heldSource?.tabId &&
    note.profile === tab?.profile && note.reason === heldReason && isCurrentPageActionSource(note.source)
      ? "Couldn’t confirm opening in Personal. Check your tabs before trying again." : null;
  const openHeldInPersonal = async () => {
    const pending = heldTransfers.current;
    if (!pending || !heldReason || !heldSource || activeTab.peek()?.id !== heldSource.tabId || pending.has(heldSource.tabId)) return;
    const { tabId, url } = heldSource;
    const current = () => {
      const old = tabs.peek().tabs.find(t => t.id === tabId);
      return heldTransfers.current === pending && !!old && !old.private && !old.agent && old.profile === tab?.profile &&
        profileHeld.peek()[tabId] === heldReason && isCurrentPageActionSource(heldSource);
    };
    if (!current()) return;
    const review = { source: heldSource, profile: tab?.profile, reason: heldReason };
    pending.set(tabId, review);
    paintHeldTransfers(value => value + 1);
    setNote(null);
    try {
      let opened: string;
      try { opened = await openIn(url, { kind: "personal" }, { after: tabId }); }
      catch {
        if (current() && activeTab.peek()?.id === tabId) setNote(review);
        return;
      }
      // Opening changes the active tab. Close only after that exact replacement is saved, and never close a changed original.
      const next = activeTab.peek();
      if (!current() || next?.id !== opened || next.url !== url || next.private || next.agent || next.profile) return;
      await closeTab(tabId);
    } catch {
      if (current()) setNote("The Personal tab opened, but Browser couldn’t confirm closing the original.");
    } finally {
      pending.delete(tabId);
      if (heldTransfers.current === pending) paintHeldTransfers(value => value + 1);
    }
  };
  const readerUrl = rd?.state === "ready" ? rd.article.url : "";
  const readerTitle = rd?.state === "ready" ? rd.article.title || tab?.title || "" : "";
  const readerOpenerId = tab?.parentId ?? null;
  const readerOpenedById = tab?.openedBy ? `${tab.openedBy.appId}:${tab.openedBy.id}` : null;
  const readerTabPrivate = !!tab?.private;
  const readerGathered = settings.value.labsGathered;
  const readerZoomOn = settings.value.labsZoom;
  const readerGatherProp = useMemo(
    () => (readerGathered && tab && !readerTabPrivate && readerUrl ? { url: readerUrl, title: readerTitle, ...openerOf(tab) } : undefined),
    [readerGathered, readerTabPrivate, readerUrl, readerTitle, readerOpenerId, readerOpenedById, tab?.id],
  );
  const typesetPageProp = useMemo(
    () => (tab && !readerTabPrivate && readerUrl ? { url: readerUrl, title: readerTitle, ...openerOf(tab) } : undefined),
    [readerTabPrivate, readerUrl, readerTitle, readerOpenerId, readerOpenedById, tab?.id],
  );
  const readerZoomProp = useMemo(
    () => (readerZoomOn ? { condenser: mini.condense, private: readerTabPrivate } : undefined),
    [readerZoomOn, readerTabPrivate],
  );
  // The article's links go where the page's own would: this tab, a tab behind it or beside it. A private tab's stay in that tab,
  // and a tab the agent is driving is not the person's to steer.
  const readerLinks = useMemo<ReaderLinks | undefined>(() => (!tab || agentDriving ? undefined : {
    open: (u) => goFromStart(tab, u),
    ...(tab.private ? {} : {
      background: (u: string) => void openTab(u, { after: tab.id, activate: false, profile: tab.profile ?? null }).catch(toastErr),
      beside,
    }),
  }), [tab?.id, tab?.url, tab?.private, tab?.profile, agentDriving]);

  // Never over an internal page or Reader, which stand where the video is.
  const videoShown = videoPanelOpen(tab) && !covered && !stopped;
  return (
    <div class="br" onDragOver={allowTabDrop} onDrop={(e) => void dropTab(e).catch(toastErr)} onKeyDown={(e) => { if (e.key === "Escape" && find.open && !menu && !findComposing.current && !e.isComposing && e.keyCode !== 229) closeFind(); }}>
      {/* A local address dropdown opens downward. Keep every tab and the plus button above it. */}
      {showStrip && <TabStrip />}
      {!hosted.on && !onlyElement && <div class="br-bar" data-mini-region="toolbar" data-mini-region-label="Toolbar">
        {/* The loading line rides the bar's bottom edge and takes no room. Hosted, the shell's band draws it instead. */}
        {web && <ActiveLoadBar key={tab?.id} />}
        {!narrow && <>
          <IconButton icon="left" label="Back" onClick={() => tab && control(tab.id, "back").catch(toastErr)} disabled={!web || info?.canBack === false} />
          <IconButton icon="right" label="Forward" onClick={() => tab && control(tab.id, "forward").catch(toastErr)} disabled={!web || info?.canForward === false} />
        </>}
        <ReloadControl tab={tab} loading={!!info?.loading} disabled={!web} reload={(id) => control(id, "reload")} stop={(id) => control(id, "stop")} onError={toastErr} />
        {showIdentityChip && <IdentityChip tab={tab ?? undefined} active={menu?.kind === "identity"} onOpen={(el) => open("identity", el, 300)} />}
        <Omnibox tab={tab} canCommit={paneAddressCurrent} engineBadge={badge?.label} apiRef={omni} onGo={go} onBeside={beside} onAsk={ask} onJob={canJob ? (q) => void startJob(q) : undefined} onSwitch={(id, atChange) => void activate(id).then(() => { if (atChange) showTabChanges(id); })} onSite={(el) => open("site", el, 300)} onCuts={(el) => open("cuts", el, 300)} onHidden={(el) => open("hidden", el, 320)} onBackground={(u) => void openTab(u, { after: tab?.id, activate: false }).catch(toastErr)} onCopyLink={() => { if (tab) void copyAndToast(tab.url, "Link copied", "Couldn't copy the link"); }} sitesNow={() => allSitesFor(tab)} />
        {!tab?.snoozeBack && <LookAgainChip tab={tab} />}
        <LookAgainLinksChip tab={tab} />
        {offer && <LoginOfferChip offer={offer} active={menu?.kind === "login"} onOpen={(el) => open("login", el, 300)} />}
        {detailsHere && <LazyDetailsChip onOpen={(el) => { const p = anchorBelow(el, 360); openDetails(tab, p.x, p.y); }} />}
        {typedBack && tab && <LazyTypedChip onOpen={(el) => { typedPanel.value = { tabId: tab.id, ...anchorBelow(el, 380) }; }} />}
        {videoNow && !videoNow.framed && <Chip size="sm" icon="note" class="vn-chip" pressed={videoPanelOpen(tab)} label={videoNow.n ? `${VIDEO_NOTES_LABEL}, ${videoNow.n} so far` : VIDEO_NOTES_LABEL} onClick={() => toggleVideoNotes(tab)}>{videoChip(videoNow.n)}</Chip>}
        {saving && <LoginSaveChip offer={saving} active={menu?.kind === "loginSave"} onOpen={(el) => open("loginSave", el, 320)} />}
        {linked && <Chip class="pl-chip" icon="link" haspopup="menu" expanded={menu?.kind === "pageLinks"} label={countSentence(linked)} title={countSentence(linked)} onClick={(e) => open("pageLinks", e.currentTarget as Element, 320)}>{countLabel(linked)}</Chip>}
        {showEngineChip && <Chip class="eng-chip" label={`${shortName(engInfo)}. How Mini browses`} title="How Mini browses" lead={engineList.value.some(engineBusy) || info?.starting ? <Spinner /> : <Icon name="cpu" size={12} />} onClick={(e) => open("engine", e.currentTarget as Element, 320)}>{shortName(engInfo)}</Chip>}
        {agentDriving && !narrow && <Chip tone="agent" size="sm" icon="agent" title="The agent is using this tab">Agent</Chip>}
        {web && zoomed !== 1 && <Chip class="zoom-chip" label={`Zoom ${Math.round(zoomed * 100)}%. Go back to 100%`} title="Go back to 100%" onClick={() => changePageZoom("reset")}>{narrow ? "" : "Zoom "}{Math.round(zoomed * 100)}%</Chip>}
        {rd?.state === "ready" && <Chip icon="sliders" label="Reader appearance" title="Reader appearance" onClick={(e) => openReaderSettings(anchorBelow(e.currentTarget as Element, 280), true)}>{narrow ? "" : "Appearance"}</Chip>}
        {rd && <IconButton icon="reader" label="Leave reader mode" active onClick={() => void toggleReader()} disabled={!web} />}
        {tab && !standalone && mode.value !== "iframe" && !covered && offersPartCode(tab) && <IconButton icon="code" label="Open the code for a part of this page" onClick={() => void codeOfPart(tab.id)} />}
        {placeStep && web && <IconButton icon="pin" label={placeStep.label} active={placeStep.active} onClick={pressPlace} />}
        <IconButton icon="star" label={bookmarked ? "Edit bookmark" : "Bookmark this page"} active={!!bookmarked} color={bookmarked ? "var(--accent)" : undefined} onClick={() => void toggleBookmark()} disabled={!web} />
        {(unseen > 0 || busy > 0) && <span class="tb-dl">
          <IconButton icon="download" label={downloadsLabel(busy, unseen)} active={menu?.kind === "downloads"} onClick={(e) => open("downloads", e.currentTarget as Element, 340)} />
          <span class={`tb-dot ${busy ? "busy" : ""}`} aria-hidden="true" />
        </span>}
        <IconButton icon="more" label="More" active={menu?.kind === "more"} onClick={(e) => open("more", e.currentTarget as Element, 272)} />
      </div>}

      {Object.keys(pendingSwitches.value).map((id) => <EngineProgress key={id} tabId={id} />)}

      {showFind && (
        <div class="find-bar" role="search" data-mini-region="find-bar" data-mini-region-label="Find bar">
          <Icon name="search" size={14} />
          <input ref={findInput} class="find-inp" aria-label="Find in page" placeholder="Find in page" value={find.text}
            onCompositionStart={(e) => { findComposing.current = true; typeFind(e.currentTarget.value); }}
            onCompositionEnd={(e) => { findComposing.current = false; typeFind(e.currentTarget.value); }}
            onInput={(e) => typeFind(e.currentTarget.value, findComposing.current || e.isComposing)}
            onKeyDown={(e) => {
              if (findComposing.current || e.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) void runFind(e.currentTarget.value, e.shiftKey); }
              else if (e.key === "Escape") { e.stopPropagation(); closeFind(); }
            }} />
          <IconButton icon="up" label="Previous match" shortcut="Mod+Shift+G" onClick={() => stepFind(true)} disabled={!find.count} />
          <IconButton icon="down" label="Next match" shortcut="Mod+G" onClick={() => stepFind()} disabled={!find.count} />
          <span class={`num muted find-count${find.text && !find.count && !find.pending && !find.composing && !find.msg ? " none" : ""}`} aria-live="polite">{find.msg || find.composing ? "" : find.pending ? "Searching…" : find.text ? (find.count ? `${find.idx} of ${find.count}` : "No matches") : ""}</span>
          <span class={find.msg ? "muted find-msg" : "sr-only"} role="alert">{find.msg ?? ""}</span>
          <Button size="sm" kind="ghost" class="find-all" title={`Find in all tabs (${formatShortcut("Mod+Alt+F")})`} onClick={openFindInTabs}>In all tabs</Button>
          <span style={{ flex: 1 }} />
          <IconButton icon="x" label="Close find" onClick={closeFind} />
        </div>
      )}

      {/* Look again (Labs): the diff panel the change chip opens. Nothing with the switch off. */}
      <LookAgainPanel tab={tab} watch={canWatch(tab) ? { label: watchLabel(tab.url), open: () => watchTab(tab) } : undefined} />
      {/* Look again (Labs): the linked pages that changed, from the chip beside it. Nothing with the switch off. */}
      {tab && <LookAgainLinksPanel tab={tab} onOpen={(u, how) => {
        if (how === "plain") void navigate(tab.id, u);
        else if (how === "newTab") void openNewTabAtChange(u, tab.profile, () => openTab(u, { after: tab.id, profile: tab.profile ?? null })).catch(toastErr);
        else void openAtChange(tab.id, u, () => navigate(tab.id, u)).catch(toastErr);
      }} />}

      {/* Translate a page (Labs): the bar while a page is translated, or one quiet line offering it. Nothing with the switch off. */}
      {translateOn.value && tab && web && !covered && !stopped && <LazyTranslateBar tab={tab} hush={!!(askAccess[0] || perm || fileAsk || visibleNote || showFind)}
        onOpen={(u) => void openTab(u, { after: tab.id, profile: tab.profile ?? null }).catch(toastErr)} />}

      {/* Watch one part of the page: the part being picked, and what to tell about. Nothing until a pick starts. */}
      {partWatchAsked && <LazyWatchPartBar front={tab?.id} />}
      {/* Live cards (Labs): the parts being picked on the page, and what the card should show. Nothing until a pick starts. */}
      {(cardShown.value || cardPartsAsked.value) && <LazyCardPartsBar front={tab?.id} />}

      {/* Hide parts of a site (Labs): the bar while the person points at parts of the page. Nothing until that starts. */}
      {hideAsked.value && <LazyHidePartsBar front={tab?.id} />}

      {tab && web && !covered && !stopped && <SlowNote tabId={tab.id} url={tab.url} onRetry={() => void navigate(tab.id, tab.url, { record: false }).catch(toastErr)} onStop={() => void control(tab.id, "stop").catch(toastErr)} />}
      {/* Why a page that was away until it changed is back. It gives way to anything the page itself is waiting on. */}
      {tab?.snoozeBack && web && !covered && !stopped && !askAccess[0] && !perm && !fileAsk && !visibleNote && !showFind && <SnoozeBackBar key={`${tab.id} ${tab.snoozeBack.at}`} tab={tab} run={(s) => evalIn(tab.id, s)} />}
      {tab && web && !tab.snoozeBack && !covered && !stopped && !askAccess[0] && !perm && !fileAsk && !visibleNote && <PdfNote tab={tab} />}

      {askAccess[0] && <AccessBar key={askAccess[0].id} request={askAccess[0]} extra={askAccess.length - 1} />}
      {perm && perm.kind === "permission" && <PermissionBar key={perm.requestId} prompt={perm} extra={waiting.length - 1} privateTab={!!tab?.private} profile={tab?.profile} canRemember={!tab?.private && !tab?.agent} tab={tab ?? undefined} evalPage={tab ? (script) => evalIn(tab.id, script) : undefined} anchorPage={tab ? (a) => anchorIn(tab.id, a) : undefined} />}
      {fileAsk && fileAsk.kind === "file" && <FileBar key={fileAsk.requestId} prompt={fileAsk} host={tabHost} anchored={!perm} tab={tab ?? undefined} evalPage={tab ? (script) => evalIn(tab.id, script) : undefined} anchorPage={tab ? (a) => anchorIn(tab.id, a) : undefined} />}

      {/* A teammate put this page on the team reading list. It gives way to anything the page itself is waiting on. */}
      {oldNote && !showFind && !askAccess[0] && !perm && !fileAsk && changePanel.value !== tab?.id && <LazyTeamOldNote key={`${tab?.id} ${oldNote.id}`} row={oldNote} onDone={() => focusSurface(info?.wvId)} />}
      {teamNote && !showFind && !askAccess[0] && !perm && !fileAsk && changePanel.value !== tab?.id && <LazyTeamPageNote key={`${tab?.id} ${teamNote.id}`} row={teamNote} tabId={tab?.id ?? ""} onDone={() => focusSurface(info?.wvId)} />}
      {/* The team has a note on the whole site. What a teammate says of this very page comes first. */}
      {siteNotes.length > 0 && !teamNote && !oldNote && !showFind && !askAccess[0] && !perm && !fileAsk && changePanel.value !== tab?.id && <LazyTeamSiteNote key={`${tab?.id} site`} rows={siteNotes} onDone={() => focusSurface(info?.wvId)} />}
      {guideOn.value && guideBegun.value && <LazyGuideBar />}
      <div class={`br-card ${tab?.peek ? "br-peek" : ""} ${mode.value === "native" ? "native" : ""} ${agentDriving ? "agent" : tab?.agent ? "agent-held" : ""}`} data-mini-region="off">
        {tab?.peek && <PeekBar tab={tab} />}
        {settings.value.labsPageChecks && <LazyPageChecks />}
        {settings.value.labsPageCalls && <LazyPageCalls />}
        {listening.value && <LazyApiPanel />}
        {strips && <LazyPieceStrip url={tab.url} edge="top" />}
        <main class="br-page" ref={setContainer} data-fill-width={tab?.peek || agentDriving || tab?.agent || videoShown ? undefined : ""}>
          {mode.value === "iframe" && Object.keys(iframeSrc.value).map((id) => {
            const src = iframeSrc.value[id];
            const t = src ? findTab(allTabs, id) : undefined;
            if (!t || t.sleeping || t.snoozedUntil) return null;
            return (
              <iframe key={t.id} ref={frameRef(t.id)} title={titleOf(t)} src={src} onLoad={() => onFrameLoad(t.id)}
                sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-same-origin"
                style={{ display: t.id === tab?.id && !covered ? "block" : "none", zoom: t.zoom ?? 1 }} />
            );
          })}
          {pageStill.value && pageStill.value.tabId === tab?.id && !covered && <img class="page-still" src={pageStill.value.src} alt="" aria-hidden="true" draggable={false} />}
          <OffscreenPages interactive={!agentDriving} onContextMenu={handlePageContextMenu} shownId={!covered && !info?.failed && !info?.askEngine && !stopped ? tab?.id ?? null : null} />
          {/* Visible hands (Labs): only over a page the Browser paints itself; a native page would cover it. Empty with the switch off. */}
          {tab?.agent && offscreenTab && info?.wvId && !covered && !info.failed && !info.askEngine && !stopped && <HandsLayer tab={tab} wvId={info.wvId} />}
          {internal === "newtab" && <StartPage key={JSON.stringify([startEpoch, tab?.id, tab?.openedAt, tab?.profile, tab?.private, tab?.agent])}
            privateTab={!!tab?.private} viewer={tab} searchDraft={savedStart?.draft} onSearchDraftChange={keepStartDraft}
            onOpen={(u) => goFromStart(tab, u)} onOpenAtChange={(u) => goFromStart(tab, u, true)}
            onOpenBackground={tab?.private ? undefined : (u) => void openTab(u, { after: tab?.id, activate: false, profile: tab?.profile ?? null }).catch(toastErr)}
            onOpenBeside={tab?.private ? undefined : beside} />}
          {internal === "history" && <HistoryPage viewer={tab} closedGroups={closedGroupRows(closedToday(closedList.value, Date.now()))} onReopenGroup={reopenGroupFromHistory} onShown={() => void loadClosed().catch(() => {})} onOpen={(u, profile) => void openTab(u, { after: tab?.id, profile: profile ?? null })}
            onOpenWords={(hit, query) => void openTab(hit.url, { after: tab?.id, profile: hit.profile ?? null }).then((id) => import("../pageWords").then((m) => m.goToWords(id, hit, query))).catch(toastErr)}
            onOpenBackground={(u, profile) => void openTab(u, { after: tab?.id, activate: false, profile: profile ?? null }).catch(toastErr)}
            onOpenAtChange={(u, profile) => void openNewTabAtChange(u, profile, () => openTab(u, { after: tab?.id, profile: profile ?? null })).catch(toastErr)} />}
          {internal === "bookmarks" && <BookmarksPage viewer={tab} onOpen={(u) => void openTab(u, { after: tab?.id })}
            onOpenBackground={(u, after) => openTab(u, { after: after ?? tab?.id, activate: false })} onOpenBeside={beside} onEdit={editBookmarkAsked}
            onOpenGroup={tab?.private ? undefined : (name, urls) => openFolderAsGroup({ name, urls, viewerId: tab?.id })}
            onOpenAtChange={(u) => void openNewTabAtChange(u, tab?.profile, () => openTab(u, { after: tab?.id })).catch(toastErr)} />}
          {internal === "readlater" && <LazyReadLaterPage viewerId={tab?.id} viewerPrivate={!!tab?.private} onOpen={(x) => void openTab(x.url, { after: tab?.id, profile: x.profile ?? null }).catch(toastErr)}
            onOpenBackground={(x) => void openTab(x.url, { after: tab?.id, activate: false, profile: x.profile ?? null }).catch(toastErr)} onOpenBeside={beside}
            onOpenTeam={(u, behind) => void openTab(u, { after: tab?.id, activate: !behind }).catch(toastErr)}
            reader={{ prefs, onPrefs: setPrefs, gather: settings.value.labsGathered && !tab?.private }} />}
          {internal === "watched" && <LazyWatchedPages onOpenBackground={(w) => void openTab(w.posts?.home ?? w.url, { after: tab?.id, activate: false }).catch(toastErr)}
            onOpen={(w) => void openTab(w.posts?.home ?? w.url, { after: tab?.id }).then((id) => { const said = w.lastMatch?.quote?.replace(/^…|…$/g, ""); if (said) return import("../passageOpen").then((m) => { void m.showPassage(id, said); }); }).catch(toastErr)} />}
          {internal === "apis" && <LazyWebsiteApis onOpen={(url) => void openTab(url, { after: tab?.id }).catch(toastErr)} />}
          {internal === "data" && <LazyWebsiteData onOpen={(url) => void openTab(url, { after: tab?.id }).catch(toastErr)} />}
          {internal === "answers" && <LazyAnswersPage onOpen={openAnswerPage} onShowTab={(id) => void activate(id).catch(toastErr)} />}
          {internal === "updates" && <LazyPageUpdatesPage onOpen={(u) => void import("../viewHandoff").then((m) => m.handleViewParams({ url: u.url, ...(u.quote ? { quote: u.quote.replace(/^…|…$/g, "") } : {}) })).catch(toastErr)} />}
          {internal === "collections" && <LazyCollectionsPage viewerId={tab?.id} onOpen={(x) => void openCard(x, true).catch(toastErr)} onOpenBackground={(x) => void openCard(x, false).catch(toastErr)} onOpenBeside={beside}
            onOpenGroup={tab?.private ? undefined : (name, urls) => openFolderAsGroup({ name, urls, viewerId: tab?.id })} />}
          {internal === "extensions" && <LazyExtensionsPage />}
          {internal === "compare" && tab && <LazyComparePages key={tab.id} tab={tab} />}
          {/* Gathered highlights (Labs): marking passages in Reader, never on a private tab. Nothing changes with the switch off. */}
          {/* Typeset Reader (Labs): the same article set as a typeset page with notes in the margin; never marks a private tab. It scales
              with the tab's zoom, and Pinch to shorten works in it as in the plain Reader. */}
          {rd?.state === "ready" && !internal && !rewriteFront && !settings.value.labsTypeset && <LazyReaderView key={tab?.id} article={rd.article} prefs={prefs} position={rd.position}
            gather={readerGatherProp}
            onOpenPage={(u, id) => void openGathered(u, id)} tab={kinTabOf(tab)} links={readerLinks}
            zoom={readerZoomProp} />}
          {rd?.state === "ready" && !internal && !rewriteFront && settings.value.labsTypeset && <LazyTypesetView key={tab?.id} article={rd.article} prefs={prefs}
            page={typesetPageProp}
            gathered={settings.value.labsGathered} onOpenPage={(u, id) => void openGathered(u, id)} pageZoom={zoomed} tab={kinTabOf(tab)} links={readerLinks}
            zoom={readerZoomProp} />}
          {/* The web, rewritten for you (Labs): the rewrite in front of Reader, or the way into it. The original stays as it is. */}
          {rd?.state === "ready" && !internal && tab && rewriteFront && <LazyRewriteView tabId={tab.id} article={rd.article} prefs={prefs} condenser={mini.condense} isPrivate={!!tab.private} />}
          {rd?.state === "ready" && !internal && tab && settings.value.labsRewrite && !rewriteFront && (
            <div class="rw-entry">
              <Button size="sm" icon="wand" title={tab.private ? "Mini never rewrites a private tab" : undefined}
                onClick={() => { if (tab.private) quietToast("Mini never rewrites a private tab."); else openRewrite(tab.id, rd.article, false); }}>
                {rewriting ? "Show rewrite" : "Rewrite for me"}
              </Button>
            </div>
          )}
          {rd?.state === "ready" && !internal && tab && !rewriteFront && <ReaderSelectionMenu tabId={tab.id} isPrivate={!!tab.private} />}
          <span class="sr-only reader-loading-status" role="status">{readerLoadingStatus}</span>
          {readerLoadingStatus && <div class="int" aria-hidden="true" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "var(--sp-2)" }}><Spinner color="var(--muted)" /> <span class="muted">{readerLoadingStatus}</span></div>}
          {tab && heldReason && !covered && (
            <PageNote icon="folder" title="This tab is waiting for its project profile"
              action={heldSource ? { label: "Open in Personal", run: () => void openHeldInPersonal() } : undefined}
              secondary={{ label: "Close tab", run: () => void closeTabWithUndo(tab.id) }}>
              {heldReason}
              {checkingPersonalTab && <span role="status" style={{ display: "block" }}>Checking the new Personal tab…</span>}
            </PageNote>
          )}
          {waits && tab && <SiteWaitCard key={tab.id} tab={tab} wait={waits} onError={toastErr} />}
          {blockedInfo && web && !covered && tab && (
            <BlockedNote blocked={blockedInfo} agent={!!tab.agent} onOpen={(u) => void navigate(tab.id, u).catch(toastErr)} />
          )}
          {warnedInfo && web && !covered && tab && (
            <LinkWarnNote warned={warnedInfo} agent={!!tab.agent}
              onBack={() => void navigate(tab.id, warnedInfo.from ?? "mini://newtab").catch(toastErr)}
              onOpenAnyway={() => { allowWarned(tab.id, warnedInfo.host); void navigate(tab.id, warnedInfo.url).catch(toastErr); }} />
          )}
          {/* SET-39: a framed page whose site refused to be shown inside Mini, in place of the blank frame. */}
          {refusedUrl && <FrameRefusedNote url={refusedUrl} engine={toFullEngine} />}
          {info?.starting && !info.failed && !info.wvId && web && !covered && <StartingNote engineName={info.starting} />}
          {info?.failed && !stopped && web && !covered && tab && (
            <FailedNote failed={info.failed} engineName={info.failedEngine ? shortName(engineById(info.failedEngine)) : undefined} url={tab.url} crashedAgain={crashedAgain(tab.id)}
              offerBuiltIn={!!info.failedEngine && info.failedEngine !== "system"} onEditAddress={focusAddress} onRetry={() => recoverFailedPage(retryPage)} onBuiltIn={() => recoverFailedPage(useBuiltIn)} />
          )}
          {info?.askEngine && web && !covered && tab && (
            <EngineAskNote host={info.askEngine.host} engineName={shortName(engineById(info.askEngine.engine))} privateTab={!!tab.private}
              onOnce={() => answerEngineQuestion(acceptEngine)} onAlways={() => answerEngineQuestion(alwaysEngine)} onStay={() => answerEngineQuestion(declineEngine)} />
          )}
          {info?.elsewhere && web && !covered && tab && <PageNote icon="split" title="This tab is open in another Browser view" action={{ label: "Show it here", run: () => void takePage(tab.id) }}>A page can only be shown once. Move it here to use it in this view.</PageNote>}
          {!tab && <StartPage privateTab={false} onOpen={(u) => goFromStart(null, u)} />}
          {markupOn.value && <LazyMarkupLayer />}
          {guideOn.value && guideBegun.value && <LazyGuideEditor />}
          {collectOn.value && collectBegun.value && <LazyCollectLayer />}
        </main>
        {videoShown && tab && <LazyVideoNotes key={tab.id} tab={tab} onLeave={() => focusSurface(info?.wvId)} onOpen={(u) => void openTab(u, { after: tab.id, profile: tab.profile ?? null }).catch(toastErr)} />}
        {strips && <LazyPieceStrip url={tab.url} edge="bottom" />}
        {recent.view}
        <div class="quiet-toasts" aria-live="polite">
          {toasts.value.map((t) => (
            <div class="quiet-toast" key={t.id} role="status">
              <span>{t.text}</span>
              {t.action && <button type="button" onClick={() => { t.action!.run(); dismissToast(t.id); }}>{t.action.label}</button>}
            </div>
          ))}
        </div>
      </div>

      {/* The bar knows the pane: a dry run of the action chosen in the command bar, under the page (a native page would cover it). */}
      {dryRun && <BarDryRunView run={dryRun} />}

      {/* Downloads land (Labs): a finished download lands here, under the page, with the shelf. Nothing with the switch off. */}
      <DownloadLanding />
      {/* Save files from this page: how it is going, in one line. */}
      <SavingFiles onDownloads={() => runCommand("browser.downloads")} />

      {/* A job given to Mini in the address field: what it is doing, then the answer and the pages it came from. */}
      {!onlyElement && <JobStrip onOpen={openAnswerPage} onShowTab={(id) => void activate(id).catch(toastErr)} onAll={() => void openInternal("answers").catch(toastErr)} onAway={focusAddress} />}

      {mode.value === "iframe" && web && !standalone && !offscreenTab && !previewNoteDismissed && !visibleNote && !tabsNoteOffer.value && !refusedUrl && (() => {
        const alt = fullEngine;
        const engineAction = toFullEngine && <Button size="sm" kind="ghost" onClick={toFullEngine.run}>{toFullEngine.label}</Button>;
        return (
          <Banner class="br-note" layout="bleed" role="note" onDismiss={dismissPreviewNote} action={previewAction ? <>{previewAction}{engineAction}</> : engineAction}>
            Some sites may not open fully here, and pages can't be read or searched.{alt ? ` Switch to ${shortName(alt)} for full browsing here.` : " The Mini desktop app shows them natively."}
          </Banner>
        );
      })()}
      {mode.value === "iframe" && web && standalone && (
        <Banner class="br-note" layout="bleed" role="note" action={previewAction}>Dev preview: some sites block embedding in a frame.</Banner>
      )}
      {visibleNote && <Banner class="br-note" layout="bleed" role="status" onDismiss={() => setNote(null)}>{visibleNote}</Banner>}
      {!visibleNote && <TabsNoteOffer />}
      {!visibleNote && web && !covered && !tab?.agent && info?.wvId && <EngineAgeNote engineId={info.engine} />}
      {tab && web && !covered && !(askAccess[0] || perm || fileAsk || visibleNote || showFind || tabsNoteOffer.value) && watchOffer.value && <LazyWatchOffer />}

      {tab?.agent && <ControlBar tab={tab} />}
      {tab && !tab.agent && <PersonalTabBar tab={tab} />}
      {walkthroughOn() && <LazyWalkthroughBar />}

      {profileDialog?.kind === "add" && <LazyAddProfileDialog onClose={() => setProfileDialog(null)} />}
      {profileDialog?.kind === "clear" && <LazyClearProfileDialog profileKey={profileDialog.key} onClose={() => setProfileDialog(null)} />}
      {profileDialog?.kind === "ask" && <LazyLinkAskDialog ask={profileDialog.ask} url={profileDialog.url} openedBy={profileDialog.openedBy} onClose={() => setProfileDialog(null)} />}
      {packetChecksOpen && !packetOpen && !packetRevision && <LazyPacketSendChecks onClose={() => setPacketChecksOpen(false)} />}
      {bookmarkAsk && <BookmarkDialog title={bookmarkAsk.title} url={bookmarkAsk.url} folders={bookmarks.value.folders} onSave={(c) => saveBookmark(bookmarkAsk, c)} onClose={() => setBookmarkAsk(null)}
        editing={bookmarkAsk.edit ? { folder: bookmarkAsk.edit.bookmark.folder, onRemove: () => removeBookmarkAsked(bookmarkAsk) } : undefined} />}
      {watchAsk.value && <LazyWatchDialog />}
      {tableAsk.value && <LazyWatchTable />}
      {signedAsk.value && <LazySignedDialog />}
      {teamAsk.value && <LazyTeamPageDialog />}
      {teamLinkAsk.value && <LazyTeamLinkDialog />}
      {teamSiteAsk.value && <LazyTeamSiteDialog />}
      {teamOldAsk.value && <LazyTeamOldDialog />}
      {teamWatchAsk.value && <LazyTeamWatchDialog />}
      {teamPassageAsk.value && <LazyTeamPassageDialog />}
      {teamWantAsk.value && <LazyTeamWantDialog />}
      {teamFindAsk.value && <LazyTeamFindDialog />}
      {teamTakeAsk.value && <LazyTeamTakeDialog />}
      {teamReplyAsk.value && <LazyTeamReplyDialog />}
      {teamGroupAsk.value && <LazyTeamGroupDialog />}
      {pageSetAsk.value && <LazyPageSetDialog />}
      {laterReadyAsk.value && <LazyLaterReadyDialog />}
      {(packetOpen || packetRevision) && <LazyPacketDialog key={packetRevision?.snapshotId ?? "new-packet"} revisionLink={packetRevision ?? undefined}
        excerptOf={(id) => readerExcerpt(id, 1200)} onClose={() => { setPacketOpen(false); incomingPacketRevision.value = null; }} />}
      {walkthroughOpen && !walkthroughOn() && <LazyWalkthroughDialog onClose={() => setWalkthroughOpen(false)} />}
      {auth && auth.kind === "auth" && <AuthDialog key={auth.requestId} prompt={auth} pageUrl={tab?.url} />}
      {pageDialog && pageDialog.kind === "dialog" && !auth && <PageDialog key={pageDialog.requestId} prompt={pageDialog} host={tabHost} />}

      <SnoozeAsk onError={(e) => setNote((e as Error).message)} />
      {menu?.kind === "more" && (
        <Popup label="More" x={menu.x} y={menu.y} width={284} onClose={() => setMenu(null)}>
          <MenuItem icon="plus" shortcut={formatShortcut("Mod+T")} onClick={() => { setMenu(null); openBlank(false); }}>New tab</MenuItem>
          <MenuItem icon="eyeoff" shortcut={formatShortcut("Mod+Shift+N")} onClick={() => { setMenu(null); runCommand("browser.newPrivateTab"); }}>New private tab</MenuItem>
          <MenuSep />
          <MenuItem icon="history" shortcut={isApplePlatform() ? "⌘Y" : "Ctrl+H"} onClick={() => { setMenu(null); void openInternal("history"); }}>History</MenuItem>
          <MenuItem icon="bookmark" onClick={() => { setMenu(null); void openInternal("bookmarks"); }}>Bookmarks</MenuItem>
          <MenuItem icon="download" onClick={() => { setMenu(null); runCommand("browser.downloads"); }}>{busy ? `Downloads, ${busy} in progress` : "Downloads"}</MenuItem>
          <MenuSep />
          {groupBack && <MenuItem icon="left" onClick={() => { setMenu(null); void goBackFrom(tab?.id).catch(toastErr); }}>{groupBack}</MenuItem>}
          {web && (
            // biome-ignore lint/a11y/useSemanticElements: A fieldset changes the menu’s Tab-to-leave behavior into form navigation.
            <div class="row" role="group" aria-label="Zoom" style={{ justifyContent: "space-between" }}>
              <span style={{ display: "flex", color: "var(--muted)" }}><Icon name="search" size={14} /></span>
              <span class="t" aria-hidden="true">Zoom</span>
              <button type="button" role="menuitem" class="ib mini-ib" aria-label="Zoom out" title="Zoom out" onClick={() => changePageZoom("out")}><Icon name="minus" size={16} /></button>
              <button type="button" role="menuitem" class="num" aria-label="Reset zoom" onClick={() => changePageZoom("reset")} style={{ border: 0, background: "transparent", minWidth: 42, minHeight: 24, fontSize: "var(--fs-sm)" }}>{Math.round(zoomed * 100)}%</button>
              <button type="button" role="menuitem" class="ib mini-ib" aria-label="Zoom in" title="Zoom in" onClick={() => changePageZoom("in")}><Icon name="plus" size={16} /></button>
            </div>
          )}
          <MenuItem icon="search" shortcut={formatShortcut("Mod+F")} onClick={() => { setMenu(null); openFind(); }}>Find in page</MenuItem>
          {tab && pdfInTab(tab) && <MenuItem icon="reader" onClick={() => { setMenu(null); openPdfInReader(tab.id); }}>{OPEN_PDF_LABEL}</MenuItem>}
          {!standalone && menu.pageSource && shareData(tab) && <MenuItem icon="send" shortcut={formatShortcut(SEND_PAGE_KEY)} onClick={() => { setMenu(null); if (menu.pageSource) void sharePage(menu.pageSource); }}>{SEND_TO}</MenuItem>}
          {tab && refreshHere && <MenuItem icon="refresh" check={refreshesOnSave(tab)} sub={REFRESH_SUB} onClick={() => { setMenu(null); setRefreshOnSave(tab, !refreshesOnSave(tab)); }}>{REFRESH_LABEL}</MenuItem>}
          {/* A page this computer serves is not one to read later: its row waits below, in favour of the one above. */}
          {!refreshHere && readLaterRow}
          <MenuSep />
          {!moreAll ? <MenuItem icon="more" onClick={() => { focusMoreRevealed.current = true; setMoreAll(true); }}>More…</MenuItem> : <>
            <span ref={moreRevealed} hidden />
            {refreshHere && readLaterRow}
            {/* A few single rows first; every other tool waits in a named group (core/toolbar.ts MENU_GROUPS), the same ones as in the band's menu. */}
            <MenuItem icon="x" shortcut={isApplePlatform() ? "⌘W" : "Ctrl+W"} disabled={!tab} onClick={() => { setMenu(null); runCommand("browser.closeTab"); }}>Close tab</MenuItem>
            <MenuItem icon="reader" shortcut={formatShortcut("Mod+Shift+R")} disabled={!web} onClick={() => { setMenu(null); void toggleReader(); }}>{rd ? "Leave reader mode" : "Reader mode"}</MenuItem>
            {engineRowInMore && <MenuItem icon="cpu" onClick={() => openAtBar("engine", ".br-bar .eng-chip", 320)}>How Mini browses…</MenuItem>}
            <MenuItem icon="user" shortcut={formatShortcut("Mod+Alt+P")} onClick={() => openAtBar("identity", ".br-bar .id-chip", 300)}>Profile…</MenuItem>
            <MenuSep />
            {!standalone && canWatch(tab) && <MenuItem icon="eye" onClick={() => { setMenu(null); watchTab(tab); }}>{watchLabel(tab.url)}</MenuItem>}
            {tab && canFollow(tab) && <MenuItem icon="plus" onClick={() => { setMenu(null); void followSite(tab.id); }}>{FOLLOW_SITE_LABEL}</MenuItem>}
            {/* Its place at rest went to Send to…; the address field's and a tab's own menu have it at once. */}
            <MenuItem icon="link" disabled={!menu.pageSource} onClick={() => {
              setMenu(null);
              const source = menu.pageSource;
              if (!source) return;
              const current = () => moreAddressCurrent(source);
              if (!current()) { quietToast("The page or workspace changed. Reopen More to copy the current address."); return; }
              void copyAndToast(source.url, "Link copied", "Couldn't copy the link", current);
            }}>Copy link</MenuItem>
            <MenuItem icon="undo" shortcut={formatShortcut("Mod+Shift+T")} disabled={closedCount.value === 0} onClick={() => { setMenu(null); runCommand("browser.reopenClosedTab"); }}>Reopen closed tab</MenuItem>
            {/* One print entry, shown only where the page's engine says it can (printPage.ts): the built-in engine opens the print dialog, an engine pack saves a PDF. Hidden, not greyed, everywhere else. */}
            {canSavePdf(engInfo, tab, info) && <MenuItem icon="doc" shortcut={formatShortcut("Mod+P")} onClick={() => { setMenu(null); runCommand("browser.savePdf"); }}>{printLabel(engInfo)}</MenuItem>}
            <MenuSep />
            <MenuGroup {...MENU_GROUPS.kept} groups={menuGroups}>
              <MenuItem icon="book" onClick={() => { setMenu(null); void openInternal("readlater"); }}>Read later</MenuItem>
              <MenuItem icon="layers" onClick={() => { setMenu(null); void openInternal("collections"); }}>Collections</MenuItem>
              {jobs.value.length > 0 && <MenuItem icon="agent" onClick={() => { setMenu(null); void openInternal("answers"); }}>Answers</MenuItem>}
              {watchesPages.value && <MenuItem icon="eye" onClick={() => { setMenu(null); void openInternal("updates"); }}>Page updates</MenuItem>}
              {(watchesAny() || lookAgainOn.value) && <MenuItem icon="eye" onClick={() => { setMenu(null); void openWatched().catch(toastErr); }}>{WATCHED_LABEL}</MenuItem>}
              {hasData.value && <MenuItem icon="globe" onClick={() => { setMenu(null); void openData().catch(toastErr); }}>{DATA_LABEL}</MenuItem>}
              {hasApis.value && <MenuItem icon="server" onClick={() => { setMenu(null); void openApis().catch(toastErr); }}>{APIS_LABEL}</MenuItem>}
            </MenuGroup>
            {web && tab && <>
              <MenuGroup {...MENU_GROUPS.agent} groups={menuGroups}>
                <PageActions part="agent" tabId={tab.id} onDone={() => setMenu(null)} />
                {!standalone && canPointOut && <MenuItem icon="hand" onClick={() => { setMenu(null); void pointOut(tab.id); }}>Point out part of the page to the agent…</MenuItem>}
                {canLassoRegion(tab) && <MenuItem icon="window" onClick={() => { setMenu(null); void startRegionLasso(tab.id); }}>Select part of the page…</MenuItem>}
                <PageActions part="recipe" tabId={tab.id} onDone={() => setMenu(null)} />
                {!standalone && canPractice && <MenuItem icon="copy" onClick={() => { setMenu(null); void practise(tab.id); }}>Practice copy of this page…</MenuItem>}
                {agentStorageSite && <MenuItem icon="db" onClick={() => runCommand("browser.agentStorage")}>Agent storage</MenuItem>}
              </MenuGroup>
              <MenuGroup {...MENU_GROUPS.save} groups={menuGroups} flat={!canMarkPage && !canGuide && !canTake && !canOffers && !canAnswer && !canTables && !canData && !canApi && !canFiles && !canAddCard(tab)}>
                <PageActions part="save" tabId={tab.id} onDone={() => setMenu(null)} />
                {canAddCard(tab) && <MenuItem icon="layers" onClick={() => { setMenu(null); void collectPage(tab.id).catch(toastErr); }}>{COLLECT_LABEL}</MenuItem>}
                {canMarkPage && <MenuItem icon="image" onClick={() => { setMenu(null); markUp(tab.id); }}>Take a picture of this page…</MenuItem>}
                {canTake && <MenuItem icon="folder" onClick={() => { setMenu(null); collectFrom(tab.id); }}>Save what’s on this page…</MenuItem>}
                {canOffers && <MenuItem icon="box" onClick={() => { setMenu(null); void addFromPage(tab.id); }}>{OFFERS_LABEL}</MenuItem>}
                {canAnswer && <MenuItem icon="eye" onClick={() => { setMenu(null); answerPanel.value = { url: tab.url, title: tab.title, tabId: tab.id }; }}>{ANSWER_LABEL}</MenuItem>}
                {canTables && <MenuItem icon="grid" onClick={() => { setMenu(null); tablesTab.value = tab.id; }}>{TABLES_LABEL}</MenuItem>}
                {canData && <MenuItem icon="globe" onClick={() => { setMenu(null); dataAsk.value = { tabId: tab.id, url: tab.url, title: tab.title }; }}>{USE_DATA_LABEL}</MenuItem>}
                {canApi && <MenuItem icon="server" onClick={() => { setMenu(null); void startApi(tab).catch(toastErr); }}>{MAKE_API_LABEL}</MenuItem>}
                {canFiles && <MenuItem icon="download" onClick={() => { setMenu(null); filesTab.value = tab.id; }}>{FILES_LABEL}</MenuItem>}
                {canGuide && <MenuItem icon="list" onClick={() => { setMenu(null); makeGuide(tab.id); }}>Make a how-to guide…</MenuItem>}
              </MenuGroup>
              <MenuGroup {...MENU_GROUPS.read} groups={menuGroups} flat={!canTranslate && darkNow === undefined && !videoNow}>
                <PageActions part="read" tabId={tab.id} onDone={() => setMenu(null)} />
                {canTranslate && <MenuItem icon="globe" onClick={() => { setMenu(null); void translateTab(tab.id); }}>Translate page</MenuItem>}
                {!rd && <DarkPageItem tab={tab} onDone={() => setMenu(null)} />}
                {videoNow && <MenuItem icon="note" onClick={() => { setMenu(null); openVideoNotes(tab); }}>{VIDEO_NOTES_LABEL}</MenuItem>}
              </MenuGroup>
            </>}
            {!standalone && <MenuGroup {...MENU_GROUPS.share} groups={menuGroups}>
              {canAskTeamPage(tab) && <MenuItem icon="send" onClick={() => { setMenu(null); if (tab) sendPage(tab); }}>Send to a teammate…</MenuItem>}
              {canAskTeamPage(tab) && <MenuItem icon="share" onClick={() => { setMenu(null); if (tab) askTeamPage(tab); }}>Add to team reading list…</MenuItem>}
              {canAskTeamPage(tab) && <MenuItem icon="eye" onClick={() => { setMenu(null); if (tab) askTeamWatch(tab); }}>Watch with the team…</MenuItem>}
              {canAskTeamPage(tab) && <MenuItem icon="link" onClick={() => { setMenu(null); if (tab) askTeamLink(tab); }}>Short link for this page…</MenuItem>}
              {canAskTeamPage(tab) && <MenuItem icon="history" onClick={() => { setMenu(null); if (tab) askOldPage(tab); }}>This page is out of date…</MenuItem>}
              {canAskTeamPage(tab) && <MenuItem icon="edit" onClick={() => { setMenu(null); if (tab) askSiteNote(tab); }}>Note about this site…</MenuItem>}
              {pickLabel(tab) && <MenuItem icon="star" onClick={() => { setMenu(null); if (tab) void pickTab(tab); }}>{pickLabel(tab)}</MenuItem>}
              <MenuItem icon="users" disabled={walkthroughOn()} onClick={() => { setMenu(null); setWalkthroughOpen(true); }}>Live walkthrough…</MenuItem>
              <MenuItem icon="send" onClick={() => { setMenu(null); setPacketChecksOpen(false); setPacketOpen(true); }}>Send a pack of pages…</MenuItem>
              <MenuItem icon="clock" onClick={() => { setMenu(null); setPacketChecksOpen(true); }}>Check a sent pack…</MenuItem>
            </MenuGroup>}
            {/* With no page to fill, the details themselves are still one press away. */}
            {!web && typedOn.value && <MenuItem icon="edit" onClick={() => { setMenu(null); openTypedList(); }}>{TYPED_ROW}</MenuItem>}
            {!web && detailsOn.value && <MenuItem icon="user" onClick={() => { const { x, y } = menu; setMenu(null); openDetails(tab, x, y); }}>{detailsRow(tab)}</MenuItem>}
            {web && tab && <>
              <MenuGroup {...MENU_GROUPS.page} groups={menuGroups}>
                <MenuItem icon="popout" disabled={!menu.pageSource || !isWebUrl(menu.pageSource.url)} onClick={() => {
                  setMenu(null);
                  const source = menu.pageSource;
                  if (!source || !isWebUrl(source.url)) return;
                  if (!moreAddressCurrent(source)) {
                    quietToast("The page or workspace changed. Reopen More to open the current address.");
                    return;
                  }
                  window.open(source.url, "_blank", "noopener");
                }}>Open in system browser</MenuItem>
                {!standalone && !tab.private && !tab.agent && <PipItem tabId={tab.id} onDone={() => setMenu(null)} />}
                {!standalone && !tab.private && !tab.agent && <MenuItem icon="pip" onClick={() => { setMenu(null); void popElement(tab.id); }}>{piecesLabOn.value ? "Use part of this page…" : "Open part of the page in a window…"}</MenuItem>}
                {canHideParts && <MenuItem icon="eyeoff" onClick={() => { setMenu(null); void hideParts(tab.id); }}>Hide parts of this page…</MenuItem>}
                {typedOn.value && <MenuItem icon="edit" onClick={() => { setMenu(null); openTypedList(); }}>{TYPED_ROW}</MenuItem>}
                {!standalone && canWatchPart && <MenuItem icon="eye" onClick={() => { setMenu(null); void pickWatched(tab.id); }}>Watch a part of this page…</MenuItem>}
                {detailsOn.value && <MenuItem icon="user" onClick={() => { const { x, y } = menu; setMenu(null); openDetails(tab, x, y); }}>{detailsRow(tab)}</MenuItem>}
                {siteSearchLabel && <MenuItem icon="search" onClick={() => { setMenu(null); siteSearchPanel.value = { view: "page", tabId: tab.id }; }}>{siteSearchLabel}</MenuItem>}
                {!standalone && siteCardsOn.value && mayHaveCard(tab) && <MenuItem icon="plus" onClick={() => { setMenu(null); void pickCard(tab.id); }}>Make a live card from parts of this page…</MenuItem>}
                {!standalone && siteCardsOn.value && mayHaveCard(tab) && <MenuItem icon="eye" onClick={() => { setMenu(null); void editCard(tab.id); }}>Live card for this site…</MenuItem>}
                <PageActions part="page" tabId={tab.id} onDone={() => setMenu(null)} />
              </MenuGroup>
              <MenuGroup {...MENU_GROUPS.selected} groups={menuGroups}><PageActions part="selected" tabId={tab.id} onDone={() => setMenu(null)} /></MenuGroup>
            </>}
            {tab && !tab.agent && !tab.private && <MenuGroup {...MENU_GROUPS.snooze} groups={menuGroups}>
              {([["tonight", "Tonight"], ["tomorrow", "Tomorrow"], ["nextweek", "Next week"]] as const).map(([id, label]) => (
                <MenuItem key={id} icon="clock" onClick={() => { setMenu(null); void handleSidebarCommand("sidebar.action", { id: tab.id, action: `snooze:${id}` }).catch((e) => setNote((e as Error).message)); }}>{label}</MenuItem>
              ))}
              {mayWait(tab) && <MenuItem icon="eye" onClick={() => { setMenu(null); void handleSidebarCommand("sidebar.action", { id: tab.id, action: SNOOZE_CHANGE }).catch((e) => setNote((e as Error).message)); }}>{WHEN_CHANGED}</MenuItem>}
              <MenuItem icon="cal" onClick={() => { snoozeAsked.value = { tabId: tab.id, x: menu.x, y: menu.y }; setMenu(null); }}>Pick a time or repeat…</MenuItem>
              {tab.snoozeRepeat && <MenuItem icon="refresh" sub={repeatSaid(tab.snoozeRepeat)} onClick={() => { setMenu(null); void handleSidebarCommand("sidebar.action", { id: tab.id, action: SNOOZE_STOP }).catch((e) => setNote((e as Error).message)); }}>Stop repeating</MenuItem>}
              {!backCount && <MenuItem icon="cal" onClick={() => { setMenu(null); askPageSet(); }}>Open pages at a set time…</MenuItem>}
            </MenuGroup>}
            <MenuGroup {...MENU_GROUPS.tabs} groups={menuGroups} flat={!canComparePages && !canCloseUnpinned() && !canCloseDuplicateTabs()}>
              <MenuItem icon="search" shortcut={formatShortcut("Mod+Alt+F")} onClick={openFindInTabs}>Find in all tabs…</MenuItem>
              {canComparePages && <MenuItem icon="columns" onClick={() => { setMenu(null); void openCompare().catch(toastErr); }}>Compare pages…</MenuItem>}
              {canCloseUnpinned() && <MenuItem icon="x" danger onClick={() => { setMenu(null); void closeUnpinnedWithUndo(); }}>Close unpinned tabs</MenuItem>}
              {canCloseDuplicateTabs() && <MenuItem icon="x" danger onClick={() => { setMenu(null); void closeDuplicatesWithUndo(); }}>Close duplicate tabs</MenuItem>}
            </MenuGroup>
            {(inspectable || settings.value.labsPageChecks || (settings.value.labsPageCalls && web) || (mine && (offersPartCode(mine) || offersPageWords(mine) || offersPageLook(mine)))) && <MenuGroup {...MENU_GROUPS.dev} groups={menuGroups} flat={!inspectable && !settings.value.labsPageChecks}>
              {mine && offersPartCode(mine) && <MenuItem icon="code" onClick={() => { setMenu(null); void codeOfPart(mine.id); }}>Open the code for a part…</MenuItem>}
              {mine && offersPageWords(mine) && <MenuItem icon="edit" onClick={() => { setMenu(null); void wordsOfPage(mine.id); }}>Change words on this page…</MenuItem>}
              {mine && offersPageLook(mine) && <MenuItem icon="sliders" onClick={() => { setMenu(null); void lookOfPage(mine.id); }}>Change how a part looks…</MenuItem>}
              {inspectable && <>
                <MenuItem icon="code" shortcut={formatShortcut("Mod+Alt+I")} onClick={() => { setMenu(null); runCommand("browser.inspect"); }}>Developer tools</MenuItem>
                <MenuItem icon="cursor" shortcut={formatShortcut("Mod+Shift+C")} onClick={() => { setMenu(null); runCommand("browser.inspectPick"); }}>Inspect element…</MenuItem>
              </>}
              {settings.value.labsPageChecks && <LazyPageCheckItems tab={tab} onDone={() => setMenu(null)} />}
              {settings.value.labsPageCalls && web && <LazyPageCallsItem onDone={() => setMenu(null)} />}
            </MenuGroup>}
            {backCount > 0 && <MenuGroup {...backGroup(backCount)} groups={menuGroups}>
              {snoozed.length > 0 && <SnoozedMenuItems rows={snoozed} isCurrent={() => menuNow.current === menu} onChoose={() => setMenu(null)} />}
              {tabs.value.sets?.map((x) => <MenuItem key={x.id} icon="layers" sub={nextSaid(x, Date.now())} onClick={() => { setMenu(null); pageSetAsk.value = { id: x.id }; }}>{setName(x)}</MenuItem>)}
              <MenuItem icon="cal" onClick={() => { setMenu(null); askPageSet(); }}>Open pages at a set time…</MenuItem>
            </MenuGroup>}
          </>}
          {/* It cannot be undone, so it never waits inside a group. */}
          {summary.hasPrivate && <MenuSep />}
          {summary.hasPrivate && <MenuItem icon="eyeoff" danger onClick={() => { setMenu(null); void closePrivateTabs(); }}>Close all private tabs</MenuItem>}
        </Popup>
      )}
      {pageMenu && <PageContextMenu menu={pageMenu} onClose={() => setPageMenu(null)} onAgentStorage={() => runCommand("browser.agentStorage")}
        onTranslate={canTranslate && tab?.id === pageMenu.tabId ? () => void translateTab(pageMenu.tabId) : undefined}
        onUsePage={canOffers && tab?.id === pageMenu.tabId ? () => void addFromPage(pageMenu.tabId) : undefined}
        onLiveCard={siteCardsOn.value && tab?.id === pageMenu.tabId && mayHaveCard(tab) ? (at) => void pickCard(pageMenu.tabId, at) : undefined}
        onWatchPart={canWatchPart && tab?.id === pageMenu.tabId ? (at) => void pickWatched(pageMenu.tabId, at) : undefined} />}
      {findTabs.value && <FindInTabs text={findTabs.value.text} onGo={goToHit} onClose={() => { findTabs.value = null; }} />}
      {agentStorageOpen && <AgentStorageView tab={tab} onClose={() => setAgentStorageOpen(false)} />}
      {menu?.kind === "engine" && tab && (
        <Popup label="How Mini browses" x={menu.x} y={menu.y} width={320} onClose={() => setMenu(null)}>
          {badge?.title && <div class="sec-title">{badge.title}</div>}
          <EngineItems tab={tab} onDone={() => setMenu(null)} />
        </Popup>
      )}
      {menu?.kind === "identity" && <LazyIdentityPanel tab={tab ?? undefined} x={menu.x} y={menu.y} onClose={() => setMenu(null)} onAdd={() => setProfileDialog({ kind: "add" })} onClear={(key) => setProfileDialog({ kind: "clear", key })} />}
      <RegionLasso onMarkUp={markupOn.value ? markUp : undefined} />
      {menu?.kind === "login" && offer && <LoginOfferPanel offer={offer} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
      {detailsPanel.value && <LazyDetailsPanel />}
      {detailsDialog.value && <LazyDetailsDialog />}
      {typedPanel.value && <LazyTypedPanel />}
      {typedList.value && <LazyTypedDialog />}
      {keptCopy.value && <LazyPageWordsCopy />}
      {menu?.kind === "loginSave" && saving && <LoginSavePanel offer={saving} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
      {menu?.kind === "pageLinks" && tab && linked && <LazyPageLinksPanel key={`${tab.id} ${tab.url}`} groups={linked} from={tab.openedBy} x={menu.x} y={menu.y} onClose={() => setMenu((m) => (m?.kind === "pageLinks" ? null : m))} />}
      {menu?.kind === "site" && tab && <SitePanel tab={tab} x={menu.x} y={menu.y} onClose={() => setMenu(null)} onEngine={() => setMenu((m) => m && { ...m, kind: "engine" })} />}
      {/* Labs, X-ray: the address field shield's quick view, with Site information for the rest (BRW-20). */}
      {menu?.kind === "cuts" && tab && <CutQuick tab={tab} x={menu.x} y={menu.y} onClose={() => setMenu(null)} onMore={() => setMenu({ kind: "site", x: menu.x, y: menu.y })} />}
      {menu?.kind === "hidden" && tab && hidePartsOn.value && <LazyHiddenPanel tab={tab} x={menu.x} y={menu.y} onClose={() => setMenu(null)} onMore={() => void hideParts(tab.id)} />}
      {menu?.kind === "reader" && openedReaderMenu && currentReaderMenu(openedReaderMenu) && (
        <Popup label="Reader appearance" role="dialog" x={menu.x} y={menu.y} width={280} onClose={closeReaderSettings}>
          <fieldset class="rd-panel" aria-label="Reader appearance">
            <legend>Reader appearance</legend>
            <ReaderControls prefs={prefs} typeset={settings.value.labsTypeset}
              onChange={(p) => { if (currentReaderMenu(openedReaderMenu)) setPrefs(p); }}
              onRewrite={settings.value.labsRewrite && tab && !tab.private ? () => {
                if (!currentReaderMenu(openedReaderMenu)) return;
                setMenu(null);
                openRewrite(openedReaderMenu.tabId, openedReaderMenu.visit.article, false);
              } : undefined}
              onAsk={() => {
                if (!currentReaderMenu(openedReaderMenu)) return;
                setMenu(null);
                const { article } = openedReaderMenu.visit;
                ask(`Summarise "${article.title}"`, article);
              }} />
            <Button onClick={closeReaderSettings}>Done</Button>
          </fieldset>
        </Popup>
      )}
      {pointedOut && <LazyDesignPickDialog />}
      {practised && <LazyPracticeDialog />}
      {answerPanel.value && <LazyPageAnswerDialog />}
      {tablesTab.value && <LazyPageTablesDialog />}
      {dataAsk.value && <LazyDataDialog />}
      {offersTab.value && <LazyPageOffersDialog />}
      {collecting.value && <LazyCollectDialog />}
      {filesTab.value && <LazyPageFilesDialog />}
      {siteSearchPanel.value && <LazySiteSearches />}
      {pieceMoving.value && <LazyPieceDialog key={pieceMoving.value.id} piece={pieceMoving.value} onClose={() => { pieceMoving.value = null; }} />}
      {cardShown.value && <LazySiteCardDialog front={tab?.id} />}
      {menu?.kind === "downloads" && <LazyDownloadsPopover x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </div>
  );

  /** Pick an element on the tab's page and open it in a window of its own. */
  async function popElement(tabId: string) {
    // Live pieces (Labs): the same pick, then the question where the part goes.
    if (piecesLabOn.peek()) {
      const flow = await import("../pieces/pieces").catch(() => null), got = await flow?.takePiece(tabId).catch(() => null);
      if (got?.state === "taken") pieceMoving.value = got.piece;
      else if (got?.state !== "cancelled") (await import("./PieceDialog")).sayNotTaken(got?.state ?? "unavailable");
      return;
    }
    // The picker loads on first use; a load that fails reads like any other page that can't be popped out.
    const outcome = await import("../elementPop").then((m) => m.popOutElement(tabId)).catch((): "unavailable" => "unavailable");
    if (outcome === "unavailable") mini.ui.toastError("This page can't be popped out here.");
  }

  /** Live cards (Labs): make a card for the tab's site, or change the one it has. Loaded on first use, like the picker. */
  async function editCard(tabId: string, want?: string, offer?: SiteCard) {
    cardShown.value = true;
    const flow = await import("../siteCardEdit").catch(() => null);
    if (flow && offer && await flow.openOfferDraft(tabId, offer)) return;
    if (!flow || !(await flow.openCardDraft(tabId, want))) mini.ui.toastError("This page can't have a live card.");
  }

  /** Watch one part of the tab's page: from the one the person right-clicked, or pointed at next. Loaded on first use, like the picker. */
  async function pickWatched(tabId: string, at?: { x: number; y: number }) {
    setPartWatchAsked(true);
    const flow = await import("../watchPart").catch(() => null);
    if (!flow || !(await flow.startWatchPart(tabId, at ? { at } : {}))) { mini.ui.toastError("Mini can’t watch a part of this page."); return; }
    // The arrow keys pick too, so the page has them at once.
    focusSurface(info?.wvId);
  }

  /** Live cards (Labs): start one by picking parts of the page, from the one the person right-clicked when there is one. Loaded on first use, like the picker. */
  async function pickCard(tabId: string, at?: { x: number; y: number }) {
    cardPartsAsked.value = true;
    const flow = await import("../cardParts").catch(() => null);
    if (!flow || !(await flow.startParts(tabId, at ? { at } : {}))) mini.ui.toastError("This page can't have a live card.");
  }

  /** Hide parts of a site (Labs): point at parts of the page to hide them. Loaded on first use, like the picker. */
  async function hideParts(tabId: string) {
    hideAsked.value = true;
    const flow = await import("../hidePartsPick").catch(() => null);
    if (!flow || !(await flow.startHiding(tabId))) mini.ui.toastError("Parts of this page can't be hidden.");
  }

  /** Copy the tab's page to build an action on. Loaded on first use, like the picker below. */
  async function practise(tabId: string) {
    setPractised(true);
    const dialog = await import("./PracticeDialog").catch(() => null);
    const flow = dialog && await import("../practice").catch(() => null);
    if (!dialog || !flow) { mini.ui.toastError("This page can't be copied here."); return; }
    dialog.tellPracticeOutcome(await flow.openPractice(tabId));
  }

  /** Pick a part of the tab's page and start (or add to) a draft about it for the Agent. */
  async function pointOut(tabId: string) {
    // Loaded on first use, like the picker. The dialog stays mounted from then on: it shows itself whenever there is a draft.
    setPointedOut(true);
    const dialog = await import("./DesignPickDialog").catch(() => null);
    const flow = dialog && await import("../designPick").catch(() => null);
    if (!dialog || !flow) { mini.ui.toastError("This page can't be pointed at here."); return; }
    dialog.tellPointOutcome(await flow.pointOutElement(tabId));
  }

  /**
   * Gathered highlights: open a passage kept on another page, in the tab that already shows it or a new one beside this. With
   * no id (where a gathered page came from), the page just opens there, without Reader.
   */
  async function openGathered(url: string, id?: string) {
    if (!isWebUrl(url)) return;
    const from = activeTab.peek();
    const profile = from?.profile ?? null;
    if (id) (await import("../highlights")).requestJump(url, id);
    // The same address in another profile may show a different copy of the page.
    const existing = tabs.peek().tabs.find((x) => !x.private && !x.agent && !x.snoozedUntil &&
      (x.profile ?? null) === profile && sameDoc(x.url, url));
    let tabId: string;
    if (existing) { tabId = existing.id; await activate(existing.id); }
    else tabId = await openTab(url, { after: from?.id, profile });
    if (id) readerJump.value = { tabId, url, started: false, at: Date.now() };
  }

  /** A card of a collection: its page, at the words for a card of selected words. */
  async function openCard(card: CollectionCard, activate: boolean) {
    const id = await openTab(card.url, { after: activeTab.peek()?.id, activate, profile: card.profile ?? null });
    if (activate && card.words) void (await import("../passageOpen")).showPassage(id, card.words);
  }

  async function openInternal(page: "history" | "bookmarks" | "readlater" | "collections" | "answers" | "updates") {
    putDownloadsAway();
    const url = `mini://${page}`;
    // Opening the tool is not a request to bring a snoozed tab back early.
    const existing = tabs.value.tabs.find((t) => t.url === url && !t.private && !t.snoozedUntil);
    if (existing) await activate(existing.id); else await openToolTab(url);
  }
}

/**
 * Gathered highlights: where a tab's page came from, its Kin opener (the tab it was opened from), as `{ from }` for the
 * highlight store; nothing when it is not known, is not a web page, or either tab is private (the same rule as the sidebar's
 * `opened` link). Kept with the page's highlights on this device only.
 */
/** The tab in front as the Highlights rail reads it for Kin's lines (ids and marks only). */
const kinTabOf = (t: Tab | null | undefined): { id: string; private?: boolean; agent?: boolean; url?: string } | undefined =>
  t ? { id: t.id, private: !!t.private, agent: !!t.agent, url: t.url } : undefined;

function openerOf(t: Tab): { from?: { url: string; title: string } } {
  if (t.private || !t.parentId || t.parentId === t.id) return {};
  const o = tabs.value.tabs.find((x) => x.id === t.parentId);
  if (!o || o.private || !isWebUrl(o.url) || sameDoc(o.url, t.url)) return {};
  return { from: { url: o.url, title: o.title } };
}

const sameDoc = (a: string, b: string) => { try { const x = new URL(a), y = new URL(b); return x.origin + x.pathname + x.search === y.origin + y.pathname + y.search; } catch { return a === b; } };

/** `?demo=prompt,auth` in a standalone preview: queue sample page prompts so they can be looked at (there is no desktop to send real ones). */
function demoFromQuery() {
  const want = new URLSearchParams(location.search).get("demo")?.split(",") ?? [];
  if (!want.length) return;
  const wait = setInterval(() => {
    const id = activeTab.value?.id; if (!id) return;
    clearInterval(wait);
    if (want.includes("prompt")) queuePrompt({ kind: "permission", requestId: "demo1", wvId: "demo", tabId: id, origin: "https://maps.example.com", permission: "geolocation", at: Date.now() });
    if (want.includes("auth")) queuePrompt({ kind: "auth", requestId: "demo2", wvId: "demo", tabId: id, host: "intranet.example.com", realm: "Staging", scheme: "basic", isProxy: false, at: Date.now() });
  }, 200);
}

function SitePanel({ tab, x, y, onClose, onEngine }: { tab: { id: string; url: string; title: string; private: boolean; agent: boolean; profile?: string }; x: number; y: number; onClose(): void; onEngine(): void }) {
  const host = hostOf(tab.url);
  const sec = securityOf(tab.url);
  type LoginRead = { host: string } & ({ rows: { id: string; title: string; username?: string }[] } | { problem: string });
  const [loginRead, setLoginRead] = useState<LoginRead>();
  // The Agent storage view replaces this panel while it is open, and closing it comes back here.
  const [storageOpen, setStorageOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [fillingLogin, setFillingLogin] = useState(false);
  const [listingLogins, setListingLogins] = useState(false);
  // Only this tab's view id: other tabs' page events must not re-render the panel.
  const wvId = useComputed(() => pages.value[tab.id]?.wvId).value;
  // X-ray (Labs) compares whole loads of the same page for "What your cut changed" (ui/XrayCutSaved.tsx).
  const loading = useComputed(() => !!pages.value[tab.id]?.loading).value;
  const native = !!wvId;
  const origin = (() => { try { return new URL(tab.url).origin; } catch { return ""; } })();
  const remembered = tab.private || tab.agent ? [] : Object.entries(sitePerms.value[permissionSiteKey(origin, tab.profile)] ?? {});
  const read = loginRead?.host === host ? loginRead : undefined;
  const logins = read && "rows" in read ? read.rows : undefined;
  useEffect(() => {
    if (!native) return;
    let live = true;
    setLoginRead(undefined);
    setListingLogins(false);
    // Vault asks the person before each list and waits up to 120 s (CR SEC2). Its status is never asked: when the vault is empty
    // or locked (which lists as empty), nobody is asked and nothing shows. An older host without status just lists.
    void vaultGlance(mini.vault).then((glance) => {
      if (!live) return;
      if (glance !== "listable") { setLoginRead({ host, rows: [] }); return; }
      setListingLogins(true);
      return mini.vault.list({ site: host }).then((arr) => {
        if (live) setLoginRead({ host, rows: arr.map(i => ({ id: String(i.id), title: String(i.title ?? i.name ?? host), username: i.username ? String(i.username) : undefined })) });
      }).catch((e: MiniApiError) => {
        if (live) setLoginRead({ host, problem: e?.code === "capability_not_granted" ? "Browser can’t access saved logins."
          : vaultRefusal(e, "list") ?? "Couldn’t check saved logins. Reopen Site information to try again." });
      }).finally(() => { if (live) setListingLogins(false); });
    });
    return () => { live = false; };
  }, [host, native]);
  const fill = async (id: string) => {
    const wv = pages.value[tab.id]?.wvId;
    if (!wv) return;
    if (fillingLogin) return;
    // Vault asks the person to approve each fill and waits for the answer: say so while it does.
    setFillingLogin(true); setMsg(null);
    try {
      await mini.vault.fill({ webviewId: wv, itemId: id });
      signedInThrough(tab.id, host);
      mini.ui.toast("Login filled");
      onClose();
    } catch (e) {
      setMsg(vaultRefusal(e, "fill") ?? ((e as Error)?.message || "Couldn’t fill the login."));
      setFillingLogin(false);
    }
  };
  const notOpen = usePageNotOpen(tab.id);
  const opening = usePageOpening(tab.id) && !notOpen, unknown = notOpen || opening;
  const status = notOpen ? `${PAGE_NOT_OPEN}, so there is no connection to check` : opening ? `${PAGE_OPENING}. Its connection can be checked once the site answers` : sec === "secure" ? "Connection is secure" : sec === "insecure" ? "Connection is not secure" : sec === "local" ? "Local address on this device" : "Built-in page";
  const answered = useRef<HTMLDivElement>(null);
  useListMotion(answered, [...remembered.map(([p]) => p), "note"]);
  if (storageOpen) return <AgentStorageView tab={tab} onClose={() => setStorageOpen(false)} />;
  return (
    <Popup label="Site information" x={x} y={y} width={300} onClose={onClose}>
      <div style={{ display: "flex", gap: "var(--sp-25)", alignItems: "center", padding: "var(--sp-2) var(--sp-2) var(--sp-25)" }}>
        <SiteTile url={tab.url} title={tab.title} size={24} />
        <div style={{ minWidth: 0 }}><div class="site-host">{host}</div>
          <div class="site-state" style={{ color: unknown ? "var(--muted)" : sec === "secure" ? "var(--ok-ink)" : sec === "insecure" ? "var(--warn-ink)" : "var(--muted)" }}><Icon name={unknown ? "info" : sec === "secure" ? "lock" : sec === "insecure" ? "warn" : sec === "local" ? "laptop" : "info"} size={12} />{status}</div></div>
      </div>
      <div style={{ borderTop: "1px solid var(--hair)", padding: "var(--sp-25) var(--sp-2)", display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
        <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Cookies from other sites are {settings.value.blockThirdPartyCookies ? "blocked" : "allowed"}. Change this in the Browser's settings.{tab.private ? " This private tab keeps no cookies after it closes." : ""}</div>
      </div>
      {/* Labs, Say no to cookie notices: what Mini did here, and its switch for this site. Never for an Agent tab. */}
      {noticesOn.value && native && !tab.agent && isWebUrl(tab.url) && <LazyNoticeSection tab={tab} onClose={onClose} />}
      {settings.value.labsXray && wvId && <LazyXraySection wvId={wvId} tabId={tab.id} agentTab={tab.agent} address={tab.url} loading={loading} storageTab={tab} />}
      <DarkPageSection tabId={tab.id} />
      {/* Labs, Keep what you type: its switch for this site. */}
      {typedOn.value && native && mayKeepTyped(tab) && <LazyTypedSection tab={tab} />}
      {pageWordsOn.value && mayRead(tab) && <LazyPageWordsSection tab={tab} />}
      {/* Labs, Hide parts of a site: what is hidden here, and the way back. */}
      {hidePartsOn.value && native && mayHideParts(tab as Tab) && <LazyHiddenSection tab={tab} />}
      <AgentStorageSection tab={tab} onOpen={() => setStorageOpen(true)} />
      <TaskPermissions tab={tab} name={permissionName} />
      {/* Labs, Look again: what Mini kept of this page, with Forget this page (browse.html#look-again). */}
      <LookAgainPage tab={tab} onDone={onClose} />
      {remembered.length > 0 && (
        <div ref={answered} style={{ borderTop: "1px solid var(--hair)", padding: "var(--sp-2) var(--sp-2) var(--sp-15)" }}>
          <div class="sec-title" style={{ padding: "0 0 var(--sp-1)" }}>Permissions you answered</div>
          {remembered.map(([p, d]) => (
            <div key={p} data-flip-key={p} class="perm-row">
              <span class="t">{permissionName(p)}<AskedFromNote origin={origin} permission={p} profile={tab.profile} /></span>
              <Pill kind={d === "allow" ? "ok" : "warn"}>{d === "allow" ? "Allowed" : "Blocked"}</Pill>
              <Button size="sm" kind="ghost" label={`Ask again for ${permissionName(p)}`} onClick={() => forgetAnswer(origin, p, tab.profile)}>Ask again</Button>
            </div>
          ))}
          <div class="muted" data-flip-key="note" style={{ fontSize: "var(--fs-meta)", paddingTop: "var(--sp-1)" }}>Mini asks again the next time this site wants it.</div>
          {/* Labs, Ask from where it asked: take back every answer for this site at once (browse.html#ask-where). */}
          {askWhereOn.value && remembered.length > 1 && <Button size="sm" kind="ghost" label={`Forget every answer for ${host}`} onClick={() => forgetSiteAnswers(origin, tab.profile)}>Forget every answer</Button>}
        </div>
      )}
      {!tab.private && !tab.agent && <LoginSaveNeverRow host={host} />}
      {/* PAR10: this site's cookies and site data in this tab's profile and engine, and its permission answers, after a confirm. */}
      <ForgetSite tab={tab} engine={pages.value[tab.id]?.engine} />
      {/* Saved logins show only while Vault waits for the person's approval, when there is one to fill, or a problem to say; an
          empty list adds nothing. */}
      {native && ((listingLogins && !read) || !!logins?.length || (!!read && "problem" in read) || !!msg) && (
        <div style={{ borderTop: "1px solid var(--hair)", padding: "var(--sp-2) 0 var(--sp-15)" }}>
          <div class="sec-title">Saved logins</div>
          {read && "problem" in read && <div role="alert" style={{ padding: "var(--sp-1) var(--sp-2)", fontSize: "var(--fs-sm)", color: "var(--danger-ink)" }}>{read.problem}</div>}
          {logins?.map((l) => <MenuItem key={l.id} icon="key" sub={l.username} disabled={fillingLogin} onClick={() => void fill(l.id)}>{l.title}</MenuItem>)}
          <div role="status" aria-live="polite">{(fillingLogin || (listingLogins && !read)) && <div class="muted" style={{ padding: "var(--sp-1) var(--sp-2)", fontSize: "var(--fs-sm)" }}>{fillingLogin ? VAULT_WAITING : VAULT_LOOKING}</div>}</div>
          {msg && <div role="alert" style={{ padding: "var(--sp-1) var(--sp-2)", fontSize: "var(--fs-sm)", color: "var(--danger-ink)" }}>{msg}</div>}
        </div>
      )}
      {!tab.private && !tab.agent && !!siteOf(tab.url) && engineList.value.filter((e) => e.available).length > 1 && (
        <div style={{ borderTop: "1px solid var(--hair)", padding: "var(--sp-1) 0" }}>
          <MenuItem icon="cpu" onClick={onEngine}>How Mini browses…</MenuItem>
        </div>
      )}
      <div style={{ borderTop: "1px solid var(--hair)", padding: "var(--sp-1) 0 0" }}>
        <MenuItem icon="link" onClick={async () => { onClose(); await copyAndToast(tab.url, "Link copied", "Couldn't copy the link"); }}>Copy link</MenuItem>
        <div class="muted" style={{ padding: "var(--sp-1) var(--sp-2) var(--sp-15)", fontSize: "var(--fs-meta)", wordBreak: "break-all" }} title={tab.url}>{displayUrl(tab.url)}</div>
      </div>
    </Popup>
  );
}
