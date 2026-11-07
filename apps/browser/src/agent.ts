// UI-handled agent actions (browser.navigate/read/click/type/screenshot). The worker handles the data-only actions.
import { clickScript, readScript, typeScript } from "./core/scripts";
import { normalizeWebUrl } from "./core/url";
import type { Tab } from "./core/types";
import { HostError, mini } from "./host";
import { evalIn, mode, navigate, waitLoaded, webviewIdOf } from "./pages";
import { activeTab, dispatch, tabs, uid } from "./state";

/** Tabs the agent is allowed to drive: agent tabs only, never personal or private ones. */
const agentTabs = () => tabs.value.tabs.filter((t) => t.agent && !t.private);

function pick(tabId?: string): Tab {
  if (tabId) {
    const t = tabs.value.tabs.find((x) => x.id === tabId);
    if (!t) throw new HostError("not_found", `There is no tab ${tabId}.`);
    if (!t.agent || t.private) throw new HostError("forbidden", "The agent can only use tabs it opened itself. Personal and private tabs are off limits.");
    return t;
  }
  const list = agentTabs();
  const t = [...list].sort((a, b) => b.lastActive - a.lastActive)[0];
  if (!t) throw new HostError("not_found", "No agent tab is open yet. Call browser.navigate.v1 first.");
  return t;
}

function mustBeDriving(t: Tab) {
  if (t.control === "person") throw new HostError("conflict", "The person took over this tab, so agent actions are paused here. Ask them to resume the agent, or open a new agent tab with browser.navigate.v1 and newTab: true.");
}

async function navigateAction(input: { url?: string; newTab?: boolean; tabId?: string }) {
  const url = typeof input?.url === "string" ? normalizeWebUrl(input.url) : null;
  if (!url) throw new HostError("invalid_input", "url must be a web address such as https://example.com.");
  let tab: Tab | undefined;
  if (!input.newTab) {
    try { tab = pick(input.tabId); } catch (e) { if (input.tabId) throw e; }
    if (tab) mustBeDriving(tab);
  }
  if (!tab) {
    const id = uid("t");
    const act = activeTab.value;
    // Show the new agent tab unless the person is in a private tab.
    await dispatch({ type: "open", id, url, agent: true, activate: !act?.private, now: Date.now() });
    tab = tabs.value.tabs.find((t) => t.id === id)!;
    await waitLoaded(id, 20000);
  } else {
    await dispatch({ type: "touch", id: tab.id, now: Date.now() });
    const done = waitLoaded(tab.id, 20000);
    await navigate(tab.id, url);
    await done;
  }
  const t = tabs.value.tabs.find((x) => x.id === tab!.id)!;
  return { ok: true, tabId: t.id, url: t.url, title: t.title };
}

async function readAction(input: { tabId?: string }) {
  const t = pick(input?.tabId);
  mustBeDriving(t);
  const r = await evalIn<{ url: string; title: string; text: string; links: { text: string; href: string }[] }>(t.id, readScript());
  return { url: r.url, title: r.title, text: r.text, links: (r.links ?? []).slice(0, 100) };
}

function pageResult(r: { ok: boolean; reason?: string; detail?: string } & Record<string, unknown>, what: string) {
  if (r?.ok) return r;
  switch (r?.reason) {
    case "not_found": throw new HostError("not_found", `${what}: nothing on the page matches.`);
    case "guard": throw new HostError("denied_by_rule", `Guard is on: the agent doesn't touch ${r.detail ?? "password or payment fields"}. The person can fill it in, or use a saved login through the vault.`);
    case "not_editable": throw new HostError("invalid_input", `${what}: that element is not a text field.`);
    default: throw new HostError("internal", `${what} failed.`);
  }
}

async function clickAction(input: { selector?: string; text?: string; tabId?: string }) {
  if (!input?.selector && !input?.text) throw new HostError("invalid_input", "Give a selector or the text of the thing to click.");
  const t = pick(input.tabId);
  mustBeDriving(t);
  const done = waitLoaded(t.id, 1500);
  const r = await evalIn<any>(t.id, clickScript({ selector: input.selector, text: input.text }));
  pageResult(r, "Click");
  await done; // a click that navigates settles quickly; otherwise this just times out
  return { ok: true, clicked: { tag: r.tag, text: r.text } };
}

async function typeAction(input: { selector?: string; text?: string; submit?: boolean; tabId?: string }) {
  if (!input?.selector || typeof input.text !== "string") throw new HostError("invalid_input", "selector and text are required.");
  const t = pick(input.tabId);
  mustBeDriving(t);
  const r = await evalIn<any>(t.id, typeScript({ selector: input.selector, text: input.text, submit: !!input.submit }));
  pageResult(r, "Type");
  if (input.submit) await waitLoaded(t.id, 3000);
  return { ok: true, submitted: !!r.submitted };
}

async function screenshotAction(input: { tabId?: string }) {
  const t = pick(input?.tabId);
  const wv = webviewIdOf(t.id);
  if (mode.value === "native" && wv) {
    try {
      const r = await mini.webview.capture(wv);
      const png = r.png ?? r.dataUrl?.replace(/^data:image\/png;base64,/, "");
      if (png) return { ok: true, mime: "image/png", data: png };
    } catch { /* falls through to unsupported */ }
  }
  throw new HostError("unsupported_role", "Screenshots aren't available yet: the desktop app doesn't expose page capture. Use browser.read.v1 to get the page text.");
}

export function registerAgentActions() {
  mini.handle("browser.navigate.v1", navigateAction);
  mini.handle("browser.read.v1", readAction);
  mini.handle("browser.click.v1", clickAction);
  mini.handle("browser.type.v1", typeAction);
  mini.handle("browser.screenshot.v1", screenshotAction);
}

/** Person pressed Take over / Resume / Stop on an agent tab. */
export const takeOver = (id: string) => dispatch({ type: "control", id, control: "person" });
export const resume = (id: string) => dispatch({ type: "control", id, control: "agent" });
