// @vitest-environment happy-dom
// Round two hundred and sixty-five: the Requests page's own decisions open the line they made, as the approval card's toast does
// since round two hundred and fifty-six (frame/decidedLedger.ts). With What it can touch on, the toast after a yes that leaves a
// line (Always allow, Allow for this task) offers Open the Trust ledger, and so does a decided request's card on the Decided tab.
// Nothing is read before the press; the press reads the ledger once and opens the line by its request, or the whole ledger when
// none matches. Allow once and Don't allow offer nothing, and with the switch off the page is as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest, TrustLine } from "@mini/types";
import { api } from "../../api/client";
import { labLeash, labTouch, resetLabsForTest } from "../../state/labs";
import { layout } from "../../state/store";
import { CORE } from "../../state/layout";
import { CLICK_GUARD_MS } from "../../state/trustModel";
import { RequestsPage } from "../requests";

const NOW = Date.now();
const DAY = 86_400_000;

const req = (o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_1", kind: "action", action: "notes.create.v1", actor: { kind: "agent", runId: "run_42", appId: "dev.mini.agent" }, summary: "Make a note",
  detail: {}, risk: "medium", status: "pending", limits: {}, createdAt: NOW, expiresAt: NOW + 10 * 60_000, routedTo: "user", task: "t1", ...o,
});
const decided = (o: Partial<ApprovalRequest> = {}) => req({ status: "allowed", decision: "allow_always", decidedBy: "user", decidedAt: NOW, ...o });

const line = (id: string, o: Partial<TrustLine> = {}): TrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "other",
  action: "notes.create.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "low",
  givenAt: NOW, expiresAt: NOW + 7 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
} as TrustLine);

type ToastAction = { label: string; run: () => void };
let root: HTMLElement;
let list: ApprovalRequest[];
let decide: ReturnType<typeof vi.fn>;
let trust: ReturnType<typeof vi.fn>;
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;
let toast: ReturnType<typeof vi.fn>;
let savedLayout: typeof layout.value;

beforeEach(() => {
  resetLabsForTest();
  // What it can touch is on by default in Mini; the reset turns every switch off, so the tests turn it back on.
  labTouch.value = true;
  // The leash strip on this page reads the ledger by itself while its own switch is on; keep it out of the counts here.
  labLeash.value = false;
  savedLayout = layout.peek();
  layout.value = { mode: 1, items: [] };
  list = [req()];
  vi.spyOn(api, "requests").mockImplementation(async () => list);
  decide = vi.fn(async () => ({}) as never);
  vi.spyOn(api, "decide").mockImplementation(decide as never);
  trust = vi.fn(async () => ({ lines: [line("rule:r9", { createdFrom: { requestId: "req_1", via: "main" } })] }));
  vi.spyOn(api, "trust").mockImplementation(trust as never);
  revoke = vi.fn(); restore = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
  toast = vi.fn();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove();
  layout.value = savedLayout;
  vi.restoreAllMocks(); resetLabsForTest();
});

