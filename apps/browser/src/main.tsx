import { render } from "preact";
import "@mini/kit";
import "@mini/kit/src/parts/homeApp.css";
import "./ui/styles.css";
import "./ui/touch.css";
import { registerAgentActions } from "./agent";
import { MiniApiError } from "@mini/sdk";
import { mini, onViewParams, ready, viewInstance, viewSlot } from "./mini";
import { handleViewParams } from "./viewHandoff";
import { incomingPacketRevision, packetRevisionLink } from "./packetRevisionLink";
import { quietToast } from "./live";
import { applySettings, boot, refreshTabs, settings, tabs } from "./state";
import { anchorIn, evalIn, owners, pages } from "./pages";
import { ownerOf } from "./core/ownership";
import { otherViewHoldsPage } from "./otherView";
import { Button, ErrorNote, watchMakeApp, watchProjectHere } from "@mini/kit";
import { Main, mainMounted } from "./ui/Main";
import { laterPageOf } from "./readLater";
import { loadAlways, loadEngines, loadRules } from "./engines/registry";
import { KV } from "./core/types";
import { loadOrgPolicy, startOrgPolicy } from "./orgPolicy";
import { setRuntimeSource, startSiteLayout } from "./siteLayoutLive";
import { loadProfiles } from "./profiles";
import { placeSeams, seamTabNote, watchSeams } from "./seams";
import { goToPassage, passageParams, seamPassages } from "./seamPassage";
import { watchReaderSelection } from "./readerSelection";
import { watchPointParts } from "./pointParts";
import { startXrayHold } from "./xrayHold";
import { startXrayCuts } from "./xrayCuts";
import { startXrayKeep } from "./xrayKeep";
import { startAskArm } from "./askArm";
import { startAskEarly } from "./askEarly";
import { startAskAuth } from "./askAuth";
import { startAskDialog } from "./askDialog";
import { startHighlightsLive } from "./highlightsLive";
import { startDuplicate } from "./duplicate";
import { startWindowMemory } from "./windowMemory";
import { frontBefore, startPaneFront } from "./paneFront";
import { startRefreshOnSave } from "./refreshOnSave";
import { startPdfLinks } from "./pdfLinks";
import { startOpenPdf } from "./openPdf";
import { startTellingRecipes } from "./tellRecipes";
import { startLoginOffer } from "./loginOffer";
import { startLoginSave } from "./loginSave";
import { startArticles } from "./articles";
import { startPageDates } from "./pageDates";
import { startPageLinks } from "./pageLinks";
import { watchPremended } from "./premended";
import { watchClosedTabs } from "./closedTabsLab";
import { watchSiteCards } from "./siteCards";
import { watchOpenLinks } from "./groupBack";
import { watchPieces } from "./pieces/piecesLab";
import { gravityOn, watchGravity } from "./gravity";
import { watchPlaceMarks } from "./placeMarks";
import { watchProjectTabs } from "./projectTabs";
import { watchWorkspaceNames } from "./historyWhere";
import { postShell } from "./shell";
import { watchPagePlaceUndo } from "./pagePlaceRun";
import { watchSitesWait } from "./sitesWait";
import { createLinkNotice } from "./linkNotice";
import { watchKinPage } from "./kinPage";
import { registerPageChecks } from "./pagecheck/actions";
import { startSites } from "./sites/link";
import { startLooks } from "./sites/looksLink";
import { watchNotices } from "./noticesLab";

// The shell says whether Pre-mended is on (premended.ts) right after the handshake, before the view loads: listen first.
watchPremended(mini);
// The same for Closed tabs in the sidebar (closedTabsLab.ts): until the shell says it is on, no closed tab is published.
watchClosedTabs(mini);
// And for Live cards for websites (siteCards.ts): until the shell says it is on, no page is read for a card.
watchSiteCards(mini);
// Open links together (groupBack.ts): until the shell says it is on, a group offers no way back.
watchOpenLinks(mini);
// And for Live pieces (pieces/pieces.ts): until the shell says it is on, no piece is offered or opened.
watchPieces(mini);
// Sites that wait while you focus (sitesWait.ts): the switch, and the word that Focus's block changed.
watchSitesWait();
// Gravity (gravity.ts): whether the page menu offers Pin this place, and the Undo on its toast (pagePlaceRun.ts).
watchGravity(mini);
// Pins as places (placeMarks.ts): with Gravity on, tell the shell roughly how far down its page each kept spot is, for Places.
watchPlaceMarks({ tabs: () => tabs.value.tabs, on: () => gravityOn.value, post: postShell });
watchPagePlaceUndo(mini);
// A link from outside Mini that cannot be followed is answered on the shell's toast, with its one next step (linkNotice.ts).
const linkNotice = createLinkNotice({ toast: (text, action) => mini.ui.toast(text, action), on: (fn) => mini.on("command", fn) });
// Kin (kinPage.ts): which Agent chat found the page in front and which note cites it, for the Highlights rail; in memory only.
watchKinPage(mini);
// Projects (@mini/kit projectHere.ts): the project the person is in, for its pages on the new tab page and in the Browser's lists.
watchProjectHere(mini);
// Make an app from this (Labs, @mini/kit makeApp.ts): whether the page menus offer it.
watchMakeApp(mini);
// And which tabs are in any project, so what is kept of one that closes outlasts recently closed tabs (projectTabs.ts).
watchProjectTabs(mini);
// History by workspace (historyWhere.ts): what the person's other workspaces are called, for the rows of History.
watchWorkspaceNames(mini);

