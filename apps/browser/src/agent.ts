// UI-handled agent actions (browser.navigate/read/click/type/screenshot). The worker handles the data-only actions.
import { clickScript, readScript, typeScript } from "./core/scripts";
import { hostOf, normalizeWebUrl } from "./core/url";
import { KV, type Tab } from "./core/types";
import { MiniApiError } from "@mini/sdk";
import { mini } from "./mini";
import { wv } from "./webview";
import { ensurePage, evalIn, mode, navigate, pages, settled, waitLoaded, webviewIdOf } from "./pages";
import { activeTab, dispatch, tabs, uid } from "./state";

/** Tabs the agent is allowed to drive: agent tabs only, never personal or private ones. */
const agentTabs = () => tabs.value.tabs.filter((t) => t.agent && !t.private);

function pick(tabId?: string): Tab {
  if (tabId) {
    const t = tabs.value.tabs.find((x) => x.id === tabId);
    if (!t) throw new MiniApiError("not_found", `There is no tab ${tabId}.`);
    if (!t.agent || t.private) throw new MiniApiError("forbidden", "The agent can only use tabs it opened itself. Personal and private tabs are off limits.");
    return t;
  }
  const list = agentTabs();
  const t = [...list].sort((a, b) => b.lastActive - a.lastActive)[0];
  if (!t) throw new MiniApiError("not_found", "No agent tab is open yet. Call browser.navigate.v1 first.");
  return t;
}

const STOP_WINDOW_MS = 60_000;
/** After the person presses Stop, agent actions are refused for a minute so a still-running task winds down. */
async function assertNotStopped() {
  const at = await mini.kv.get<number>(KV.agentStop).catch(() => undefined);
  if (at && Date.now() - at < STOP_WINDOW_MS) throw new MiniApiError("request_denied", "The person pressed Stop on the agent's tab. End the task now and tell them what you did so far.");
}

function mustBeDriving(t: Tab) {
  if (t.control === "person") throw new MiniApiError("conflict", "The person took over this tab, so agent actions are paused here. Ask them to resume the agent, or open a new agent tab with browser.navigate.v1 and newTab: true.");
}

async function navigateAction(input: { url?: string; newTab?: boolean; tabId?: string }) {
  await assertNotStopped();
  const url = typeof input?.url === "string" ? normalizeWebUrl(input.url) : null;
  if (!url) throw new MiniApiError("invalid_input", "url must be a web address such as https://example.com.");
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
    void mini.cap("notify", "toast", { text: `The agent opened ${hostOf(url)} in its own tab` }).catch(() => {});
    tab = tabs.value.tabs.find((t) => t.id === id)!;
    // A tab that isn't on screen has no page yet: create it (hidden) and wait for it.
    await ensurePage(tab);
    await waitLoaded(id, 20000);
  } else {
    await dispatch({ type: "touch", id: tab.id, now: Date.now() });
    await navigate(tab.id, url);
    await waitLoaded(tab.id, 20000);
  }
  const t = tabs.value.tabs.find((x) => x.id === tab!.id)!;
  return { ok: true, tabId: t.id, url: t.url, title: t.title };
}

/** Make sure the agent tab has a live page (a hidden view starts with none), and wait for it to load. */
async function ensureLive(t: Tab) {
  if (t.sleeping) await dispatch({ type: "wake", id: t.id });
  const fresh = tabs.value.tabs.find((x) => x.id === t.id)!;
  await ensurePage(fresh);
  await waitLoaded(t.id, 20000);
}

