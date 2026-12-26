// "Turn this page into an API…" (ApiPanel.tsx) and the page of what is saved (WebsiteApis.tsx): what is kept of what was heard, what a
// press sends, and what the person reads before and after a call that changes something.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { computed, signal } from "@preact/signals";

const PAGE = "https://shop.example/orders";
const tabs = signal({ tabs: [{ id: "a", url: PAGE, title: "Your orders", profile: "p_work" }] as any[], activeId: "a" });
const { toast, openView, openToolTab, activate, toastError, copy, never } = vi.hoisted(() => ({ toast: vi.fn(), openView: vi.fn(), openToolTab: vi.fn(), activate: vi.fn(), toastError: vi.fn(), copy: vi.fn(), never: { hosts: [] as string[] } }));
let sent: { action: string; input: any }[] = [], caps: { op: string; args: any }[] = [], answers: Record<string, (i: any) => unknown> = {}, kv: Record<string, unknown> = {}, page: any[] = [];
vi.mock("../state", () => ({ tabs, activeTab: computed(() => tabs.value.tabs.find((t) => t.id === tabs.value.activeId)) }));
vi.mock("../live", () => ({ quietToast: toast }));
vi.mock("../engines/registry", () => ({ engineById: (id: string) => ({ id, builtIn: id === "system" }) }));
vi.mock("../pages", () => ({
  webviewIdOf: (id: string) => (id === "a" ? "wv_1" : undefined), answersScripts: () => true, engineOfTab: () => "dev.mini.engine.chromium",
  evalIn: async (_: string, script: string) => { if (script === "location.href") return PAGE; const op = /"(on|take|again|forms|off)",/.exec(script.slice(script.lastIndexOf("})(")))?.[1]; return op === "on" ? "on" : op === "take" ? { url: PAGE, title: "Your orders", more: false, calls: page.splice(0) } : op === "forms" ? [] : "off"; },
}));
vi.mock("../pagecalls/live", () => ({ trackerFor: () => () => false }));
vi.mock("../neverKept", () => ({ blockedByOrg: () => false, neverKept: async () => never.hosts }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {}, occlude: () => () => {}, activate, openToolTab, copyAndToast: copy }));
vi.mock("./Pages", () => ({ ROW_MENU_WIDTH: 240, copyAddress: vi.fn() }));
vi.mock("./common", () => ({ SiteTile: () => null, anchorBelow: () => ({ x: 0, y: 0 }), Popup: (p: { children: unknown }) => p.children }));
vi.mock("../mini", () => ({ standalone: false, mini: {
  app: { id: "dev.mini.browser" }, context: { workspace: "personal" }, ui: { openView, toastError }, activeInterval: () => () => {}, on: () => () => {},
  kv: { get: async (k: string) => kv[k], set: async (k: string, v: unknown) => { kv[k] = v; } },
  cap: async (c: string, op: string, args: unknown) => { caps.push({ op: `${c}/${op}`, args }); return answers[`${c}/${op}`]?.(args) ?? {}; },
  call: async (action: string, input: unknown) => { sent.push({ action, input }); const a = answers[action]; if (!a) throw new Error(`nothing answers ${action}`); return a(input); },
} }));
const { ApiPanel } = await import("./ApiPanel");
const { WebsiteApisPage } = await import("./WebsiteApis");
const { apiShown, apisStatus, canMakeApi, closeListening, listenTuning, savedApis, startApi } = await import("../websiteApi");
listenTuning.everyMs = 5;