const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
/** Past the click-through guard: a button that allows waits this long once its request comes into view. */
const guard = () => act(async () => { await new Promise((r) => setTimeout(r, CLICK_GUARD_MS + 30)); });
const mount = async (params?: Record<string, unknown>) => { act(() => { render(h(RequestsPage, { params, navigate() {}, openApp() {}, toast }), root); }); await flush(); await guard(); };
const button = (t: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
const press = async (t: string) => {
  const b = button(t);
  if (!b) throw new Error(`missing button ${t}`);
  await act(async () => { b.click(); });
  await flush();
};
const lastToast = (): [string, ToastAction | undefined] => {
  const c = toast.mock.calls.at(-1);
  if (!c) throw new Error("no toast");
  return [c[0] as string, c[1] as ToastAction | undefined];
};
const settingsOpened = () => layout.value.items.find((i) => i.appId === CORE && i.viewId === "settings");
const nothingChanged = () => { expect(revoke).not.toHaveBeenCalled(); expect(restore).not.toHaveBeenCalled(); };

describe("the toast after a decision on the Requests page", () => {
  it("Always allow: the same words with Open the Trust ledger, read only on the press, opening Settings at the line", async () => {
    await mount();
    await press("More ways to allow");
    await press("Allow for a while");
    expect(decide).toHaveBeenCalledWith("req_1", "allow_always", undefined);
    const [text, action] = lastToast();
    expect(text).toBe("Allowed, and a rule was added");
    expect(action?.label).toBe("See what you've allowed");
    expect(trust).not.toHaveBeenCalled();
    await act(async () => { action?.run(); });
    await flush();
    expect(trust).toHaveBeenCalledTimes(1);
    expect(settingsOpened()?.params).toMatchObject({ section: "agent", row: "trust", line: "rule:r9" });
    expect(decide).toHaveBeenCalledTimes(1);
    nothingChanged();
  });

  it("a yes for this task opens its own line", async () => {
    trust.mockImplementation(async () => ({ lines: [line("req:req_1", { source: "task", ref: { store: "request", id: "req_1" }, scope: { kind: "task", id: "t1", label: "This task" }, createdFrom: { requestId: "req_1" } })] }));
    await mount();
    await press("More ways to allow");
    await press("Allow for this task");
    const [text, action] = lastToast();
    expect(text).toBe("Allowed for this task");
    await act(async () => { action?.run(); });
    await flush();
    expect(settingsOpened()?.params).toMatchObject({ section: "agent", row: "trust", line: "req:req_1" });
    nothingChanged();
  });

  it("no line found (an older host, a failed read, another request's line): the whole ledger, never a line said to be gone", async () => {
    for (const read of [async () => null, async () => { throw new Error("offline"); }, async () => ({ lines: [line("rule:r2", { createdFrom: { requestId: "req_other" } })] })]) {
      trust.mockImplementation(read);
      layout.value = { mode: 1, items: [] };
      toast.mockClear();
      act(() => { render(null, root); });
      await mount();
      await press("More ways to allow");
      await press("Allow for a while");
      const [, action] = lastToast();
      await act(async () => { action?.run(); });
      await flush();
      const params = settingsOpened()?.params as Record<string, unknown> | undefined;
      expect(params).toMatchObject({ section: "agent", row: "trust" });
      expect(params && "line" in params).toBe(false);
    }
  });

  it("Allow once and Don't allow offer nothing more", async () => {
    await mount();
    await press("Allow once");
    expect(lastToast()).toEqual(["Allowed once", undefined]);
    list = [req({ id: "req_2" })];
    act(() => { render(null, root); });
    await mount();
    await press("Don't allow");
    expect(lastToast()).toEqual(["Not allowed", undefined]);
    expect(trust).not.toHaveBeenCalled();
  });

  it("with What it can touch off the toast is as before and nothing is read", async () => {
    labTouch.value = false;
    await mount();
    await press("More ways to allow");
    await press("Allow for a while");
    expect(lastToast()).toEqual(["Allowed, and a rule was added", undefined]);
    expect(trust).not.toHaveBeenCalled();
  });
});

describe("a decided request's card", () => {
  it("a yes that left a line: Open the Trust ledger, read only on the press, opening Settings at the line", async () => {
    list = [decided()];
    await mount({ id: "req_1" });
    expect(root.textContent).toContain("Allowed for a while");
    expect(button("See what you've allowed")).toBeTruthy();
    expect(trust).not.toHaveBeenCalled();
    await press("See what you've allowed");
    expect(trust).toHaveBeenCalledTimes(1);
    expect(settingsOpened()?.params).toMatchObject({ section: "agent", row: "trust", line: "rule:r9" });
    nothingChanged();
  });

  it("a task yes whose line has ended opens the whole ledger", async () => {
    list = [decided({ decision: "allow_task" })];
    trust.mockImplementation(async () => ({ lines: [] }));
    await mount({ id: "req_1" });
    await press("See what you've allowed");
    const params = settingsOpened()?.params as Record<string, unknown> | undefined;
    expect(params).toMatchObject({ section: "agent", row: "trust" });
    expect(params && "line" in params).toBe(false);
  });

  it("Allow once, Don't allow and an expired request offer nothing", async () => {
    for (const r of [decided({ decision: "allow_once" }), decided({ status: "denied", decision: "deny" }), req({ status: "expired", expiresAt: NOW - 1 })]) {
      list = [r];
      act(() => { render(null, root); });
      await mount({ id: "req_1" });
      expect(root.querySelector(".req-ledger")).toBeNull();
      expect(button("See what you've allowed")).toBeUndefined();
    }
    expect(trust).not.toHaveBeenCalled();
  });

  it("with What it can touch off there is no button and nothing is read", async () => {
    labTouch.value = false;
    list = [decided()];
    await mount({ id: "req_1" });
    expect(root.textContent).toContain("Allowed for a while");
    expect(button("See what you've allowed")).toBeUndefined();
    expect(trust).not.toHaveBeenCalled();
  });
});
