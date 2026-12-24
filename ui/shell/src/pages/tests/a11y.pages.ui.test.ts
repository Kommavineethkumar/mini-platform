// @vitest-environment happy-dom
// What a screen reader is given on Mini's own pages: names, descriptions, headings, and what is said when a list changes.
import { workspaceEdit } from "../../state/workspaceEdit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { Button, Segmented, Select, Toggle } from "@mini/kit";
import type { ActivityEvent, ApprovalRequest, InstalledApp, WidgetInfo } from "@mini/types";
import { api } from "../../api/client";
import { apps, contexts } from "../../state/store";
import { must } from "../../testSupport";
import { ActivityPage } from "../activity";
import { invalidateLoadCache } from "../common/hooks";
import { SAID_AFTER_MS, SaidWhenSettled } from "../common/said";
import { Cap } from "../common/ui";
import { MapPage } from "../map";
import { ModelStep } from "../onboarding";
import { RequestsPage } from "../requests";
import { Setting } from "../settings/SettingsUi";
import { WidgetsPage } from "../widgets";

let root: HTMLElement;
beforeEach(() => {
  invalidateLoadCache();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); apps.value = []; contexts.value = null; vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); invalidateLoadCache(); });

const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const flush = async (n = 5) => { for (let i = 0; i < n; i++) await wait(1); };
const props = () => ({ params: {}, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }) as never;
const byIds = (el: Element, attr: string) => (el.getAttribute(attr) ?? "").split(" ").filter(Boolean).map((id) => must(root.querySelector(`[id="${id}"]`)).textContent).join(" ");
const headings = () => [...root.querySelectorAll("h1,h2,h3,h4")].map((x) => `${x.tagName.toLowerCase()} ${x.textContent}`);
const statuses = () => [...root.querySelectorAll('[role="status"]')].map((x) => x.textContent).filter(Boolean);
const type = (el: HTMLInputElement, text: string) => act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
const show = (v: ComponentChild) => act(() => { render(v, root); });

describe("a setting's row", () => {
  it("names a select nobody named after the setting and reads the line of explanation with it", () => {
    show(h(Setting, { title: "Start page", sub: "What Mini shows when it opens.", control: h(Select, { value: "a", options: [{ value: "a", label: "A" }], onChange: () => {} }) }));
    const select = must(root.querySelector("select"));
    expect(byIds(select, "aria-labelledby")).toBe("Start page");
    expect(byIds(select, "aria-describedby")).toBe("What Mini shows when it opens.");
  });
  it("tells which setting a bare Change button changes, and does not repeat a name that already says it", () => {
    show(h("div", {}, h(Setting, { title: "Talk shortcut", sub: "Hold to talk.", control: h(Button, { children: "Change" }) }), h(Setting, { title: "Show tips", control: h(Toggle, { on: true, label: "Show tips", onChange: () => {} }) })));
    const [change, toggle] = [...root.querySelectorAll("button")] as [HTMLButtonElement, HTMLButtonElement];
    expect(byIds(change, "aria-describedby")).toBe("Talk shortcut Hold to talk.");
    expect(toggle.hasAttribute("aria-describedby")).toBe(false);
  });
  it("describes a group of choices once, keeps a description a control has, and follows a line that comes and goes", () => {
    const row = (sub?: string) => h(Setting, { title: "Theme", sub, control: h(Segmented, { label: "Theme", value: "l", onChange: () => {}, items: [{ value: "l", label: "Light" }, { value: "d", label: "Dark" }] }) });
    show(row("Light or dark."));
    const group = must(root.querySelector('[role="tablist"]'));
    expect(byIds(group, "aria-describedby")).toBe("Light or dark.");
    expect(root.querySelectorAll('[role="tab"][aria-describedby]').length).toBe(0);
    show(row());
    expect(group.hasAttribute("aria-describedby")).toBe(false);
    show(h(Setting, { title: "Key", sub: "New line.", control: h("button", { type: "button", "aria-describedby": "own" }, "Go") }));
    expect(must(root.querySelector("button")).getAttribute("aria-describedby")).toBe("own");
  });
});

