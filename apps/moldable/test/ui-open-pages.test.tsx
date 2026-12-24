// @vitest-environment happy-dom
// The rows of the open pages, code files and script (src/openPages.ts), with the app on screen.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import type { SidebarEntry } from "@mini/types";
import manifest from "../manifest.json";
import type { Page } from "../src/core/notebook";
import { OpenPages, openRequest, type OpenRequest } from "../src/openPages";
import { App } from "../src/ui/App";
import { makeProps, memoryWorkspace, wait } from "./surface-fixtures";
import { click, menuItem, mount, must, settle } from "./ui-helpers";

// The app loads its tabs when they are first shown: have them ready.
beforeAll(async () => { await Promise.all([import("../src/ui/Notebook"), import("../src/ui/Tools")]); });

let current: ReturnType<typeof mount> | undefined;
afterEach(() => { current?.unmount(); current = undefined; });

function sidebar(rows: SidebarEntry[] = []) {
  const store = new Map(rows.map((r) => [r.id, r]));
  const on = new Map<string, (a: { id: string }) => unknown>();
  return {
    store,
    api: {
      async upsert(list: SidebarEntry[]) {
        for (const e of list) { const { ownerInstance, ...rest } = e; store.set(e.id, ownerInstance ? e : rest as SidebarEntry); }
        return store.size;
      },
      async remove(ids: string[]) { for (const id of ids) store.delete(id); return store.size; },
      async list() { return [...store.values()]; },
      on(c: string, fn: (a: { id: string }) => unknown) { on.set(c, fn); return () => { on.delete(c); }; },
    },
    ask: async (c: string, id = "") => { let out: unknown; await act(async () => { out = await on.get(c)?.({ id }); }); await settle(); return out; },
  };
}
const row = (id: string, more: Partial<SidebarEntry> = {}): SidebarEntry => ({ id: `page:${id}`, kind: "item", title: id, ...more });

async function open(o: { open?: OpenRequest; rows?: SidebarEntry[]; last?: string; keep?: ReturnType<typeof makeProps> } = {}) {
  const t = o.keep ?? makeProps();
  if (!o.keep) await t.services.loadSample();
  if (o.last) t.store.data.set("nb:page", o.last);
  const bar = sidebar(o.rows);
  const told = new Set<(key?: string) => void>();
  const openPages = new OpenPages({ sidebar: bar.api as never, instance: "v1", settleMs: 0 }, t.store, t.services.workspace);
  const services = { ...t.services, openPages, onStored: (fn: (key?: string) => void) => { told.add(fn); return () => { told.delete(fn); }; } };
  const ui = mount(<App services={services} open={o.open && { ...o.open, seq: 1 }} />);
  current = ui;
  const calm = async () => { await settle(); await openPages.settled(); await settle(); };
  await calm();
  return {
    ...t, ui, bar, openPages, calm, services,
    rows: () => [...bar.store.keys()].sort(),
    mine: () => [...bar.store.values()].filter((r) => r.ownerInstance === "v1").map((r) => r.id),
    article: () => ui.q("article")?.getAttribute("aria-label"),
    tab: async (name: string) => { await click(ui.byText('header [role="tab"]', name)); await vi.waitFor(() => { expect(ui.q('header [role="tab"][aria-selected="true"]')?.textContent).toBe(name); if (name !== "Play") expect(ui.q("main .sf-nb, main .sf-tools, main .sf-tool-start")).not.toBeNull(); }); await calm(); },
    pick: async (title: string) => { await click(ui.byText('[role="option"]', title)); await calm(); },
    /** Another view wrote this key. */
    stored: async (key: string) => { await act(async () => { for (const fn of told) fn(key); }); await calm(); },
    /** Another view saved or deleted this page. */
    elsewhere: async (id: string, page?: Page) => {
      if (page) t.store.data.set(`page:${id}`, page); else t.store.data.delete(`page:${id}`);
      await act(async () => { for (const fn of told) fn(`page:${id}`); });
      await calm();
    },
  };
}
const type = (el: HTMLElement | null, value: string) => act(() => { const f = must(el) as HTMLInputElement; f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); });

