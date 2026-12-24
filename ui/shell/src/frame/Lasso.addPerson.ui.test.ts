// @vitest-environment happy-dom
// "Add to People" on the card beside a selection: there for someone's contact details while People is on, straight to People on
// its press, never for a private selection, and behind More… when the card is full. Everyone here is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { api } from "../api/client";
import * as client from "../api/client";
import { closeLasso, lassoPrefs, lassoSelection, setLassoSelection } from "../state/lasso";
import { DEFAULT_PREFS, moveAction, newAction, type LassoAction } from "../state/lassoActions";
import type { ShellLayout } from "../state/layout";
import { apps, focusedId, layout, winW } from "../state/store";
import { AppFrame } from "./AppFrame";
import { frameById } from "./bridge";
import { intentAsk } from "./IntentChooser";
import { Lasso } from "./Lasso";

const NOTES = "dev.mini.notes", PEOPLE = "dev.mini.people";
const USUAL = ["Summarize", "Translate", "Explain", "Copy", "Search the web", "Save to Notes", "Ask the Agent"];
const ASHA = "Asha Rao\nNorthwind Studio\n+91 98765 43210\nasha@example.com";
const app = (id: string, name: string, o: Record<string, unknown> = {}) => ({
  id, version: "1.0.0", enabled: true, manifest: { name, entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [], ...o },
}) as unknown as InstalledApp;
const notes = app(NOTES, "Notes"), people = app(PEOPLE, "People", { intents: [{ intent: "share.text", title: "Add to People", view: "main" }] });
const install = (...list: InstalledApp[]) => { apps.value = list as never; };

let root: HTMLElement;
let calls: { method: string; path: string; body?: { handler?: string; from?: string; intent?: string; data?: { text?: string } } }[];
beforeEach(() => {
  vi.useFakeTimers();
  root = document.createElement("div"); document.body.append(root);
  calls = [];
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = String(url).replace("http://localhost", "");
    calls.push({ method: init.method ?? "GET", path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const handlers = [
      { id: "dev.mini.notes/view:capture", appId: NOTES, appName: "Notes", title: "Save to Notes", kind: "view", view: "capture", icon: "/i" },
      { id: "dev.mini.people/view:main", appId: PEOPLE, appName: "People", title: "Add to People", kind: "view", view: "main", icon: "/i" },
    ];
    return new Response(JSON.stringify(path.startsWith("/api/v1/intents?") ? { handlers } : { ok: true, status: "opened" }), { status: 200 });
  }));
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({ postMessage: () => {} } as unknown as Window);
  vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "token_0123456789" } as never);
  vi.spyOn(api, "settings").mockResolvedValue({});
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  lassoPrefs.value = DEFAULT_PREFS;
  install(notes, people);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); closeLasso(); apps.value = []; layout.value = { mode: 1, items: [] } as ShellLayout; focusedId.value = null;
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const wait = () => act(() => { vi.advanceTimersByTime(500); });
const rows = () => [...document.querySelectorAll<HTMLElement>('.ls [role="option"]')];
const labels = () => rows().map((r) => r.textContent?.trim());
const press = async (label: string) => { await act(async () => { rows().find((r) => r.textContent?.trim() === label)?.click(); await vi.advanceTimersByTimeAsync(50); }); };
const select = (text = ASHA, from = NOTES) => {
  act(() => render(h(Lasso, {}), root));
  act(() => setLassoSelection({ app: from, appName: "Notes", kind: "text", text, rect: { x: 0, y: 0, w: 10, h: 10 }, item: "n1", title: "Ideas" }));
  wait();
};
const own = (n: number): LassoAction[] => {
  const out: LassoAction[] = [];
  for (let i = 0; i < n; i++) out.push({ ...newAction(out), label: `Mine ${i + 1}` });
  return out;
};
/** The card with `n` of the person's own shortcuts before "Add to People", which comes last as it does at first. */
const withOwn = (n: number) => { lassoPrefs.value = { ...DEFAULT_PREFS, actions: [...DEFAULT_PREFS.actions.slice(0, -1), ...own(n), ...DEFAULT_PREFS.actions.slice(-1)] }; };

