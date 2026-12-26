// @vitest-environment happy-dom
// A search or a filter in Activity looks through the log the page has not read yet, says that it is looking, and says that
// nothing matches only when nothing in the whole log does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActivityEvent } from "@mini/types";
import { api } from "../../api/client";
import { ActivityPage } from "../activity";
import { invalidateLoadCache } from "../common/hooks";
import type { PageProps } from "../common/shell";

const N = 1800;
const ev = (i: number, now: number): ActivityEvent => ({
  id: `ev_${String(100_000 - i)}`, at: now - i * 60_000, actor: { kind: "user" }, kind: "action.invoke",
  appId: i >= 1500 && i < 1503 ? "dev.mini.files" : "dev.mini.notes", action: "x.v1", summary: i >= 1500 && i < 1503 ? `Create a workspace file ${i}` : `Create a note ${i}`, result: "ok",
}) as ActivityEvent;
let pool: ActivityEvent[] = [];
let root: HTMLElement;
let reads: { limit?: number; app?: string }[] = [];
let down = false;
beforeEach(() => {
  invalidateLoadCache(); reads = []; down = false;
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  pool = Array.from({ length: N }, (_, i) => ev(i, Date.now()));
  vi.spyOn(api, "activity").mockImplementation(async (f: { before?: number; app?: string; limit?: number } = {}) => {
    if (f.before !== undefined && down) throw new Error("Cannot reach Mini on this computer.");
    reads.push({ limit: f.limit, app: f.app });
    const b = f.before;
    return structuredClone(pool.filter((e) => (b === undefined || e.at < b) && (!f.app || e.appId === f.app)).slice(0, f.limit ?? 60));
  });
  vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} });
  vi.spyOn(api, "agents").mockResolvedValue([]);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); invalidateLoadCache(); });

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const until = async (done: () => boolean, ms = 4000) => { const end = Date.now() + ms; while (!done() && Date.now() < end) await flush(); expect(done()).toBe(true); };
const lines = () => [...root.querySelectorAll<HTMLTableRowElement>("tbody tr")].map((r) => r.children[1]?.textContent ?? "");
const type = (text: string) => act(() => { const s = root.querySelector<HTMLInputElement>('input[placeholder="Search activity"]'); if (!s) throw new Error("no search"); s.value = text; s.dispatchEvent(new Event("input", { bubbles: true })); });
const open = async (params = {}) => {
  act(() => { render(h(ActivityPage, { navigate() {}, openApp() {}, toast() {}, params } as unknown as PageProps), root); });
  await until(() => reads.length > 0 && !root.textContent?.includes("No activity yet"));
};

describe("a search in Activity", () => {
  it("finds events far older than the ones the page has read, saying meanwhile that it is looking", async () => {
    await open();
    type("workspace file");
    expect(root.textContent).toContain("Looking through older activity");
    expect(root.textContent).not.toContain("No events match");
    await until(() => lines().length === 3);
    expect(lines()).toEqual(["Create a workspace file 1500", "Create a workspace file 1501", "Create a workspace file 1502"]);
    // The page's own events stay one unbroken run: the plain list is the newest 60 again.
    type("");
    expect(lines()).toHaveLength(60);
    expect(lines()[59]).toBe("Create a note 59");
  });

  it("says that nothing matches once it has read the whole log, and not before", async () => {
    await open();
    type("zzzz");
    expect(root.textContent).not.toContain("No events match");
    await until(() => !!root.textContent?.includes("No events match"));
    expect(reads.filter((r) => r.limit === 500)).toHaveLength(4); // 1,740 older events, 500 at a time
  });

  it("asks the host for one app's events only, and reads nothing more when enough already match", async () => {
    await open({ app: "dev.mini.files" });
    await until(() => lines().length === 3);
    expect(reads.at(-1)).toEqual({ limit: 500, app: "dev.mini.files" });
    act(() => { render(null, root); }); invalidateLoadCache(); reads = [];
    await open();
    type("note");
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    expect(lines()).toHaveLength(60);
    expect(reads.filter((r) => r.limit === 500)).toHaveLength(0);
  });

  it("says when it could not read the older ones, and tries again on a press", async () => {
    await open();
    down = true;
    type("workspace file");
    await until(() => !!root.textContent?.includes("Mini could not read the older ones."));
    expect(root.textContent).not.toContain("No events match");
    down = false;
    act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Try again")?.click(); });
    await until(() => lines().length === 3);
  });
});
