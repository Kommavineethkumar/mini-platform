// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { savePage } from "../src/pages";
import { Examples } from "../src/ui/Examples";
import { requestNav } from "../src/ui/nav";
import { makeProps } from "./surface-fixtures";
import { click, mount, settle } from "./ui-helpers";

let current: ReturnType<typeof mount> | undefined;
afterEach(() => current?.unmount());

const SCRIPT = `
example("one", () => 1);
example("boom", () => assert(false, "nope"));
example("two", (n) => assertEq(n, 1), { after: "one" });
`;

async function open(script = SCRIPT) {
  const t = makeProps();
  await savePage(t.services.store, { id: "p1", title: "Checks", updated: 0, snippets: [{ id: "s1", kind: "example", source: script }] });
  await t.services.session.run(script, { origin: "s1" });
  current = mount(<Examples {...t.props} />);
  await settle();
  return { ...t, ui: current };
}
const names = (ui: NonNullable<typeof current>) => ui.qa("tbody tr").map((r) => r.querySelector("td:nth-child(2)")!.firstChild!.textContent);

describe("Examples", () => {
  it("says what to do when there are none", async () => {
    current = mount(<Examples {...makeProps().props} />);
    await settle();
    expect(current.host.textContent).toContain("No examples yet");
  });

  it("lists examples with status, dependencies and the page they came from", async () => {
    const t = await open();
    expect(names(t.ui)).toEqual(["one", "boom", "two"]);
    const row = t.ui.qa("tbody tr")[2];
    expect(row.textContent).toContain("Not run");
    expect(row.textContent).toContain("one");
    expect(row.textContent).toContain("Checks");
  });

  it("runs all, reports the failure in a status region and still runs the rest", async () => {
    const t = await open();
    await click(t.ui.byText("button", "Run all examples"));
    await settle();
    expect(t.ui.q('[role="status"]')!.textContent).toBe("1 failed. First: boom — AssertionError: nope.");
    const rows = t.ui.qa("tbody tr");
    expect(rows[0].textContent).toContain("Passed");
    expect(rows[1].textContent).toContain("Failed");
  });

  it("filters to failed ones, runs one, and inspects a result with its name", async () => {
    const t = await open();
    await click(t.ui.q('button[aria-label="Run one"]')!);
    await settle();
    await click(t.ui.q('button[aria-label="Inspect result of one"]')!);
    expect(t.inspect).toHaveBeenCalledWith(1, "one");
    await click(t.ui.byText("button", "Run boom") ?? t.ui.q('button[aria-label="Run boom"]')!);
    await settle();
    await click(t.ui.q('button[role="switch"]')!);
    expect(names(t.ui)).toEqual(["boom"]);
  });

  it("Failed only appears only when something failed", async () => {
    const t = await open();
    expect(t.ui.q('button[role="switch"]')).toBeNull();
    await click(t.ui.q('button[aria-label="Run one"]'));
    await settle();
    expect(t.ui.q('button[role="switch"]')).toBeNull();
    await click(t.ui.q('button[aria-label="Run boom"]'));
    await settle();
    expect(t.ui.q('button[role="switch"]')).not.toBeNull();
  });

  it("Inspect result shows only for a passed example", async () => {
    const t = await open();
    expect(t.ui.q('button[aria-label="Inspect result of one"]')).toBeNull();
    expect(t.ui.q('button[aria-label="Run one"]')).not.toBeNull();
    expect(t.ui.qa("tbody button:disabled")).toHaveLength(0);
    await click(t.ui.q('button[aria-label="Run one"]'));
    await settle();
    expect(t.ui.q('button[aria-label="Inspect result of one"]')).not.toBeNull();
  });

  it("sorts by a column and says so with aria-sort", async () => {
    const t = await open();
    const header = (title: string) => t.ui.qa("th").find((h) => h.textContent?.includes(title))!;
    await click(header("Name").querySelector("button")!);
    expect(header("Name").getAttribute("aria-sort")).toBe("ascending");
    expect(names(t.ui)).toEqual(["boom", "one", "two"]);
    await click(header("Name").querySelector("button")!);
    expect(header("Name").getAttribute("aria-sort")).toBe("descending");
    expect(names(t.ui)).toEqual(["two", "one", "boom"]);
    expect(header("Status").getAttribute("aria-sort")).toBe("none");
  });

  it("keeps empty times and dependencies last in either sort direction, including a real zero time", async () => {
    const t = makeProps();
    const fn = vi.fn(() => { throw new Error("sorting must not run an example"); });
    vi.spyOn(t.services.session.examples, "list").mockReturnValue([
      { name: "missing", fn, after: [], status: "idle" },
      { name: "slow", fn, after: ["beta"], status: "pass", ms: 12 },
      { name: "zero", fn, after: ["alpha"], status: "pass", ms: 0 },
      { name: "unknown", fn, after: [], status: "idle" },
    ]);
    current = mount(<Examples {...t.props} />);
    await settle();
    const ui = current;
    const header = (title: string) => ui.qa("th").find((h) => h.textContent?.includes(title))?.querySelector("button");
    for (const title of ["Time", "Runs after"]) {
      await click(header(title));
      expect(names(ui)).toEqual(["zero", "slow", "missing", "unknown"]);
      await click(header(title));
      expect(names(ui)).toEqual(["slow", "zero", "missing", "unknown"]);
    }
    expect(fn).not.toHaveBeenCalled();
  });

  it("follows examples being defined later, and highlights the one asked for", async () => {
    const t = await open();
    requestNav({ surface: "examples", name: "two" });
    t.services.session.examples.register({ name: "late", fn: () => 3, after: [] });
    await settle();
    expect(names(t.ui)).toContain("late");
    expect(t.ui.q('tr[aria-current="true"]')!.textContent).toContain("two");
  });
});
