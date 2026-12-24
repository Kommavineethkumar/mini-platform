// @vitest-environment happy-dom
// The Backlog keeps a short add form, one action per row and a ⋯ menu for the rest; nothing moved is out of reach.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:one" } } }));
import { BacklogView } from "../src/BacklogView";
import { categories, type Row } from "../src/core";

const host = document.body.appendChild(document.createElement("div"));
const noop = () => {};
const ship: Row = { id: "b1", title: "Ship", minutes: 30, energy: "Low", category: categories[0], status: "open" };
function view(props: { backlog?: Row[]; category?: string; act?: (action: string, input: object) => Promise<boolean>; setPromotion?: (row: Row | null) => void; setCategory?: (category: string) => void } = {}) {
  return <BacklogView backlog={props.backlog ?? []} act={props.act ?? (async () => true)} category={props.category ?? categories[0]} setCategory={props.setCategory ?? noop}
    energy="Medium" setEnergy={noop} expectedOutput="" setExpected={noop} setIntention={noop} setTab={noop} setPromotion={props.setPromotion ?? noop} />;
}
const labelled = (text: string) => [...host.querySelectorAll("label")].find(l => l.textContent?.startsWith(text));
const group = (name: string) => host.querySelector(`fieldset[aria-label="${name}"]`) ?? undefined;
const menuItem = (text: string) => [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent === text);
async function openMore() {
  const more = host.querySelector<HTMLButtonElement>('[aria-label="More for Ship"]');
  if (!more) throw new Error("Expected the row's More button");
  await act(() => { more.click(); });
}

afterEach(() => { render(null, host); vi.clearAllMocks(); });

describe("Capital Backlog, decluttered", () => {
  it("shows the filters only when there is something to filter, and says so when the list is empty", async () => {
    await act(() => render(view(), host));
    expect(labelled("Length")).toBeUndefined();
    expect(group("Energy filter")).toBeUndefined();
    expect(host.textContent).toContain("Nothing here yet.");
    // One thing needs no filter; from two on they are there.
    await act(() => render(view({ backlog: [ship] }), host));
    expect(labelled("Length")).toBeUndefined();
    await act(() => render(view({ backlog: [ship, { ...ship, id: "two" }] }), host));
    expect(labelled("Length")?.closest(".filters")).toBeTruthy();
    expect(group("Energy filter")?.closest(".filters")).toBeTruthy();
    expect(host.textContent).not.toContain("Nothing here yet.");
  });

  it("keeps the filters while one hides every row, and says nothing matches", async () => {
    await act(() => render(view({ backlog: [ship, { ...ship, id: "two" }] }), host));
    const duration = labelled("Length")?.querySelector("select");
    if (!duration) throw new Error("Expected the duration filter");
    await act(() => { duration.value = "15"; duration.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(host.querySelector("article")).toBeNull();
    expect(labelled("Length")).toBeDefined();
    expect(host.textContent).toContain("Nothing matches these filters.");
  });

  it("puts Mark complete and Share to Board… in the row's More menu", async () => {
    await act(() => render(view({ backlog: [ship] }), host));
    const row = host.querySelector("article");
    expect([...(row?.querySelectorAll("button") ?? [])].map(b => b.textContent || b.getAttribute("aria-label"))).toEqual(["Plan this hour", "More for Ship"]);
    await openMore();
    expect(menuItem("Mark complete")).toBeDefined();
    expect(menuItem("Share to Board…")).toBeDefined();
  });

  it("completes the item from the menu", async () => {
    const act_ = vi.fn(async () => true);
    await act(() => render(view({ backlog: [ship], act: act_ }), host));
    await openMore();
    await act(() => { menuItem("Mark complete")?.click(); });
    expect(act_).toHaveBeenCalledWith("backlog.complete", { id: "b1" }, expect.stringContaining("Completed"));
    expect(menuItem("Mark complete")).toBeUndefined();
  });

  it("opens the Board share from the menu", async () => {
    const setPromotion = vi.fn();
    await act(() => render(view({ backlog: [ship], setPromotion }), host));
    await openMore();
    await act(() => { menuItem("Share to Board…")?.click(); });
    expect(setPromotion).toHaveBeenCalledWith(ship);
  });

  it("folds Category, Energy and Expected result, and opens the fold when one is set", async () => {
    await act(() => render(view(), host));
    const disc = host.querySelector<HTMLDetailsElement>("form details.set-disc");
    if (!disc) throw new Error("Expected the More options fold");
    expect(disc.open).toBe(false);
    for (const name of ["Category", "Energy", "What will be done by the end?"]) expect(disc.contains(labelled(name) ?? null)).toBe(true);
    for (const name of ["Title", "Minutes"]) expect(disc.textContent).not.toContain(name);
    await act(() => render(view({ category: categories[1] }), host));
    expect(host.querySelector<HTMLDetailsElement>("form details.set-disc")?.open).toBe(true);
  });

  it("shows a category in everyday words and saves the name it always had", async () => {
    const setCategory = vi.fn();
    await act(() => render(view({ backlog: [{ ...ship, category: "Artifact Creation" }], setCategory }), host));
    expect(host.querySelector("article")?.textContent).toContain("Making something");
    const select = [...host.querySelectorAll("label")].find(l => l.textContent?.startsWith("Category"))?.querySelector("select");
    expect([...(select?.options ?? [])].map(o => [o.value, o.textContent])).toContainEqual(["Artifact Creation", "Making something"]);
    await act(() => { if (select) { select.value = "Work & Domain Depth"; select.dispatchEvent(new Event("change", { bubbles: true })); } });
    expect(setCategory).toHaveBeenCalledWith("Work & Domain Depth");
  });

  it("names the screen Later and makes Add to Later its primary", async () => {
    await act(() => render(view(), host));
    expect(host.querySelector("h2")?.textContent).toBe("Later");
    const add = [...host.querySelectorAll("button")].find(b => b.textContent === "Add to Later");
    expect(add?.classList.contains("primary")).toBe(true);
  });
});
