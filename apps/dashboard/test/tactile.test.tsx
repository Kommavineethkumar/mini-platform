// @vitest-environment happy-dom
// The first-run checklist (kit SetupChecklistCard) and the pulse strip (kit MetricExplainer) on the Dashboard.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Store } from "../src/store";
import { App } from "../src/ui/App";
import { modal } from "../src/ui/ctx";
import { SETUP_DISMISSED_KEY, SETUP_PROGRESS_KEY, pulseMetrics, readSetup, setupSteps } from "../src/core/setup";
import type { ActivityRow, HostApi, PendingRequest } from "../src/client";
import type { Doc } from "../src/core/types";
import { DOC_KEY } from "../src/core/doc";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); modal.value = null; });

const NOW = new Date(2026, 10, 11, 15, 0).getTime();
const req = (id: string, kind = "action", risk: PendingRequest["risk"] = "low"): PendingRequest => ({ id, kind, summary: `Request ${id}`, risk, createdAt: NOW });
const ev = (id: string, actorKind: string, at = NOW - 60_000, result = "ok"): ActivityRow => ({ id, at, kind: "action", summary: id, result, actorKind });

function host(over: Partial<HostApi> = {}): HostApi {
  return {
    async widgets() { return { decls: [], source: "widgets" }; }, async actions() { return []; },
    async invokeRead() { return {}; }, async invokePerson() { return {}; },
    async activity() { return [ev("a1", "user"), ev("a2", "agent"), ev("a3", "app", NOW - 60_000, "denied"), ev("old", "user", NOW - 2 * 86_400_000)]; },
    async requests() { return { ok: true, requests: [req("r1"), req("r2", "question", "high")] }; },
    async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
    appIconUrl: () => "", openView: vi.fn(), async askAgent() { return "intent"; }, toast: vi.fn(), ...over,
  };
}
function memKv(init: [string, unknown][] = []) {
  const m = new Map<string, unknown>(init);
  return { m, kv: { async get(k: string) { return m.get(k) ?? null; }, async set(k: string, v: unknown) { m.set(k, v); }, async delete(k: string) { m.delete(k); } } };
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const btn = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const card = () => root.querySelector<HTMLElement>("section.mk-setup");
/** The checklist card and one of its rows, failing the test when either is missing. */
const cardEl = (): HTMLElement => { const c = card(); if (!c) throw new Error("no setup card"); return c; };
const item = (id: string): HTMLElement => { const li = cardEl().querySelector<HTMLElement>(`li[data-id="${id}"]`); if (!li) throw new Error(`no ${id} row`); return li; };

async function mount(h: HostApi, kv: ReturnType<typeof memKv>["kv"], doc?: Doc, inOrg = false) {
  if (doc) await kv.set(DOC_KEY, doc);
  const s = new Store({ host: h, kv, now: () => NOW, inOrg: () => inOrg });
  s.minute.value = NOW;
  await s.load();
  await act(async () => { render(<App store={s} />, root); });
  await settle();
  return s;
}

const doc = (over: Partial<Doc> = {}): Doc => ({ v: 1, items: [{ id: "g", ref: { t: "builtin", id: "greeting" }, size: "xl" }, { id: "n", ref: { t: "builtin", id: "needs-you" }, size: "l" }], customs: {}, edited: false, seeded: [], ...over });

describe("setup steps and pulse (pure)", () => {
  it("reads saved flags leniently", () => {
    expect(readSetup(true, { asked: true })).toEqual({ dismissed: true, asked: true, explored: false });
    expect(readSetup("yes", "nope")).toEqual({ dismissed: false, asked: false, explored: false });
  });

  it("lists the five first-run steps in setup's order, each with the Settings page it opens", () => {
    const steps = setupSteps({ flags: readSetup(false, null), inOrg: false });
    expect(steps.map((x) => [x.id, x.done, x.known])).toEqual([["recovery", false, false], ["model", false, false], ["engine", false, false], ["team", false, true], ["agent", false, true]]);
    expect(steps.map((x) => x.open?.params)).toEqual([{ section: "privacy", row: "recovery-key" }, { section: "models", row: "providers" }, { section: "engine", row: "default-engine" }, { section: "accounts", row: "connect-portal" }, undefined]);
    for (const x of steps.filter((y) => y.open)) expect(x.open).toMatchObject({ app: "core", view: "settings" });
    // What the Dashboard cannot read never ticks, and says where to look.
    for (const x of steps.filter((y) => !y.known)) expect(x.detail).toMatch(/Settings, .* shows/);
  });

  it("ticks the team step from the workspace and the agent step from runs, activity or an ask from here", () => {
    const flags = readSetup(false, null);
    const done = (i: Partial<Parameters<typeof setupSteps>[0]>) => Object.fromEntries(setupSteps({ flags, inOrg: false, ...i }).map((x) => [x.id, x.done]));
    expect(done({ inOrg: true }).team).toBe(true);
    expect(done({ runs: [{ id: "r", status: "done" }] }).agent).toBe(true);
    expect(done({ runs: [] }).agent).toBe(false);
    expect(done({ activity: [ev("a", "agent")] }).agent).toBe(true);
    expect(done({ activity: [ev("u", "user")] }).agent).toBe(false);
    expect(done({ flags: { ...flags, asked: true } }).agent).toBe(true);
    // Nothing the Dashboard sees ticks the three it cannot read.
    const all = done({ inOrg: true, runs: [{}], flags: { dismissed: false, asked: true, explored: true } });
    expect([all.recovery, all.model, all.engine]).toEqual([false, false, false]);
  });

  it("breaks the pulse down by kind, by tile type, and by who acted today", () => {
    const d = doc({ items: [...doc().items, { id: "c", ref: { t: "custom", id: "c1" }, size: "m" }] });
    const [needs, widgets, activity] = pulseMetrics(d, { requests: { ok: true, requests: [req("r1"), req("r2", "question", "high")] }, activity: [ev("a1", "user"), ev("a2", "agent"), ev("x", "user", NOW - 2 * 86_400_000)], at: NOW }, NOW);
    expect(needs).toMatchObject({ value: 2, status: "danger" });
    expect(needs.parts.map((p) => [p.label, p.value])).toEqual([["Approvals", 1], ["Questions", 1], ["High risk", 1]]);
    expect(widgets.value).toBe(3);
    expect(widgets.parts.map((p) => [p.label, p.value])).toEqual([["Built in", 2], ["Custom", 1]]);
    expect(activity).toMatchObject({ value: 2, status: "agent" });
    expect(activity.parts.map((p) => [p.label, p.value, p.share])).toEqual([["You", 1, 0.5], ["Agents", 1, 0.5], ["Apps", 0, 0]]);
    const none = pulseMetrics(d, null, NOW);
    expect(none.map((m) => m.value)).toEqual([null, 3, null]);
  });
});

describe("SetupChecklistCard on the Dashboard", () => {
  it("shows the five steps with progress near the top, the agent ticked from host activity", async () => {
    const { kv } = memKv();
    const s = await mount(host(), kv, doc());
    expect(card()).toBeTruthy();
    expect(cardEl().textContent).toContain("Finish setting up");
    expect(cardEl().textContent).toContain("1 of 5 ready");
    expect([...cardEl().querySelectorAll("li")].map((li) => li.dataset.id)).toEqual(["recovery", "model", "engine", "team", "agent"]);
    expect(item("agent").classList.contains("done")).toBe(true);
    // it comes before the grid
    const grid = root.querySelector(".scroll")!.children;
    expect([...grid].findIndex((e) => e.classList.contains("setup-wrap"))).toBeLessThan([...grid].length - 1);
    s.dispose();
  });

  it("each Open goes to its Settings page through the shell", async () => {
    const { kv } = memKv();
    const h = host();
    const s = await mount(h, kv, doc());
    const opens = [...cardEl().querySelectorAll<HTMLButtonElement>("li button")].filter((b) => b.textContent === "Open");
    expect(opens.length).toBe(4);
    for (const b of opens) await act(() => { b.click(); });
    expect((h.openView as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0].params)).toEqual([
      { section: "privacy", row: "recovery-key" }, { section: "models", row: "providers" }, { section: "engine", row: "default-engine" }, { section: "accounts", row: "connect-portal" },
    ]);
    expect(h.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "core", view: "settings" }));
    s.dispose();
  });

  it("Ask focuses the Greeting's ask box; without one it opens the Agent and counts as done", async () => {
    const { kv, m } = memKv();
    const h = host({ async activity() { return [ev("a1", "user")]; } });
    const s = await mount(h, kv, doc());
    await act(() => { btn("Ask")!.click(); });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Ask the Agent, or write something down");
    expect(h.openView).not.toHaveBeenCalled();
    s.dispose();
    render(null, root);
    const s2 = await mount(h, kv, doc({ items: [{ id: "n", ref: { t: "builtin", id: "needs-you" }, size: "l" }] }));
    await act(() => { btn("Ask")!.click(); });
    await settle();
    expect(h.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.agent", view: "panel" }));
    expect(m.get(SETUP_PROGRESS_KEY)).toEqual({ asked: true, explored: false });
    expect(item("agent").classList.contains("done")).toBe(true);
    s2.dispose();
  });

  it("opening the widget gallery is still remembered", async () => {
    const { kv, m } = memKv();
    const s = await mount(host(), kv, doc());
    await act(() => { modal.value = { t: "gallery" }; });
    await settle();
    expect(m.get(SETUP_PROGRESS_KEY)).toEqual({ asked: false, explored: true });
    s.dispose();
  });

  it("Dismiss hides it and it stays hidden next time", async () => {
    const { kv, m } = memKv();
    const s = await mount(host(), kv, doc());
    await act(() => { root.querySelector<HTMLButtonElement>('button[aria-label="Dismiss setup"]')!.click(); });
    await settle();
    expect(card()).toBeNull();
    expect(m.get(SETUP_DISMISSED_KEY)).toBe(true);
    s.dispose();
    render(null, root);
    const s2 = await mount(host(), kv, doc());
    expect(card()).toBeNull();
    s2.dispose();
  });

  it("ticks Invite your team in an organisation's workspace, fixed team layout or not", async () => {
    const { kv } = memKv();
    const s = await mount(host({ requests: async () => ({ ok: false, reason: "forbidden", message: "no" }), orgConfig: async () => ({ values: { layout: { items: ["builtin:clock"] }, layoutMode: "fixed" } }) }), kv, undefined, true);
    expect([...cardEl().querySelectorAll("li")].map((li) => li.dataset.id)).toEqual(["recovery", "model", "engine", "team", "agent"]);
    expect(item("team").classList.contains("done")).toBe(true);
    expect(item("team").textContent).toContain("This workspace belongs to a team.");
    s.dispose();
  });
});

