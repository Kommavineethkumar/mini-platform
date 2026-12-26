// @vitest-environment happy-dom
// What it can touch, round one hundred and twelve, on screen: a tile whose area was taken back shows one calm line with Open in
// Library in place of Couldn't refresh and Retry, and reads again once it is back.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Store } from "../src/store";
import { App } from "../src/ui/App";
import { modal } from "../src/ui/ctx";
import { DOC_KEY } from "../src/core/doc";
import { ACTIVITY_CAP, INVOKE_CAP } from "../src/core/accessTaken";
import type { HostApi, HostWidget } from "../src/client";
import type { Doc, WidgetDecl } from "../src/core/types";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); modal.value = null; });

const NOW = new Date(2026, 11, 13, 15, 32).getTime();
const decl: WidgetDecl = { appId: "dev.mini.sysmon", appName: "System Monitor", id: "cpu", title: "System use", action: "sysmon.cpu.v1", sizes: ["s", "m"], defaultSize: "m", refreshSec: 30 };
const refused = () => Object.assign(new Error("Dashboard has not been allowed to use actions.invoke."), { code: "capability_not_granted" });

function host(over: Partial<HostApi> = {}) {
  let answer: () => Promise<HostWidget> = async () => ({ status: "ok", data: { kind: "metric", title: "System use", value: 42, unit: "%" }, updatedAt: NOW - 60_000 });
  const reads: string[] = [];
  const h: HostApi = {
    async widgets() { return { decls: [decl], source: "widgets" }; }, async actions() { return []; },
    async invokeRead() { return {}; }, async invokePerson() { return {}; },
    async activity() { return [{ id: "a1", at: NOW - 60_000, kind: "action", summary: "Notes created a note", result: "ok", actorKind: "app" }]; },
    async requests() { return { ok: true, requests: [] }; },
    async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
    async widgetRead(a, w) { reads.push(`${a}/${w}`); return answer(); },
    async widgetWatch() {},
    appIconUrl: () => "", openView: vi.fn(), async askAgent() { return "intent"; }, toast: vi.fn(), ...over,
  };
  return Object.assign(h, { reads, answerWith(f: typeof answer) { answer = f; } });
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const tile = (id: string) => must(root.querySelector<HTMLElement>(`section[data-id="${id}"]`));
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim() === text);

async function mount(items: Doc["items"], h = host()) {
  const m = new Map<string, unknown>([[DOC_KEY, { v: 1, items, customs: {}, edited: true, seeded: [] } satisfies Doc]]);
  const s = new Store({ host: h, kv: { async get(k) { return m.get(k) ?? null; }, async set(k, v) { m.set(k, v); } }, now: () => NOW });
  s.minute.value = NOW;
  await s.load();
  await act(async () => { render(<App store={s} />, root); });
  await settle();
  return { s, h };
}

const sysUse = { id: "a", ref: { t: "app" as const, app: "dev.mini.sysmon", widget: "cpu" }, size: "m" as const };

describe("a tile whose area was taken back", () => {
  it("keeps what it showed under one calm line with Open in Library, and no error or Retry", async () => {
    const { s, h } = await mount([sysUse]);
    expect(tile("a").textContent).toContain("42");
    await act(async () => { s.access({ lost: [INVOKE_CAP], back: [] }); });
    const t = tile("a");
    expect(t.textContent).toContain("42");
    expect(t.textContent).toContain("You took back the use of other apps from the Dashboard today at 15:32, so this widget stopped asking. Not updated since 15:31.");
    expect(t.textContent).not.toContain("Couldn't refresh");
    expect(button(t, "Try again")).toBeUndefined();
    expect(t.querySelector('[role="alert"]')).toBeNull();
    await act(async () => { must(button(t, "Open in Library")).click(); });
    expect(h.openView).toHaveBeenCalledWith({ app: "core", view: "library", params: { appId: "dev.mini.dashboard", section: "granted", n: NOW } });
    s.dispose();
  });

  it("with nothing read yet, says so in place of the widget, with Open in Library", async () => {
    const h = host();
    h.answerWith(() => new Promise(() => {}));
    const { s } = await mount([sysUse], h);
    await act(async () => { s.access({ lost: [INVOKE_CAP], back: [] }); });
    const t = tile("a");
    expect(t.querySelector(".taken")?.textContent).toContain("You took back the use of other apps from the Dashboard today at 15:32, so this widget stopped asking.");
    expect(t.textContent).not.toContain("Not updated since");
    expect(button(t, "Open in Library")).toBeDefined();
    s.dispose();
  });

  it("reads again when it is put back, and the line goes", async () => {
    const { s, h } = await mount([sysUse]);
    await act(async () => { s.access({ lost: [INVOKE_CAP], back: [] }); });
    h.answerWith(async () => ({ status: "ok", data: { kind: "metric", title: "System use", value: 17, unit: "%" }, updatedAt: NOW }));
    await act(async () => { s.access({ lost: [], back: [INVOKE_CAP] }); });
    await settle();
    expect(h.reads).toHaveLength(2);
    expect(tile("a").textContent).toContain("17");
    expect(tile("a").textContent).not.toContain("stopped asking");
    s.dispose();
  });

  it("asks once on Refresh, and says when it is still not allowed", async () => {
    const { s, h } = await mount([sysUse]);
    await act(async () => { s.access({ lost: [INVOKE_CAP], back: [] }); });
    h.answerWith(async () => { throw refused(); });
    await act(async () => { must(tile("a").querySelector<HTMLButtonElement>('button[aria-label="Refresh System use"]')).click(); });
    await settle();
    expect(h.reads).toHaveLength(2);
    expect(tile("a").textContent).toContain("It looked again at 15:32 and it is still not allowed.");
    expect(tile("a").textContent).not.toContain("Couldn't refresh");
    s.dispose();
  });

  it("stops Recent activity for the activity log, and leaves app widgets alone", async () => {
    const { s } = await mount([{ id: "r", ref: { t: "builtin", id: "activity" }, size: "l" }, sysUse]);
    await act(async () => { s.access({ lost: [ACTIVITY_CAP], back: [] }); });
    expect(tile("r").textContent).toContain("You took back the activity log from the Dashboard today at 15:32, so this widget stopped asking.");
    expect(tile("a").textContent).not.toContain("stopped asking");
    s.dispose();
  });

  it("ignores a word about another area", async () => {
    const { s } = await mount([sysUse]);
    await act(async () => { s.access({ lost: ["host.fs"], back: [] }); });
    expect(tile("a").textContent).not.toContain("stopped asking");
    expect(button(tile("a"), "Open in Library")).toBeUndefined();
    s.dispose();
  });
});
