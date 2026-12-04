// UI-handled agent actions: browser.navigate / read / click / type / screenshot here, the ref-based ones in automation.ts. The worker
// handles the data-only actions. The rules every action starts with (which tab, take over, Stop) are in agentGuard.ts.
import { clickScript, readScript, typeScript } from "./core/scripts";
import { scanAll, untrustedEnvelope } from "./core/injection";
import { hostOf, isWebUrl, normalizeWebUrl } from "./core/url";
import { KV, type Tab } from "./core/types";
import { openTab } from "./tabActions";
import { MiniApiError, type UiHandlerCtx } from "@mini/sdk";
import { mini } from "./mini";
import { surfaceOf } from "./engines/offscreen";
import { wv } from "./webview";
import { evalIn, navigate, settled, webviewIdOf, ensurePage, waitLoaded } from "./pages";
import { activeTab, dispatch, tabs, uid } from "./state";
import { revokeAccess } from "./access";
import { AUTOMATION_ACTIONS, clickByRef } from "./automation";
import { agentTabs, assertNotBlocked, assertNotStopped, ensureLive, mustBeDriving, noteTab, pickTab } from "./agentGuard";
import { PROMPT_ACTIONS, withPrompts } from "./agentPrompts";
import { clearPermits } from "./live";
import { clearAgentStep } from "./live";
import { setFrame } from "./overlay";
import { takeNotes } from "./agentNotes";
import { assertAllowed } from "./orgPolicy";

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
  if (ctx?.actor?.kind === "agent" || Boolean(ctx?.task)) {
    const result = await navigateAction({ url: input.url, newTab: true });
    return { opened: true, tabId: result.tabId };
  }
  await assertAllowed(input.url, { agent: false });
  return { opened: true, tabId: await openTab(input.url) };
}

async function navigateAction(input: { url?: string; newTab?: boolean; tabId?: string; runId?: string; runName?: string; incognito?: boolean }) {
  await assertNotStopped();
  const url = typeof input?.url === "string" ? normalizeWebUrl(input.url) : null;
  if (!url) throw new MiniApiError("invalid_input", "url must be a web address such as https://example.com.");
  await assertAllowed(url, { agent: true });
  let tab: Tab | undefined;
  if (!input.newTab) {
    try { tab = await pickTab(input); } catch (e) { if (input.tabId) throw e; }
    if (tab) { mustBeDriving(tab, { navigating: true }); assertNotBlocked(tab); }
    // A per-task Incognito run needs a private agent tab: a normal one is left alone and a new private one is opened.
    if (tab && input.incognito === true && !tab.private) tab = undefined;
  }
  if (!tab) {
    const id = uid("t");
    const act = activeTab.value;
    // Show the new agent tab unless the person is in a private tab.
    // A follow-up agent tab nests under the agent tab it grew from.
    const parent = [...agentTabs()].sort((a, b) => b.lastActive - a.lastActive)[0]?.id;
    const incognito = input.incognito === true;
    await dispatch({ type: "open", id, url, agent: true, private: incognito, activate: !act?.private, now: Date.now(), parentId: parent ?? null, ...(runOf(input) ? { run: runOf(input) } : {}) });
    void mini.cap("notify", "toast", { text: `The agent opened ${hostOf(url)} in its own ${incognito ? "private " : ""}tab` }).catch(() => {});
    tab = tabs.value.tabs.find((t) => t.id === id)!;
    // A tab that isn't on screen has no page yet: create it (hidden) and wait for it.
    noteTab(input, id);
    await ensurePage(tab);
    await waitLoaded(id, 20000);
  } else {
    noteTab(input, tab.id);
    // The visits that follow belong to this run (a tab can be reused by a later run).
    if (tab.agent && runOf(input) && (tab.run?.id !== input.runId || tab.run?.name !== input.runName)) await dispatch({ type: "update", id: tab.id, patch: { run: runOf(input) } });
    await dispatch({ type: "touch", id: tab.id, now: Date.now() }, { type: "unsnooze", id: tab.id, now: Date.now() });
    await navigate(tab.id, url);
    await waitLoaded(tab.id, 20000);
  }
  const t = tabs.value.tabs.find((x) => x.id === tab!.id)!;
  return { ok: true, tabId: t.id, url: t.url, title: t.title };
}

