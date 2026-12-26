// @vitest-environment happy-dom
// Several dashboards on screen: where a second one starts, the tabs with the mouse and the keyboard, and a tile that goes to another.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HostApi } from "../src/client";
import { DOC_KEY } from "../src/core/doc";
import { MAIN, PAGES_KEY, pageKey } from "../src/core/pages";
import { SETUP_DISMISSED_KEY } from "../src/core/setup";
import type { WidgetDecl } from "../src/core/types";
import { wirePins } from "../src/pinState";
import { Store } from "../src/store";
import { App } from "../src/ui/App";
import { editing, modal, sending } from "../src/ui/ctx";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); modal.value = null; editing.value = null; sending.value = null; });

const decl = (appId: string, appName: string, id: string): WidgetDecl => ({ appId, appName, id, title: `${appName} ${id}`, action: `${id}.read`, sizes: ["s", "m", "l"], defaultSize: "m", refreshSec: 60, placements: ["dashboard"] });
const DECLS = [decl("dev.mini.notes", "Notes", "recent"), decl("dev.mini.bills", "Bills", "upcoming")];
const host = (): HostApi => ({
  async widgets() { return { decls: DECLS, source: "widgets" }; }, async actions() { return []; }, async invokeRead() { return { kind: "metric", value: 1 }; }, async invokePerson() { return {}; },
  async activity() { return []; }, async requests() { return { ok: true, requests: [] }; }, async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
  appIconUrl: () => "", openView: vi.fn(), async askAgent() { return "intent"; }, toast: vi.fn(),
});
const notes = { id: "n1", ref: { t: "app", app: "dev.mini.notes", widget: "recent" }, size: "m" };
const doc = (...items: unknown[]) => ({ v: 1, items, customs: {}, edited: true, seeded: [] });
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, i < 4 ? 20 : 0)); }); };
async function mount(names: string[] = []) {
  const m = new Map<string, unknown>([[DOC_KEY, doc(notes)], [SETUP_DISMISSED_KEY, true], ...(names.length ? [[PAGES_KEY, { v: 1, pages: [{ id: MAIN, name: "Overview", icon: "grid", tone: "orange" }, ...names.map((n) => ({ id: n.toLowerCase(), name: n, icon: "star", tone: "blue" }))] }] as [string, unknown], ...names.map((n): [string, unknown] => [pageKey(n.toLowerCase()), doc({ ...notes, id: `x${n}`, ref: { t: "builtin", id: "clock" }, size: "s" })])] : [])]);
  const s = new Store({ host: host(), kv: { async get(k) { return structuredClone(m.get(k)); }, async set(k, v) { m.set(k, structuredClone(v)); }, async delete(k) { m.delete(k); } }, saveDelayMs: 0 });
  await s.load();
  await act(async () => { render(<App store={s} />, root); });
  await settle();
  return { s, m };
}
const buttons = () => [...document.querySelectorAll<HTMLElement>("button")];
/** A dialog's code comes when it is first opened: on a busy computer that takes a while. */
const soon = async <T,>(find: () => T | null | undefined): Promise<T | null | undefined> => { for (let i = 0; i < 100 && !find(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 40)); }); return find(); };
const press = async (label: string | RegExp) => {
  const b = await soon(() => buttons().find((x) => { const t = x.getAttribute("aria-label") ?? x.textContent?.trim() ?? ""; return typeof label === "string" ? t === label : label.test(t); }));
  if (!b) throw new Error(`no button ${label} among ${buttons().map((x) => x.getAttribute("aria-label") ?? x.textContent?.trim()).join(" | ")}`);
  await act(async () => { b.click(); }); await settle();
};
const tabs = () => [...document.querySelectorAll<HTMLElement>("[role=tab]")];
const key = async (el: EventTarget, k: string, o: KeyboardEventInit = {}) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await settle(); };

