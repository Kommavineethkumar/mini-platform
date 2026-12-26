// The organization's browser policy (CONTRACT § 4 "Org policy"): the verdict, and the places it is applied, against a fake host.webview.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hush, said, saidText } from "./test-support/said";

const store = new Map<string, unknown>();
const handlers = new Map<string, (i: unknown) => Promise<any>>();
let events: ((e: unknown) => void) | null = null;
let n = 0;
let policyNow: unknown = { org: null, policy: {} };
const wv = {
  create: vi.fn(async (_a: unknown) => { const id = `wv${++n}`; setTimeout(() => events?.({ type: "webview.event", id, event: "loaded" }), 5); return { id }; }),
  navigate: vi.fn(async (id: string) => { setTimeout(() => events?.({ type: "webview.event", id, event: "loaded" }), 5); return {}; }),
  setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})), close: vi.fn(async () => ({})),
  stop: vi.fn(async () => ({})), cancelDownload: vi.fn(async (_id: string, _download: string) => ({})),
  answerDownload: vi.fn(async (_id: string, _download: string, _allow: boolean): Promise<object> => ({})),
  eval: vi.fn(async (_id: string, _s: string): Promise<unknown> => ({})),
  capture: vi.fn(async (_id: string): Promise<unknown> => { throw new Error("unsupported"); }),
  onEvent: vi.fn((fn: any) => { events = fn; return () => {}; }),
};

vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", async () => ({
  standalone: false,
  isVisible: () => true,
  iframeRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }),
  refreshRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }),
  hostRole: async () => null,
  viewId: () => "main",
  viewInstance: () => "i1",
  viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    handle: (a: string, f: any) => handlers.set(a, f),
    on: () => () => {},
    policy: async () => { if (policyNow === "down") throw new Error("offline"); return policyNow; },
    kv: {
      get: async (k: string) => store.get(k),
      set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); },
      delete: async (k: string) => { store.delete(k); },
      list: async () => [],
    },
    ui: { ...(await import("./test-support/said")).sayingUi, openView: vi.fn() },
    cap: vi.fn(async () => ({})),
  },
}));

const O = await import("./orgPolicy");
const P = await import("./pages");
const S = await import("./state");
const A = await import("./agent");
const live = await import("./live");
const { statusLine } = await import("./core/downloads");

const pol = (browser: Record<string, unknown> = {}, agent: Record<string, unknown> = {}) => ({ org: "org_1", policy: { browser, agent } });
const call = (action: string, input: unknown = {}) => handlers.get(action)!(input);
const open = (id: string, url: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url, now: Date.now(), ...extra } as never);
const set = (info: unknown) => { policyNow = info; return O.loadOrgPolicy(); };
const flush = () => new Promise((r) => setTimeout(r, 0));

let stop: (() => void)[] = [];
beforeEach(async () => {
  stop.forEach((s) => s()); stop = [];
  store.clear(); n = 0; events = null;
  Object.values(wv).forEach((f) => (f as any).mockClear?.());
  wv.eval.mockReset().mockResolvedValue({});
  for (const id of Object.keys(P.pages.value)) await P.closePage(id);
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  P.mode.value = "unknown"; P.visible.value = true; P.cover.value = false;
  O.blockedTabs.value = {};
  live.downloads.value = [];
  const el = document.createElement("div");
  (el as any).getBoundingClientRect = () => ({ left: 0, top: 0, width: 900, height: 600, right: 900, bottom: 600 });
  P.setContainer(el);
  stop = [...P.startPageEffects()];
  A.registerAgentActions();
  await set({ org: null, policy: {} });
});

describe("reading the policy", () => {
  it("takes only what the org published, and nothing outside an org", () => {
    expect(O.parsePolicy(null)).toEqual(O.NO_POLICY);
    expect(O.parsePolicy({ org: null, policy: {} })).toEqual(O.NO_POLICY);
    const p = O.parsePolicy(pol({ httpsOnly: true, downloads: "block", blockedDomains: [" Bad.Example ", 3, ""] }, { domains: ["*.Docs.example"] }));
    expect(p).toEqual({ org: "org_1", httpsOnly: true, downloads: "block", blockedDomains: ["bad.example"], agentDomains: ["*.docs.example"] });
    expect(O.parsePolicy(pol({ downloads: "nonsense" })).downloads).toBe("allow");
  });

  it("keeps the last good copy when the host cannot answer", async () => {
    await set(pol({ blockedDomains: ["bad.example"] }));
    policyNow = "down";
    await O.loadOrgPolicy();
    expect(O.orgPolicy.value.blockedDomains).toEqual(["bad.example"]);
  });
});