async function readAction(input: { tabId?: string; runId?: string }) {
  await assertNotStopped();
  const t = await pickTab(input);
  mustBeDriving(t);
  assertNotBlocked(t);
  await ensureLive(t);
  const r = await evalIn<{ url: string; title: string; text: string; links: { text: string; href: string }[] }>(t.id, readScript());
  const links = (r.links ?? []).slice(0, 100);
  // The page's words reach the Agent as data: scanned for text aimed at an AI, and marked untrusted (core/injection.ts).
  const injection = scanAll([r.title, r.text, ...links.map((l) => l.text)]);
  const source = hostOf(r.url) || hostOf(t.url) || "the page";
  const notes = takeNotes(t.id);
  return { tabId: t.id, url: r.url, title: r.title, text: r.text, links, injection, untrusted: untrustedEnvelope(source, ["title", "text", "links"], injection), ...(notes.length ? { notes } : {}) };
}

async function comparePageAction(input: { watchId?: string; tabId?: string; runId?: string; reset?: boolean }) {
  const watchId = typeof input?.watchId === "string" ? input.watchId : "";
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(watchId)) throw new MiniApiError("invalid_input", "watchId must be 1 to 80 letters, digits, underscores or hyphens.");
  const tab = await pickTab(input);
  if (tab.private) throw new MiniApiError("forbidden", "Private tabs cannot be saved for page comparisons.");
  const key = `page-watch:${watchId}`;
  const previous = await mini.kv.get<{ url: string; title: string; text: string; revision?: string }>(key);
  const page = await readAction({ ...input, tabId: tab.id });
  const current = tabs.value.tabs.find((t) => t.id === tab.id);
  if (!current || current.private) throw new MiniApiError("forbidden", "The tab is no longer available for page comparisons.");
  if (previous && previous.url !== page.url && !input.reset) throw new MiniApiError("conflict", "This watch belongs to a different page. Reset it explicitly to compare this page.");
  const baseline = !previous || input.reset === true;
  const changed = !baseline && (previous.title !== page.title || previous.text !== page.text);
  const result = await mini.cap<{ swapped: boolean }>("storage.kv", "compareExchange", {
    key,
    expected: previous == null ? { present: false } : { present: true, value: previous },
    replacement: { present: true, value: { url: page.url, title: page.title, text: page.text, revision: uid("watch") } },
  });
  if (!result.swapped) throw new MiniApiError("conflict", "Another check updated this watch; try again.");
  return { ...page, baseline, changed };
}

function pageResult(r: { ok: boolean; reason?: string; detail?: string } & Record<string, unknown>, what: string) {
  if (r?.ok) return r;
  switch (r?.reason) {
    case "not_found": throw new MiniApiError("not_found", `${what}: nothing on the page matches.`);
    case "guard": throw new MiniApiError("denied_by_rule", `Guard is on: the agent doesn't touch ${r.detail ?? "password or payment fields"}. The person can fill it in, or use a saved login through the vault.`);
    case "not_editable": throw new MiniApiError("invalid_input", `${what}: that element is not a text field.`);
    default: throw new MiniApiError("internal", `${what} failed.`);
  }
}

async function clickAction(input: { selector?: string; text?: string; tabId?: string; runId?: string; ref?: string; doubleClick?: boolean; button?: string; modifiers?: string[] }) {
  // A ref from browser.snapshot.v1 is the precise way: trusted input where the engine has it.
  if (input?.ref) return clickByRef(input);
  await assertNotStopped();
  if (!input?.selector && !input?.text) throw new MiniApiError("invalid_input", "Give a ref from browser.snapshot.v1, a selector, or the text of the thing to click.");
  const t = await pickTab(input);
  mustBeDriving(t);
  assertNotBlocked(t);
  await ensureLive(t);
  const r = await evalIn<any>(t.id, clickScript({ selector: input.selector, text: input.text }));
  pageResult(r, "Click");
  await settled(t.id); // a click that navigates is waited for; one that doesn't returns right away
  return { ok: true, tabId: t.id, clicked: { tag: r.tag, text: r.text } };
}

