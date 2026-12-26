// @vitest-environment happy-dom
// Undo as a person meets it: on the toast that says what just happened, in the Editing bar, and with ⌘Z or Ctrl+Z.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Store } from "../src/store";
import { App, catalogOpen } from "../src/ui/App";
import { catalogDrag, editing, modal } from "../src/ui/ctx";
import { DOC_KEY } from "../src/core/doc";
import { SETUP_DISMISSED_KEY } from "../src/core/setup";
import type { HostApi } from "../src/client";
import type { Doc } from "../src/core/types";

const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;
afterEach(() => {
  render(null, root); store?.dispose(); store = undefined;
  modal.value = null; editing.value = null; catalogDrag.value = null; catalogOpen.value = true; vi.useRealTimers();
});

const host = (over: Partial<HostApi> = {}): HostApi => ({
  async widgets() { return { decls: [], source: "widgets" }; }, async actions() { return []; },
  async invokeRead() { return {}; }, async invokePerson() { return {}; },
  async activity() { return []; }, async requests() { return { ok: true, requests: [] }; },
  async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
  appIconUrl: () => "", openView: vi.fn(), async askAgent() { return "intent"; }, toast: vi.fn(), ...over,
});
const ITEMS: Doc["items"] = [
  { id: "c", ref: { t: "builtin", id: "clock" }, size: "s" },
  { id: "l", ref: { t: "builtin", id: "links" }, size: "m", input: { links: [{ id: "1", title: "Rota", url: "https://example.com/rota" }] } },
];
async function mount(edit = true, h = host()): Promise<Store> {
  const m = new Map<string, unknown>([[DOC_KEY, { v: 1, items: ITEMS, customs: {}, edited: true, seeded: [] }], [SETUP_DISMISSED_KEY, true]]);
  const s = new Store({ host: h, kv: { async get(k) { return m.get(k) ?? null; }, async set(k, v) { m.set(k, v); } }, saveDelayMs: 0 });
  store = s;
  await s.load();
  if (edit) s.editing.value = true;
  await act(async () => { render(<App store={s} />, root); });
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return s;
}
const buttons = (scope: ParentNode = root) => [...scope.querySelectorAll("button")];
const btn = (label: string, scope?: ParentNode) => buttons(scope).find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === label);
const press = async (label: string, scope?: ParentNode) => {
  const b = btn(label, scope);
  if (!b) throw new Error(`no button "${label}"`);
  await act(async () => { b.click(); });
};
const el = (sel: string): HTMLElement => { const e = root.querySelector<HTMLElement>(sel); if (!e) throw new Error(`no ${sel}`); return e; };
const key = async (init: KeyboardEventInit, target: EventTarget = window) => { const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }); await act(async () => { target.dispatchEvent(e); }); return e; };
const tiles = () => [...root.querySelectorAll<HTMLElement>("section.w")].map((t) => t.dataset.id);

describe("Undo", () => {
  it("is on the toast right after a widget is removed, and brings it back with the links in it", async () => {
    await mount();
    expect(btn("Undo")).toBeUndefined();
    await press("Remove Quick links");
    expect(tiles()).toEqual(["c"]);
    await press("Undo", el(".mini-toast"));
    expect(tiles()).toEqual(["c", "l"]);
    expect(document.activeElement).toBe(el('[data-id="l"]'));
    expect(el(".mini-toast").textContent).toContain("Quick links is back.");
    await vi.waitFor(() => expect(el('[data-id="l"]').textContent).toContain("Rota"));
  });

  it("is in the Editing bar while there is something to take back, and leaves the keyboard on Done", async () => {
    const s = await mount();
    await press("Remove Quick links"); await press("Remove Clock and date");
    expect(tiles()).toEqual([]);
    await press("Undo", el(".bar"));
    expect(tiles()).toEqual(["c"]);
    await press("Undo", el(".bar"));
    expect(tiles()).toEqual(["c", "l"]);
    expect(btn("Undo", el(".bar"))).toBeUndefined();
    expect(document.activeElement?.textContent).toBe("Done");
    expect(s.canUndo.value).toBe(false);
  });

  it("answers to the keys, but leaves them alone in a text field and with nothing to take back", async () => {
    await mount();
    expect((await key({ key: "z", metaKey: true })).defaultPrevented).toBe(false);
    await press("Remove Clock and date");
    const search = el('input[aria-label="Search widgets"]');
    expect((await key({ key: "z", ctrlKey: true }, search)).defaultPrevented).toBe(false);
    expect(tiles()).toEqual(["l"]);
    expect((await key({ key: "z", ctrlKey: true })).defaultPrevented).toBe(true);
    expect(tiles()).toEqual(["c", "l"]);
    await key({ key: "Z", ctrlKey: true, shiftKey: true });
    expect(tiles()).toEqual(["l"]);
  });

  it("outside editing, the keys work only while the toast offers it", async () => {
    const s = await mount(false);
    await act(async () => { s.resize("l", "l"); s.did("Quick links: size L."); });
    await key({ key: "z", metaKey: true });
    expect(s.doc.value?.items[1]?.size).toBe("m");
    await act(async () => { s.resize("l", "l"); s.say("Something else."); });
    await key({ key: "z", metaKey: true });
    expect(s.doc.value?.items[1]?.size).toBe("l");
  });

  it("after Delete the keyboard goes to the widget that took its place", async () => {
    await mount();
    el('[data-id="c"]').focus();
    await key({ key: "Delete" }, el('[data-id="c"]'));
    expect(tiles()).toEqual(["l"]);
    expect(document.activeElement).toBe(el('[data-id="l"]'));
  });

  it("the offer makes way for a dialog opened over it", async () => {
    await mount();
    await press("Remove Clock and date");
    await act(async () => { modal.value = { t: "reset" }; });
    expect(root.querySelector(".mini-toast")).toBeNull();
    expect(btn("Undo", el(".bar"))).toBeDefined();
  });

  it("the toast waits while the pointer is on it", async () => {
    const s = await mount();
    vi.useFakeTimers();
    await act(async () => { s.remove("c"); s.did("Clock and date removed."); });
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(root.querySelector(".mini-toast")).not.toBeNull();
    await act(async () => { el(".toast-pos").dispatchEvent(new Event("pointerenter")); });
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(root.querySelector(".mini-toast")).not.toBeNull();
    await act(async () => { el(".toast-pos").dispatchEvent(new Event("pointerleave")); });
    await act(async () => { vi.advanceTimersByTime(8000); });
    expect(root.querySelector(".mini-toast")).toBeNull();
  });

  it("a reset can be taken back, and a dashboard the organisation fixed offers nothing", async () => {
    await mount();
    await act(async () => { modal.value = { t: "reset" }; });
    await vi.waitFor(() => { if (!btn("Use the default", document.body)) throw new Error("no dialog yet"); });
    await press("Use the default", document.body);
    expect(tiles()).not.toContain("l");
    await press("Undo", el(".mini-toast"));
    expect(tiles()).toEqual(["c", "l"]);
    render(null, root); store?.dispose();

    const s = await mount(false, host({ orgConfig: async () => ({ values: { layout: { items: ["builtin:clock"] }, layoutMode: "fixed" } }) }));
    await act(async () => { s.remove(s.doc.value?.items[0]?.id ?? ""); s.did("Clock and date removed."); });
    expect(el(".mini-toast").textContent).toContain("Your organisation sets this dashboard");
    expect(btn("Undo")).toBeUndefined();
  });
});