describe("the verdict", () => {
  const p = O.parsePolicy(pol({ httpsOnly: true, blockedDomains: ["bad.example", "*.worse.example"] }, { domains: ["shop.example", "*.docs.example"] }));

  it("blocks a listed domain and everything below it", () => {
    expect(O.blockFor("https://bad.example/x", {}, p)).toMatchObject({ why: "blocked_domain", host: "bad.example" });
    expect(O.blockFor("https://cdn.bad.example/", {}, p)).toMatchObject({ why: "blocked_domain" });
    expect(O.blockFor("https://worse.example/", {}, p)).toMatchObject({ why: "blocked_domain" });
    expect(O.blockFor("https://notbad.example/", {}, p)).toBeNull();
  });

  it.each(["https://bad.example/", "http://Bad.example/sale?x=1", "bad.example.", "bad.example:443", "*.bad.example.", "https://*.bad.example"])("blocks a site that the list names as %s", (entry) => {
    const q = O.parsePolicy(pol({ blockedDomains: [entry] }));
    for (const url of ["https://bad.example/x", "https://www.bad.example/x", "https://bad.example./x"]) expect(O.blockFor(url, {}, q)?.why, url).toBe("blocked_domain");
    for (const url of ["https://good.example/", "https://notbad.example/"]) expect(O.blockFor(url, {}, q), url).toBeNull();
  });
  it("blocks a site with letters outside English, however the address spells them", () => {
    const q = O.parsePolicy(pol({ blockedDomains: ["münchen.example"] }));
    for (const url of ["https://münchen.example/", "https://xn--mnchen-3ya.example/", "https://www.münchen.example/"]) expect(O.blockFor(url, {}, q)?.why, url).toBe("blocked_domain");
  });
  it("leaves an entry that is no site as it was", () => {
    const odd = ["bad.example:8443", "not a site", "*", "*.", "https://"];
    expect(O.parsePolicy(pol({ blockedDomains: odd })).blockedDomains).toEqual(odd);
  });
  it("reads the agent's list however an entry is written, and never as more than it says", () => {
    const may = (domains: unknown[], url: string) => O.blockFor(url, { agent: true }, O.parsePolicy(pol({}, { domains }))) === null;
    for (const entry of ["https://shop.example/", "shop.example.", "shop.example:443", "HTTPS://Shop.example"]) {
      expect(may([entry], "https://shop.example/cart"), entry).toBe(true);
      for (const url of ["https://www.shop.example/", "https://notshop.example/", "https://shop.example.evil.example/", "https://shop.example@evil.example/"]) expect(may([entry], url), `${entry} ${url}`).toBe(false);
    }
    expect(may(["https://shop.example/"], "http://shop.example/")).toBe(false);
    expect(may(["https://shop.example/"], "https://shop.example:8443/")).toBe(false);
    expect(may(["*.münchen.example"], "https://www.xn--mnchen-3ya.example/")).toBe(true);
  });
  it("says that a site is listed over another scheme, and how many entries it can't read", () => {
    const q = O.parsePolicy(pol({}, { domains: ["https://shop.example/", "docs.example:8443", 3] }));
    expect(q).toMatchObject({ agentDomains: ["https://shop.example"], agentUnread: ["docs.example:8443", "3"] });
    expect(O.blockFor("http://shop.example/", { agent: true }, q)).toMatchObject({ why: "agent_domain", only: "https://shop.example", text: "Your organisation limits the sites an agent may work on, and its list has this one only as https://shop.example. Mini can't read 2 entries on that list, so they allow nothing." });
    expect(O.blockFor("https://docs.example:8443/", { agent: true }, q)).toMatchObject({ unread: ["docs.example:8443", "3"] });
    expect(O.blockFor("https://docs.example:8443/", {}, q)).toBeNull();
  });
  it("lets an agent act nowhere when it can read no entry, and anywhere when there is none", () => {
    expect(O.blockFor("https://shop.example/", { agent: true }, O.parsePolicy(pol({}, { domains: ["not a site"] })))?.why).toBe("agent_domain");
    expect(O.blockFor("https://shop.example/", { agent: true }, O.parsePolicy(pol({}, { domains: ["", " "] })))).toBeNull();
  });
  it("refuses http except on this computer, and offers the https address", () => {
    expect(O.blockFor("http://plain.example/a?b=1", {}, p)).toMatchObject({ why: "https_only", upgrade: "https://plain.example/a?b=1" });
    expect(O.blockFor("http://localhost:3000/", {}, p)).toBeNull();
    expect(O.blockFor("http://192.168.1.4/", {}, p)).toBeNull();
    expect(O.blockFor("https://plain.example/", {}, p)).toBeNull();
    expect(O.blockFor("http://plain.example/", {}, { ...p, httpsOnly: false })).toBeNull();
  });

  it("holds only agent tabs to agent.domains", () => {
    expect(O.blockFor("https://elsewhere.example/", { agent: true }, p)).toMatchObject({ why: "agent_domain" });
    expect(O.blockFor("https://elsewhere.example/", { agent: false }, p)).toBeNull();
    expect(O.blockFor("https://shop.example/cart", { agent: true }, p)).toBeNull();
    expect(O.blockFor("https://a.docs.example/", { agent: true }, p)).toBeNull();
    expect(O.blockFor("https://www.shop.example/", { agent: true }, p)).toMatchObject({ why: "agent_domain" });
  });

  it("does nothing without a policy and ignores addresses that are not web pages", () => {
    expect(O.blockFor("http://anything.example/", { agent: true }, O.NO_POLICY)).toBeNull();
    expect(O.blockFor("mini://newtab", {}, p)).toBeNull();
    expect(O.blockFor("not a url", {}, p)).toBeNull();
  });
});

