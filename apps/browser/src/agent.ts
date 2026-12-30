// UI-handled agent actions: the names are registered here at boot and the code (agentActions.ts, automation.ts, agentPrompts.ts)
// loads on the first agent call. The worker handles the data-only actions. The rules every action starts with (which tab,
// take over, Stop) are in agentGuard.ts. Pause / Take over / Hand back / Stop stay here so the control bar never loads it.
import { isWebUrl } from "./core/url";
import { KV } from "./core/types";
import { openTab } from "./tabActions";
import { MiniApiError, type UiHandlerCtx } from "@mini/sdk";
import { mini } from "./mini";
import { webviewIdOf } from "./pages";
import { dispatch, tabs } from "./state";
import { revokeAccess } from "./access";
import { clearPermits } from "./live";
import { clearAgentStep } from "./live";
import { setFrame } from "./overlay";
import { assertAllowed } from "./orgPolicy";
import { withFoundBy } from "./core/kinFound";
import { stopJobOfRun } from "./jobs";
import type { AgentStop } from "./agentStop";

/** The run an agent call belongs to, for History (`runId`, and `runName` when the Agent sends the task's name). */
export function runOf(input: { runId?: string; runName?: string } | undefined): { id: string; name?: string } | undefined {
  const id = typeof input?.runId === "string" ? input.runId.trim().slice(0, 80) : "";
  if (!id) return undefined;
  const name = typeof input?.runName === "string" ? input.runName.trim().slice(0, 120) : "";
  return name ? { id, name } : { id };
}

/** Shared public open action: agent callers always use the guarded, isolated agent path. */
export async function openAction(input: { url?: unknown }, ctx?: UiHandlerCtx) {
  if (typeof input?.url !== "string" || !isWebUrl(input.url)) throw new MiniApiError("invalid_input", "A valid http or https URL is required.");
  if (ctx?.actor?.kind === "agent" || ctx?.task) {
    const { navigateAction } = await loadAgentActions();
    const result = await navigateAction({ url: input.url, newTab: true });
    return { opened: true, tabId: result.tabId };
  }
  await assertAllowed(input.url, { agent: false });
  return { opened: true, tabId: await openTab(input.url) };
}

/** Every UI-handled agent action, registered at boot before its code loads. A test checks this against `WRAPPED` and the manifest. */
export const AGENT_ACTION_NAMES = [
  "browser.navigate.v1",
  "browser.read.v1",
  "browser.page.transcript.v1",
  "browser.search.v1",
  "browser.page.compare.v1",
  "browser.click.v1",
  "browser.type.v1",
  "browser.screenshot.v1",
  "browser.check_url.v1",
  "browser.snapshot.v1",
  "browser.fill.v1",
  "browser.fill_form.v1",
  "browser.press.v1",
  "browser.select.v1",
  "browser.hover.v1",
  "browser.scroll.v1",
  "browser.wait_for.v1",
  "browser.console.v1",
  "browser.network.v1",
  "browser.siteapi.learn.v1",
  "browser.prompt.answer.v1",
  "browser.prompt.dismiss.v1",
  "browser.agent_storage.get.v1",
  "browser.agent_storage.set.v1",
  "browser.agent_storage.remove.v1",
  "browser.agent_storage.list.v1",
  "browser.tabs.close.v1",
  "browser.card.suggest.v1",
] as const;

let actions: Promise<typeof import("./agentActions")> | undefined;
/** The agent action code, loaded once and shared by every caller; a failed load is reported to the callers waiting on it and tried again next time. */
export function loadAgentActions() {
  actions ??= import("./agentActions").catch((e: unknown) => {
    actions = undefined;
    throw e;
  });
  return actions;
}

/** Main view: answers the actions itself. Each call waits for the action code, then runs the action and returns its own result or error. */
export function registerAgentActions() {
  for (const name of AGENT_ACTION_NAMES) {
    mini.handle(name, async (input: unknown, ctx?: UiHandlerCtx) => {
      const fn = (await loadAgentActions()).WRAPPED[name];
      if (!fn) throw new MiniApiError("internal", `${name} has no implementation.`);
      // Kin: a navigate's `kinFrom` counts only from an Agent run, as the host stamped the caller (core/kinFound.ts).
      return fn(name === "browser.navigate.v1" || name === "browser.search.v1" ? withFoundBy(input, ctx?.actor) : input);
    });
  }
}

/** Person pressed Pause / Take over / Hand back / Stop on an agent tab (the control bar, the sidebar menu). */
const frameFor = (id: string, frame: "agent" | "person" | null) => setFrame(webviewIdOf(id), frame).catch(() => {});
/** Pause: the agent waits where it is and the page stays as it is until the person hands it back. */
export const pauseAgent = async (id: string) => { await dispatch({ type: "control", id, control: "person", paused: true }); void frameFor(id, "person"); };
export const takeOver = async (id: string) => { await dispatch({ type: "control", id, control: "person" }); void frameFor(id, "person"); };
export const resume = async (id: string) => { await mini.kv.delete(KV.agentStop).catch(() => {}); await dispatch({ type: "control", id, control: "agent" }); void frameFor(id, "agent"); };
/** Stop: the tab becomes the person's, the agent is told to wind down, and the yes to using personal tabs is taken back. */
export async function stopAgent(id: string) {
  const run = tabs.peek().tabs.find((t) => t.id === id)?.run?.id;
  await mini.kv.set(KV.agentStop, { at: Date.now(), ...(run ? { run } : {}) } satisfies AgentStop).catch(() => {});
  revokeAccess();
  clearPermits();
  clearAgentStep(id);
  // A job from the address field is stopped as a whole: its run ends, not only this tab.
  stopJobOfRun(run);
  const wvId = webviewIdOf(id);
  await dispatch({ type: "release", id });
  await setFrame(wvId, null).catch(() => {});
}

