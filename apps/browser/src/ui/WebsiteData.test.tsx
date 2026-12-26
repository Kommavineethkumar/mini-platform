// "Use data from this page…" (DataDialog.tsx) and the page of what is saved (WebsiteData.tsx): what is asked of the worker and the host for
// each press, and what the person reads when a site changed or nothing was found.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { computed, signal } from "@preact/signals";

const PAGE = "https://rates.example/today?to=usd";
const tabs = signal({ tabs: [{ id: "a", url: PAGE, title: "Money today" }], activeId: "a" });
const { toast, openView, openToolTab, activate, toastError, save } = vi.hoisted(() => ({ toast: vi.fn(), openView: vi.fn(), openToolTab: vi.fn(), activate: vi.fn(), toastError: vi.fn(), save: vi.fn(() => true) }));
let entry = (_: { id: string }): void => {};
let sent: { action: string; input: any }[] = [], caps: { op: string; args: any }[] = [], answers: Record<string, (i: any) => unknown> = {}, kv: Record<string, unknown> = {};
vi.mock("../state", () => ({ tabs, activeTab: computed(() => tabs.value.tabs.find((t) => t.id === tabs.value.activeId)) }));
vi.mock("../live", () => ({ quietToast: toast }));
vi.mock("../saveText", () => ({ saveBlob: save }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {}, occlude: () => () => {}, activate, openToolTab }));
vi.mock("./Pages", () => ({ ROW_MENU_WIDTH: 240, copyAddress: vi.fn() }));
vi.mock("./common", () => ({ SiteTile: () => null, anchorBelow: () => ({ x: 0, y: 0 }), Popup: (p: { children: unknown }) => p.children }));
vi.mock("../mini", () => ({ standalone: false, mini: {
  app: { id: "dev.mini.browser" }, context: { workspace: "personal" }, ui: { openView, toastError }, activeInterval: () => () => {}, on: () => () => {}, activities: { onOpen: (fn: (e: { id: string }) => void) => { entry = fn; return () => {}; } },
  kv: { get: async (k: string) => kv[k], set: async (k: string, v: unknown) => { kv[k] = v; } },
  cap: async (c: string, op: string, args: unknown) => { caps.push({ op: `${c}/${op}`, args }); return answers[`${c}/${op}`]?.(args) ?? {}; },
  call: async (action: string, input: unknown) => { sent.push({ action, input }); const a = answers[action]; if (!a) throw new Error(`nothing answers ${action}`); return a(input); },
} }));
const { DataDialog } = await import("./DataDialog");
const { WebsiteDataPage } = await import("./WebsiteData");
const { canUseData, dataAsk, dataShown, hasData, savedData, savedStatus, startSaved } = await import("../websiteData");

