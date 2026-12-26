// @vitest-environment happy-dom
// My buttons with a keyboard and a screen reader: where the keyboard goes when what was pressed has gone, and what is said, once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { RemoteSource, SourceListener } from "../src/client";
import type { RemoteCommand, RemoteCommandResult, RemoteSnapshot } from "../src/protocol";
import { PAGES_ACTION, actionStep, addPage, buttonOf, openStep, pageOf, type ButtonPage, type PagesDoc } from "../src/pages/model";

import { NOTES, REMOTE, TERMINAL, snapshot as fixture } from "./fixtures";

vi.mock("@mini/sdk", () => ({ mini: {} }));
import { Deck } from "../src/ui/Deck";
import { Mobile } from "../src/ui/Mobile";
import { RemoteApp } from "../src/ui/App";
import type { PrefStore } from "../src/ui/state";
void Deck; void Mobile;

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const step = (id: string, input?: Record<string, unknown>) => actionStep(NOTES, NOTES.actions.find((a) => a.id === id)!, input);
const page = pageOf("Mine", { buttons: [
  buttonOf([step("notes.create.v1", { text: "Milk" }), step("notes.sync.v1"), openStep(TERMINAL)], { label: "Three" }),
  buttonOf([step("notes.create.v1")], { label: "Asks" }),
  buttonOf([step("notes.purge.v1")], { label: "Empties" }),
] });
const withPages = { ...REMOTE, actions: [{ id: PAGES_ACTION, title: "List", sideEffect: "none" as const, handler: "worker" as const }] };

const host = document.createElement("div");
document.body.append(host);
let snap: RemoteSnapshot, sent: RemoteCommand[], answer: (c: RemoteCommand) => RemoteCommandResult, listener: SourceListener, doc: PagesDoc;
const flush = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const push = async (over: Partial<RemoteSnapshot>) => { snap = { ...snap, ...over }; await act(async () => listener.snapshot(snap)); await flush(); };
const button = (name: string) => { const all = [...document.querySelectorAll<HTMLElement>("button")], n = (b: HTMLElement) => (b.getAttribute("aria-label") ?? b.textContent ?? "").replace(/\s+/g, " ").trim(); const b = all.find((x) => n(x) === name) ?? all.find((x) => n(x).startsWith(name)); if (!b) throw new Error(`no "${name}" in ${all.map(n).join(" | ")}`); return b; };
const click = async (name: string) => { await act(async () => button(name).click()); await flush(); };
const ran = () => sent.filter((c) => c.op === "invoke_action" && c.action !== PAGES_ACTION || c.op === "focus_app").map((c) => (c.op === "invoke_action" ? c.action : `open ${(c as { appId: string }).appId}`));

async function show(via: "mini" | "direct", first: ButtonPage[] = [page]) {
  doc = { pages: first };
  const source: RemoteSource = {
    via, refresh: async () => {},
    start(l) { listener = l; l.snapshot(snap); l.state("live"); return () => {}; },
    async send(c) { sent.push(c); if (c.op === "invoke_action" && c.action === PAGES_ACTION) return { ok: true, status: "ok", output: { pages: doc.pages } }; return answer(c); },
  };
  const store: PrefStore = { load: async () => ({}), savePref: async () => {}, savePins: async () => {}, ...(via === "mini" ? { pages: { load: async () => doc, change: async (fn) => (doc = fn(doc)) } } : {}) };
  await act(async () => { render(<RemoteApp source={source} store={store} />, host); });
  await flush(20);
}

beforeEach(() => { snap = { ...fixture({ apps: [NOTES, TERMINAL, withPages] }), contextBoundActions: true } as RemoteSnapshot; sent = []; answer = () => ({ ok: true, status: "ok", output: {} }); localStorage.clear(); });
afterEach(async () => { await act(async () => render(null, host)); vi.useRealTimers(); });

