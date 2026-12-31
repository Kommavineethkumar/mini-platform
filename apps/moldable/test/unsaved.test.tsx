// @vitest-environment happy-dom
// What is said when the storage does not take a script or a page.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { PageBook } from "../src/pageBook";
import { newPage, type Page } from "../src/core/notebook";
import type { Services } from "../src/services";
import { keepTools } from "../src/tools";
import { App } from "../src/ui/App";
import { Notebook } from "../src/ui/Notebook";
import { Playground } from "../src/ui/Playground";
import { click, fakeServices, memoryStore, menuItem, mount, must, settle } from "./ui-helpers";

const none = () => {};
const drawn: { unmount(): void }[] = [];
afterEach(() => { for (const d of drawn.splice(0)) d.unmount(); });
async function play(services: Services) {
  const ui = mount(<Playground services={services} inspect={none} openInPlay={none} openSpotter={none} incoming={null} announce={none} onOpenSurface={none} />);
  drawn.push(ui);
  await settle();
  const type = (v: string) => act(() => { const el = must(ui.q("textarea")) as HTMLTextAreaElement; el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
  return { ui, type };
}
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

describe("what cannot be saved is said", () => {
  it("a script, until it can be", async () => {
    const { services, store } = fakeServices(), set = store.set;
    let full = true;
    store.set = async (k, v) => { if (full && k === "play:source") throw new Error("value too large"); return set(k, v); };
    const a = await play(services);
    await a.type("const rows = 1");
    await wait(350);
    expect(a.ui.host.textContent).toContain("Your script could not be saved");
    full = false;
    click(a.ui.byText("button", "Try again"));
    await settle();
    expect(a.ui.host.textContent).not.toContain("could not be saved");
    expect(store.data.get("play:source")).toBe("const rows = 1");
  });

  it("a page, until it can be, and by its name", async () => {
    const { services, store } = fakeServices(), set = store.set, page: Page = { ...newPage("Orders"), id: "p_1" };
    store.data.set("page:p_1", page);
    let full = true;
    store.set = async (k, v) => { if (full && k.startsWith("page:")) throw new Error("value too large"); return set(k, v); };
    const ui = mount(<Notebook services={services} inspect={none} openInPlay={none} openSpotter={none} />);
    drawn.push(ui);
    await settle();
    const title = must(ui.q('.sf-page .sf-toolbar input')) as HTMLInputElement;
    await act(() => { title.value = "Orders 2026"; title.dispatchEvent(new Event("input", { bubbles: true })); });
    await wait(450);
    expect(ui.host.textContent).toContain("Your changes to “Orders 2026” could not be saved");
    full = false;
    click(ui.byText("button", "Try again"));
    await settle();
    expect(ui.host.textContent).not.toContain("could not be saved");
    expect(store.data.get("page:p_1")).toMatchObject({ title: "Orders 2026" });
  });

  it("a view, on whatever section is open, and one that could not be deleted", async () => {
    const { services, store } = fakeServices(), set = store.set, del = store.delete, off = async () => { throw new Error("full"); };
    const views = keepTools(services.session, store);
    const ui = mount(<App services={{ ...services, views }} />);
    drawn.push(ui);
    await settle();
    store.set = off;
    await act(async () => { await services.session.saveTool({ id: "count", title: "Count", source: "defineView({ title: 'Count', build: () => 'x' })", enabled: true }); });
    await settle();
    expect(ui.host.textContent).toContain("Your changes to the view “Count” could not be saved");
    store.set = set;
    click(ui.byText("button", "Try again"));
    await settle();
    expect(ui.host.textContent).not.toContain("could not be");
    expect(store.data.get("tool:count")).toMatchObject({ title: "Count" });
    store.delete = off;
    act(() => { services.session.removeTool("count"); });
    await settle();
    expect(ui.host.textContent).toContain("The view “Count” could not be deleted. It comes back");
    store.delete = del;
    click(ui.byText("button", "Try again"));
    await settle();
    expect(store.data.has("tool:count")).toBe(false);
    expect(ui.host.textContent).not.toContain("could not be");
  });

  it("a page that could not be deleted, which is in the list again", async () => {
    const { services, store } = fakeServices(), del = store.delete;
    store.data.set("page:p_1", { ...newPage("Orders"), id: "p_1" });
    store.data.set("page:p_2", { ...newPage("Plans"), id: "p_2" });
    store.set("nb:page", "p_1");
    const ui = mount(<Notebook services={services} inspect={none} openInPlay={none} openSpotter={none} />);
    drawn.push(ui);
    await settle();
    const remove = async () => {
      click(ui.q('.sf-page .sf-toolbar button[aria-label="More"]'));
      click(menuItem("Delete page"));
      await settle();
      click([...document.querySelectorAll<HTMLElement>('[role="dialog"] button, [role="alertdialog"] button')].find((b) => b.textContent?.includes("Delete")));
      await settle();
    };
    const listed = () => ui.qa('[role="option"]').map((x) => x.textContent).join();
    store.delete = async () => { throw new Error("closed"); };
    await remove();
    expect(listed()).toContain("Orders");
    expect(ui.host.textContent).toContain("“Orders” could not be deleted, so it is still in your pages.");
    store.delete = del;
    click(ui.qa('[role="option"]').find((x) => x.textContent?.includes("Orders")));
    await settle();
    await remove();
    expect(listed()).not.toContain("Orders");
    expect(ui.host.textContent).not.toContain("could not be deleted");
  });

  it("a page deleted meanwhile is not told of any more", async () => {
    const store = memoryStore(), unsaved = vi.fn(), book = new PageBook(store, none, unsaved), page = newPage("Orders");
    store.set = async () => { throw new Error("full"); };
    await book.load();
    book.add(page);
    expect(await book.flush()).toBe(false);
    expect(unsaved).toHaveBeenLastCalledWith([expect.objectContaining({ id: page.id })]);
    book.remove(page.id);
    await settle();
    expect(unsaved).toHaveBeenLastCalledWith([]);
  });
});
