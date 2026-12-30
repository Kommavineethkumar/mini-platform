// @vitest-environment happy-dom
// Quiet hour (Labs), drawn: the Controls menu offers the lengths and starts an hour; the band chip says until when and how much
// is held, and ends the hour; the toast stack leaves held requests out (they stay pending); the missed-notices line stays down;
// and the account lists what came through with its reason, what was held from whom, what became of each held request (with
// Review while it still waits), a held notice's action while it is good, and the host's Do Not Disturb count.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";

const stack = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("@mini/kit", async (importOriginal) => {
  const kit = await importOriginal<typeof import("@mini/kit")>();
  return { ...kit, ToastStack: (p: Record<string, unknown>) => { stack.props.push(p); return null; } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

import { api } from "../api/client";
import { labQuiet, labTide, labTideLine } from "../state/labSignals";
import { pendingRequests, reviewRequestId, tide, toasts } from "../state/store";
import { applyProactiveSettings } from "../state/proactive";
import { endQuiet, quietAccount, quietAccountOpen, quietNow, quietRun, resetQuietForTest, startQuiet, wireQuiet } from "../state/quietHour";
import type { QuietAccount } from "../state/quietHourModel";
import { Toasts } from "./Overlays";
import { QuietAccountMount, QuietChip, QuietMenuItems } from "./QuietHour";

const T0 = new Date(2026, 11, 9, 14, 0, 0).getTime();
const req = (id: string, over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, summary: `Send invite ${id}`, detail: {}, risk: "low",
  status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 3_600_000, routedTo: "shell", ...over,
});
let root: HTMLElement;
const $ = (sel: string) => root.querySelector<HTMLElement>(sel);
const byText = (text: string) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.includes(text));
const press = async (el: Element | null | undefined) => { await act(async () => { (el as HTMLElement).click(); for (let i = 0; i < 5; i++) await Promise.resolve(); }); };
const draw = (node: ComponentChild) => act(() => { render(node, root); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(T0);
  resetQuietForTest();
  applyProactiveSettings({});
  stack.props = [];
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "proactive").mockRejectedValue(new Error("older host"));
  vi.spyOn(api, "requests").mockResolvedValue([]);
  labQuiet.value = true;
  wireQuiet();
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  resetQuietForTest();
  labQuiet.value = false; labTide.value = false; labTideLine.value = false;
  toasts.value = []; tide.value = []; pendingRequests.value = []; reviewRequestId.value = null;
  applyProactiveSettings({});
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Quiet hour, drawn", () => {
  it.each([{ wait: 999, calls: 1 }, { wait: 1000, calls: 0 }])("Quiet recap Undo checks the deadline at click (wait $wait ms)", async ({ wait, calls }) => {
    const undoMock = vi.fn();
    const account: QuietAccount = {
      startedAt: T0 - 60_000, endedAt: T0, plannedEnd: T0 + 30 * 60_000, endedBy: "you",
      dropped: 0, dndHeld: [], requestState: {},
      entries: [{ id: "toy", kind: "notice", outcome: "held", from: "Mini", text: "A local fixture", at: T0 - 1, action: "Undo", onAction: undoMock, actionUntil: T0 + 1000 }],
    };
    act(() => { quietAccount.value = account; quietAccountOpen.value = true; });
    draw(h(QuietAccountMount, {}));
    const oldButton = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="quiet-account"] button')].find((b) => b.textContent === "Undo");
    expect(oldButton).toBeDefined();
    act(() => { vi.advanceTimersByTime(wait); });
    await press(oldButton);
    expect(undoMock).toHaveBeenCalledTimes(calls);
    expect([...document.querySelectorAll<HTMLButtonElement>('[data-testid="quiet-account"] button')].some((b) => b.textContent === "Undo")).toBe(false);
    if (!calls) expect(document.querySelector('[data-testid="quiet-account"]')?.textContent).toContain("Undo ran out.");
  });

  it("refreshes the expired action label on the visible quiet clock without a press", () => {
    const undoMock = vi.fn();
    const account: QuietAccount = {
      startedAt: T0 - 60_000, endedAt: T0, plannedEnd: T0 + 30 * 60_000, endedBy: "you",
      dropped: 0, dndHeld: [], requestState: {},
      entries: [{ id: "toy", kind: "notice", outcome: "held", from: "Mini", text: "A local fixture", at: T0 - 1, action: "Undo", onAction: undoMock, actionUntil: T0 + 15_000 }],
    };
    act(() => { quietAccount.value = account; quietAccountOpen.value = true; });
    draw(h(QuietAccountMount, {}));
    const undo = () => [...document.querySelectorAll<HTMLButtonElement>('[data-testid="quiet-account"] button')].find((b) => b.textContent === "Undo");
    expect(undo()).toBeDefined();
    act(() => { vi.advanceTimersByTime(14_999); });
    expect(undo()).toBeDefined();
    act(() => { vi.advanceTimersByTime(1); });
    expect(quietNow.value).toBe(T0 + 15_000);
    expect(undo()).toBeUndefined();
    expect(document.querySelector('[data-testid="quiet-account"]')?.textContent).toContain("Undo ran out.");
    expect(undoMock).not.toHaveBeenCalled();
    expect(quietAccount.value).toBe(account);
    expect(api.saveCoreSettings).not.toHaveBeenCalled();
  });

  it("starts from the Controls menu with a length, and the chip ends it", async () => {
    const close = vi.fn();
    let pick = false;
    const menu = () => draw(h(QuietMenuItems, { close, pick, onPick: () => { pick = true; menu(); } }));
    menu();
    await press(byText("Quiet hour…"));
    expect([...root.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["For 30 minutes", "For 1 hour", "For 90 minutes"]);
    await press(byText("For 90 minutes"));
    expect(close).toHaveBeenCalled();
    expect(quietRun.value?.minutes).toBe(90);

    draw(h(QuietChip, {}));
    const chip = $("[data-testid=quiet-chip]")!;
    expect(chip.textContent).toContain("Quiet ·");
    expect(chip.getAttribute("aria-label")).toBe("End quiet hour now. 0 held so far.");
    await press(chip);
    expect(quietRun.value).toBeNull();
    expect(quietAccount.value?.endedBy).toBe("you");
  });

  it("draws nothing with the lab off", () => {
    labQuiet.value = false;
    draw(h("div", {}, h(QuietMenuItems, { close: () => {}, pick: false, onPick: () => {} }), h(QuietChip, {})));
    expect(root.innerHTML).toBe("<div></div>");
  });

  it("keeps held requests out of the toast stack and the missed-notices line down while the hour runs", async () => {
    labTide.value = true; labTideLine.value = true;
    tide.value = [{ id: 1, text: "Old news", at: T0 - 60_000, missedAt: T0 - 30_000 }];
    await act(async () => { await startQuiet(60); });
    act(() => { pendingRequests.value = [req("a")]; });
    draw(h(Toasts, {}));
    const items = (stack.props.at(-1)!.items as { id: string | number }[]).map((i) => i.id);
    expect(items).not.toContain("req:a");
    expect(root.querySelector(".tide-count")).toBeNull();
    await act(async () => { await endQuiet("you"); });
    draw(h(Toasts, {}));
    expect((stack.props.at(-1)!.items as { id: string | number }[]).map((i) => i.id)).toContain("req:a");
  });

  it("the account says what came through and why, what was held from whom, and what each held request is doing now", async () => {
    const book = vi.fn();
    const a: QuietAccount = {
      startedAt: T0, endedAt: T0 + 60 * 60_000, plannedEnd: T0 + 60 * 60_000, endedBy: "time", dropped: 0, dndHeld: [{ appId: "m", name: "Mail", n: 3 }],
      requestState: { a: "waiting", b: "expired", c: "approved" },
      entries: [
        { id: "r-c", kind: "request", outcome: "through", from: "Agent", text: "Allow the build to run tests", at: T0 + 5 * 60_000, requestId: "c", why: "It holds up a task that is running in Agent, which cannot go on without your answer." },
        { id: "n1", kind: "notice", outcome: "held", from: "Agent", text: "Lisbon fare fell to 94", at: T0 + 10 * 60_000, action: "Book", onAction: book, actionUntil: T0 + 2 * 60 * 60_000 },
        { id: "r-a", kind: "request", outcome: "held", from: "Agent", text: "Send the invite to 12 people", at: T0 + 20 * 60_000, requestId: "a" },
        { id: "r-b", kind: "request", outcome: "held", from: "Mail", text: "Read your calendar", at: T0 + 30 * 60_000, requestId: "b" },
      ],
    };
    vi.setSystemTime(T0 + 60 * 60_000);
    act(() => { quietAccount.value = a; quietAccountOpen.value = true; });
    draw(h(QuietAccountMount, {}));
    const acc = document.querySelector<HTMLElement>("[data-testid=quiet-account]")!;
    expect(acc.textContent).toContain("1 hour quiet. Mini held back 3 things, and Do Not Disturb held 3 alerts from apps. 1 thing came through");
    const through = document.querySelector('[aria-label="Came through"]')!;
    expect(through.textContent).toContain("Why it came through: It holds up a task that is running in Agent");
    const held = document.querySelector<HTMLElement>('[aria-label="Held back"]')!;
    expect(held.textContent).toContain("Send the invite to 12 people");
    expect(held.textContent).toContain("Still waiting for your answer. Nothing was answered for you.");
    expect(held.textContent).toContain("It ran out of time while you were quiet; nothing was allowed.");
    expect(document.querySelector('[aria-label="Held by Do Not Disturb"]')!.textContent).toContain("Mail: 3 alerts");

    const bookBtn = [...held.querySelectorAll("button")].find((b) => b.textContent === "Book")!;
    await act(async () => { bookBtn.click(); });
    expect(book).toHaveBeenCalledTimes(1);
    expect([...document.querySelectorAll('[aria-label="Held back"] button')].some((b) => b.textContent === "Book")).toBe(false);

    const review = [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Held back"] button')].find((b) => b.textContent === "Review")!;
    await act(async () => { review.click(); });
    expect(reviewRequestId.value).toBe("a");
    expect(quietAccountOpen.value).toBe(false);
  });

  it("says so when the host's count could not be read", async () => {
    await act(async () => { await startQuiet(60); });
    await act(async () => { await endQuiet("you"); });
    draw(h(QuietAccountMount, {}));
    const acc = document.querySelector<HTMLElement>("[data-testid=quiet-account]")!;
    expect(acc.textContent).toContain("Nothing arrived, so nothing was held back.");
    expect(acc.textContent).toContain("could not read the host's count");
  });
});