describe("a person's tabs", () => {
  it("a blocked address opens no page and shows the reason; an allowed one still does", async () => {
    await set(pol({ blockedDomains: ["bad.example"] }));
    await open("a", "https://bad.example/");
    await flush(); await flush();
    expect(wv.create).not.toHaveBeenCalled();
    expect(O.blockedTabs.value["a"]).toMatchObject({ why: "blocked_domain", title: "bad.example is blocked" });
    await open("b", "https://good.example/");
    await vi.waitFor(() => expect(wv.create).toHaveBeenCalledWith(expect.objectContaining({ url: "https://good.example/" })));
    expect(O.blockedTabs.value["b"]).toBeUndefined();
  });

  it("typing a blocked address into an open tab closes its page; typing an allowed one brings a page back", async () => {
    await set(pol({ blockedDomains: ["bad.example"] }));
    await open("a", "https://good.example/");
    await vi.waitFor(() => expect(P.pages.value["a"]?.wvId).toBe("wv1"));
    await P.navigate("a", "https://bad.example/x");
    expect(wv.close).toHaveBeenCalledWith("wv1");
    expect(wv.navigate).not.toHaveBeenCalled();
    expect(O.blockedTabs.value["a"]?.host).toBe("bad.example");
    await P.navigate("a", "https://good.example/y");
    expect(O.blockedTabs.value["a"]).toBeUndefined();
    await vi.waitFor(() => expect(wv.create).toHaveBeenCalledTimes(2));
  });

  it("a redirect or a followed link into a blocked site closes the page", async () => {
    await set(pol({ blockedDomains: ["bad.example"] }));
    await open("a", "https://good.example/");
    await vi.waitFor(() => expect(P.pages.value["a"]?.wvId).toBe("wv1"));
    events!({ type: "webview.event", id: "wv1", event: "navigated", url: "https://login.bad.example/r" });
    await vi.waitFor(() => expect(wv.close).toHaveBeenCalledWith("wv1"));
    expect(O.blockedTabs.value["a"]).toMatchObject({ why: "blocked_domain", host: "login.bad.example" });
    expect(S.history.value.some((h) => h.url.includes("bad.example"))).toBe(false);
  });

  it("a pop-up to a blocked site becomes a tab with the reason, not a page", async () => {
    await set(pol({ blockedDomains: ["bad.example"] }));
    await open("a", "https://good.example/");
    await vi.waitFor(() => expect(P.pages.value["a"]?.wvId).toBe("wv1"));
    events!({ type: "webview.event", id: "wv1", event: "newWindow", url: "https://bad.example/ad" });
    await vi.waitFor(() => expect(S.tabs.value.tabs.length).toBe(2));
    const pop = S.tabs.value.tabs.find((t) => t.id !== "a")!;
    await P.ensurePage(pop);
    expect(O.blockedTabs.value[pop.id]).toBeDefined();
    expect(wv.create).toHaveBeenCalledTimes(1);
  });

  it("a changed policy closes pages that are now blocked and reopens tabs that no longer are", async () => {
    await open("a", "https://bad.example/");
    await vi.waitFor(() => expect(P.pages.value["a"]?.wvId).toBe("wv1"));
    await set(pol({ blockedDomains: ["bad.example"] }));
    await vi.waitFor(() => expect(wv.close).toHaveBeenCalledWith("wv1"));
    expect(O.blockedTabs.value["a"]).toBeDefined();
    await set({ org: null, policy: {} });
    await vi.waitFor(() => expect(wv.create).toHaveBeenCalledTimes(2));
    expect(O.blockedTabs.value["a"]).toBeUndefined();
  });

  it("private tabs follow the same rules", async () => {
    await set(pol({ httpsOnly: true }));
    await open("p", "http://plain.example/", { private: true });
    await flush(); await flush();
    expect(wv.create).not.toHaveBeenCalled();
    expect(O.blockedTabs.value["p"]?.why).toBe("https_only");
  });
});