describe("MetricExplainer pulse strip", () => {
  it("shows live counts and opens a breakdown, which Escape closes", async () => {
    const { kv } = memKv([[SETUP_DISMISSED_KEY, true]]);
    const s = await mount(host(), kv, doc());
    const strip = root.querySelector('[role="group"][aria-label="Workspace pulse"]')!;
    expect(strip).toBeTruthy();
    const pills = [...strip.querySelectorAll<HTMLButtonElement>("button.mk-metric-pill")];
    // At rest the widget count stays out of the way; it shows while editing.
    expect(pills.map((p) => p.textContent)).toEqual([expect.stringContaining("Needs you2"), expect.stringContaining("Activity3")]);
    const needs = pills[0];
    expect(needs.getAttribute("aria-expanded")).toBe("false");
    await act(() => { needs.click(); });
    expect(needs.getAttribute("aria-expanded")).toBe("true");
    const region = strip.querySelector<HTMLElement>('[role="region"][aria-label="Needs you breakdown"]')!;
    expect(region.hidden).toBe(false);
    expect(region.textContent).toContain("Approvals");
    expect(region.textContent).toContain("Questions");
    expect(region.textContent).toContain("High risk");
    await act(() => { region.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(needs.getAttribute("aria-expanded")).toBe("false");
    expect(region.hidden).toBe(true);
    expect(document.activeElement).toBe(needs);
    // Activity's breakdown names who acted today and what was refused
    await act(() => { pills[1].click(); });
    const actRegion = strip.querySelector<HTMLElement>('[role="region"][aria-label="Activity breakdown"]')!;
    expect(actRegion.textContent).toContain("Agents");
    expect(actRegion.textContent).toContain("Denied or failed");
    await act(() => { s.editing.value = true; });
    const editingPills = [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Workspace pulse"] button.mk-metric-pill')];
    expect(editingPills.map((p) => p.textContent)).toEqual([expect.stringContaining("Needs you2"), expect.stringContaining("Widgets2"), expect.stringContaining("Activity3")]);
    s.dispose();
  });

  it("refreshing re-reads the pulse", async () => {
    const { kv } = memKv([[SETUP_DISMISSED_KEY, true]]);
    let n = 1;
    const s = await mount(host({ requests: async () => ({ ok: true, requests: Array.from({ length: n }, (_, i) => req(`r${i}`)) }) }), kv, doc());
    const needs = () => root.querySelector<HTMLButtonElement>("button.mk-metric-pill")!;
    expect(needs().textContent).toContain("Needs you1");
    n = 3;
    await act(() => { btn("Refresh")!.click(); });
    await settle();
    expect(needs().textContent).toContain("Needs you3");
    s.dispose();
  });

  it("a metric it cannot read stays out of the strip instead of showing a dash", async () => {
    const { kv } = memKv([[SETUP_DISMISSED_KEY, true]]);
    const s = await mount(host({ requests: async () => ({ ok: false, reason: "forbidden", message: "Dashboard may not list requests yet." }) }), kv, doc());
    const strip = root.querySelector('[aria-label="Workspace pulse"]')!;
    expect(strip.textContent).not.toContain("Needs you");
    expect(strip.textContent).not.toContain("—");
    expect(strip.textContent).toContain("Activity3");
    s.dispose();
  });

  it("hides the whole strip when nothing is above zero", async () => {
    const { kv } = memKv([[SETUP_DISMISSED_KEY, true]]);
    const s = await mount(host({ requests: async () => ({ ok: true, requests: [] }), activity: async () => [] }), kv, doc());
    expect(root.querySelector('[aria-label="Workspace pulse"]')).toBeNull();
    s.dispose();
  });
});