describe("open notebook pages in the sidebar", () => {
  it("gives a row to each page the person chose, and none to one that came up by itself", async () => {
    const t = await open({ last: "p_orders" });
    expect(t.rows()).toEqual([]);
    await t.tab("Notebook");
    expect(t.article()).toBe("Orders");
    expect(t.rows()).toEqual([]);
    await t.pick("Welcome");
    await t.pick("Writing a view");
    expect(t.rows()).toEqual(["page:p_welcome", "page:p_writing-a-view"]);
    expect(t.mine()).toEqual(["page:p_writing-a-view"]);
    expect(t.bar.store.get("page:p_welcome")).toMatchObject({ title: "Welcome", subtitle: expect.stringMatching(/script|text only/) });
  });

  it("gives a row to the page that came up by itself once it is edited, and the row follows its name", async () => {
    const t = await open({ last: "p_orders" });
    await t.tab("Notebook");
    type(t.ui.q("article input"), "Orders, June");
    await t.calm();
    expect(t.bar.store.get("page:p_orders")?.title).toBe("Orders, June");
  });

  it("keeps the row a page already had, unless another view shows it", async () => {
    const t = await open({ last: "p_orders", rows: [row("p_orders")] });
    await t.tab("Notebook");
    expect(t.mine()).toEqual(["page:p_orders"]);
    current?.unmount();
    const u = await open({ last: "p_orders", rows: [row("p_orders", { ownerInstance: "v2" })] });
    await u.tab("Notebook");
    expect(u.mine()).toEqual([]);
  });

  it("shows no page on another tab, and comes back to this view's own page", async () => {
    const t = await open({ open: { page: "p_welcome" } });
    expect(t.mine()).toEqual(["page:p_welcome"]);
    await t.tab("Play");
    expect(t.mine()).toEqual([]);
    expect(t.rows()).toEqual(["page:p_welcome"]);
    t.store.data.set("nb:page", "p_orders"); // another view chose this one
    await t.tab("Notebook");
    expect(t.article()).toBe("Welcome");
    expect(t.mine()).toEqual(["page:p_welcome"]);
  });

  it("opens a pressed row here when no page is open, and in another view when one is", async () => {
    const t = await open({ rows: [row("p_orders"), row("p_gone")] });
    expect(await t.bar.ask("activate", "page:p_gone")).toEqual({ opened: false });
    expect(await t.bar.ask("activate", "page:p_orders")).toEqual({ opened: true });
    await t.calm();
    expect(t.article()).toBe("Orders");
    expect(await t.bar.ask("activate", "page:p_welcome")).toEqual({ another: { page: "p_welcome" } });
    expect(t.article()).toBe("Orders");
    expect(t.rows()).toEqual(["page:p_orders"]);
  });

  it("saves before it closes, then shows the list with no page open", async () => {
    const t = await open({ open: { page: "p_orders" } });
    type(t.ui.q("article input"), "Orders, June");
    expect(await t.bar.ask("close", "page:p_orders")).toEqual({ closed: true });
    await t.calm();
    expect((t.store.data.get("page:p_orders") as Page).title).toBe("Orders, June");
    expect(t.rows()).toEqual([]);
    expect(t.ui.q("article")).toBeNull();
    expect(t.ui.host.textContent).toContain("No page open.");
    await t.pick("Welcome");
    expect(t.rows()).toEqual(["page:p_welcome"]);
  });

  it("does not close a page it could not save", async () => {
    const t = await open({ open: { page: "p_orders" } });
    t.store.set = async () => { throw new Error("away"); };
    type(t.ui.q("article input"), "Orders, June");
    expect(await t.bar.ask("close", "page:p_orders")).toEqual({ closed: false });
    await t.calm();
    expect(t.article()).toBe("Orders, June");
    expect(t.rows()).toEqual(["page:p_orders"]);
  });

  it("makes a new page here with nothing open, and otherwise in another view, once per press", async () => {
    const t = await open();
    const count = () => [...t.store.data.keys()].filter((k) => k.startsWith("page:")).length;
    const before = count();
    expect(await t.bar.ask("create")).toEqual({ ok: true });
    await t.calm();
    expect(t.article()).toBe("Untitled");
    expect(count()).toBe(before + 1);
    expect(t.mine()).toHaveLength(1);
    const one = await t.bar.ask("create") as { another: unknown }, two = await t.bar.ask("create") as { another: unknown };
    expect(count()).toBe(before + 1);
    const asked = must(openRequest(one.another)) as { page: string; fresh?: boolean };
    expect(asked.fresh).toBe(true);
    expect((openRequest(two.another) as { page: string }).page).not.toBe(asked.page);

    current?.unmount();
    const other = await open({ keep: t, open: asked });
    expect(other.article()).toBe("Untitled 2");
    expect(count()).toBe(before + 2);
    expect(other.mine()).toEqual([`page:${asked.page}`]);
    current?.unmount();
    const reloaded = await open({ keep: t, open: asked });
    expect(count()).toBe(before + 2);
    expect(reloaded.mine()).toEqual([`page:${asked.page}`]);
  });

  it("takes the row of a deleted page away, deleted here or in another view", async () => {
    const t = await open({ open: { page: "p_orders" } });
    await click(t.ui.q('article .sf-toolbar button[aria-label="More"]'));
    await click(menuItem("Delete page"));
    await click([...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => b.textContent === "Delete page"));
    await t.calm();
    expect(t.rows()).toEqual([]);
    await t.pick("Welcome");
    expect(t.rows()).toEqual(["page:p_welcome"]);
    await t.elsewhere("p_welcome");
    expect(t.rows()).toEqual([]);
    expect(t.article()).toBe("Writing a view");
  });

  it("shows a page another view changed, and its new name on the row", async () => {
    const t = await open({ open: { page: "p_orders" } });
    const page = t.store.data.get("page:p_orders") as Page;
    await t.elsewhere("p_orders", { ...page, title: "Orders, renamed" });
    expect(t.article()).toBe("Orders, renamed");
    expect(t.bar.store.get("page:p_orders")?.title).toBe("Orders, renamed");
  });

  it("keeps an unsaved edit of a view script when a row opens a page over it", async () => {
    const t = makeProps();
    await t.services.loadSample();
    await t.services.session.saveTool({ id: "t1", title: "Mine", source: "1", enabled: true });
    const v = await open({ keep: t });
    await v.tab("Tools");
    await vi.waitFor(() => { expect(v.ui.q(".sf-tool-edit input")).not.toBeNull(); });
    type(v.ui.q(".sf-tool-edit input"), "Mine, better");
    await v.calm();
    await v.bar.ask("activate", "page:p_orders");
    await v.calm();
    expect(v.article()).toBe("Orders");
    await v.tab("Tools");
    expect((v.ui.q(".sf-tool-edit input") as HTMLInputElement).value).toBe("Mine, better");
  });
});

