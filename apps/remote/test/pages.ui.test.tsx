// @vitest-environment happy-dom
// Pressing a person's own button: the steps go one after the other through the usual command, what asks still asks, and a phone only presses.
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

describe("on the deck", () => {
  it("runs the steps in order, says how far it is, and clears by itself", async () => {
    await show("mini");
    await click("Three");
    expect(ran()).toEqual(["notes.create.v1", "notes.sync.v1", "open dev.mini.terminal"]);
    expect(sent.find((c) => c.op === "invoke_action")).toMatchObject({ input: { text: "Milk" } });
    expect(button("Three").getAttribute("aria-label")).toContain("Done");
    expect(host.textContent).toContain("All 3 steps done");
  });

  it("stops at the step that did not work, says why, and goes on from there", async () => {
    await show("mini");
    answer = (c) => (c.op === "invoke_action" && c.action === "notes.sync.v1" ? { ok: false, error: { code: "conflict", message: "Notes is busy." } } : { ok: true, status: "ok" });
    await click("Three");
    expect(ran()).toEqual(["notes.create.v1", "notes.sync.v1"]);
    expect(host.querySelector(".pg-run")?.textContent).toMatch(/Stopped at step 2 of 3.*Notes is busy\. The steps before it were done\./);
    answer = () => ({ ok: true, status: "ok" });
    sent = [];
    await click("Try again");
    expect(ran()).toEqual(["notes.sync.v1", "open dev.mini.terminal"]);
  });

  it("asks for an empty field, and closing the form runs nothing", async () => {
    await show("mini");
    await click("Asks");
    const form = document.querySelector("form.sheet")!;
    expect(form.querySelectorAll("textarea, input")).toHaveLength(1);
    await click("Cancel");
    expect(ran()).toEqual([]);
    expect(button("Asks").getAttribute("aria-label")).toContain("Stopped");
  });

  it("asks before what cannot be undone, as the action's own button does", async () => {
    await show("mini");
    await click("Empties");
    expect(ran()).toEqual([]);
    await click("Run…");
    expect(document.querySelector(".sheet-confirm")?.textContent).toContain("can't be undone");
    expect(ran()).toEqual([]);
    await click("Yes, run it");
    expect(ran()).toEqual(["notes.purge.v1"]);
  });

  it("waits for a yes in Needs you, and never goes past a no", async () => {
    await show("mini");
    const req = { id: "r1", kind: "action", summary: "Create a note", risk: "low" as const, actor: { kind: "user" }, createdAt: 1, expiresAt: Date.now() + 1e6 };
    answer = (c) => (c.op === "invoke_action" ? { ok: true, status: "pending", request: "r1" } : { ok: true, status: "decided" });
    await click("Three");
    await push({ requests: [req] });
    expect(host.textContent).toContain("Waiting for you to allow this.");
    await click("Don't allow");
    await push({ requests: [] });
    expect(ran()).toEqual(["notes.create.v1"]);
    expect(host.textContent).toContain("You did not allow this step.");
  });

  it("a yes given somewhere else is not taken for granted: the person says to go on", async () => {
    await show("mini");
    const req = { id: "r1", kind: "action", summary: "Create a note", risk: "low" as const, actor: { kind: "user" }, createdAt: 1, expiresAt: Date.now() + 1e6 };
    answer = () => ({ ok: true, status: "pending", request: "r1" });
    await click("Three");
    await push({ requests: [req] });
    await push({ requests: [] });
    expect(ran()).toEqual(["notes.create.v1"]);
    answer = () => ({ ok: true, status: "ok" });
    await click("Go on");
    expect(ran()).toEqual(["notes.create.v1", "notes.create.v1", "notes.sync.v1", "open dev.mini.terminal"]);
  });

  it("ends when the workspace changes under it", async () => {
    await show("mini");
    let go!: () => void;
    const wait = new Promise<void>((r) => { go = r; });
    answer = () => ({ ok: true, status: "ok" });
    const plain = answer;
    answer = ((c: RemoteCommand) => (c.op === "invoke_action" && c.action === "notes.create.v1" ? wait.then(() => plain(c)) : plain(c))) as never;
    await click("Three");
    await push({ context: { workspace: "local:two" } });
    go();
    await flush();
    expect(ran()).toEqual(["notes.create.v1"]);
    expect(host.textContent).toContain("changed to another workspace");
  });

  it("deletes with a way back, and moves with Alt and an arrow", async () => {
    await show("mini");
    await click("Edit");
    const first = () => host.querySelector<HTMLElement>(".pg-cell [data-grid-focus]")!;
    await act(async () => { first().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true })); });
    await flush();
    expect(doc.pages[0].buttons.map((b) => b.label)).toEqual(["Asks", "Three", "Empties"]);
    await act(async () => { first().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })); });
    await flush();
    expect(doc.pages[0].buttons.map((b) => b.label)).toEqual(["Three", "Empties"]);
    await click("Undo");
    expect(doc.pages[0].buttons.map((b) => b.label)).toEqual(["Asks", "Three", "Empties"]);
  });

  it("shows the page of the app in front on the bar too", async () => {
    await show("mini", addPage(pageOf("For notes", { appId: NOTES.id, buttons: [buttonOf([step("notes.sync.v1")], { label: "Quick sync" })] }))({ pages: [page] }).pages);
    expect(host.querySelector(".tb-scrub")?.textContent).toContain("Quick sync");
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("For notes");
  });
});