const noted = (n: number, over: object = {}) => ({ n, t: n, from: "act", method: "GET", origin: "https://shop.example", path: ["api", "orders"], query: [["page", "1"]], headers: [], cookies: "same-origin", places: {}, hid: [], status: 200, type: "application/json", json: "{\"orders\":[1]}", ...over });
const cancelled = (over: object = {}) => noted(2, { method: "POST", path: ["api", "orders", "1042", "cancel"], query: [], by: "Cancel order", body: { kind: "json", value: { reason: "Too late", notify: true } }, typed: [{ label: "Reason", value: "Too late" }], ...over });
const CALLS = [
  { name: "orders", title: "Orders", effect: "read", inputs: [{ id: "page", name: "Page", kind: "number", example: "1", optional: true }], answers: "{orders}", page: PAGE },
  { name: "cancel_order", title: "Cancel order", effect: "change", inputs: [{ id: "order_id", name: "Order ID", kind: "text", example: "1042" }], page: PAGE },
];
const A = { id: "shop.example", uid: "u_shop_example", name: "shop.example", site: "shop.example", page: PAGE, as: { who: "person" }, agent: false, calls: CALLS, createdAt: 1, changedAt: 1 };
let list: any[] = [], root: HTMLElement;
const text = () => document.body.textContent ?? "";
const named = (name: string | RegExp) => [...document.querySelectorAll<HTMLElement>('button,[role="menuitem"],[role="switch"]')].find((b) => { const t = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? t === name : name.test(t); }) as HTMLButtonElement;
const settle = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const press = async (name: string | RegExp) => { expect(named(name), String(name)).toBeTruthy(); await act(async () => { named(name).click(); }); await settle(); };
const type = async (label: string, v: string) => { const i = [...document.querySelectorAll("input")].find((x) => document.querySelector(`label[for="${x.id}"]`)?.textContent === label || x.closest("label")?.textContent?.startsWith(label)) as HTMLInputElement; expect(i, label).toBeTruthy(); await act(async () => { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const tick = async (label: string) => { await act(async () => { ([...document.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].find((b) => b.closest("label")?.textContent?.startsWith(label)) as HTMLInputElement).click(); }); };
const of = (action: string) => sent.filter((x) => x.action === `browser.siteapi.${action}.v1`).map((x) => x.input);
const opened = vi.fn();
const showPage = async () => { await act(async () => { render(h(WebsiteApisPage, { onOpen: opened }), root); }); await settle(); await settle(); };
const listen = async () => { await act(async () => { render(h(ApiPanel, {}), root); await startApi(tabs.value.tabs[0]); }); await settle(40); };
beforeEach(() => {
  sent = []; caps = []; kv = {}; page = []; never.hosts = []; list = [A];
  for (const f of [toast, openView, openToolTab, activate, toastError, opened, copy]) f.mockClear();
  savedApis.value = []; apisStatus.value = "loading"; apiShown.value = null;
  answers = {
    "browser.siteapi.list.v1": () => ({ apis: list }), "browser.siteapi.save.v1": () => ({ api: A, call: CALLS[1], created: true }),
    "browser.siteapi.edit.v1": ({ api, call, remove, ...c }) => { list = list.map((a) => (a.id !== api ? a : call ? { ...a, calls: remove ? a.calls.filter((x: any) => x.name !== call) : a.calls.map((x: any) => (x.name === call ? { ...x, ...c } : x)) } : { ...a, ...c })); return { api: list[0] }; },
    "browser.siteapi.remove.v1": () => { list = []; return { removed: true, name: A.name }; }, "browser.siteapi.undo.v1": () => { list = [A]; return { api: A }; },
    "browser.siteapi.call.v1": () => ({ api: A.id, call: "orders", title: "Orders", site: A.site, effect: "read", data: { orders: [7] }, at: 1, ms: 42 }),
    "web.api/users": () => ({ users: [] }),
  };
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(async () => { await act(async () => { closeListening(); render(null, root); }); root.remove(); document.body.innerHTML = ""; });

it("lists what the page does while it is used, and keeps the one that was chosen as it was chosen", async () => {
  await listen();
  expect(text()).toContain("Use the page as you always do");
  page.push(noted(1), cancelled());
  await settle(40);
  expect(text()).toContain("Changes something on shop.example · fill in order id, reason");
  await press(/^Cancel order/);
  await type("Name", "Cancel an order");
  await tick("Reason");
  await press("Save");
  const learned = (kv["browser.api.learned"] as any[])[0];
  expect(learned).toMatchObject({ by: "person", origin: "https://shop.example", as: { who: "person", profile: "p_work" }, engine: "dev.mini.engine.chromium", calls: [{ call: { effect: "change" } }] });
  expect(of("save")).toEqual([{ learned: learned.id, call: 0, title: "Cancel an order", effect: "change", inputs: [{ id: "order_id", name: "Order ID" }] }]);
  expect(text()).toContain("Saved");
  await press("See what you saved");
  expect([apiShown.value, openToolTab.mock.calls[0]?.[0]]).toEqual(["shop.example", "mini://apis"]);
});

it("says why a call can't be kept, and makes nothing of a site that is never kept", async () => {
  await listen();
  page.push(cancelled({ hid: ["x-secret"] }));
  await settle(40);
  await press("1 more that you may not need");
  await press(/^Cancel order/);
  expect(text()).toContain("Mini can’t find where it keeps it"); expect(named("Save")).toBeFalsy();
  await act(async () => { closeListening(); });
  never.hosts = ["shop.example"]; page.push(noted(1));
  await listen();
  expect(text()).toContain("Not on this site"); expect(page).toHaveLength(1);
});

it("is offered on the person's own web pages that Mini can see into", () => {
  const t = tabs.value.tabs[0];
  expect([canMakeApi(t), canMakeApi({ ...t, private: true }), canMakeApi({ ...t, agent: {} }), canMakeApi({ ...t, id: "b" }), canMakeApi({ ...t, url: "mini://data" }), canMakeApi(null)]).toEqual([true, false, false, false, false, false]);
});

it("tries a call and shows the answer; one that changes something starts empty and is sent once", async () => {
  apiShown.value = A.id;
  await showPage();
  await press(/^Orders/);
  await press("Try it");
  expect(of("call")).toEqual([{ api: A.id, call: "orders", input: { page: 1 } }]);
  expect(text()).toContain("shop.example answered in 42 ms"); expect(document.querySelector(".wa-answer")?.textContent).toBe(JSON.stringify({ orders: [7] }, null, 2));
  await press(/^Cancel order/);
  expect(named("Do it on shop.example").disabled).toBe(true);
  answers["browser.siteapi.send.v1"] = () => { throw Object.assign(new Error("shop.example took too long. It may have gone through all the same: look at the site before you try again."), { detail: { reason: "slow", done: "unknown" } }); };
  await type("Order ID", "7");
  await press("Do it on shop.example");
  expect(of("send")).toEqual([{ api: A.id, call: "cancel_order", input: { order_id: "7" } }]);
  expect(text()).toContain("look at the site before you try again");
  await press("More choices");
  await press("Copy the code to call it");
  expect(copy.mock.calls[0]?.[0]).toBe('const { data } = await mini.webApi.call("shop.example", "cancel_order", {\n  "order_id": "1042"\n});');
  await press("Ask me each time an app calls it");
  expect(of("edit")).toEqual([{ api: A.id, call: "cancel_order", effect: "read" }]);
});

it("shows who may use it, stops one, and removes it with a way back", async () => {
  let users = [{ appId: "dev.x", name: "My orders", changes: ["Cancel order"] }];
  answers["web.api/users"] = () => ({ users }); answers["web.api/stop"] = () => { users = []; return { stopped: true }; };
  await showPage();
  expect(text()).toContain("2 calls");
  await act(async () => { (document.querySelector("[data-api]") as HTMLElement).click(); }); await settle();
  expect(text()).toContain("You always allow it to do “Cancel order”.");
  await press("Stop My orders from using it");
  expect(caps.find((c) => c.op === "web.api/stop")?.args).toEqual({ uid: A.uid, appId: "dev.x" });
  expect(text()).not.toContain("My orders");
  await press("Mini’s Agent");
  expect(of("edit")).toEqual([{ api: A.id, agent: true }]);
  answers["builder.draft.create.v1"] = () => ({ draftId: "p_1" });
  await press("Make an app");
  expect(sent.at(-1)?.input.sentence).toContain("“shop.example”");
  await press("More for shop.example"); await press("Remove");
  expect(text()).toContain("No website APIs yet");
  await act(async () => { await toast.mock.calls[0]?.[1].run(); }); await settle();
  expect(text()).toContain("2 calls");
});