const FILES = { "src/a.ts": "export const alpha = 1;\n", "src/b.ts": "export const beta = 2;\n", "README.md": "# Title\n" };
const withFiles = () => makeProps({ workspace: memoryWorkspace(FILES) });
const viewer = (t: Awaited<ReturnType<typeof open>>) => t.ui.q(".sf-viewer")?.textContent ?? "";
const script = (t: Awaited<ReturnType<typeof open>>) => must(t.ui.q(".mo-play textarea") as HTMLTextAreaElement | null);

describe("open code files in the sidebar", () => {
  beforeAll(async () => { await import("../src/ui/Coder"); });

  it("gives each opened file a row, and brings it back from another tab", async () => {
    const t = await open({ keep: withFiles(), open: { file: "src/a.ts" } });
    expect(viewer(t)).toContain("alpha");
    expect(t.bar.store.get("file:src/a.ts")).toMatchObject({ title: "a.ts", subtitle: "Code in src", ownerInstance: "v1" });
    await click(t.ui.qa('[role="treeitem"]').find((n) => n.textContent === "README.md"));
    await t.calm();
    expect(t.rows()).toEqual(["file:README.md", "file:src/a.ts"]);
    expect(t.mine()).toEqual(["file:README.md"]);
    expect(t.bar.store.get("file:README.md")?.subtitle).toBe("Code");
    await click(t.ui.byText('header [role="tab"]', "Play"));
    await t.calm();
    expect(t.mine()).toEqual([]);
    await click(t.ui.byText('header [role="tab"]', "Code"));
    await t.calm();
    expect(viewer(t)).toContain("Title");
    expect(t.mine()).toEqual(["file:README.md"]);
  });

  it("opens a pressed file here with nothing open, and otherwise in another view", async () => {
    const t = await open({ keep: withFiles(), rows: [{ ...row("x"), id: "file:src/b.ts" }, { ...row("x"), id: "file:src/gone.ts" }] });
    expect(await t.bar.ask("activate", "file:src/gone.ts")).toEqual({ opened: false });
    expect(t.rows()).toEqual(["file:src/b.ts"]);
    expect(await t.bar.ask("activate", "file:src/b.ts")).toEqual({ opened: true });
    await t.calm();
    expect(viewer(t)).toContain("beta");
    expect(await t.bar.ask("activate", "file:src/a.ts")).toEqual({ another: { file: "src/a.ts" } });
    expect(await t.bar.ask("activate", "page:p_1")).toEqual({ another: { page: "p_1" } });
    expect(viewer(t)).toContain("beta");
  });

  it("keeps the row of a file whose folder can't be read now", async () => {
    const t = withFiles();
    const v = await open({ keep: t, rows: [{ ...row("x"), id: "file:src/b.ts" }] });
    t.services.workspace.list = async () => { throw new Error("away"); };
    expect(await v.bar.ask("activate", "file:src/b.ts")).toEqual({ opened: true });
    expect(v.rows()).toContain("file:src/b.ts");
  });

  it("closes the file with its row", async () => {
    const t = await open({ keep: withFiles(), open: { file: "src/a.ts" } });
    expect(await t.bar.ask("close", "file:src/a.ts")).toEqual({ closed: true });
    await t.calm();
    expect(viewer(t)).toContain("Choose a file");
    expect(t.rows()).toEqual([]);
  });
});

