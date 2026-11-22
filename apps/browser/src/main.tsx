import { loadProfiles } from "./profiles";
import { render } from "preact";
import "@mini/kit";
import "./ui/styles.css";
import { registerAgentActions } from "./agent";
import { MiniApiError } from "@mini/sdk";
import { mini, onViewParams, ready, viewInstance } from "./mini";
import { handleViewParams } from "./viewHandoff";
import { quietToast } from "./live";
import { boot } from "./state";
import { ErrorNote } from "@mini/kit";
import { Main, mainMounted } from "./ui/Main";
import { loadEngines, loadRules } from "./engines/registry";
import { KV } from "./core/types";
import { loadOrgPolicy, startOrgPolicy } from "./orgPolicy";
import { setRuntimeSource, startSiteLayout } from "./siteLayoutLive";
// The layout editor's page script (sdk/js, built into its dist by the SDK's build), injected into a website while it is edited.
import layoutEditRuntime from "@mini/sdk/layout-edit.iife?raw";

setRuntimeSource(async () => layoutEditRuntime);

async function start() {
  const root = document.getElementById("app")!;
  // The init params (handed over once the handshake is done) and every later hand-off. Subscribed before the handshake,
  // so its hello tells the shell this app completes hand-offs: returning the promise is what says one is applied, and a
  // pop-out gives a hand-off a document did not finish to its next document. They apply once the UI is up; a failure
  // is shown and reported.
  onViewParams(async (params, h) => {
    await mainMounted;
    return handleViewParams(params, { resume: h.resume, id: h.id, redelivered: h.redelivered }).catch((e) => { quietToast((e as Error).message); throw e; });
  });
  try {
    await ready();
    await boot({ wipePrivate: !(await hasOtherMain()) });
    await loadProfiles();
    // Which engine new pages open in decides how the first page is made, so ask before any exists (but do not wait long).
    await Promise.race([Promise.all([loadEngines(), loadRules(), loadOrgPolicy()]), new Promise((r) => setTimeout(r, 2000))]).catch(() => {});
    registerAgentActions();
    render(<Main />, root);
    startOrgPolicy();
    startSiteLayout();
  } catch (e) {
    render(<div style={{ padding: 16 }}><ErrorNote error={e instanceof MiniApiError ? e : { message: (e as Error).message }} /></div>, root);
  }
}

/** A private-tab wipe only happens for the first main view of a session; a second pane must not delete the first one's tabs. */
async function hasOtherMain() {
  const f = await mini.kv.get<{ instance: string; at: number }>(KV.focus);
  return !!f && Date.now() - f.at < 6000 && f.instance !== viewInstance();
}

void start();