async function readAction(input: { tabId?: string }) {
  await assertNotStopped();
  const t = pick(input?.tabId);
  mustBeDriving(t);
  await ensureLive(t);
  const r = await evalIn<{ url: string; title: string; text: string; links: { text: string; href: string }[] }>(t.id, readScript());
  return { url: r.url, title: r.title, text: r.text, links: (r.links ?? []).slice(0, 100) };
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

async function clickAction(input: { selector?: string; text?: string; tabId?: string }) {
  await assertNotStopped();
  if (!input?.selector && !input?.text) throw new MiniApiError("invalid_input", "Give a selector or the text of the thing to click.");
  const t = pick(input.tabId);
  mustBeDriving(t);
  await ensureLive(t);
  const r = await evalIn<any>(t.id, clickScript({ selector: input.selector, text: input.text }));
  pageResult(r, "Click");
  await settled(t.id); // a click that navigates is waited for; one that doesn't returns right away
  return { ok: true, clicked: { tag: r.tag, text: r.text } };
}

async function typeAction(input: { selector?: string; text?: string; submit?: boolean; tabId?: string }) {
  await assertNotStopped();
  if (!input?.selector || typeof input.text !== "string") throw new MiniApiError("invalid_input", "selector and text are required.");
  const t = pick(input.tabId);
  mustBeDriving(t);
  await ensureLive(t);
  const r = await evalIn<any>(t.id, typeScript({ selector: input.selector, text: input.text, submit: !!input.submit }));
  pageResult(r, "Type");
  if (input.submit) await settled(t.id);
  return { ok: true, submitted: !!r.submitted };
}

async function screenshotAction(input: { tabId?: string }) {
  const t = pick(input?.tabId);
  const wvId = webviewIdOf(t.id);
  if (mode.value === "native" && wvId) {
    try {
      const r = await wv.capture(wvId);
      const png = r.png ?? r.dataUrl?.replace(/^data:image\/png;base64,/, "");
      if (png) return { ok: true, mime: "image/png", data: png };
    } catch { /* falls through to unsupported */ }
  }
  throw new MiniApiError("unsupported_role", "Screenshots aren't available yet: the desktop app doesn't expose page capture. Use browser.read.v1 to get the page text.");
}

const ACTIONS: Record<string, (input: any) => Promise<unknown>> = {
  "browser.navigate.v1": navigateAction,
  "browser.read.v1": readAction,
  "browser.click.v1": clickAction,
  "browser.type.v1": typeAction,
  "browser.screenshot.v1": screenshotAction,
};

/** Main view: answers the actions itself. */
export function registerAgentActions() {
  for (const [name, fn] of Object.entries(ACTIONS)) mini.handle(name, fn);
}

// ---------------------------------------------------------------- sidebar -> main forwarding
// The shell asks "an open frame of the app" to run a UI action; if that is the sidebar frame, it hands the call to the
// main view through a kv mailbox (one request at a time) and returns the main view's answer.

interface Rpc { id: string; action: string; input: unknown; at: number }
interface RpcResult { id: string; output?: unknown; error?: { code: string; message: string; detail?: unknown } }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const mainAlive = async () => { const f = await mini.kv.get<{ at: number }>(KV.focus).catch(() => undefined); return !!f && Date.now() - f.at < 6000; };

let rpcBusy: Promise<unknown> = Promise.resolve();
async function forward(action: string, input: unknown): Promise<unknown> {
  const run = async () => {
    if (!(await mainAlive())) {
      mini.ui.openView({ view: "main", slot: "pane" });
      for (let i = 0; i < 40 && !(await mainAlive()); i++) await sleep(250);
      if (!(await mainAlive())) throw new MiniApiError("timeout", "The Browser view did not open in time.");
    }
    const id = uid("rpc");
    await mini.kv.set(KV.rpc, { id, action, input, at: Date.now() } satisfies Rpc);
    const deadline = Date.now() + 55_000;
    while (Date.now() < deadline) {
      await sleep(150);
      const res = await mini.kv.get<RpcResult>(KV.rpcResult);
      if (res?.id === id) {
        await mini.kv.delete(KV.rpcResult).catch(() => {});
        if (res.error) throw new MiniApiError(res.error.code as any, res.error.message, 0, res.error.detail);
        return res.output;
      }
    }
    throw new MiniApiError("timeout", "The Browser did not answer in time.");
  };
  const p = rpcBusy.then(run, run);
  rpcBusy = p.catch(() => {});
  return p;
}

/** Sidebar view: forward every UI action to the main view. */
export function registerForwarders() {
  for (const name of Object.keys(ACTIONS)) mini.handle(name, (input) => forward(name, input));
}

/** Main view: serve forwarded requests. Returns a stop function. */
export function startRpcServer(isFocused: () => boolean) {
  let last = "";
  const t = setInterval(async () => {
    try {
      const req = await mini.kv.get<Rpc>(KV.rpc);
      if (!req || req.id === last || Date.now() - req.at > 60_000) return;
      if (!isFocused()) return; // another main pane is the focused one and answers
      last = req.id;
      await mini.kv.delete(KV.rpc).catch(() => {});
      const fn = ACTIONS[req.action];
      let res: RpcResult;
      try {
        if (!fn) throw new MiniApiError("not_found", `Unknown action ${req.action}.`);
        res = { id: req.id, output: await fn(req.input) };
      } catch (e) {
        const er = e as Partial<MiniApiError>;
        res = { id: req.id, error: { code: er.code ?? "internal", message: er.message ?? String(e), detail: er.detail } };
      }
      await mini.kv.set(KV.rpcResult, res);
    } catch { /* host busy: next tick */ }
  }, 400);
  return () => clearInterval(t);
}

/** Person pressed Take over / Resume / Stop on an agent tab. */
export const takeOver = (id: string) => dispatch({ type: "control", id, control: "person" });
export const resume = async (id: string) => { await mini.kv.delete(KV.agentStop).catch(() => {}); await dispatch({ type: "control", id, control: "agent" }); };
/** Stop: the tab becomes the person's, and the agent is told to wind down. */
export async function stopAgent(id: string) {
  await mini.kv.set(KV.agentStop, Date.now()).catch(() => {});
  await dispatch({ type: "release", id });
}