describe("an agent's tabs", () => {
  it("browser.navigate.v1 to a blocked site is refused before any tab is opened, and says what to do", async () => {
    await set(pol({ blockedDomains: ["bad.example"] }));
    await expect(call("browser.navigate.v1", { url: "https://bad.example/" })).rejects.toMatchObject({ code: "denied_by_rule", detail: { policy: "browser.blockedDomains", host: "bad.example" } });
    expect(S.tabs.value.tabs).toHaveLength(0);
    expect(wv.create).not.toHaveBeenCalled();
    await set(pol({ httpsOnly: true }));
    await expect(call("browser.navigate.v1", { url: "http://plain.example/" })).rejects.toMatchObject({ code: "denied_by_rule", message: expect.stringContaining("https://plain.example/") });
  });

  it("agent.domains limits agent tabs only", async () => {
    await set(pol({}, { domains: ["shop.example"] }));
    await expect(call("browser.navigate.v1", { url: "https://elsewhere.example/" })).rejects.toMatchObject({ code: "denied_by_rule", detail: { policy: "agent.domains" } });
    await expect(call("browser.navigate.v1", { url: "https://shop.example/cart" })).resolves.toMatchObject({ ok: true });
    await open("me", "https://elsewhere.example/", { activate: false });
    await P.ensurePage(S.tabs.value.tabs.find((t) => t.id === "me")!);
    expect(O.blockedTabs.value["me"]).toBeUndefined();
  });

  it("a link the agent followed into a blocked site stops its next action with the reason, and navigating away works", async () => {
    await set(pol({ blockedDomains: ["bad.example"] }));
    const r = await call("browser.navigate.v1", { url: "https://good.example/" });
    events!({ type: "webview.event", id: "wv1", event: "navigated", url: "https://bad.example/" });
    await vi.waitFor(() => expect(O.blockedTabs.value[r.tabId]).toBeDefined());
    await expect(call("browser.read.v1", { tabId: r.tabId })).rejects.toMatchObject({ code: "denied_by_rule" });
    await expect(call("browser.navigate.v1", { url: "https://good.example/again", tabId: r.tabId })).resolves.toMatchObject({ ok: true });
    expect(O.blockedTabs.value[r.tabId]).toBeUndefined();
  });
});

