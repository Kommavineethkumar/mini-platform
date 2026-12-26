// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import type { ActivityEvent } from "@mini/types";
import { api } from "../../api/client";
import { ActivityPage } from "../activity";
import type { PageProps } from "../common/shell";
import { labPremended, resetLabsForTest } from "../../state/labs";
import { must } from "../../testSupport";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); resetLabsForTest(); vi.restoreAllMocks(); });

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (vnode: ComponentChild) => { act(() => { render(vnode, root); }); for (let i = 0; i < 6; i++) await flush(); };
const fact = (n: number) => document.querySelector(`[data-why] .mini-fail-fact[data-step="${n}"] dd`)?.textContent;
const whyButtons = () => [...document.querySelectorAll<HTMLButtonElement>("[data-why] .mini-fail-acts button")].map((b) => b.textContent?.trim()).filter((t) => t !== "Details");

const ev = (error: unknown, o: Partial<ActivityEvent> = {}): ActivityEvent => ({
  id: "e1", at: Date.now() - 60_000, actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, kind: "action.invoke", appId: "dev.mini.notes",
  action: "notes.read.v1", summary: "Agent: Read note failed", result: "error", detail: { error }, ...o,
});
const LOCKED = { code: "conflict", message: "Your data is locked. Unlock Mini to read or save it.", detail: { reason: "sealed_locked", lock: "idle" } };

const page = async (events: ActivityEvent[] | Error, navigate = vi.fn(), open = true) => {
  const activity = vi.spyOn(api, "activity");
  if (events instanceof Error) activity.mockRejectedValue(events); else activity.mockResolvedValue(events as never);
  vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} } as never);
  const props = { navigate, openApp: () => {}, toast: () => {}, params: open ? { id: "e1" } : {} } as unknown as PageProps;
  await mount(h(ActivityPage, props));
  return { navigate, activity };
};

describe("Activity says why an action failed (Pre-mended)", () => {
  it("a read refused while locked reads Refused in the list and on the sheet, with what stayed safe and no button", async () => {
    labPremended.value = true;
    await page([ev(LOCKED)]);
    const card = document.querySelector<HTMLElement>("[data-why='locked']");
    expect(card).not.toBeNull();
    expect(card?.getAttribute("data-tone")).toBe("blocked");
    expect(fact(1)).toBe("Mini was locked, so it refused this. Sealed content opens only while Mini is unlocked.");
    expect(fact(2)).toBe("Mini kept sealed content closed.");
    expect(whyButtons()).toEqual([]);
    expect(document.body.textContent).toContain("Refused");
    // The list and the sheet; "Failed" is also a filter and a saved view.
    expect(document.querySelector("tbody")?.textContent).not.toContain("Failed");
    expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain("Failed");
    // The raw record is still there under it.
    expect(document.body.textContent).toContain("Detail");
  });

  it("an app that failed opens its Library page on a press, and nothing runs the action again", async () => {
    labPremended.value = true;
    const invoke = vi.spyOn(api, "invoke" as never);
    const { navigate } = await page([ev({ code: "worker_error", message: "TypeError: x is undefined" })]);
    expect(fact(1)).toBe("The app failed while running this.");
    expect(document.querySelector("[data-why] .mini-fail-fact[data-step='2']")).toBeNull();
    expect(whyButtons()).toEqual(["Open its Library page"]);
    expect(navigate).not.toHaveBeenCalled();
    const b = [...document.querySelectorAll<HTMLButtonElement>("[data-why] button")].find((x) => x.textContent?.trim() === "Open its Library page");
    act(() => { b?.click(); });
    expect(navigate).toHaveBeenCalledWith("library", { appId: "dev.mini.notes" });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("a full disk opens Diagnostics", async () => {
    labPremended.value = true;
    const { navigate } = await page([ev({ code: "internal", message: "No space left on device (os error 28)" })]);
    expect(fact(3)).toBe("Free some space on this computer.");
    const b = [...document.querySelectorAll<HTMLButtonElement>("[data-why] button")].find((x) => x.textContent?.trim() === "See what uses space");
    act(() => { b?.click(); });
    expect(navigate).toHaveBeenCalledWith("settings", { section: "diagnostics" });
  });

  it("with the switch off the sheet and the list are as before", async () => {
    await page([ev(LOCKED)]);
    expect(document.querySelector("[data-why]")).toBeNull();
    expect(document.body.textContent).toContain("Failed");
    expect(document.body.textContent).not.toContain("Refused");
  });

  it("an allowed event gets no card", async () => {
    labPremended.value = true;
    await page([ev(undefined, { result: "ok", summary: "Agent: Read note", detail: {} })]);
    expect(document.querySelector("[data-why]")).toBeNull();
  });

  it("a refresh that fails over a list already shown says the list may be behind and that it tries again", async () => {
    labPremended.value = true;
    const { activity } = await page([ev(LOCKED)], vi.fn(), false);
    activity.mockRejectedValue(new TypeError("Failed to fetch"));
    // The page reloads on the next activity tick; drive the same reload through a fresh render of its data source.
    const { activityTick } = await import("../../state");
    act(() => { activityTick.value = activityTick.value + 1; });
    await vi.waitFor(() => {
      const note = document.querySelector<HTMLElement>("[data-stale]");
      expect(note?.textContent).toBe("Mini could not refresh the activity log, so the newest events may be missing. Nothing was changed, since Mini was only reading. It tries again by itself.");
    });
    // The list it read before is still there, and the note sits above it, where it is seen.
    expect(document.body.textContent).toContain("Agent: Read note failed");
    const note = must(document.querySelector("[data-stale]"), "stale note");
    expect(note.compareDocumentPosition(must(document.querySelector("table"), "table")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