describe("the script in Play in the sidebar", () => {
  it("has a row once it is edited or run, named by its first line", async () => {
    const t = await open();
    expect(t.rows()).toEqual([]);
    type(script(t), "// Orders by month\n1 + 1");
    await t.calm();
    expect(t.bar.store.get("play")).toMatchObject({ title: "Playground", subtitle: "Orders by month", ownerInstance: "v1" });
    current?.unmount();
    const u = await open();
    await click(u.ui.byText("button", "Run"));
    await u.calm();
    expect(u.mine()).toEqual(["play"]);
  });

  it("stays on screen when a page is pressed, and the page opens in another view", async () => {
    const t = await open({ rows: [row("p_orders")] });
    type(script(t), "2 + 2");
    await t.calm();
    expect(await t.bar.ask("activate", "page:p_orders")).toEqual({ another: { page: "p_orders" } });
    expect(await t.bar.ask("create")).toEqual({ another: { newPage: expect.any(String) } });
    expect(script(t).value).toBe("2 + 2");
  });

  it("gives its row up on another tab, and a press brings Play back", async () => {
    const t = await open();
    type(script(t), "3 + 3");
    await t.calm();
    await t.tab("Tools");
    expect(t.mine()).toEqual([]);
    expect(await t.bar.ask("activate", "play")).toEqual({ opened: true });
    await t.calm();
    expect(t.ui.q('header [role="tab"][aria-selected="true"]')?.textContent).toBe("Play");
    expect(t.mine()).toEqual(["play"]);
  });

  it("saves and keeps the script when its row is closed, and has a row again once it is edited", async () => {
    const t = await open();
    type(script(t), "4 + 4");
    await t.calm();
    expect(await t.bar.ask("close", "play")).toEqual({ closed: true });
    await t.calm();
    expect(t.store.data.get("play:source")).toBe("4 + 4");
    expect(script(t).value).toBe("4 + 4");
    expect(t.rows()).toEqual([]);
    type(script(t), "4 + 5");
    await t.calm();
    expect(t.mine()).toEqual(["play"]);
  });

  it("keeps its row when it could not be saved", async () => {
    const t = await open();
    t.store.set = async () => { throw new Error("away"); };
    type(script(t), "5 + 5");
    expect(await t.bar.ask("close", "play")).toEqual({ closed: false });
    await t.calm();
    expect(t.mine()).toEqual(["play"]);
  });

  it("follows what another view wrote, but never over words not saved yet", async () => {
    const t = await open();
    await wait(350);
    const told = async (text: string) => { t.store.data.set("play:source", text); await t.stored("play:source"); };
    await told("6 + 6");
    expect(script(t).value).toBe("6 + 6");
    type(script(t), "mine");
    await told("theirs");
    expect(script(t).value).toBe("mine");
  });
});

describe("view params and manifest", () => {
  it("reads a page, a new page, a file or the script, and nothing else", () => {
    expect(openRequest({ page: "p_a" })).toEqual({ page: "p_a" });
    expect(openRequest({ newPage: "p_b" })).toEqual({ page: "p_b", fresh: true });
    expect(openRequest({ file: "src/a.ts" })).toEqual({ file: "src/a.ts" });
    expect(openRequest({ play: true })).toEqual({ play: true });
    for (const bad of [undefined, null, {}, { page: "" }, { page: "../x" }, { newPage: true }, { file: "" }, { file: "/etc/passwd" }, { file: "a/../../b" }, { play: "yes" }]) expect(openRequest(bad)).toBeUndefined();
  });

  it("asks for the sidebar with private titles", () => {
    expect(manifest.capabilities.find((c) => c.id === "shell.sidebar")).toMatchObject({ privacy: "private", create: "New page" });
  });
});
