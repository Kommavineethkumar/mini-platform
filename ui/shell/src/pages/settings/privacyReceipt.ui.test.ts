// @vitest-environment happy-dom
// Settings, Privacy and data: today's data receipt (labs.receipt). The receipt reads the real stores, a Forget the store can
// take back goes at once with an Undo, one it cannot asks first, and a line kept inside an app opens that app.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type ShellApp } from "../../api/client";
import { ReceiptSection } from "./PrivacyReceipt";
import { labCairn, labReceipt } from "../../state/labs";
import { cairnState, resetCairnForTest } from "../../state/cairnStore";
import { emptyCairn, type Stone } from "../../state/cairn";
import { __resetJournalForTests } from "../../state/journalStore";
import { __resetRecallForTests } from "../../state/layoutRecallStore";
import { apps, layout, toasts } from "../../state/store";

let root: HTMLElement;
const now = new Date(2026, 11, 3, 15, 0).getTime();
const midnight = new Date(2026, 11, 3).getTime();
const stone = (id: string): Stone => ({ id, paneId: "p", appId: "notes", viewId: "main", app: "Notes", title: "Plan", kind: "edit", where: {}, about: "Finish the plan", state: "draft", how: "left", createdAt: now - 60_000 });
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
const lineEl = (id: string) => root.querySelector<HTMLElement>(`[data-line="${id}"]`);
const byLabel = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
let clear: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  __resetRecallForTests();
  __resetJournalForTests();
  labCairn.value = true;
  resetCairnForTest({ ...emptyCairn(), stones: [stone("s1"), stone("s2")] });
  apps.value = [{ id: "dev.mini.agent", enabled: true, manifest: { name: "Agent", views: [{ id: "main", title: "Agent" }] } } as unknown as ShellApp];
  toasts.value = [];
  vi.spyOn(api, "historyList").mockResolvedValue({ entries: [{ id: "1" }, { id: "2" }, { id: "3" }] });
  clear = vi.fn(async () => ({ cleared: 3 }));
  vi.spyOn(api, "clearBrowsingHistory").mockImplementation(clear as never);
  vi.spyOn(api, "usage").mockResolvedValue({ enabled: false, proactive: true, windowDays: 30, apps: [] });
  vi.spyOn(api, "activity").mockResolvedValue([{}] as never);
  vi.spyOn(api, "dpRetention").mockResolvedValue({ classes: { history: { days: 0, source: "default" }, audit: { days: 90, source: "default" }, transcripts: { days: 30, source: "default" } } } as never);
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); labReceipt.value = false; labCairn.value = false; apps.value = []; vi.restoreAllMocks(); vi.useRealTimers(); });

it("is not shown with the lab off", async () => {
  act(() => render(h(ReceiptSection, {}), root));
  await settle();
  expect(root.textContent).toBe("");
});

it("prints a line per kind of data with its amount, place and time, and totals", async () => {
  labReceipt.value = true;
  act(() => render(h(ReceiptSection, {}), root));
  await settle();
  expect(root.textContent).toContain("Today's data receipt");
  expect(root.textContent).toContain("Data receipt, Thu Dec 3, 2026");
  expect(lineEl("history")!.textContent).toContain("Browsing history today");
  expect(lineEl("history")!.textContent).toContain("3 visits");
  expect(lineEl("history")!.textContent).toContain("until you delete it");
  expect(lineEl("stones")!.textContent).toContain("2 notes");
  expect(lineEl("activity")!.textContent).toContain("1 entry");
  expect(lineEl("activity")!.querySelector("button")).toBeNull(); // the record of what happened has no Forget
  expect(root.querySelector(".rcpt-tot")!.textContent).toContain("You can delete here2");
});

it("forgets a line the store can take back at once, with an Undo that puts it back", async () => {
  labReceipt.value = true;
  act(() => render(h(ReceiptSection, {}), root));
  await settle();
  act(() => byLabel("Delete every pane note in this workspace")!.click());
  await settle();
  expect(dialog()).toBeNull();
  expect(cairnState.value.stones).toHaveLength(0);
  expect(lineEl("stones")).toBeNull();
  expect(root.querySelector('[role="status"]')!.textContent).toBe("Deleted every pane note in this workspace.");
  const t = toasts.value.at(-1)!;
  expect(t.action).toBe("Undo");
  act(() => t.onAction!());
  await settle();
  expect(cairnState.value.stones).toHaveLength(2);
  expect(lineEl("stones")!.textContent).toContain("2 notes");
});

it("asks before a Forget that can't be undone, and only then calls the store's clear", async () => {
  labReceipt.value = true;
  act(() => render(h(ReceiptSection, {}), root));
  await settle();
  act(() => byLabel("Delete today's browsing history")!.click());
  expect(dialog()!.textContent).toContain("Delete today's browsing history?");
  expect(dialog()!.textContent).toContain("This can't be undone.");
  expect(clear).not.toHaveBeenCalled();
  const confirm = [...dialog()!.querySelectorAll("button")].find((b) => b.textContent === "Delete")!;
  act(() => confirm.click());
  await settle();
  expect(clear).toHaveBeenCalledWith({ since: midnight });
  expect(dialog()).toBeNull();
});

it("prints no stones line while Cairn is off, though the stones stay stored", async () => {
  labReceipt.value = true;
  labCairn.value = false;
  act(() => render(h(ReceiptSection, {}), root));
  await settle();
  expect(lineEl("stones")).toBeNull();
  expect(cairnState.value.stones).toHaveLength(2);
});

it("a Forget that fails keeps the line, shows the error, and does not leave the last success standing", async () => {
  labReceipt.value = true;
  act(() => render(h(ReceiptSection, {}), root));
  await settle();
  const forgetHistory = async () => {
    const open = byLabel("Delete today's browsing history");
    if (!open) throw new Error("no Delete button on the history line");
    act(() => open.click());
    await settle();
    const confirm = [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Delete");
    if (!confirm) throw new Error("no Delete button in the confirmation");
    act(() => confirm.click());
    await settle();
  };
  const said = () => root.querySelector('[role="status"]')?.textContent;
  await forgetHistory();
  expect(said()).toBe("Deleted today's browsing history.");
  clear.mockRejectedValueOnce(new Error("host unavailable"));
  await forgetHistory();
  expect(said()).toBe("");
  expect(lineEl("history")?.textContent).toContain("3 visits"); // nothing was removed, so the line says so
  expect(document.body.textContent).toContain("host unavailable");
});

it("a line kept inside an app opens that app", async () => {
  labReceipt.value = true;
  act(() => render(h(ReceiptSection, {}), root));
  await settle();
  expect(lineEl("agent-memory")!.textContent).toContain("Kept by Agent");
  act(() => byLabel("Open Agent")!.click());
  expect(layout.value.items.some((i) => i.appId === "dev.mini.agent")).toBe(true);
});

it("copies the receipt as plain text", async () => {
  const write = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
  labReceipt.value = true;
  act(() => render(h(ReceiptSection, {}), root));
  await settle();
  act(() => [...root.querySelectorAll("button")].find((b) => b.textContent === "Copy")!.click());
  await settle();
  const text = (write.mock.calls[0] as unknown as [string])[0];
  expect(text.split("\n")[0]).toBe("MINI");
  expect(text).toMatch(/^Browsing history today \.+ 3 visits$/m);
  expect(root.querySelector('[role="status"]')!.textContent).toBe("Copied the receipt.");
});
