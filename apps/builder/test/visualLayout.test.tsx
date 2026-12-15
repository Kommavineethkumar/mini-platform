// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App, type Host } from "../src/ui/App";
import { draftOf } from "../src/core/blueprints";
import { layoutFromDescription } from "../src/core/draftCreate";
import { Store } from "../src/core/persist";
import { applyVisual, block, visualOf } from "../src/core/visual";

it("reviews exact blocks, cancels unchanged, replaces deliberately as one Undo step, and retires stale reviews", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const store = new Store(null);
  const ask = vi.fn(), loadWorkshop = vi.fn(), save = vi.spyOn(store, "save");
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light",
    onTheme: () => {}, setTitle: () => {}, ask, loadWorkshop };
  const start = draftOf("focus");
  const initial = applyVisual(start, { ...visualOf(start), blocks: [{ ...block("Hero"), text: "Current team review" }] });
  const button = (word: string, base: ParentNode = root) => [...base.querySelectorAll("button")].find(b => b.textContent?.trim() === word)!;
  const click = (word: string, base?: ParentNode) => act(async () => { const b = button(word, base); b.focus(); b.click(); });
  const review = () => root.querySelector<HTMLElement>('[role="dialog"][aria-label="Review suggested layout"]')!;
  const enter = (s: string) => act(async () => {
    const input = root.querySelector<HTMLInputElement>(".studio-helper input")!;
    input.value = s;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const hero = (s: string) => root.querySelector(`[aria-label="Hero: ${s}"]`);
  const description = "A weekly team dashboard with goals and a check-in button";
  try {
    await act(async () => render(<App initial={initial} host={host} />, root));
    await click("Visual");
    await enter(description);
    const submit = () => act(async () => {
      root.querySelector("form.studio-helper")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await submit();
    expect(review()).not.toBeNull();
    expect(document.activeElement).toBe(button("Back to editing", review()));
    expect(review().textContent).toContain("Local template");
    expect([...review().querySelectorAll("ol li")].map(e => e.textContent)).toEqual([
      "Hero: Weekly team dashboard", `Card: ${description}`, "Metric: Overview", "List: Items", "Button: Check in",
    ]);
    expect(hero("Current team review")).not.toBeNull();
    expect(hero("Weekly team dashboard")).toBeNull();
    expect(button("Undo").disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
    const cancelledApply = button("Replace layout", review());
    await click("Back to editing", review());
    expect(review()).toBeNull();
    expect(hero("Current team review")).not.toBeNull();
    expect(root.querySelector<HTMLInputElement>(".studio-helper input")?.value).toBe(description);

    await submit();
    await act(async () => cancelledApply.click());
    expect(hero("Current team review")).not.toBeNull();
    expect(review().textContent).toContain("replaces your current blocks and their connections");
    await click("Replace layout", review());
    expect(review()).toBeNull();
    expect(hero("Weekly team dashboard")).not.toBeNull();
    expect(root.querySelector('[aria-label="Button: Check in"]')).not.toBeNull();
    expect(root.querySelector<HTMLInputElement>('.studio-projects input')?.value).toBe(initial.name);
    expect(button("Undo").disabled).toBe(false);

    await enter("A different page");
    await submit();
    const retiredApply = button("Replace layout", review());
    await click("Undo");
    expect(review()).toBeNull();
    expect(hero("Current team review")).not.toBeNull();
    // A delayed click from the previous review cannot overwrite the restored revision.
    await act(async () => retiredApply.click());
    expect(hero("Current team review")).not.toBeNull();
    expect(button("Undo").disabled).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    expect(loadWorkshop).not.toHaveBeenCalled();
  } finally { act(() => render(null, root)); root.remove(); }
});

it("keeps the local proposal deterministic, bounded, and disconnected", () => {
  const description = "A dashboard with goals, a chart, a feedback form and a button";
  const blocks = layoutFromDescription(description + " " + "x".repeat(900));
  expect(blocks).toEqual(layoutFromDescription(description + " " + "x".repeat(700)));
  expect(blocks.map(b => b.kind)).toEqual(["Hero", "Card", "Metric", "List", "Chart", "Form", "Button"]);
  expect(blocks[1]?.text).toHaveLength(200);
  expect(blocks.every(b => b.action === undefined && b.input === undefined)).toBe(true);
  expect(layoutFromDescription("  ")).toEqual([]);
});

it.each([false, true])("does not replace hand-edited files (already visual: %s)", async (visual) => {
  const root = document.body.appendChild(document.createElement("div"));
  const start = draftOf("focus");
  const base = visual ? applyVisual(start, visualOf(start)) : start;
  const customView = base.files.view + "\n// My hand-written changes";
  const initial = { ...base, files: { ...base.files, view: customView } };
  const host: Host = { store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light",
    onTheme: () => {}, setTitle: () => {} };
  const click = (title: string) => act(async () => { [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === title)!.click(); });
  try {
    await act(async () => render(<App initial={initial} host={host} />, root));
    await click("Visual");
    await act(async () => {
      const input = root.querySelector<HTMLInputElement>(".studio-helper input")!;
      input.value = "A simple welcome page";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      root.querySelector("form.studio-helper")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(root.querySelector('[aria-label="Review suggested layout"]')).toBeNull();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("No files were changed");
    await click("Code");
    await vi.waitFor(() => expect(root.querySelector<HTMLTextAreaElement>(".editor textarea")?.value).toBe(customView));
  } finally { act(() => render(null, root)); root.remove(); }
});

it("ignores a layout request and any retired approval while a different project is starting", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const store = new Store(null);
  const original = draftOf("focus");
  const next = { ...draftOf("focus"), name: "Next project", projectId: "next-project" };
  let finish!: (d: typeof next) => void;
  vi.spyOn(store, "create").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light",
    onTheme: () => {}, setTitle: () => {} };
  const button = (title: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === title)!;
  const click = (title: string) => act(async () => { button(title).click(); });
  const submit = () => act(async () => {
    root.querySelector("form.studio-helper")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  const review = () => root.querySelector('[aria-label="Review suggested layout"]');
  try {
    await act(async () => render(<App initial={original} host={host} />, root));
    await click("Visual");
    await act(async () => {
      const input = root.querySelector<HTMLInputElement>(".studio-helper input")!;
      input.value = "A simple welcome page";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await submit();
    expect(review()).not.toBeNull();
    const retired = button("Replace layout");
    await click("New project");
    expect(button("Suggest layout").disabled).toBe(true);
    expect(review()).toBeNull();
    await submit();
    await act(async () => retired.click());
    expect(review()).toBeNull();
    expect(root.querySelector('[aria-label="Hero: Make something useful"]')).not.toBeNull();

    await act(async () => finish(next));
    expect(root.querySelector<HTMLInputElement>('.studio-projects input')?.value).toBe(next.name);
    expect(button("Suggest layout").disabled).toBe(false);
    expect(review()).toBeNull();
  } finally { act(() => render(null, root)); root.remove(); }
});