const at = () => (document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "").trim();
const press = async (name: string) => { button(name).focus(); await click(name); };
const said = () => [...host.querySelectorAll("[role=status]")].map((e) => e.textContent?.trim()).filter(Boolean);

describe("My buttons without a mouse", () => {
  it("keeps the keyboard on Edit and Done, which take each other's place, and tells how to arrange", async () => {
    await show("mini");
    await press("Edit");
    expect(at()).toBe("Done");
    expect(document.getElementById(document.activeElement?.getAttribute("aria-describedby") ?? "")?.textContent).toContain("hold Alt and press an arrow key");
    await press("Done");
    expect(at()).toBe("Edit");
  });

  it("goes to the button beside a deleted one, and back to it with Undo, in a live region that was there before", async () => {
    await show("mini");
    await press("Edit");
    const regions = new Set(host.querySelectorAll("[role=status]"));
    await press("More for Three");
    await click("Delete");
    expect(at()).toMatch(/^Asks,.*1 of 2$/);
    const told = [...host.querySelectorAll("[role=status]")].filter((e) => e.textContent?.includes("was deleted"));
    expect(told).toHaveLength(1);
    expect(regions.has(told[0])).toBe(true);
    await press("Undo");
    expect(at()).toMatch(/^Three,.*1 of 3$/);
    expect(said()).toEqual(["“Three” is back."]);
  });

  it("goes on from what takes the place of Not now, and of the last page when it is deleted", async () => {
    await show("mini");
    await press("More for my buttons");
    await click("Delete page");
    expect(document.activeElement?.classList.contains("pg-starter")).toBe(true);
    expect(said()).toEqual(["The page “Mine” was deleted. Undo is below the buttons."]);
    await press("Undo");
    expect(at()).toMatch(/^Three,/);
    await press("More for my buttons");
    await click("Delete page");
    await press("Not now");
    expect(at()).toBe("Make a page of buttons");
    await press("Make a page of buttons");
    expect(document.activeElement?.classList.contains("pg-starter")).toBe(true);
  });

  it("tells the end of a run once, not each step as an end, and what was found with it", async () => {
    await show("mini", [pageOf("Mine", { buttons: [buttonOf([step("notes.search.v1", { query: "milk" })], { label: "Find" })] })]);
    answer = () => ({ ok: true, status: "ok", output: { text: "Two notes" } });
    const heard: string[] = [];
    const watch = new MutationObserver(() => { for (const s of said()) if (s && !heard.includes(s)) heard.push(s); });
    watch.observe(host, { subtree: true, childList: true, characterData: true });
    await click("Find");
    watch.disconnect();
    expect(heard).not.toContain("Done.");
    expect(heard.at(-1)).toMatch(/^Find: Done\. .*Two notes\.$/);
  });

  it("shows what another Remote changed once the keyboard or the pointer comes to it", async () => {
    await show("mini");
    doc = { pages: [{ ...page, buttons: page.buttons.slice(1) }] };
    await act(async () => { globalThis.dispatchEvent(new Event("focus")); });
    await flush();
    expect(host.querySelectorAll(".pg-grid .pg-cell")).toHaveLength(2);
  });

  it("says where a step went in the editor, and that one was taken out", async () => {
    await import("../src/pages/ButtonEditor");
    await show("mini");
    await press("Edit");
    await act(async () => host.querySelector<HTMLElement>(".pg-grid [data-grid-focus]")!.click());
    await flush();
    const menu = async (row: string) => { await act(async () => document.querySelector<HTMLElement>(".pg-step [aria-haspopup=menu]")!.click()); await flush(); await click(row); };
    const told = () => document.querySelector(".pg-edit [role=status]")?.textContent;
    await menu("Move down");
    expect(told()).toMatch(/is now step 2 of 3\.$/);
    await menu("Take out");
    expect(told()).toMatch(/was taken out\. 2 steps are left\.$/);
  });
});