it("a caption over a part of a sheet is a heading", () => {
  show(h(Cap, {}, "Versions"));
  expect(headings()).toEqual(["h3 Versions"]);
});

it("a changing count is said once it settles, and an old one is never left behind", () => {
  vi.useFakeTimers();
  const say = (text: string) => show(h(SaidWhenSettled, { text }));
  const live = () => must(root.querySelector('[role="status"][aria-live="polite"]')).textContent;
  say("");
  for (const n of [9, 5, 2]) { say(`${n} results`); act(() => { vi.advanceTimersByTime(SAID_AFTER_MS / 2); }); expect(live()).toBe(""); }
  act(() => { vi.advanceTimersByTime(SAID_AFTER_MS); });
  expect(live()).toBe("2 results");
  say("");
  expect(live()).toBe("");
});

describe("Activity", () => {
  const ev = (i: number): ActivityEvent => ({ id: `ev_${i}`, at: Date.now() - i * 1000, actor: { kind: "user" }, kind: "action.invoke", appId: "dev.mini.notes", action: "notes.create.v1", summary: i % 2 ? `Made note ${i}` : `Opened board ${i}`, result: "ok", detail: {} }) as unknown as ActivityEvent;
  it("names its table and says how many events a search leaves", async () => {
    vi.spyOn(api, "activity").mockResolvedValue([ev(1), ev(2), ev(3)]);
    vi.spyOn(api, "activityStats").mockResolvedValue({ days: [{ date: "2026-05-04", count: 2 }, { date: "2026-05-05", count: 9 }], totals: {} });
    vi.spyOn(api, "agents").mockResolvedValue([]);
    show(h(ActivityPage, props()));
    await flush();
    expect(root.querySelector("table")?.getAttribute("aria-label")).toBe("Events");
    expect(statuses()).toEqual([]);
    expect(root.querySelector('[role="img"][aria-label^="Activity per day"]')?.getAttribute("aria-label")).toMatch(/^Activity per day, most on .*2026: 9 actions$/);
    type(must(root.querySelector<HTMLInputElement>('input[placeholder="Search activity"]')), "board");
    await wait(SAID_AFTER_MS + 60);
    expect(statuses()).toEqual(["1 event matches"]);
  });
});

it("Requests says what its count counts and gives the parts of a request headings", async () => {
  const r = { id: "req_1", kind: "action", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary: "Send the report", detail: {}, risk: "high", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user" } as unknown as ApprovalRequest;
  vi.spyOn(api, "requests").mockResolvedValue([r]);
  show(h(RequestsPage, props()));
  await flush();
  expect(must(root.querySelector("h1")).nextElementSibling?.textContent).toBe("1 waiting");
  expect(headings()).toContain("h2 Send the report");
  expect(headings()).toContain("h3 What happens if you allow");
});

it("Map's workspace button says what is in the workspace, and the panel has the workspace's name as its heading", async () => {
  contexts.value = { local: [{ id: "w", name: "Personal" }, { id: "x", name: "Side work" }], accounts: [], active: { workspace: "w" } } as never;
  apps.value = [{ id: "dev.t.notes", manifest: { name: "Notes", views: [{ id: "main", title: "Notes" }, { id: "tags", title: "Tags" }] } }] as never;
  vi.spyOn(api, "layout").mockImplementation(async (id) => ({ panes: id === "w" ? [{ appId: "dev.t.notes", viewId: "main" }, { appId: "dev.t.notes", viewId: "tags" }] : [] }) as never);
  show(h(MapPage, props()));
  await flush();
  expect([...root.querySelectorAll(".map-frame")].map((b) => b.getAttribute("aria-label"))).toEqual(["Show Personal, open now. 2 views: Notes; Notes, Tags", "Open Side work. Empty workspace"]);
  expect(headings()).toContain("h2 Personal");
  expect(headings()).toContain("h3 Views");
  expect([...root.querySelectorAll(".map-views .name")].map((n) => n.textContent)).toEqual(["Notes", "Notes · Tags"]);
  expect(root.querySelector(".map-new")?.textContent).toBe("New workspace");
  // Any personal workspace can be renamed or removed from its card, open or not.
  must(root.querySelector<HTMLElement>('[aria-label="More for Side work"]')).click();
  await flush();
  const row = must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "Rename…"));
  expect([...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent)).toEqual(["Rename…", "Remove…"]);
  row.click();
  expect(workspaceEdit.value).toEqual({ id: "x", kind: "rename" });
  workspaceEdit.value = null;
});

