// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { SAMPLE_PAGES } from "../src/core/samples";
import { savePage } from "../src/pages";
import { Notebook } from "../src/ui/Notebook";
import { requestNav } from "../src/ui/nav";
import { makeProps } from "./surface-fixtures";
import { click, key, menuItem, mount, settle } from "./ui-helpers";

let current: ReturnType<typeof mount> | undefined;
afterEach(() => { current?.unmount(); vi.useRealTimers(); });

async function open(withSample = true) {
  const t = makeProps();
  if (withSample) await t.services.loadSample();
  current = mount(<Notebook {...t.props} />);
  await settle();
  return { ...t, ui: current };
}
const typeInto = (el: HTMLElement | null, value: string) => act(() => { (el as HTMLInputElement).value = value; el!.dispatchEvent(new Event("input", { bubbles: true })); });

describe("Notebook", () => {
  it("says what to do with no pages and loads the sample on request", async () => {
    const t = await open(false);
    expect(t.ui.host.textContent).toContain("No pages yet. Create one or load the sample.");
    await click(t.ui.byText("button", "Load sample notebook"));
    await settle();
    expect(t.ui.qa('[role="listbox"] [role="option"]')).toHaveLength(SAMPLE_PAGES.length);
  });

  it("lists pages, shows the selected one, and remembers it", async () => {
    const t = await open();
    const options = t.ui.qa('nav [role="option"]');
    expect(options.map((o) => o.textContent)).toEqual(["Orders", "Welcome", "Writing a view"]);
    await click(options[2]);
    expect(t.ui.q("article")!.getAttribute("aria-label")).toBe("Writing a view");
    await settle();
    expect(t.store.data.get("nb:page")).toBe("p_writing-a-view");
  });

  it("stops a script that does not end, and the ones after it when the whole page was run", async () => {
    const t = await open(false);
    t.store.data.set("page:p_1", { id: "p_1", title: "Long", updated: 1, snippets: [
      { id: "s_1", kind: "script", source: "print('begun'); await new Promise(() => {}); print('on')" }, { id: "s_2", kind: "script", source: "const late = 1" }] });
    t.ui.unmount();
    current = mount(<Notebook {...t.props} />);
    const ui = current, at = (id: string) => ui.q(`[data-part="${id}"]`);
    await settle();
    click(ui.q(".sf-run-page"));
    await settle();
    expect(at("s_1")?.textContent).toContain("Running…");
    const stop = [...(at("s_1")?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Stop");
    stop?.focus();
    click(stop);
    await vi.waitFor(async () => { await settle(); expect(at("s_1")?.textContent).toContain("Stopped."); });
    expect(at("s_1")?.querySelector(".sf-printed")?.textContent).toBe("begun");
    expect(document.activeElement).toBe(at("s_1"));
    expect(at("s_2")?.querySelector(".sf-result")).toBeNull();
    expect(t.props.services.session.variables()).not.toHaveProperty("late");
    // The next one has its turn.
    click([...(at("s_2")?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Run"));
    await settle();
    expect(at("s_2")?.textContent).toContain("Done in");
  });

  it("shows the pages once Mini answers, when they could not be read at first", async () => {
    const t = makeProps();
    await t.services.loadSample();
    const list = t.services.store.list.bind(t.services.store), get = t.services.store.get.bind(t.services.store);
    let away = true;
    const no = () => { if (away) throw Object.assign(new Error("Mini is not answering."), { code: "network_error" }); };
    Object.assign(t.services.store, { list: async (p: string) => { no(); return list(p); }, get: async (k: string) => { no(); return get(k); } });
    current = mount(<Notebook {...t.props} />);
    await settle();
    expect(current.q("nav")).toBeNull();
    away = false;
    await vi.waitFor(() => expect(current!.qa('nav [role="option"]')).toHaveLength(SAMPLE_PAGES.length), { timeout: 5000 });
  });

  it("opens the page a navigation request asks for", async () => {
    requestNav({ surface: "notebook", pageId: "p_orders" });
    const t = await open();
    expect(t.ui.q("article")!.getAttribute("aria-label")).toBe("Orders");
  });

  it("searches with excerpts after a short pause", async () => {
    const t = await open();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    typeInto(t.ui.q('input[placeholder="Search pages"]')!, "practise");
    await act(async () => { vi.advanceTimersByTime(250); });
    const hits = t.ui.qa('nav [role="option"]');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].textContent).toContain("practise");
  });

  it("renders text safely and turns wiki links into navigation", async () => {
    const t = await open();
    await click(t.ui.byText('[role="option"]', "Welcome"));
    expect(t.ui.q("strong, h3, ol")).not.toBeNull();
    expect(t.ui.q("ol")!.textContent).toContain("Every object has views");
    await click(t.ui.byText("button", "Orders"));
    expect(t.ui.q("article")!.getAttribute("aria-label")).toBe("Orders");
  });

  it("offers to create a page that does not exist", async () => {
    const t = await open(false);
    await click(t.ui.byText("button", "New page"));
    await act(async () => { (t.ui.q("textarea") as HTMLElement).blur(); });
    expect(t.ui.q("section.sf-snip")!.textContent).toContain("Empty. Click to write. Link a page with [[Title]].");
    expect(t.ui.q('input[placeholder="Search pages"]')).toBeNull();
    await click(t.ui.q('[role="group"][aria-label="Text"], textarea')!);
    await typeInto(t.ui.q("textarea")!, "see [[Ghost]]");
    await act(async () => { (t.ui.q("textarea") as HTMLElement).blur(); });
    await click(t.ui.byText("button", "Ghost"));
    expect(t.ui.q('[aria-live="assertive"]')!.textContent).toContain("Page 'Ghost' does not exist. Create it?");
    expect(t.ui.qa(".btn.primary")).toHaveLength(1);
    await click(t.ui.byText("button", "Create page"));
    await settle();
    expect(t.ui.q("article")!.getAttribute("aria-label")).toBe("Ghost");
  });

  it("edits a text snippet with Enter, and saves 400 ms after the last change", async () => {
    const t = await open();
    await click(t.ui.byText('[role="option"]', "Welcome"));
    const prose = t.ui.qa(".sf-prose")[0];
    await key(prose, "Enter");
    const area = t.ui.q("textarea.sf-edit");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    typeInto(area, "Changed text");
    await act(async () => { vi.advanceTimersByTime(300); });
    expect((t.store.data.get("page:p_welcome") as { snippets: { source: string }[] }).snippets[0].source).not.toBe("Changed text");
    await act(async () => { vi.advanceTimersByTime(150); });
    expect((t.store.data.get("page:p_welcome") as { snippets: { source: string }[] }).snippets[0].source).toBe("Changed text");
  });

  it("runs a script snippet with its id as origin and offers Inspect on the value", async () => {
    const t = await open();
    await click(t.ui.byText('[role="option"]', "Orders"));
    const run = vi.spyOn(t.services.session, "run");
    const snippet = t.ui.qa("section.sf-snip").find((s) => s.querySelector("textarea")?.value.includes("const orders"))!;
    await click([...snippet.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === "Run"));
    await settle();
    expect(run).toHaveBeenCalledWith(expect.stringContaining("const orders"), expect.objectContaining({ origin: "s_orders_2" }));
    expect(snippet.querySelector('[role="status"]')!.textContent).toMatch(/Done in \d+ ms\./);
    // The result is its own table, small: the first rows, and the way to all of them.
    expect([...snippet.querySelectorAll(".mo-peek tbody tr")].map((r) => r.textContent)).toHaveLength(5);
    expect(snippet.querySelector(".mo-peek-foot")!.textContent).toBe("First 5 of 6 rowsInspect");
    await click([...snippet.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === "Inspect"));
    expect(t.inspect).toHaveBeenCalledWith(expect.any(Array), "Array(6)");
  });

  it("shows the line of a script error", async () => {
    const t = makeProps();
    await savePage(t.services.store, { id: "p1", title: "Bad", updated: 0, snippets: [{ id: "s1", kind: "script", source: "const a = 1;\nnope()" }] });
    current = mount(<Notebook {...t.props} />);
    await settle();
    await click(current.byText("button", "Run"));
    await settle();
    expect(current.q('[role="alert"]')!.textContent).toMatch(/Script stopped: .*Line 2\./);
  });

  it("runs the whole page, then its examples, and shows their status", async () => {
    const t = await open();
    await click(t.ui.byText('[role="option"]', "Orders"));
    await click(t.ui.byText("button", "Run page"));
    await settle();
    const list = t.ui.q('ul[aria-label="Examples in this snippet"]')!;
    expect(list.textContent).toContain("Passed");
    expect(list.textContent).toContain("late orders");
    expect(t.services.session.examples.list().every((e) => e.status === "pass")).toBe(true);
  });

  it("shows backlinks and navigates through them", async () => {
    const t = await open();
    await click(t.ui.byText('[role="option"]', "Orders"));
    const back = t.ui.q('nav[aria-label="Linked from"]')!;
    expect(back.textContent).toContain("Welcome");
    await click(t.ui.byText('nav[aria-label="Linked from"] button', "Welcome"));
    expect(t.ui.q("article")!.getAttribute("aria-label")).toBe("Welcome");
  });

  it("adds, moves and deletes snippets from their menus", async () => {
    const t = await open();
    await click(t.ui.byText('[role="option"]', "Welcome"));
    const count = () => t.ui.qa("section.sf-snip").length;
    expect(count()).toBe(3);
    await click(t.ui.byText("button", "Add snippet"));
    await click(document.querySelector<HTMLElement>('[role="menuitem"]:nth-child(2)')!);
    expect(count()).toBe(4);
    const second = () => t.ui.qa("section.sf-snip")[1];
    const before = second().getAttribute("aria-label");
    await click(second().querySelector<HTMLElement>('button[aria-label="More"]'));
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "Move up")!);
    expect(t.ui.qa("section.sf-snip")[0].querySelector("pre, .mo-editor, textarea")).not.toBeNull();
    expect(before).toContain("snippet 2");
    await click(t.ui.qa("section.sf-snip")[0].querySelector<HTMLElement>('button[aria-label="More"]'));
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "Delete snippet")!);
    expect(count()).toBe(3);
  });

  it("a snippet menu offers only the moves that apply", async () => {
    const t = await open();
    await click(t.ui.byText('[role="option"]', "Welcome"));
    const snips = () => t.ui.qa("section.sf-snip");
    const openMenu = (i: number) => click(snips()[i].querySelector<HTMLElement>('button[aria-label="More"]'));
    await openMenu(0);
    expect(menuItem("Move up")).toBeUndefined();
    expect(menuItem("Move down")).not.toBeUndefined();
    const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="separator"]')];
    expect(rows.map((r) => r.getAttribute("role"))).toEqual(["menuitem", "menuitem", "separator", "menuitem"]);
    expect(rows[3].textContent).toBe("Delete snippet");
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await openMenu(snips().length - 1);
    expect(menuItem("Move down")).toBeUndefined();
    expect(menuItem("Move up")).not.toBeUndefined();
  });

  it("duplicates a snippet below itself, and puts a deleted one back where it was", async () => {
    const t = await open();
    await click(t.ui.byText('[role="option"]', "Welcome"));
    const sources = () => t.ui.qa("section.sf-snip").map((s) => `${s.getAttribute("aria-label")}|${s.querySelector("textarea")?.value ?? s.textContent}`);
    const pick = async (i: number, item: string) => { await click(t.ui.qa("section.sf-snip")[i]!.querySelector<HTMLElement>('button[aria-label="More"]')); await click(menuItem(item)); await settle(); };
    const before = sources();
    await pick(0, "Duplicate");
    expect(sources()).toHaveLength(before.length + 1);
    await pick(1, "Delete snippet");
    expect(sources()).toEqual(before);
    await pick(0, "Delete snippet");
    expect(sources()).toHaveLength(before.length - 1);
    await click(t.ui.byText("button", "Undo"));
    await settle();
    expect(t.ui.qa("section.sf-snip")).toHaveLength(before.length);
    expect(t.ui.host.textContent).not.toContain("Undo");
  });

  it("duplicates a page under a name of its own", async () => {
    const t = await open();
    await click(t.ui.byText('[role="option"]', "Orders"));
    const snippets = t.ui.qa("section.sf-snip").length;
    for (const name of ["Orders copy", "Orders copy copy"]) {
      await click(t.ui.q('article .sf-toolbar button[aria-label="More"]'));
      await click(menuItem("Duplicate page"));
      await settle();
      expect(t.ui.q("article")!.getAttribute("aria-label")).toBe(name);
      expect(t.ui.qa("section.sf-snip")).toHaveLength(snippets);
    }
  });

  it("keeps a pinned page at the top of the list until it is unpinned", async () => {
    const t = await open();
    const titles = () => t.ui.qa('[aria-label="Page list"] [role="option"]').map((o) => o.textContent);
    const before = titles(), last = before.at(-1)!;
    await click(t.ui.byText('[role="option"]', last));
    const more = async (name: string) => { await click(t.ui.q('article .sf-toolbar button[aria-label="More"]')); await click(menuItem(name)); await settle(); };
    await more("Pin to the top");
    expect(titles()).toEqual([`Pinned: ${last}`, ...before.slice(0, -1)]);
    await more("Unpin page");
    expect(titles()).toEqual(before);
  });

  it("Linked from shows only when a page links here", async () => {
    const t = await open();
    await click(t.ui.byText("button", "New page"));
    await settle();
    expect(t.ui.q("article")!.getAttribute("aria-label")).toBe("Untitled");
    expect(t.ui.q('nav[aria-label="Linked from"]')).toBeNull();
    expect(t.ui.host.textContent).not.toContain("No page links here yet");
    await click(t.ui.byText('[role="option"]', "Orders"));
    expect(t.ui.q('nav[aria-label="Linked from"]')).not.toBeNull();
  });

  it("exports markdown through copy and imports it as a new page", async () => {
    const t = await open();
    await click(t.ui.byText('[role="option"]', "Orders"));
    await click(t.ui.q('article .sf-toolbar button[aria-label="More"]'));
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "Copy as markdown"));
    await settle();
    expect(t.services.copy).toHaveBeenCalledWith(expect.stringContaining("# Orders"));
    expect(t.ui.host.textContent).toContain("Copied the page as markdown.");
    await click(t.ui.q('article .sf-toolbar button[aria-label="More"]'));
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "Import markdown…"));
    typeInto(document.querySelector('[role="dialog"] textarea')!, "# Imported\n\nHello");
    await click([...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => b.textContent === "Import as new page")!);
    await settle();
    expect(t.ui.q("article")!.getAttribute("aria-label")).toBe("Imported");
    expect(t.store.data.has("page:p_orders")).toBe(true);
  });

  it("asks before deleting a page, then selects a neighbour", async () => {
    const t = await open();
    await click(t.ui.byText('[role="option"]', "Orders"));
    await click(t.ui.q('article .sf-toolbar button[aria-label="More"]'));
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "Delete page")!);
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain("Delete this page?");
    await click([...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => b.textContent === "Delete page")!);
    await settle();
    expect(t.store.data.has("page:p_orders")).toBe(false);
    expect(t.ui.qa('nav [role="option"]')).toHaveLength(2);
    expect(t.ui.q("article")).not.toBeNull();
  });
});
