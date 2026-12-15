// @vitest-environment happy-dom
// "Keep in Notes" on a notebook page (a copy the person makes, handed to Notes as a notebook note), and `{ page }` in the
// view params opening that page in the Notebook.
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseNotebookNote } from "@mini/sdk/runs";
import { App } from "../src/ui/App";
import { loadSamplePages } from "../src/pages";
import { click, fakeServices, mount, settle } from "./ui-helpers";

/** The value, or the test fails here saying it was missing. */
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("expected a value");
  return v;
}

let current: ReturnType<typeof mount> | undefined;
afterEach(() => current?.unmount());
/** The Notebook surface is fetched lazily: wait until the page is drawn. */
async function untilPage() {
  for (let i = 0; i < 40 && !current?.q("article"); i++) await settle();
}
const menu = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes(label));

describe("Keep in Notes", () => {
  it("hands the page's markdown to Notes, and says so", async () => {
    const f = fakeServices();
    await loadSamplePages(f.store);
    const keepInNotes = vi.fn(async (_md: string) => true);
    current = mount(<App services={{ ...f.services, keepInNotes }} open={{ page: "p_orders", seq: 1 }} />);
    await untilPage();
    expect(current.q("article")?.getAttribute("aria-label")).toBe("Orders");
    await click(must(current.q('article .sf-toolbar button[aria-label="More"]')));
    await click(menu("Keep in Notes"));
    await settle();
    expect(keepInNotes).toHaveBeenCalledTimes(1);
    const { title, cells } = parseNotebookNote(keepInNotes.mock.calls[0]?.[0]);
    expect(title).toBe("Orders");
    expect(cells.length).toBeGreaterThan(0);
    expect(current.host.textContent).toContain("Kept a copy in Notes as a notebook note.");
  });

  it("is not offered where there is no Mini to hand it to", async () => {
    const f = fakeServices();
    await loadSamplePages(f.store);
    current = mount(<App services={f.services} open={{ page: "p_orders", seq: 1 }} />);
    await untilPage();
    await click(must(current.q('article .sf-toolbar button[aria-label="More"]')));
    expect(menu("Copy as markdown")).toBeTruthy();
    expect(menu("Keep in Notes")).toBeUndefined();
  });
});
