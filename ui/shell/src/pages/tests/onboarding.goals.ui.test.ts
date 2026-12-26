// @vitest-environment happy-dom
// "What do you want to do first?" on the last step of setup: a goal can be picked while the starter apps are still going in,
// its own apps go first (also ones outside the starter pack), and it opens side by side as soon as they are here.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CatalogEntry } from "@mini/types";
import { api } from "../../api/client";
import { resetBundledAppsForTest } from "../../state/bundledApps";
import { emptyLayout } from "../../state/layout";
import { apps, firstRunFocusAgent, layout, onboarded } from "../../state/store";
import { must } from "../../testSupport";
import { Done, OnboardingPage } from "../onboarding";
import { DEFAULT_APPS, PROGRESS_KEY } from "../onboarding/logic";

const entry = (id: string): CatalogEntry => ({ packageId: `dev.mini.${id}`, version: "1.0.0", name: must(id[0]).toUpperCase() + id.slice(1), publisher: "Mini", description: "", category: "other", scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local" });
const shellApp = (id: string) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { id, name: id, version: "1.0.0", category: "x", capabilities: [], actions: [], entry: { ui: "index.html" }, views: [{ id: "main", title: id, slots: ["pane", "full-page"], default: "pane" }] } });

let root: HTMLDivElement;
let here: string[];
let order: string[];
let ends: Map<string, { ok: () => void; no: (m: string) => void }>;
const settle = async (ms = 10) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const goalButton = (id: string) => must(document.querySelector<HTMLButtonElement>(`[data-goal="${id}"]`));
const press = async (el: HTMLElement) => { await act(() => { el.click(); }); await settle(); };
const finishInstall = async (id: string) => { must(ends.get(`dev.mini.${id}`)).ok(); await settle(); };
const open = () => layout.value.items.map((i) => [i.appId, i.params ?? null]);

beforeEach(async () => {
  localStorage.clear();
  resetBundledAppsForTest();
  here = []; order = []; ends = new Map();
  apps.value = []; layout.value = emptyLayout(); onboarded.value = false; firstRunFocusAgent.value = false;
  vi.stubGlobal("WebSocket", class { close() {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes("/api/v1/apps") ? here.map(shellApp) : []), { headers: { "Content-Type": "application/json" } })));
  vi.spyOn(api, "catalog").mockResolvedValue([...DEFAULT_APPS, "reader", "schedule", "focus", "canvas"].map(entry));
  vi.spyOn(api, "providers").mockResolvedValue([]);
  vi.spyOn(api, "detected").mockResolvedValue({ locked: false, agents: [], envProviders: [] });
  vi.spyOn(api, "install").mockImplementation((source) => {
    const id = (source as { packageId: string }).packageId;
    order.push(id);
    return new Promise((ok, no) => ends.set(id, { ok: () => { here.push(id); ok({ status: "installed", app: { id } } as never); }, no: (m) => no(new Error(m)) }));
  });
  root = document.body.appendChild(document.createElement("div"));
  await act(() => { render(h(Done, { start: "me", express: true, next: vi.fn(), back: vi.fn(), toast: vi.fn(), navigate: vi.fn(), info: { index: 1, total: 1 } }), root); });
  await settle();
});
afterEach(() => { render(null, root); root.remove(); apps.value = []; layout.value = emptyLayout(); onboarded.value = false; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("asks while the starter apps are still going in: six goals in sight, the rest behind More, arrows move", async () => {
  expect(root.textContent).toContain("What do you want to do first?");
  expect(root.textContent).toContain("Adding your starter apps, 0 of 13");
  expect(root.querySelectorAll("[data-goal]")).toHaveLength(6);
  expect(document.activeElement).toBe(goalButton("write"));
  await act(() => { goalButton("write").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(document.activeElement).toBe(goalButton("week"));
  expect(root.querySelector("[data-onb-primary]")).toBe(goalButton("week"));
  await press(must(root.querySelector<HTMLButtonElement>("[data-goals-more]")));
  // Without the small everyday apps in the catalogue: the five that are left, all from one group, so no heading.
  expect(root.querySelectorAll("[data-goal]")).toHaveLength(10);
  expect(root.querySelector("h3")).toBeNull();
  expect(document.activeElement).toBe(root.querySelectorAll("[data-goal]")[6]);
});

it("keeps the goals where they are while the starter apps go in: what stands above them is there from the start", async () => {
  const above = () => root.querySelector("[data-recovery]");
  const others = () => [...root.querySelectorAll("button")].some((b) => b.textContent?.includes("Bring things from other apps"));
  expect(others()).toBe(true);
  const before = above();
  await finishInstall("dashboard");
  expect(others()).toBe(true);
  expect(!!above()).toBe(!!before);
});

it("puts a goal's apps first and opens them side by side before the rest are in", async () => {
  await press(goalButton("read"));
  expect(goalButton("read").textContent).toContain("Getting Reader and Notes ready");
  // Said as well as shown: the button that has the keyboard changed its words.
  expect([...root.querySelectorAll('[role="status"]')].map((x) => x.textContent)).toContain("Getting Reader and Notes ready");
  expect(order).toHaveLength(3);
  await finishInstall("dashboard");
  await finishInstall("browser");
  expect(order.slice(3)).toEqual(["dev.mini.reader", "dev.mini.notes"]);
  await finishInstall("reader");
  expect(onboarded.value).toBe(false);
  await finishInstall("notes");
  expect(open()).toEqual([["dev.mini.reader", { startWith: "sample", path: "mini:reading-in-mini.pdf" }], ["dev.mini.notes", { startWith: "note", title: "Notes from my reading" }]]);
  expect(onboarded.value).toBe(true);
  expect(firstRunFocusAgent.value).toBe(true);
  expect(localStorage.getItem(PROGRESS_KEY)).toBeNull();
});

it("says so when a goal's app cannot be added, and trying again works", async () => {
  await press(goalButton("week"));
  await finishInstall("dashboard");
  must(ends.get("dev.mini.schedule")).no("The disk is full.");
  await settle();
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("Schedule could not be added, so “Plan my week” cannot open yet.");
  expect(onboarded.value).toBe(false);
  await press(goalButton("week"));
  await finishInstall("browser");
  await finishInstall("schedule");
  expect(open()).toEqual([["dev.mini.schedule", { startWith: "week" }]]);
});

it("Just look around opens the Dashboard as soon as that one is in", async () => {
  const look = must([...root.querySelectorAll("button")].find((b) => b.textContent === "Just look around"));
  await press(look);
  expect(onboarded.value).toBe(false);
  await finishInstall("dashboard");
  expect(open()).toEqual([["dev.mini.dashboard", null]]);
  expect(onboarded.value).toBe(true);
});

it("reads the heading out again when the goals take the place of the first one", async () => {
  render(null, root);
  localStorage.setItem(PROGRESS_KEY, JSON.stringify({ v: 1, start: "me", step: "done", express: true }));
  await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {} } as never), root); });
  await settle();
  expect(root.querySelector("h1")?.textContent).toBe("What do you want to do first?");
  expect(root.querySelector("[data-onb-announce]")?.textContent).toBe("What do you want to do first?");
});