// The layout editor's page script is loaded lazily only when site layout editing starts (~40 KB off boot chunk).
setRuntimeSource(() => import("@mini/sdk/layout-edit.iife?raw").then((m) => m.default));

async function start() {
  const root = document.getElementById("app")!;
  // The init params (handed over once the handshake is done) and every later hand-off. Subscribed before the handshake,
  // so its hello tells the shell this app completes hand-offs: returning the promise is what says one is applied, and a
  // pop-out gives a hand-off a document did not finish to its next document. They apply once the UI is up; a failure
  // is shown and reported.
  onViewParams(async (params, h) => {
    if (mini.view?.id === "pieces") return; // Given its piece once, at the start.
    if (mini.view?.id === "packet-send-checks") return; // This view never opens pages or applies a packet handoff.
    await mainMounted;
    if (params && typeof params === "object" && "revisePacket" in params) {
      const revision = packetRevisionLink(params.revisePacket);
      if (!revision || revision.account !== mini.context?.account) {
        const error = new Error("Open the pack from Portal in its original account.");
        quietToast(error.message);
        throw error;
      }
      incomingPacketRevision.value = revision;
      return;
    }
    // Living seams (labs): "Go to where it came from" hands back `{ tabId, seam: true }`; a tab closed since, or
    // shown in another pane now, is said rather than skipped or pulled over.
    if (params && typeof params === "object" && (params as { seam?: unknown }).seam === true && !h.resume) {
      await refreshTabs();
      const me = viewInstance();
      const note = seamTabNote(params, tabs.value.tabs, (id) => { const o = ownerOf(owners.value, id, Date.now()); return !!o && o !== me && !pages.value[id]?.wvId; });
      if (note) { quietToast(note); return; }
    }
    const shown = handleViewParams(params, { resume: h.resume, id: h.id, redelivered: h.redelivered, say: linkNotice.say, sameTab: settings.peek().labsSameTab }).catch((e) => { quietToast((e as Error).message); throw e; });
    // Living seams: once the tab is shown, a hand-back that names a passage (seamPassage.ts) finds it in the page. Not waited
    // on, so the hand-off is answered as soon as the tab is up; not again for a hand-off a pop-out passes on.
    if (passageParams(params) && !h.redelivered && !h.resume) {
      void shown.then(() => goToPassage(params, {
        passages: seamPassages,
        tab: (id) => tabs.peek().tabs.find((t) => t.id === id),
        run: (tabId, script) => evalIn(tabId, script),
        toast: quietToast,
        wait: (ms) => new Promise((r) => setTimeout(r, ms)),
      }), () => {});
    }
    return shown;
  });
  const startup = new AbortController();
  try {
    const init = await ready();
    if (init.view?.id === "packet-send-checks") {
      const { PacketSendChecks } = await import("./ui/PacketSendChecks");
      render(<PacketSendChecks />, root);
      return;
    }
    if (init.view?.id === "pieces") {
      const { PiecesView } = await import("./ui/PiecesView");
      applySettings(init.settings);
      mini.on("settings", (s: Record<string, unknown>) => { applySettings(s); });
      render(<PiecesView params={init.view.params} />, root);
      return;
    }
    await Promise.all([
      // Private tabs last as long as any Browser view does: a hidden one still has its pages.
      hasOtherMain(root, startup.signal).then(async (other) => {
        const wipePrivate = !(other || await otherViewHoldsPage()), front = init.view.resume && viewSlot() !== "window" ? await frontBefore() : null;
        await boot({ wipePrivate, ...(front ? { front } : {}) });
      }),
      loadProfiles(),
      // Which engine new pages open in decides how the first page is made, so ask before any exists (but do not wait long).
      Promise.race([Promise.all([loadEngines(), loadRules(), loadAlways(), loadOrgPolicy()]), new Promise((r) => setTimeout(r, 2000))]).catch(() => {}),
    ]);
    registerAgentActions();
    registerPageChecks();
    startSites();
    startLooks();
    render(<Main say={linkNotice.say} />, root);
    watchSeams();
    placeSeams();
    watchReaderSelection(mini, laterPageOf);
    watchPointParts();
    startOrgPolicy();
    startSiteLayout();
    startXrayHold();
    startXrayCuts();
    startXrayKeep();
    startAskArm();
    startAskEarly({ run: (tabId, script) => evalIn(tabId, script), engine: (tabId, a) => anchorIn(tabId, a), urlOf: (tabId) => tabs.peek().tabs.find((t) => t.id === tabId)?.url });
    startAskDialog((tabId) => tabs.peek().tabs.find((t) => t.id === tabId)?.private === true);
    // Labs, Ask from where it asked: a site's sign-in says which control led to it and which site asks (askAuth.ts). Shown only.
    startAskAuth({ run: (tabId, script) => evalIn(tabId, script), engine: (tabId, a) => anchorIn(tabId, a), tabOf: (tabId) => tabs.peek().tabs.find((t) => t.id === tabId) });
    startHighlightsLive();
    startDuplicate();
    startWindowMemory();
    startPaneFront();
    startRefreshOnSave();
    startPdfLinks();
    startOpenPdf();
    startTellingRecipes();
    startLoginOffer();
    startLoginSave();
    startArticles();
    startPageDates();
    // Labs, Say no to cookie notices: loads and watches the page in front only while its switch is on.
    watchNotices();
    startPageLinks();
    // An offer to watch the page in front (watchOffer.ts): it looks at nothing until somebody has settled on a page.
    void import("./watchOfferLink").then((m) => m.startWatchOffers()).catch(() => { /* no offers this time */ });
  } catch (e) {
    startup.abort();
    render(<div style={{ padding: "var(--sp-4)" }}><ErrorNote error={e instanceof MiniApiError ? e : { message: (e as Error).message }} /></div>, root);
  }
}