describe("when it shows", () => {
  it("comes after the usual rows for someone's details, and not for other text", () => {
    select();
    expect(labels()).toEqual([...USUAL, "Add to People"]);
    act(() => setLassoSelection({ app: NOTES, kind: "text", text: "Order 9876543210 has shipped", rect: { x: 0, y: 0, w: 10, h: 10 } }));
    wait();
    expect(labels()).toEqual(USUAL);
  });

  it("is not there without People, with People off, in People itself, or once switched off in Settings", () => {
    install(notes);
    select();
    expect(labels()).toEqual(USUAL);
    act(() => install(notes, { ...people, enabled: false } as InstalledApp));
    expect(labels()).toEqual(USUAL);
    act(() => install(notes, people));
    expect(labels()).toContain("Add to People");
    act(() => { lassoPrefs.value = { ...DEFAULT_PREFS, actions: DEFAULT_PREFS.actions.map((a) => (a.id === "add-person" ? { ...a, enabled: false } : a)) }; });
    expect(labels()).toEqual(USUAL);
    act(() => { lassoPrefs.value = DEFAULT_PREFS; closeLasso(); });
    select(ASHA, PEOPLE);
    expect(labels()).toEqual(USUAL);
  });
});

describe("the press", () => {
  it("goes straight to People with the text, and tells no app before it", async () => {
    select();
    expect(calls).toEqual([]);
    await press("Add to People");
    expect(intentAsk.value).toBeNull();
    const sent = calls.filter((c) => c.path === "/api/v1/intents/deliver");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toMatchObject({ from: NOTES, intent: "share.text", handler: "dev.mini.people/view:main", data: { text: ASHA } });
    expect(lassoSelection.value).toBeNull();
  });
});

describe("a full card", () => {
  it("shows it whole up to ten rows", () => {
    withOwn(2);
    select();
    expect(labels()).toEqual([...USUAL, "Mine 1", "Mine 2", "Add to People"]);
  });

  it("keeps every row where it was and puts it behind More…, in place, with the keyboard still on it", async () => {
    withOwn(3);
    select();
    const full = [...USUAL, "Mine 1", "Mine 2", "Mine 3"];
    expect(labels()).toEqual([...full, "More…"]);
    act(() => rows().at(-1)?.focus());
    await press("More…");
    expect(labels()).toEqual([...full, "Add to People"]);
    expect(document.activeElement).toBe(rows().at(-1));
    expect(calls).toEqual([]);
    await press("Add to People");
    expect(calls.filter((c) => c.path === "/api/v1/intents/deliver")).toHaveLength(1);
  });

  it("has no More… for text about nobody, and leaves the row where the person moved it", () => {
    withOwn(3);
    select("Just some words");
    expect(labels()).toEqual([...USUAL, "Mine 1", "Mine 2", "Mine 3"]);
    act(() => { closeLasso(); lassoPrefs.value = moveAction(lassoPrefs.value, "add-person", 0); });
    select();
    expect(labels()).toEqual(["Add to People", ...USUAL, "Mine 1", "Mine 2", "Mine 3"]);
  });
});

describe("what an app reports", () => {
  const report = (msg: Record<string, unknown>) => { act(() => { frameById("n1")?.handler({ type: "selection", ...msg } as never); }); wait(); };
  it("offers it for an ordinary selection, and shows nothing for a private one, even with its text", async () => {
    layout.value = { mode: 1, items: [{ id: "n1", appId: NOTES, viewId: "main", slot: "pane" }] } as ShellLayout; winW.value = 1600; focusedId.value = "n1";
    await act(async () => { render([h(AppFrame, { item: layout.value.items[0], app: notes as never } as never), h(Lasso, {})], root); await vi.advanceTimersByTimeAsync(10); });
    report({ text: ASHA });
    expect(labels()).toContain("Add to People");
    report({ text: ASHA, private: true });
    expect(document.querySelector(".ls")).toBeNull();
    expect(lassoSelection.value).toBeNull();
    // A password field is reported as no selection (sdk/js/src/selection.ts).
    report({ text: "" });
    expect(document.querySelector(".ls")).toBeNull();
    expect(calls.filter((c) => c.path.startsWith("/api/v1/intents"))).toEqual([]);
  });
});