describe("downloads", () => {
  const dl = (state: string) => events!({ type: "webview.event", id: "wv1", event: "download", state, url: "https://files.example/f.zip", filename: "f.zip", path: "/dl/f.zip" });

  it("block: the page is stopped, the row says so, and the person is told the file may need deleting", async () => {
    await set(pol({ downloads: "block" }));
    await open("a", "https://files.example/");
    await vi.waitFor(() => expect(P.pages.value["a"]?.wvId).toBe("wv1"));
    dl("started");
    expect(wv.stop).toHaveBeenCalledWith("wv1");
    expect(live.downloads.value[0]).toMatchObject({ name: "f.zip", blocked: true });
    expect(statusLine(live.downloads.value[0]!, Date.now())).toBe("Blocked by your organisation");
    dl("completed");
    expect(statusLine(live.downloads.value[0]!, Date.now())).toContain("Delete the file");
    expect(said(live).some((t) => t.text.includes("was blocked"))).toBe(true);
  });

  it("allow and ask do not stop anything; ask names the site", async () => {
    await open("a", "https://files.example/");
    await vi.waitFor(() => expect(P.pages.value["a"]?.wvId).toBe("wv1"));
    dl("started");
    expect(wv.stop).not.toHaveBeenCalled();
    expect(live.downloads.value[0]?.blocked).toBeUndefined();
    await set(pol({ downloads: "ask" }));
    hush(live);
    dl("started");
    expect(wv.stop).not.toHaveBeenCalled();
    expect(saidText(live).join(" ")).toContain("files.example sent you a file");
  });
});

describe("downloads the engine holds for an answer (CONTRACT § 3.1.1, CR F3-4)", () => {
  const send = (e: Record<string, unknown>) => { if (!events) throw new Error("no event listener"); events(e); };
  const first = () => { const d = live.downloads.value[0]; if (!d) throw new Error("no download row"); return d; };
  const held = (downloadId: string, extra: Record<string, unknown> = {}) =>
    send({ type: "webview.event", id: "wv1", event: "download", state: "started", downloadId, url: "https://files.example/f.zip", suggestedFilename: "f.zip", held: false, awaitsAnswer: true, ...extra });
  const end = (downloadId: string, state: string, extra: Record<string, unknown> = {}) =>
    send({ type: "webview.event", id: "wv1", event: "download", state, downloadId, url: "https://files.example/f.zip", ...extra });
  const page = async () => { await open("a", "https://files.example/"); await vi.waitFor(() => expect(P.pages.value.a?.wvId).toBe("wv1")); };

  it("block: answers no, never stops the page, and does not ask the person to delete a file", async () => {
    await set(pol({ downloads: "block" }));
    await page();
    held("g1");
    await flush();
    expect(wv.answerDownload).toHaveBeenCalledWith("wv1", "g1", false);
    expect(wv.stop).not.toHaveBeenCalled();
    expect(wv.cancelDownload).not.toHaveBeenCalled();
    expect(live.downloads.value[0]).toMatchObject({ name: "f.zip", blocked: true, state: "failed" });
    const words = saidText(live).join(" ");
    expect(words).toContain("f.zip was blocked");
    expect(words).not.toContain("delete it");
    // The engine's own end of the denied download changes nothing and stops nothing.
    hush(live);
    end("g1", "failed", { denied: true });
    await flush();
    expect(wv.stop).not.toHaveBeenCalled();
    expect(wv.cancelDownload).not.toHaveBeenCalled();
    expect(said(live)).toHaveLength(0);
    expect(statusLine(first(), Date.now())).toBe("Blocked by your organisation");
  });

  it("allow and ask: answers yes and the download goes on as before", async () => {
    await page();
    held("g2");
    await flush();
    expect(wv.answerDownload).toHaveBeenLastCalledWith("wv1", "g2", true);
    end("g2", "completed", { path: "/dl/f.zip" });
    expect(live.downloads.value[0]).toMatchObject({ state: "completed" });
    expect(live.downloads.value[0]?.blocked).toBeUndefined();
    await set(pol({ downloads: "ask" }));
    hush(live);
    held("g3");
    await flush();
    expect(wv.answerDownload).toHaveBeenLastCalledWith("wv1", "g3", true);
    expect(saidText(live).join(" ")).toContain("files.example sent you a file");
    expect(wv.stop).not.toHaveBeenCalled();
  });

  it("an engine that turns the answer down gets the old stop under block, and nothing under allow", async () => {
    await set(pol({ downloads: "block" }));
    await page();
    wv.answerDownload.mockRejectedValueOnce(Object.assign(new Error("unsupported"), { code: "unsupported_role" }));
    held("g4");
    await vi.waitFor(() => expect(wv.cancelDownload).toHaveBeenCalledWith("wv1", "g4"));
    await set(pol({}));
    wv.cancelDownload.mockClear();
    wv.answerDownload.mockRejectedValueOnce(new Error("gone"));
    held("g5");
    await flush();
    expect(wv.cancelDownload).not.toHaveBeenCalled();
    expect(wv.stop).not.toHaveBeenCalled();
  });

  it("an engine that does not hold keeps today's stop", async () => {
    await set(pol({ downloads: "block" }));
    await page();
    send({ type: "webview.event", id: "wv1", event: "download", state: "started", downloadId: "g6", url: "https://files.example/f.zip" });
    await flush();
    expect(wv.answerDownload).not.toHaveBeenCalled();
    expect(wv.cancelDownload).toHaveBeenCalledWith("wv1", "g6");
  });
});