async function typeAction(input: { selector?: string; text?: string; submit?: boolean; tabId?: string; runId?: string }) {
  await assertNotStopped();
  if (!input?.selector || typeof input.text !== "string") throw new MiniApiError("invalid_input", "selector and text are required.");
  const t = await pickTab(input);
  mustBeDriving(t);
  assertNotBlocked(t);
  await ensureLive(t);
  const r = await evalIn<any>(t.id, typeScript({ selector: input.selector, text: input.text, submit: !!input.submit }));
  pageResult(r, "Type");
  if (input.submit) await settled(t.id);
  return { ok: true, tabId: t.id, submitted: !!r.submitted };
}

async function screenshotAction(input: { tabId?: string; runId?: string }) {
  await assertNotStopped();
  const t = await pickTab(input);
  mustBeDriving(t);
  assertNotBlocked(t);
  await ensureLive(t);
  const wvId = webviewIdOf(t.id);
  if (wvId) {
    try {
      const r = await wv.capture(wvId);
      const png = r.png ?? r.dataUrl?.replace(/^data:image\/png;base64,/, "");
      if (png) return { ok: true, mime: "image/png", data: png };
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code !== "unsupported" && code !== "unsupported_role" && code !== "not_found") throw e;
      const dataUrl = surfaceOf(wvId)?.canvas?.toDataURL("image/png");
      if (dataUrl?.startsWith("data:image/png;base64,")) return { ok: true, mime: "image/png", data: dataUrl.slice("data:image/png;base64,".length) };
    }
  }
  throw new MiniApiError("unsupported_role", "Screenshots aren't available yet: the desktop app doesn't expose page capture. Use browser.read.v1 to get the page text.");
}

const ACTIONS: Record<string, (input: any) => Promise<unknown>> = {
  "browser.navigate.v1": navigateAction,
  "browser.read.v1": readAction,
  "browser.page.compare.v1": comparePageAction,
  "browser.click.v1": clickAction,
  "browser.type.v1": typeAction,
  "browser.screenshot.v1": screenshotAction,
  ...AUTOMATION_ACTIONS,
};

/** Every agent action runs inside `withPrompts`: it answers `blocked_by_dialog` at once, returns `dialogOpened` when the action opened a dialog, and lists the tab's pending prompts. */
const WRAPPED: Record<string, (input: any) => Promise<unknown>> = {
  ...Object.fromEntries(Object.entries(ACTIONS).map(([name, fn]) => [name, withPrompts(name, fn)])),
  ...PROMPT_ACTIONS,
};

/** Main view: answers the actions itself. */
export function registerAgentActions() {
  for (const [name, fn] of Object.entries(WRAPPED)) mini.handle(name, fn);
}

/** Person pressed Pause / Take over / Hand back / Stop on an agent tab (the control bar, the sidebar menu). */
const frameFor = (id: string, frame: "agent" | "person" | null) => setFrame(webviewIdOf(id), frame).catch(() => {});
/** Pause: the agent waits where it is and the page stays as it is until the person hands it back. */
export const pauseAgent = async (id: string) => { await dispatch({ type: "control", id, control: "person", paused: true }); void frameFor(id, "person"); };
export const takeOver = async (id: string) => { await dispatch({ type: "control", id, control: "person" }); void frameFor(id, "person"); };
export const resume = async (id: string) => { await mini.kv.delete(KV.agentStop).catch(() => {}); await dispatch({ type: "control", id, control: "agent" }); void frameFor(id, "agent"); };
/** Stop: the tab becomes the person's, the agent is told to wind down, and the yes to using personal tabs is taken back. */
export async function stopAgent(id: string) {
  await mini.kv.set(KV.agentStop, Date.now()).catch(() => {});
  revokeAccess();
  clearPermits();
  clearAgentStep(id);
  const wvId = webviewIdOf(id);
  await dispatch({ type: "release", id });
  await setFrame(wvId, null).catch(() => {});
}

