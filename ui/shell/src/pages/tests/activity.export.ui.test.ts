// @vitest-environment happy-dom
// Export list: reads the whole log under the filters, not only what was scrolled to, and saves nothing when stopped or refused.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActivityEvent } from "@mini/types";
import { api } from "../../api/client";
import { ActivityPage } from "../activity";
import type { PageProps } from "../common/shell";
import { invalidateLoadCache } from "../common/hooks";

let root: HTMLElement;
const toast = vi.fn(), files: { name: string; body: Blob }[] = [];
const LOG = Array.from({ length: 2300 }, (_, i): ActivityEvent => ({ id: String(9_999 - i), at: Date.now() - i * 1000, actor: { kind: "user" }, appId: "dev.mini.notes", kind: "action.invoke", action: "a", summary: `Note ${i}`, result: i % 100 ? "ok" : "error", detail: {} }));
const page = async (f: Parameters<typeof api.activity>[0] = {}) => LOG.filter((e) => (!f.since || e.at >= f.since) && (!f.before || e.at < f.before || (e.at === f.before && e.id < (f.beforeId ?? "")))).slice(0, f.limit ?? 100);
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); localStorage.clear(); invalidateLoadCache("activity:"); toast.mockClear(); files.length = 0;
  let last: Blob = new Blob();
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { last = b as Blob; return "blob:x"; });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { files.push({ name: this.download, body: last }); });
  vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} });
  vi.spyOn(api, "agents").mockResolvedValue([]);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });
const flush = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (params: Record<string, unknown> = {}) => {
  const read = vi.spyOn(api, "activity").mockImplementation(page);
  act(() => { render(h(ActivityPage, { navigate() {}, openApp() {}, toast, params } as unknown as PageProps), root); });
  await flush();
  return read;
};
const press = async (text: string) => { const b = [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((x) => x.textContent?.trim().startsWith(text)); expect(b, text).toBeTruthy(); act(() => { b?.click(); }); await flush(); };

describe("Export list", () => {
  it("saves every event of the time picked as a spreadsheet, far past what the page has read", async () => {
    await mount();
    await press("Export list");
    await press("Spreadsheet");
    expect(files.map((f) => f.name)).toEqual([expect.stringMatching(/^mini-activity-\d{8}\.csv$/)]);
    const text = files[0] ? await files[0].body.text() : "";
    expect(text.trim().split("\r\n")).toHaveLength(2301);
    expect(toast).toHaveBeenCalledWith("Saved 2,300 events");
  });
  it("keeps to the filters, and names them in the report", async () => {
    await mount({ result: "failed" });
    await press("Export list");
    await press("Report to read");
    const text = files[0] ? await files[0].body.text() : "";
    expect(text).toContain("Only: Did not work");
    expect(text).toContain("23 things happened");
  });
  it("saves nothing when the log cannot be read, and offers to try again", async () => {
    const read = await mount();
    read.mockRejectedValue(new Error("busy"));
    await press("Export list");
    await press("Full record");
    expect(files).toEqual([]);
    expect(toast.mock.calls[0]?.[0]).toContain("no file was saved");
    read.mockImplementation(page);
    const again = toast.mock.calls[0]?.[1] as { run: () => void } | undefined;
    act(() => { again?.run(); });
    await flush();
    expect(files).toHaveLength(1);
  });
  it("stops when asked, and saves nothing", async () => {
    const read = await mount();
    let answer: (e: ActivityEvent[]) => void = () => {};
    read.mockImplementation(() => new Promise((ok) => { answer = ok; }));
    await press("Export list");
    await press("Report to read");
    await press("Reading");
    answer(LOG.slice(0, 10));
    await flush();
    expect(files).toEqual([]);
    expect(document.body.textContent).toContain("Export list");
  });
});