describe("browser.open.v1 caller safeguards", () => {
  const agent = { actor: { kind: "agent" }, context: { workspace: "local" }, policy: {} } as import("@mini/sdk").UiHandlerCtx;
  const task = { ...agent, actor: { kind: "app", appId: "caller" }, task: "run" } as import("@mini/sdk").UiHandlerCtx;
  it.each([agent, task])("honors Stop for an agentic context %j", async (ctx) => {
    store.set("browser.agentStop", Date.now());
    await expect(A.openAction({ url: "https://allowed.example/" }, ctx)).rejects.toMatchObject({ code: "request_denied" });
    expect(wv.create).not.toHaveBeenCalled(); expect(S.tabs.value.tabs).toHaveLength(0);
  });
  it.each([agent, task])("checks agent.domains before opening %j", async (ctx) => {
    await set(pol({}, { domains: ["allowed.example"] }));
    await expect(A.openAction({ url: "https://outside.example/" }, ctx)).rejects.toMatchObject({ code: "denied_by_rule" });
    expect(wv.create).not.toHaveBeenCalled(); expect(S.tabs.value.tabs).toHaveLength(0);
  });
  it("uses isolated agent stores for both actor and task calls, and personal stores for humans", async () => {
    await set(pol({}, { domains: ["allowed.example"] }));
    for (const ctx of [agent, task]) {
      const result = await A.openAction({ url: "https://allowed.example/" }, ctx);
      expect(S.tabs.value.tabs.find((t) => t.id === result.tabId)).toMatchObject({ agent: true });
      expect(wv.create).toHaveBeenLastCalledWith(expect.objectContaining({ agent: true }));
    }
    const result = await A.openAction({ url: "https://outside.example/" });
    const personal = S.tabs.value.tabs.find((t) => t.id === result.tabId)!;
    await P.ensurePage(personal);
    expect(personal.agent).toBe(false);
    expect(wv.create).toHaveBeenLastCalledWith(expect.objectContaining({ agent: false }));
  });
});

it("cancels policy-blocked Chromium downloads by id, falling back to stop on old hosts", async () => {
  await set(pol({ downloads: "block" }));
  await open("download", "https://files.example/");
  await P.ensurePage(S.tabs.value.tabs.find((t) => t.id === "download")!);
  const id = P.pages.value.download.wvId;
  events!({ id, event: "download", downloadId: "d1", state: "started", suggestedFilename: "report.pdf" });
  await flush();
  expect(wv.cancelDownload).toHaveBeenCalledWith(id, "d1");
  wv.cancelDownload.mockRejectedValueOnce(new Error("unsupported"));
  events!({ id, event: "download", downloadId: "d2", state: "started" });
  await flush(); expect(wv.stop).toHaveBeenCalledWith(id);
});

describe("warming up a connection", () => {
  it("is left out for a site the organisation blocks", async () => {
    const { mini } = await import("./mini");
    const cap = mini.cap as unknown as ReturnType<typeof vi.fn>;
    await set(pol({ blockedDomains: ["bad.example"] }));
    cap.mockClear();
    P.preconnectUrl("https://www.bad.example/x");
    P.preconnectUrl("https://warm.example/x");
    expect(cap.mock.calls.filter((c) => c[1] === "preconnect")).toEqual([["host.webview", "preconnect", { url: "https://warm.example" }]]);
  });
});