const FIELDS = [{ id: "currency", name: "Currency", kind: "text" }, { id: "rate", name: "Rate", kind: "number" }, { id: "more", name: "Details", kind: "link" }];
const ROWS = [["Euro", 0.9231], ["Yen", 151.2], ["Pound", 0.7912]].map(([currency, rate]) => ({ currency, rate, more: `https://rates.example/${currency}` }));
const SET = { n: 0, name: "Exchange rates", fields: FIELDS, rows: ROWS, count: 3, light: true };
const LOOK = { look: "l_1", url: PAGE, title: "Money today", site: "rates.example", sets: [SET, { ...SET, n: 1, name: "List", count: 40, more: true }], inputs: [{ key: "to", name: "To", example: "usd", in: "query" }], deep: false };
const S = { id: "d_1", name: "Exchange rates", site: "rates.example", page: PAGE, fields: FIELDS, inputs: [], every: 15, least: 5, agent: true, createdAt: 1, changedAt: 1, canGoBack: false, opens: false };
const answer = () => ({ id: "d_1", name: S.name, site: S.site, page: PAGE, fields: FIELDS, rows: ROWS, input: {}, at: Date.now() - 120_000, changedAt: 1, every: 15, least: 5 });
let list: any[] = [], root: HTMLElement;
const text = () => document.body.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll<HTMLElement>('button,[role="menuitem"],[role="switch"]')].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name) as HTMLButtonElement;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const press = async (name: string) => { expect(button(name), name).toBeTruthy(); await act(async () => { button(name).click(); }); await settle(); };
const tick = async (label: string) => { await act(async () => { ([...document.querySelectorAll<HTMLInputElement>("input[type=checkbox],input[type=radio]")].find((b) => b.closest("label")?.textContent?.startsWith(label)) as HTMLInputElement).click(); }); await settle(); };
const choose = async (label: string, value: string) => { const s = [...document.querySelectorAll("select")].find((x) => (x.getAttribute("aria-label") ?? document.querySelector(`label[for="${x.id}"]`)?.textContent) === label) as HTMLSelectElement; await act(async () => { s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
const of = (action: string) => sent.filter((x) => x.action === action).map((x) => x.input);
const opened = vi.fn();
const showPage = async () => { await act(async () => { render(h(WebsiteDataPage, { onOpen: opened }), root); }); await settle(); await settle(); };
beforeEach(() => {
  sent = []; caps = []; kv = {}; list = [{ ...S, at: Date.now() - 120_000, count: 3 }];
  for (const f of [toast, openView, openToolTab, activate, toastError, opened, save]) f.mockClear();
  savedData.value = []; savedStatus.value = "loading"; dataShown.value = null; dataAsk.value = null; hasData.value = false;
  const edited = (i: any, more: object) => { list = list.map((s) => (s.id === i.id ? { ...s, ...more } : s)); return { source: list.find((s) => s.id === i.id) }; };
  answers = {
    "browser.sitedata.look.v1": () => LOOK, "browser.sitedata.save.v1": () => ({ source: S, created: true }), "browser.sitedata.list.v1": () => ({ sources: list }), "browser.sitedata.read.v1": answer,
    "browser.sitedata.edit.v1": ({ id, ...c }) => edited({ id }, c), "browser.sitedata.live.v1": (i) => edited(i, { live: i.do === "show" ? { field: i.field, ...(i.key ? { key: i.key } : {}) } : undefined }),
    "browser.sitedata.remove.v1": (i) => { list = list.filter((s) => s.id !== i.id); return { removed: true, name: S.name }; }, "browser.sitedata.undo.v1": () => ({ source: S }), "web.data/readers": () => ({ readers: [] }),
  };
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(async () => { await act(async () => { dataAsk.value = null; render(null, root); }); root.remove(); document.body.innerHTML = ""; });
const ask = async () => { await act(async () => { dataAsk.value = { tabId: "a", url: PAGE, title: "Money today" }; render(h(DataDialog, {}), root); }); await settle(); };

it("saves the set that was chosen, by its number, with the columns and the changing part that were ticked, and opens it", async () => {
  await ask();
  expect(of("browser.sitedata.look.v1")).toEqual([{ url: PAGE }]);
  expect(text()).toContain("Exchange rates"); expect(text()).toContain("40 or more rows"); expect(text()).toContain("0.9231");
  const name = () => (document.querySelector('.sd-form input:not([type="checkbox"])') as HTMLInputElement).value;
  expect(name()).toBe("Exchange rates");
  await tick("Money today"); // the second one: a list without a heading goes by the page's name
  expect(name()).toBe("Money today");
  await press("More choices");
  await tick("Details"); await tick("To");
  await press("Save");
  expect(of("browser.sitedata.save.v1")).toEqual([{ look: "l_1", set: 1, name: "Money today", fields: ["currency", "rate"], inputs: [{ key: "to", name: "To" }] }]);
  expect([dataAsk.value, dataShown.value]).toEqual([null, "d_1"]);
  expect(openToolTab).toHaveBeenCalledWith("mini://data");
});

it("says why nothing was found, and looks again with the page open only when asked", async () => {
  answers["browser.sitedata.look.v1"] = (i) => (i.deep ? LOOK : { ...LOOK, sets: [], note: "The page brings its data later." });
  await ask();
  expect(text()).toContain("No list or table found"); expect(text()).toContain("The page brings its data later.");
  await press("Look again, with the page open");
  expect(of("browser.sitedata.look.v1")).toEqual([{ url: PAGE }, { url: PAGE, deep: true }]);
  expect(button("Save")).toBeTruthy();
});

it("keeps the panel open with the reason when a page cannot be read, or the save is refused", async () => {
  answers["browser.sitedata.look.v1"] = () => { throw new Error("rates.example asks for a sign-in."); };
  await ask();
  expect(text()).toContain("rates.example asks for a sign-in.");
  answers["browser.sitedata.look.v1"] = () => LOOK; answers["browser.sitedata.save.v1"] = () => { throw new Error("Mini can keep 60 of these. Remove one first."); };
  await press("Try again"); await press("Save");
  expect(text()).toContain("Remove one first."); expect(dataAsk.value).not.toBeNull();
});

it("shows one with its rows, and turns the top bar, the Agent and the pace on and off", async () => {
  await showPage();
  expect(text()).toContain("rates.example · 3 rows · updated 2 min");
  await act(async () => { (document.querySelector("[data-source=d_1]") as HTMLElement).click(); }); await settle();
  expect([...document.querySelectorAll("tbody tr")].map((r) => r.textContent)).toEqual(["Euro0.9231Open", "Yen151.2Open", "Pound0.7912Open"]);
  await press("In the top bar");
  await choose("Which one", "Yen");
  await press("In the top bar");
  expect(of("browser.sitedata.live.v1")).toEqual([{ id: "d_1", do: "show", field: "rate", key: "Euro" }, { id: "d_1", do: "show", field: "rate", key: "Yen" }, { id: "d_1", do: "stop" }]);
  await press("Mini’s Agent"); await choose("Keep it up to date", "60");
  expect(of("browser.sitedata.edit.v1")).toEqual([{ id: "d_1", agent: false }, { id: "d_1", every: 60 }]);
  expect([...document.querySelectorAll('select[aria-label="Keep it up to date"] option')].map((o) => (o as HTMLOptionElement).value)[0]).toBe("5");
  await press("Refresh");
  expect(of("browser.sitedata.read.v1").at(-1)).toEqual({ id: "d_1", fresh: true });
  await press("Open"); expect(opened).toHaveBeenCalledWith("https://rates.example/Euro");
});

it("puts it on the Dashboard and starts an app with it, and shows who may read it with a way to stop each", async () => {
  let readers = [{ appId: "dev.test.one", name: "Travel money" }];
  answers["web.data/readers"] = () => ({ readers }); answers["web.data/stop"] = () => { readers = []; return { stopped: true }; };
  answers["dashboard.tile.add.v1"] = () => ({ queued: true }); answers["builder.draft.create.v1"] = () => ({ draftId: "p1" });
  dataShown.value = "d_1"; await showPage();
  await press("Add");
  expect(kv["browser.data.widget"]).toBe("d_1"); expect(of("dashboard.tile.add.v1")).toEqual([{ kind: "widget", app: "dev.mini.browser", widget: "data" }]);
  await press("Make an app");
  expect(of("builder.draft.create.v1")[0].sentence).toMatch(/^Show “Exchange rates” my way: the newest data from rates\.example/);
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.builder", view: "main", params: { project: "p1" } });
  await press("Stop Travel money from reading it");
  expect(caps.at(-2)).toEqual({ op: "web.data/stop", args: { id: "d_1", appId: "dev.test.one" } });
  expect(text()).not.toContain("Travel money");
});

it("says that the rows are old and why, and offers the way back when Mini found the data anew", async () => {
  answers["browser.sitedata.read.v1"] = () => ({ ...answer(), stale: { code: "site_changed", says: "The site has changed.", since: 1 } });
  dataShown.value = "d_1"; await showPage();
  expect(text()).toContain("The site has changed. These are from 2 min");
  await act(async () => { render(null, root); });
  answers["browser.sitedata.read.v1"] = answer; list = [{ ...S, mendedAt: 5, canGoBack: true }];
  await showPage();
  expect(text()).toContain("Is it still right?");
  await press("Go back"); expect(of("browser.sitedata.undo.v1")).toEqual([{ id: "d_1" }]);
});

it("removes one with a way to bring it back, and renames one", async () => {
  dataShown.value = "d_1"; await showPage();
  await press("More for Exchange rates"); await press("Rename…");
  const field = document.querySelector('[role="dialog"] input') as HTMLInputElement;
  await act(async () => { field.value = "My rates"; field.dispatchEvent(new Event("input", { bubbles: true })); }); await press("Rename");
  expect(of("browser.sitedata.edit.v1")).toEqual([{ id: "d_1", name: "My rates" }]);
  await press("More for My rates"); await press("Remove");
  expect(text()).toContain("No website data yet");
  await act(async () => { toast.mock.calls[0]?.[1].run(); }); await settle();
  expect(of("browser.sitedata.undo.v1")).toEqual([{ id: "d_1" }]);
});

it("is offered on the person's own open web pages only, and the list only once something is saved", async () => {
  expect([{ url: PAGE }, { url: PAGE, private: true }, { url: PAGE, agent: { runId: "r" } }, { url: "mini://history" }, { url: "http://192.168.1.1/" }].map((t) => canUseData(t as never))).toEqual([true, false, false, false, false]);
  const stop = startSaved(); await settle(); expect(hasData.value).toBe(false); stop();
  kv["browser.data.list"] = { v: 1, sources: [{}] };
  startSaved()(); await settle(); expect(hasData.value).toBe(true);
  entry({ id: "downloads.v1" }); expect(dataShown.value).toBeNull();
  entry({ id: "data.d_1" }); expect(dataShown.value).toBe("d_1");
});