it("Widget gallery gives each card a heading, says a preview is a sample, and says how many match", async () => {
  const w = { id: "queue", title: "Needs you", action: "a.read", sizes: ["s", "m"], defaultSize: "s", refreshSec: 60, placements: ["sidebar", "dashboard"], preview: { kind: "metric", value: "3", caption: "Send the weekly report?" } };
  const app = { id: "dev.t.agent", version: "1.0.0", enabled: true, scope: { kind: "user" }, manifest: { id: "dev.t.agent", name: "Agent", views: [], widgets: [w], actions: [] } } as unknown as InstalledApp;
  apps.value = [app];
  vi.spyOn(api, "widgets").mockResolvedValue([{ ...w, key: "dev.t.agent/queue", appId: "dev.t.agent", appName: "Agent", icon: "", description: "" } as unknown as WidgetInfo]);
  vi.spyOn(api, "catalog").mockResolvedValue([]);
  show(h(WidgetsPage, props()));
  await flush();
  expect(headings()).toEqual(expect.arrayContaining(["h2 All widgets", "h3 Needs you"]));
  expect(must(root.querySelector(".wg-stage")).getAttribute("role")).toBe("img");
  // Picking a value is a radio group, not tabs that promise a panel.
  expect([...root.querySelectorAll('[role="radiogroup"]')].map((g) => `${g.getAttribute("aria-label")}: ${g.querySelector('[aria-checked="true"]')?.textContent}`)).toEqual(expect.arrayContaining(["Where a widget can go: All", "Preview Needs you as: Glass"]));
  expect(root.querySelector('[role="tab"]')).toBeNull();
  expect(must(root.querySelector(".wg-stage")).getAttribute("aria-label")).toMatch(/^Preview of Needs you with sample content, /);
  type(must(root.querySelector<HTMLInputElement>('input[placeholder="Search widgets"]')), "needs");
  await wait(SAID_AFTER_MS + 60);
  expect(statuses()).toEqual(["1 widget matches"]);
});

it("first run says which provider a key is for, and that connecting has started", async () => {
  vi.spyOn(api, "providers").mockResolvedValue([]);
  vi.spyOn(api, "detected").mockResolvedValue({ locked: false, agents: [], envProviders: [] } as never);
  vi.spyOn(api, "discoverProviders").mockResolvedValue({ runtimes: [{ kind: "ollama", label: "Ollama", baseUrl: "http://localhost", reachable: true, models: ["m1"] }] } as never);
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "autoConnectProvider").mockReturnValue(new Promise(() => {}));
  const c = { start: "me", next: vi.fn(), back: vi.fn(), toast: vi.fn(), navigate: vi.fn(), info: { index: 3, total: 5 } } as never;
  show(h(ModelStep, c));
  await flush();
  const add = [...root.querySelectorAll(".onb-prov button")].map((b) => b.getAttribute("aria-label"));
  expect(new Set(add).size).toBe(add.length);
  expect(add.every((n) => /^Add (key|local) for ./.test(n ?? ""))).toBe(true);
  const connect = must(root.querySelector<HTMLButtonElement>(".onb-act"));
  expect(connect.getAttribute("aria-label")).toBe("Connect Ollama");
  act(() => { connect.click(); });
  expect(must(root.querySelector(".onb-act")).getAttribute("aria-label")).toBe("Connecting Ollama…");
});
