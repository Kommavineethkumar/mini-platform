// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { savePage } from "../src/pages";
import { indexFile } from "../src/ui/codeIndex";
import { Examples } from "../src/ui/Examples";
import { Notebook } from "../src/ui/Notebook";
import { Spotter } from "../src/ui/Spotter";
import { Tools } from "../src/ui/Tools";
import { makeProps, memoryWorkspace, wait } from "./surface-fixtures";
import { key, mount, must, settle } from "./ui-helpers";
import type { DirEntry, Services } from "../src/services";

let current: ReturnType<typeof mount> | undefined;
afterEach(() => current?.unmount());

async function open(over: Partial<Services> = {}) {
  const t = makeProps(over);
  await savePage(t.services.store, { id: "p_orders", title: "Orders", updated: 0, snippets: [{ id: "s1", kind: "text", source: "Practise with orders" }] });
  await t.services.session.run('example("totals add up", () => 1); defineView({ title: "Revenue", build: (v) => list(v) });', { origin: "s1" });
  await t.services.session.saveTool({ id: "revenue", title: "Revenue by customer", source: 'defineView({ title: "Revenue by customer", build: (v) => list(v) });', enabled: true });
  const onClose = vi.fn();
  const onOpenSurface = vi.fn();
  current = mount(<Spotter {...t.props} open onClose={onClose} onOpenSurface={onOpenSurface} />);
  await settle();
  return { ...t, onClose, onOpenSurface, ui: current };
}
const input = () => document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
const type = async (text: string) => { act(() => { const i = input(); i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); }); await wait(160); };
const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];