function isBrowserFocusHint(value: unknown): value is { instance: string; at: number } {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    "instance" in value && typeof value.instance === "string" && !!value.instance.trim() &&
    "at" in value && typeof value.at === "number" && Number.isFinite(value.at);
}

/** Retry only the read that decides whether this is the first Browser pane. Never run boot after an unconfirmed check. */
function hasOtherMain(root: HTMLElement, signal: AbortSignal): Promise<boolean> {
  const { account, workspace, project } = mini.context;
  const instance = viewInstance();
  const current = () => root.isConnected && viewInstance() === instance && mini.context.account === account
    && mini.context.workspace === workspace && mini.context.project === project;
  return new Promise((resolve, reject) => {
    let reading = false, retired = false, retryOffered = false, malformedHint = false;
    const finish = (done: () => void) => {
      if (retired) return;
      retired = true;
      offContext();
      signal.removeEventListener("abort", cancel);
      done();
    };
    const cancel = () => finish(() => reject(new Error("Reopen Browser to check the active session again.")));
    const offContext = mini.on("context", () => { if (!current()) cancel(); });
    signal.addEventListener("abort", cancel, { once: true });
    const showRetry = (busy: boolean) => render(<div style={{ padding: "var(--sp-4)" }}>
      {busy ? <p role="status">Checking for another open Browser pane…</p>
        : <ErrorNote error="Browser couldn’t check whether another pane is open." />}
      <Button aria-disabled={busy} onClick={() => void check()}>Try again</Button>
    </div>, root);
    async function check() {
      if (retired || reading) return;
      if (signal.aborted || !current()) { cancel(); return; }
      reading = true;
      if (retryOffered) showRetry(true);
      try {
        // The SDK doesn't cache rejected reads, but an incomplete fulfilled reply can have been cached.
        if (malformedHint) mini.kv.invalidate?.(KV.focus);
        const f = await mini.kv.get<unknown>(KV.focus);
        if (!current()) { cancel(); return; }
        if (f !== undefined && !isBrowserFocusHint(f)) {
          malformedHint = true;
          retryOffered = true;
          showRetry(false);
          return;
        }
        finish(() => resolve(!!f && Date.now() - f.at < 15_000 && f.instance !== instance));
      } catch (e) {
        if (retired) return;
        if (!current()) { cancel(); return; }
        if (!(e instanceof MiniApiError) || (e.code !== "network_error" && e.code !== "timeout")) {
          finish(() => reject(e));
          return;
        }
        retryOffered = true;
        showRetry(false);
      } finally { reading = false; }
    }
    void check();
  });
}

void start();
