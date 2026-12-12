import { render } from "preact";
import "@mini/kit";
import "./ui/styles.css";
import { registerAgentActions } from "./agent";
import { MiniApiError } from "@mini/sdk";
import { mini, onViewParams, ready, viewInstance } from "./mini";
import { handleViewParams } from "./viewHandoff";
import { incomingPacketRevision, packetRevisionLink } from "./packetRevisionLink";
import { quietToast } from "./live";
import { boot, refreshTabs, tabs } from "./state";
import { anchorIn, evalIn, owners, pages } from "./pages";
import { ownerOf } from "./core/ownership";
import { ErrorNote } from "@mini/kit";
import { Main, mainMounted } from "./ui/Main";
import { loadAlways, loadEngines, loadRules } from "./engines/registry";
import { KV } from "./core/types";
import { loadOrgPolicy, startOrgPolicy } from "./orgPolicy";
import { setRuntimeSource, startSiteLayout } from "./siteLayoutLive";
import { loadProfiles } from "./profiles";
import { placeSeams, seamTabNote, watchSeams } from "./seams";
import { goToPassage, passageParams, seamPassages } from "./seamPassage";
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
import { startPdfLinks } from "./pdfLinks";
import { startLoginOffer } from "./loginOffer";
import { watchPremended } from "./premended";
import { watchClosedTabs } from "./closedTabsLab";
import { gravityOn, watchGravity } from "./gravity";
import { watchPlaceMarks } from "./placeMarks";
import { postShell } from "./shell";
import { watchPagePlaceUndo } from "./pagePlaceRun";
import { watchKinPage } from "./kinPage";

// The shell says whether Pre-mended is on (premended.ts) right after the handshake, before the view loads: listen first.
watchPremended(mini);
// The same for Closed tabs in the sidebar (closedTabsLab.ts): until the shell says it is on, no closed tab is published.
watchClosedTabs(mini);
// Gravity (gravity.ts): whether the page menu offers Pin this place, and the Undo on its toast (pagePlaceRun.ts).
watchGravity(mini);
// Pins as places (placeMarks.ts): with Gravity on, tell the shell roughly how far down its page each kept spot is, for Places.
watchPlaceMarks({ tabs: () => tabs.value.tabs, on: () => gravityOn.value, post: postShell });
watchPagePlaceUndo(mini);
// Kin (kinPage.ts): which Agent chat found the page in front and which note cites it, for the Highlights rail; in memory only.
watchKinPage(mini);

// The layout editor's page script is loaded lazily only when site layout editing starts (~40 KB off boot chunk).
setRuntimeSource(() => import("@mini/sdk/layout-edit.iife?raw").then((m) => m.default));

async function start() {
  const root = document.getElementById("app")!;
  // The init params (handed over once the handshake is done) and every later hand-off. Subscribed before the handshake,
  // so its hello tells the shell this app completes hand-offs: returning the promise is what says one is applied, and a
  // pop-out gives a hand-off a document did not finish to its next document. They apply once the UI is up; a failure
  // is shown and reported.
  onViewParams(async (params, h) => {
    if (mini.view?.id === "packet-send-checks") return; // This view never opens pages or applies a packet handoff.
    await mainMounted;
    if (params && typeof params === "object" && "revisePacket" in params) {
      const revision = packetRevisionLink(params.revisePacket);
      if (!revision || revision.account !== mini.context?.account) {
        const error = new Error("Open the packet from Portal in its original account.");
        quietToast(error.message);
        throw error;
      }
      incomingPacketRevision.value = revision;
      return;
    }
    // Living seams (labs): "Go to where it came from" hands back `{ tabId, seam: true }`; a tab closed since, or
    // shown in another pane now, is said rather than skipped or pulled over.
    if (params && typeof params === "object" && (params as { seam?: unknown }).seam === true) {
      await refreshTabs();
      const me = viewInstance();
      const note = seamTabNote(params, tabs.value.tabs, (id) => { const o = ownerOf(owners.value, id, Date.now()); return !!o && o !== me && !pages.value[id]?.wvId; });
      if (note) { quietToast(note); return; }
    }
    const shown = handleViewParams(params, { resume: h.resume, id: h.id, redelivered: h.redelivered }).catch((e) => { quietToast((e as Error).message); throw e; });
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
  try {
    const init = await ready();
    if (init.view?.id === "packet-send-checks") {
      const { PacketSendChecks } = await import("./ui/PacketSendChecks");
      render(<PacketSendChecks />, root);
      return;
    }
    await Promise.all([
      hasOtherMain().then((other) => boot({ wipePrivate: !other })),
      loadProfiles(),
      // Which engine new pages open in decides how the first page is made, so ask before any exists (but do not wait long).
      Promise.race([Promise.all([loadEngines(), loadRules(), loadAlways(), loadOrgPolicy()]), new Promise((r) => setTimeout(r, 2000))]).catch(() => {}),
    ]);
    registerAgentActions();
    render(<Main />, root);
    watchSeams();
    placeSeams();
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
    startPdfLinks();
    startLoginOffer();
  } catch (e) {
    render(<div style={{ padding: "var(--sp-4)" }}><ErrorNote error={e instanceof MiniApiError ? e : { message: (e as Error).message }} /></div>, root);
  }
}

/** A private-tab wipe only happens for the first main view of a session; a second pane must not delete the first one's tabs. */
async function hasOtherMain() {
  const f = await mini.kv.get<{ instance: string; at: number }>(KV.focus);
  return !!f && Date.now() - f.at < 15_000 && f.instance !== viewInstance();
}

void start();