describe("Spotter", () => {
  it("renders nothing while closed", () => {
    const t = makeProps();
    current = mount(<Spotter {...t.props} open={false} onClose={() => {}} onOpenSurface={() => {}} />);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("is a modal combobox over a grouped listbox, with the first result active", async () => {
    await open();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(input().getAttribute("placeholder")).toBe("Search pages, examples, views, files, actions.");
    expect(input().getAttribute("aria-controls")).toBe(document.querySelector('[role="listbox"]')!.id);
    const groups = [...document.querySelectorAll('[role="listbox"] [role="group"]')].map((g) => document.getElementById(g.getAttribute("aria-labelledby")!)!.textContent);
    expect(groups).toEqual(["Pages", "Examples", "Views"]);
    expect(input().getAttribute("aria-activedescendant")).toBe(options()[0].id);
    expect(document.activeElement).toBe(input());
  });

  it("ranks, highlights matches and announces the count", async () => {
    await open();
    await type("ord");
    expect(options()[0].textContent).toContain("Orders");
    expect(options()[0].querySelector("mark")!.textContent).toBe("O");
    expect(document.querySelector('[role="status"]')!.textContent).toMatch(/^\d+ results$/);
    await type("zzzzqq");
    expect(document.querySelector('[role="status"]')!.textContent).toBe("Nothing matches “zzzzqq”");
    expect(document.body.textContent).toContain("Nothing matches “zzzzqq”");
  });

  it("moves the active option with the arrows and wraps", async () => {
    await open();
    const all = options();
    await key(input(), "ArrowDown");
    expect(input().getAttribute("aria-activedescendant")).toBe(all[1].id);
    expect(all[1].getAttribute("aria-selected")).toBe("true");
    await key(input(), "ArrowUp");
    await key(input(), "ArrowUp");
    expect(input().getAttribute("aria-activedescendant")).toBe(all[all.length - 1].id);
  });

  it("keeps the exact keyboard-picked action when files arrive before it", async () => {
    let releaseFiles: (rows: DirEntry[]) => void = () => {};
    const pendingFiles = new Promise<DirEntry[]>((resolve) => { releaseFiles = resolve; });
    const workspace = { ...memoryWorkspace({}), list: vi.fn(() => pendingFiles) };
    const first = { id: "calendar.report.v1", title: "Report", app: "Calendar" };
    const wanted = { id: "notes.report.v1", title: "Report", app: "Notes" };
    const listActions = vi.fn(async () => [first, wanted]);
    const t = await open({ workspace, listActions });
    await type("report");
    expect(options().map((o) => o.textContent)).toEqual(["ReportCalendar", "ReportNotes"]);
    await key(input(), "ArrowDown");
    const selected = () => must(options().find((o) => o.getAttribute("aria-selected") === "true"), "the active option");
    expect(selected().textContent).toBe("ReportNotes");

    await act(async () => {
      releaseFiles([{ name: "Report-A.md", kind: "file", size: 0 }, { name: "Report-B.md", kind: "file", size: 0 }]);
    });
    await settle();
    expect(options().map((o) => o.textContent)).toEqual(["Report-A.md", "Report-B.md", "ReportCalendar", "ReportNotes"]);
    const active = selected();
    expect(input().getAttribute("aria-activedescendant")).toBe(active.id);
    await key(input(), "Enter");
    expect({ chosen: active.textContent, inspected: t.inspect.mock.calls, opened: t.onOpenSurface.mock.calls })
      .toEqual({ chosen: "ReportNotes", inspected: [[wanted, "Report"]], opened: [] });
    expect(t.onClose).toHaveBeenCalledOnce();
    expect(workspace.list).toHaveBeenCalledOnce();
    expect(listActions).toHaveBeenCalledOnce();
  });

  it("opens a page in the Notebook", async () => {
    const t = await open();
    await type("orders");
    await key(input(), "Enter");
    expect(t.onOpenSurface).toHaveBeenCalledWith("notebook");
    expect(t.onClose).toHaveBeenCalled();
    t.ui.unmount();
    current = mount(<Notebook {...t.props} />);
    await settle();
    expect(current.q("article")!.getAttribute("aria-label")).toBe("Orders");
  });

  it("example results read Passed / Not run, not raw ids", async () => {
    await open();
    await type("totals");
    const example = must(options().find((o) => o.textContent?.includes("totals add up")), "the example option");
    expect(example.textContent).toContain("Not run");
    expect(example.textContent).not.toContain("idle");
  });

  it("opens an example on the Examples surface and a tool view on the Tools surface", async () => {
    const t = await open();
    await type("totals");
    await key(input(), "Enter");
    expect(t.onOpenSurface).toHaveBeenCalledWith("examples");
    t.ui.unmount();
    current = mount(<Examples {...t.props} />);
    await settle();
    expect(current.q('tr[aria-current="true"]')!.textContent).toContain("totals add up");

    const again = await open();
    await type("revenue by");
    await key(input(), "Enter");
    expect(again.onOpenSurface).toHaveBeenCalledWith("tools");
    again.ui.unmount();
    current = mount(<Tools {...again.props} />);
    await settle();
    expect(current.q('.sf-tool-title[aria-current="true"]')!.textContent).toBe("Revenue by customer");
  });

  it("inspects the result with Ctrl+Enter, and actions only inspect", async () => {
    const t = await open({ listActions: async () => [{ id: "a1", title: "Start a timer", app: "Clock" }] });
    await type("start a");
    await key(input(), "Enter");
    expect(t.inspect).toHaveBeenCalledWith({ id: "a1", title: "Start a timer", app: "Clock" }, "Start a timer");
    expect(t.onOpenSurface).not.toHaveBeenCalled();
    await type("orders");
    await key(input(), "Enter", { ctrlKey: true });
    expect(t.inspect).toHaveBeenLastCalledWith(expect.objectContaining({ id: "p_orders" }), "Orders");
    expect(t.onOpenSurface).not.toHaveBeenCalled();
  });

  it("searches files and the symbols indexed so far, and opens them in Code", async () => {
    indexFile("src/alpha.ts", "export function alphaThing() {}\n");
    const ws = memoryWorkspace({ "src/alpha.ts": "x", "docs/guide.md": "y" });
    const t = await open({ workspace: ws });
    await type("guide");
    expect(options().map((o) => o.textContent)).toContain("docs/guide.md");
    await type("alphaThing");
    const symbol = options().find((o) => o.textContent?.includes("alphaThing"))!;
    expect(symbol.textContent).toContain("src/alpha.ts:1");
    await act(async () => { symbol.click(); });
    expect(t.onOpenSurface).toHaveBeenCalledWith("code");
  });

  it("has no Files group without a workspace", async () => {
    const t = await open();
    await type("guide");
    expect(document.querySelector("[id='sf-spot-g-Files']")).toBeNull();
    expect(t.onOpenSurface).not.toHaveBeenCalled();
  });

  it("closes on Escape and gives focus back to what opened it", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const opener = document.createElement("button");
    host.append(opener);
    opener.focus();
    const t = makeProps();
    const onClose = vi.fn();
    const slot = document.createElement("div");
    host.append(slot);
    act(() => { render(<Spotter {...t.props} open onClose={onClose} onOpenSurface={() => {}} />, slot); });
    await settle();
    expect(document.activeElement).toBe(input());
    await key(input(), "Escape");
    expect(onClose).toHaveBeenCalled();
    act(() => { render(null, slot); });
    expect(document.activeElement).toBe(opener);
    host.remove();
  });
});
