// @vitest-environment happy-dom
// A button picked in Mini's command bar opens Remote at it. Nothing runs until the person presses Run there, whoever sent the param.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { RemoteSource, SourceListener } from "../src/client";
import type { RemoteCommand, RemoteCommandResult, RemoteSnapshot } from "../src/protocol";
import { actionStep, buttonOf, openStep, pageOf, type PagesDoc } from "../src/pages/model";
import { NOTES, REMOTE, TERMINAL, snapshot as fixture } from "./fixtures";

vi.mock("@mini/sdk", () => ({ mini: {} }));
import { Deck } from "../src/ui/Deck";
import { RemoteApp } from "../src/ui/App";
import type { PrefStore } from "../src/ui/state";
import { RunAsk, SETTLE_MS } from "../src/pages/keys/RunAsk";
void Deck; void RunAsk;

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const step = (id: string, input?: Record<string, unknown>) => actionStep(NOTES, NOTES.actions.find((a) => a.id === id)!, input);
const two = buttonOf([step("notes.create.v1", { text: "Milk" }), openStep(TERMINAL)], { label: "Two" });
const looks = buttonOf([openStep(TERMINAL)], { label: "Looks" });
const wipes = buttonOf([step("notes.purge.v1")], { label: "Wipes" });
const first = pageOf("First", { buttons: [looks] }), mine = pageOf("Mine", { buttons: [two, wipes] });

const host = document.createElement("div");
document.body.append(host);
let snap: RemoteSnapshot, sent: RemoteCommand[], doc: PagesDoc, params: (p: unknown) => void, opened: Record<string, unknown>[], listener: SourceListener;
const flush = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, SETTLE_MS + 20)); });
const ran = () => sent.filter((c) => c.op === "invoke_action" || c.op === "focus_app").map((c) => (c.op === "invoke_action" ? c.action : "open"));
const runs = () => document.querySelector<HTMLButtonElement>(".ra-run");
const text = () => document.querySelector("[role=dialog], .ra-strip")?.textContent ?? "";
const pick = async (id: unknown) => { await act(async () => params({ button: id })); await flush(); };

async function show(slot: string, at?: unknown) {
  const source: RemoteSource = { via: "mini", refresh: async () => {}, start(l) { listener = l; l.snapshot(snap); l.state("live"); return () => {}; }, async send(c): Promise<RemoteCommandResult> { sent.push(c); return { ok: true, status: "ok", output: {} }; } };
  const store: PrefStore = { load: async () => ({}), savePref: async () => {}, savePins: async () => {}, pages: { load: async () => doc, change: async (fn) => (doc = fn(doc)) } };
  const mini = { view: { params: at }, on: (e: string, fn: (p: unknown) => void) => { if (e === "params") params = fn; return () => {}; }, handle: () => () => {}, ui: { openView: (o: Record<string, unknown>) => opened.push(o), setTitle() {} } } as never;
  await act(async () => { render(<RemoteApp source={source} store={store} mini={mini} slot={slot} />, host); });
  await flush(20);
}
const size = (w: number, h: number) => { Object.assign(window, { innerWidth: w, innerHeight: h }); };

beforeEach(() => { snap = { ...fixture({ apps: [NOTES, TERMINAL, REMOTE] }), contextBoundActions: true } as RemoteSnapshot; sent = []; opened = []; doc = { pages: [first, mine] }; localStorage.clear(); size(1100, 800); });
afterEach(async () => { await act(async () => render(null, host)); });

describe("a button picked in the command bar", () => {
  it("shows what it does, runs nothing by itself, and runs on Run", async () => {
    await show("full-page");
    await pick(two.id);
    expect(text()).toMatch(/Two.*On Mine\. Look at what it does/);
    expect(text()).toContain("Milk");
    expect(document.activeElement).toBe(runs());
    await settle();
    expect(ran()).toEqual([]);
    await act(async () => runs()!.click());
    await flush();
    expect(ran()).toEqual(["notes.create.v1", "open"]);
    // Its page comes up, where the run is told.
    expect(host.querySelector('.pg-tab[aria-selected="true"]')?.textContent).toBe("Mine");
    expect(host.textContent).toContain("All 2 steps done");
  });

  it("asks also for a button that only opens something: a param does not say who sent it", async () => {
    await show("full-page", { button: looks.id });
    await settle();
    expect(ran()).toEqual([]);
    expect(runs()).not.toBeNull();
    // Taken, so it is not there again when Mini opens next.
    expect(opened).toEqual([{ view: "main", params: {}, ifOpen: true }]);
  });

  it("takes no press meant for what was there before", async () => {
    await show("full-page");
    await pick(looks.id);
    await act(async () => runs()!.click());
    const held = new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true });
    await act(async () => { runs()!.dispatchEvent(held); });
    expect(held.defaultPrevented).toBe(true);
    expect(ran()).toEqual([]);
    // One asked for over another starts afresh.
    await settle();
    await pick(two.id);
    await act(async () => runs()!.click());
    expect(ran()).toEqual([]);
  });

  it("still asks what the button asks", async () => {
    await show("full-page");
    await pick(wipes.id);
    expect(text()).toContain("Can't be undone");
    await settle();
    await act(async () => runs()!.click());
    await flush();
    expect(ran()).toEqual([]);
    expect(document.querySelector(".sheet-modal")?.textContent).toContain("Empty trash");
  });

  it("is calm about one that is gone, or can't run", async () => {
    await show("full-page");
    for (const id of ["b_nowhere", { a: 1 }]) { await pick(id); expect(text()).toContain("That button is not on your pages now"); expect(runs()).toBeNull(); }
    await act(async () => listener.snapshot({ ...snap, apps: [TERMINAL] }));
    await pick(two.id);
    expect(text()).toContain("Notes is not in Mini any more");
    expect(runs()).toBeNull();
  });

  it("shows the button as it is kept now, not as it was read before", async () => {
    await show("full-page");
    doc = { pages: [{ ...mine, buttons: [{ ...two, steps: [step("notes.purge.v1")] }] }] };
    await pick(two.id);
    expect(text()).toContain("Can't be undone");
  });

  it("fits in the bar under the window, and Escape puts it away", async () => {
    size(900, 44);
    await show("dock");
    await pick(two.id);
    const bar = host.querySelector<HTMLElement>(".ra-strip")!;
    expect(bar.textContent).toMatch(/Two.*Milk.*then Open Terminal.*Run/);
    await act(async () => { [...bar.querySelectorAll("button")].find((b) => b.textContent === "Details")!.click(); });
    expect(opened.at(-1)).toEqual({ view: "main", slot: "full-page", params: { button: two.id } });
    await pick(two.id);
    await act(async () => { host.querySelector(".ra-strip")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(host.querySelector(".ra-strip")).toBeNull();
    await pick(two.id);
    await settle();
    await act(async () => runs()!.click());
    await flush();
    expect(ran()).toEqual(["notes.create.v1", "open"]);
    expect(host.textContent).toContain("Two: done.");
  });
});
