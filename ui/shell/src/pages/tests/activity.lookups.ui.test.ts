// @vitest-environment happy-dom
// The reads a search makes in the person's own name are folded out of Activity until asked for.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActivityEvent } from "@mini/types";
import { api } from "../../api/client";
import { ActivityPage } from "../activity";
import { isLookUp } from "../activity/logic";
import type { PageProps } from "../common/shell";
import { invalidateLoadCache } from "../common/hooks";

let root: HTMLElement;
beforeEach(() => { invalidateLoadCache(); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const now = Date.now();
const ev = (n: number, summary: string, over: Partial<ActivityEvent> = {}): ActivityEvent => ({
  id: `a${String(1000 - n)}`, at: now - 60_000 - n, actor: { kind: "user" }, appId: "dev.mini.notes", kind: "action.invoke", action: "notes.search.v1", summary, result: "ok", detail: { sideEffect: "none" }, ...over } as ActivityEvent);

const mount = async (pages: ActivityEvent[][]) => {
  let n = 0;
  const read = vi.spyOn(api, "activity").mockImplementation(async (f) => (f?.before ? pages[++n] ?? [] : pages[0]!));
  vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} });
  vi.spyOn(api, "agents").mockResolvedValue([]);
  act(() => { render(h(ActivityPage, { navigate: vi.fn(), openApp: () => {}, toast: () => {}, params: {} } as unknown as PageProps), root); });
  await settle();
  return read;
};
const shown = () => [...root.querySelectorAll("tbody tr")].map((r) => r.textContent ?? "");
const press = async (label: string) => { act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent === label)!.click(); }); await settle(); };

describe("isLookUp", () => {
  it("is a read the person's own window made that went through, and nothing else", () => {
    expect(isLookUp(ev(1, "x"))).toBe(true);
    expect(isLookUp(ev(1, "x", { detail: { sideEffect: "local" } }))).toBe(false);
    expect(isLookUp(ev(1, "x", { result: "error" }))).toBe(false);
    expect(isLookUp(ev(1, "x", { result: "denied" }))).toBe(false);
    expect(isLookUp(ev(1, "x", { actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } }))).toBe(false);
    expect(isLookUp(ev(1, "x", { kind: "app.installed" }))).toBe(false);
    expect(isLookUp(ev(1, "x", { detail: undefined }))).toBe(false);
  });
});

describe("Activity's look-ups", () => {
  it("are left out of the list and the busiest apps, counted, and one press away", async () => {
    await mount([[ev(1, "Searched notes"), ev(2, "Searched notes again"), ev(3, "Made a note", { detail: { sideEffect: "local" } })]]);
    expect(shown()).toHaveLength(1);
    expect(shown()[0]).toContain("Made a note");
    expect(root.textContent).toContain("2 look-ups made for you");
    expect(root.querySelector(".act-top .count")!.textContent).toBe("1");
    await press("Show them");
    expect(shown()).toHaveLength(3);
    expect(root.querySelector(".act-top .count")!.textContent).toBe("3");
    await press("Leave them out");
    expect(shown()).toHaveLength(1);
  });

  it("are looked through by a search", async () => {
    await mount([[ev(1, "Searched notes"), ev(3, "Made a page", { detail: { sideEffect: "local" } })]]);
    const box = root.querySelector('input[placeholder="Search activity"]') as HTMLInputElement;
    act(() => { box.value = "searched"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle();
    expect(shown()).toHaveLength(1);
    expect(shown()[0]).toContain("Searched notes");
  });

  it("filling a whole read of the log make the page read on, and stop at the end", async () => {
    const page = (from: number) => Array.from({ length: 60 }, (_, i) => ev(from + i, "Searched notes"));
    const read = await mount([page(0), page(60), [ev(200, "Made a note", { detail: { sideEffect: "local" } })]]);
    expect(shown()).toHaveLength(1);
    expect(root.textContent).toContain("120 look-ups made for you");
    expect(read.mock.calls.filter(([f]) => f?.before)).toHaveLength(2);
  });

  it("alone say so instead of an empty log", async () => {
    await mount([[ev(1, "Searched notes")]]);
    expect(root.textContent).toContain("Nothing but look-ups");
    expect(root.textContent).toContain("1 look-up made for you");
  });
});