describe("on a phone", () => {
  it("shows the same pages, presses them, and cannot change them", async () => {
    await show("direct");
    await click("My buttons");
    expect([...host.querySelectorAll(".pg-label")].map((x) => x.textContent)).toEqual(["Three", "Asks…", "Empties…"]);
    expect(host.querySelector(".pg-tools")).toBeNull();
    await click("Three");
    expect(ran()).toEqual(["notes.create.v1", "notes.sync.v1", "open dev.mini.terminal"]);
    expect(host.textContent).toContain("All 3 steps done");
  });

  it("has no tab for them when the computer does not give them, or there are none", async () => {
    snap = { ...snap, apps: [NOTES, TERMINAL, REMOTE] };
    await show("direct");
    expect(host.textContent).not.toContain("My buttons");
    expect(sent.some((c) => c.op === "invoke_action")).toBe(false);
  });
});


describe("a page as a file", () => {
  const choose = async (text: string, name = "theirs.json") => {
    const input = host.querySelector<HTMLInputElement>("[data-pages-file]")!;
    Object.defineProperty(input, "files", { configurable: true, value: [new File([text], name, { type: "application/json" })] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush(20);
  };
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
  const box = (name: string) => [...dialog().querySelectorAll<HTMLElement>(".mini-check")].find((l) => l.textContent!.startsWith(name))!.querySelector("input")!;
  const tick = async (name: string) => { await act(async () => box(name).click()); await flush(); };
  const mine = () => doc.pages.map((p) => `${p.name}: ${p.buttons.map((b) => b.label).join(", ")}`);

  it("is saved from the More menu, with the words that go along in sight", async () => {
    await import("../src/pages/share/SaveDialog");
    const urls = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x"), pressed = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await show("mini");
    await click("More for my buttons");
    await click("Save to a file");
    expect(dialog().textContent).toMatch(/Mine buttons\.json.*3 buttons.*Your filled-in words go into the file.*ThreeTextMilk/);
    await click("Save file");
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(JSON.parse(await (urls.mock.calls[0]![0] as Blob).text())).toMatchObject({ format: "mini.button-pages", v: 1, pages: [{ name: "Mine" }] });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    vi.restoreAllMocks();
  });

  it("is shown before it is added, runs nothing, and keeps the page of the same name", async () => {
    await import("../src/pages/share/OpenDialog");
    await show("mini");
    const { saveFile } = await import("../src/pages/share/file");
    await choose(saveFile([page], snap.apps).text.replace('"Empties"', '"Say hello"'));
    expect(dialog().textContent).toMatch(/1 button deletes or sends something/);
    const hello = [...dialog().querySelectorAll(".ps-button")].find((b) => b.textContent!.includes("Say hello"))!;
    expect(hello.textContent).toMatch(/Can't be undone.*Empty trash.*Notes.*Asks you first/);
    expect([...dialog().querySelectorAll("ol.ps-steps .ps-step-title")].map((x) => x.textContent)).toEqual(["Create a noteNotes", "Sync notesNotes", "Open TerminalTerminal"]);
    expect(mine()).toHaveLength(1);
    await tick("Say hello");
    await click("Add page");
    expect(mine()).toEqual(["Mine: Three, Asks, Empties", "Mine 2: Three, Asks"]);
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Mine 2");
    expect(ran()).toEqual([]);
    await click("Undo");
    expect(mine()).toEqual(["Mine: Three, Asks, Empties"]);
  });

  it("takes the place of mine only when I say so, and undo brings mine back", async () => {
    await import("../src/pages/share/OpenDialog");
    await show("mini");
    const { saveFile } = await import("../src/pages/share/file");
    await choose(saveFile([{ ...page, buttons: page.buttons.slice(0, 1) }, pageOf("Extra")], snap.apps).text);
    await tick("Extra");
    const select = dialog().querySelector("select");
    if (select) { await act(async () => { select.value = "replace"; select.dispatchEvent(new Event("change", { bubbles: true })); }); await flush(); }
    else { await act(async () => dialog().querySelector<HTMLElement>('[role="combobox"], [aria-haspopup="listbox"]')!.click()); await flush(); await act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => /Replace mine/.test(o.textContent!))!.click()); await flush(); }
    await click("Replace page");
    expect(mine()).toEqual(["Mine: Three"]);
    await click("Undo");
    expect(mine()).toEqual(["Mine: Three, Asks, Empties"]);
  });

  it("says plainly what is wrong with a file, and can be the first page there is", async () => {
    await import("../src/pages/share/OpenDialog");
    await show("mini", []);
    expect(button("Open from a file")).toBeTruthy();
    await choose("holiday photos");
    expect(dialog().textContent).toMatch(/not a file of button pages.*Nothing was changed/);
    expect(button("Choose another file")).toBeTruthy();
    const { saveFile } = await import("../src/pages/share/file");
    await choose(saveFile([page], []).text);
    await click("Add page");
    expect(mine()).toEqual(["Mine: Three, Asks, Empties"]);
  });

  it("is not there on a phone", async () => {
    await show("direct");
    await click("My buttons");
    expect(host.querySelector("[data-pages-file], .pg-from-file")).toBeNull();
  });
});
