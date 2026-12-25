// @vitest-environment happy-dom
// The setup steps under "What do you want to do?" (ui/FirstCard.tsx) and the pulse strip (kit MetricExplainer) on the Dashboard.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Store } from "../src/store";
import { App } from "../src/ui/App";
import { modal } from "../src/ui/ctx";
import { SETUP_DISMISSED_KEY, pulseMetrics, readSetup, setupSteps } from "../src/core/setup";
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
    async activity() { return [ev("a1", "user"), ev("a2", "agent"), ev("a3", "external", NOW - 60_000, "denied"), ev("a4", "app"), ev("old", "user", NOW - 2 * 86_400_000)]; },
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
    expect(readSetup(true, { asked: true })).toEqual({ dismissed: true, asked: true, explored: false, goals: [] });
    expect(readSetup("yes", "nope")).toEqual({ dismissed: false, asked: false, explored: false, goals: [] });
    expect(readSetup(false, { goals: ["write", 3, "write"] }).goals).toEqual(["write"]);
  });

  it("puts what it can read first, and offers what it cannot read as a link that is never counted", () => {
    const flags = readSetup(false, null);
    const steps = setupSteps({ flags, inOrg: false, model: false });
    expect(steps.map((x) => [x.id, x.done, x.known])).toEqual([["model", false, true], ["agent", false, true], ["recovery", false, false], ["team", false, false], ["engine", false, false]]);
    expect(steps.map((x) => (x.open?.params as { section?: string } | undefined)?.section)).toEqual(["models", undefined, "privacy", "accounts", "engine"]);
    for (const x of steps.filter((y) => y.open)) expect(x.open).toMatchObject({ app: "core", view: "settings" });
    // No Agent to ask, or one too old to say: the model is a link too.
    expect(setupSteps({ flags, inOrg: false, model: null }).filter((x) => x.known).map((x) => x.id)).toEqual(["agent"]);
  });

  it("ticks the model from the Agent's word and the agent step from runs, activity or an ask from here", () => {
    const flags = readSetup(false, null);
    const done = (i: Partial<Parameters<typeof setupSteps>[0]>) => Object.fromEntries(setupSteps({ flags, inOrg: false, ...i }).map((x) => [x.id, x.done]));
    expect(done({ model: true }).model).toBe(true);
    expect(done({ runs: [{ id: "r", status: "done" }] }).agent).toBe(true);
    expect(done({ runs: [] }).agent).toBe(false);
    expect(done({ activity: [ev("a", "agent")] }).agent).toBe(true);
    expect(done({ activity: [ev("u", "user")] }).agent).toBe(false);
    expect(done({ flags: { ...flags, asked: true } }).agent).toBe(true);
  });

  it("breaks the pulse down by kind, by tile type, and by who did something today: what apps do by themselves is not counted", () => {
    const d = doc({ items: [...doc().items, { id: "c", ref: { t: "custom", id: "c1" }, size: "m" }] });
    const [needs, widgets, activity] = pulseMetrics(d, { requests: { ok: true, requests: [req("r1"), req("r2", "question", "high")] }, activity: [ev("a1", "user"), ev("a2", "agent"), ev("x", "user", NOW - 2 * 86_400_000)], at: NOW }, NOW);
    expect(needs).toMatchObject({ value: 2, status: "danger" });
    expect(needs.parts.map((p) => [p.label, p.value])).toEqual([["Approvals", 1], ["Questions", 1], ["High risk", 1]]);
    expect(widgets.value).toBe(3);
    expect(widgets.parts.map((p) => [p.label, p.value])).toEqual([["Built in", 2], ["Custom", 1]]);
    expect(activity).toMatchObject({ value: 2, status: "agent" });
    expect(activity.parts.map((p) => [p.label, p.value, p.share])).toEqual([["You", 1, 0.5], ["Agents", 1, 0.5]]);
    const none = pulseMetrics(d, null, NOW);
    expect(none.map((m) => m.value)).toEqual([null, 3, null]);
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
    await act(() => { needs.focus(); needs.click(); });
    expect(needs.getAttribute("aria-expanded")).toBe("true");
    const region = strip.querySelector<HTMLElement>('section[aria-label="Needs you breakdown"]')!;
    expect(region.hidden).toBe(false);
    expect(region.textContent).toContain("Approvals");
    expect(region.textContent).toContain("Questions");
    expect(region.textContent).toContain("High risk");
    // The breakdown is words only, so the pill still has the keyboard.
    await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(needs.getAttribute("aria-expanded")).toBe("false");
    expect(region.hidden).toBe(true);
    expect(document.activeElement).toBe(needs);
    // Activity's breakdown names who acted today and what was refused
    await act(() => { pills[1].click(); });
    const actRegion = strip.querySelector<HTMLElement>('section[aria-label="Activity breakdown"]')!;
    expect(actRegion.textContent).toContain("Agents");
    expect(actRegion.textContent).toContain("Not allowed or failed");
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

  it("over a Recent activity tile the count shows only when something failed, or while editing", async () => {
    const { kv } = memKv([[SETUP_DISMISSED_KEY, true]]);
    const told = { ...doc(), items: [...doc().items, { id: "a1", ref: { t: "builtin" as const, id: "activity" }, size: "l" as const }] };
    const chip = () => root.querySelector('[aria-label="Workspace pulse"]')?.textContent?.includes("Activity") ?? false;
    const calm = await mount(host({ requests: async () => ({ ok: true, requests: [] }), activity: async () => [ev("e1", "user")] }), kv, told);
    expect(chip()).toBe(false);
    await act(() => { calm.editing.value = true; });
    expect(chip()).toBe(true);
    calm.dispose();
    const failed = await mount(host({ requests: async () => ({ ok: true, requests: [] }), activity: async () => [ev("e1", "user"), ev("e2", "agent", NOW - 60_000, "denied")] }), memKv([[SETUP_DISMISSED_KEY, true]]).kv, told);
    expect(chip()).toBe(true);
    failed.dispose();
  });

  it("hides the whole strip when nothing is above zero", async () => {
    const { kv } = memKv([[SETUP_DISMISSED_KEY, true]]);
    const s = await mount(host({ requests: async () => ({ ok: true, requests: [] }), activity: async () => [] }), kv, doc());
    expect(root.querySelector('[aria-label="Workspace pulse"]')).toBeNull();
    s.dispose();
  });
});