describe("several dashboards", () => {
  it("with one there are no tabs; New dashboard is in the bar's menu, and a starter says what it goes without", async () => {
    const { s, m } = await mount();
    expect(tabs()).toEqual([]);
    await press("More"); await press("New dashboard…");
    const card = await soon(() => document.querySelector<HTMLElement>('[role=radio][aria-label^="Home and money"]'));
    expect(card?.getAttribute("aria-label")).toContain("Without Spending, Cookbook, Shared costs, Chores");
    expect(card?.querySelectorAll(".mn-t").length).toBe(1);
    await act(async () => { card?.click(); }); await settle();
    expect(document.querySelector<HTMLInputElement>(".nd-name input")?.value).toBe("Home and money");
    await press("Create dashboard"); await soon(() => s.page.value !== MAIN && !modal.value);
    expect([modal.value, tabs().map((t) => t.textContent), tabs().find((t) => t.getAttribute("aria-selected") === "true")?.textContent]).toEqual([null, ["Overview", "Home and money"], "Home and money"]);
    expect([s.doc.value?.items.length, s.toastText.value?.startsWith("Home and money is ready. Without Spending")]).toEqual([1, true]);
    expect(m.get(DOC_KEY)).toEqual(doc(notes));
    expect(buttons().filter((b) => b.getAttribute("aria-label") === "New dashboard").length).toBe(1);
    s.dispose();
  });

  it("arrow keys go along the tabs, Alt moves one, a digit goes to it, and the panel belongs to its tab", async () => {
    const { s } = await mount(["Home", "Study"]);
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    tabs()[0].focus();
    await key(tabs()[0], "ArrowRight");
    expect([s.page.value, document.activeElement?.textContent, document.querySelector("[role=tabpanel]")?.getAttribute("aria-labelledby")]).toEqual(["home", "Home", "dash-tab-home"]);
    await key(tabs()[1], "ArrowRight", { altKey: true });
    expect([tabs().map((t) => t.textContent), document.activeElement?.textContent]).toEqual([["Overview", "Study", "Home"], "Home"]);
    await key(document.body, "1");
    expect(s.page.value).toBe(MAIN);
    // Another digit right after is meant too: it is no word being typed.
    await key(document.body, "3");
    expect(s.page.value).toBe("home");
    await key(document.body, "1");
    await key(tabs()[0], "F2");
    expect(modal.value).toEqual({ t: "page", id: MAIN });
    // With a dialog open a digit is only a digit.
    await key(document.body, "2");
    expect(s.page.value).toBe(MAIN);
    s.dispose();
  });

  it("deleting has its Undo, and with one left the row goes", async () => {
    const { s } = await mount(["Home"]);
    await press("Options for Overview"); await press(/^Move right/);
    expect(tabs().map((t) => t.textContent)).toEqual(["Home", "Overview"]);
    await press("Options for Overview"); await press("Delete dashboard");
    expect([tabs(), s.doc.value?.items[0].id]).toEqual([[], "xHome"]);
    await press("Undo");
    expect([tabs().map((t) => t.textContent), s.doc.value?.items[0].id]).toEqual([["Home", "Overview"], "n1"]);
    s.dispose();
  });

  it("a tile goes to another one from its own menu", async () => {
    const { s, m } = await mount(["Home"]);
    await press(/^More for/); await press("Move or copy to…");
    await press("Move to Home");
    expect([s.doc.value?.items.length, (m.get(pageKey("home")) as { items: { id: string }[] }).items.map((i) => i.id)]).toEqual([0, ["xHome", "n1"]]);
    s.dispose();
  });

  it("the command bar's row opens a dashboard, or the choice of a new one, and a tile is found on any of them", async () => {
    const { s } = await mount(["Home"]);
    let params: (p: unknown) => void = () => undefined;
    wirePins({ initial: () => null, onIntent: () => undefined, onParams: (fn) => { params = fn; }, store: s });
    params({ dashboard: "home" }); await soon(() => (s.page.value === "home" ? true : null));
    expect(s.page.value).toBe("home");
    params({ tile: "n1" }); await soon(() => (s.page.value === MAIN ? true : null));
    expect(s.page.value).toBe(MAIN);
    params({ dashboard: "gone" }); await soon(() => s.toastText.value || null);
    expect(s.toastText.value).toBe("That dashboard is no longer here.");
    params({ newDashboard: true }); await soon(() => modal.value);
    expect(modal.value).toEqual({ t: "new-dashboard" });
    s.dispose();
  });
});
