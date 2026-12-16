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

it("reviews a template before replacing a customized app and restores it with one Undo", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const store = new Store(null), save = vi.spyOn(store, "save");
  const action = "canvas.widget.boards.v1";
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light",
    onTheme: () => {}, setTitle: () => {},
    actionsPromise: Promise.resolve([{ id: action, appName: "Canvas", title: "Canvas widget", sideEffect: "none" }]) };
  const start = draftOf("focus");
  const initial = applyVisual(start, { ...visualOf(start), blocks: [
    { ...block("Hero"), text: "Product review" }, { ...block("Button"), text: "Current check in", action },
  ] });
  const button = (title: string, base: ParentNode = root) => [...base.querySelectorAll("button")].find(b => b.textContent?.trim() === title)!;
  const click = (title: string, base?: ParentNode) => act(async () => { const b = button(title, base); b.focus(); b.click(); });
  const review = () => root.querySelector<HTMLElement>('[aria-label="Review suggested layout"]')!;
  const oldHero = () => root.querySelector('[aria-label="Hero: Product review"]');
  const retainedSelection = async () => {
    await act(async () => root.querySelector<HTMLElement>('[aria-label="Button: Current check in"]')!.click());
    const field = [...root.querySelectorAll("label")].find(l => l.textContent === "When this block runs")!;
    expect(root.querySelector<HTMLSelectElement>("#" + field.htmlFor)?.value).toBe(action);
  };
  try {
    await act(async () => render(<App initial={initial} host={host} />, root));
    await click("Visual");
    await retainedSelection();
    const prompt = root.querySelector<HTMLInputElement>(".studio-helper input")!;
    await act(async () => { prompt.value = "Unsent plan"; prompt.dispatchEvent(new Event("input", { bubbles: true })); });
    await click("Team dashboard");
    expect(review()).not.toBeNull();
    expect(oldHero()).not.toBeNull();
    expect([...review().querySelectorAll("ol li")].map(e => e.textContent)).toEqual(["Hero: Team dashboard", "Metric: Metric", "Button: Button"]);
    expect(button("Undo").disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
    const retired = button("Replace layout", review());
    await click("Back to editing", review());
    expect(document.activeElement).toBe(button("Team dashboard"));
    expect(prompt.value).toBe("Unsent plan");
    expect(oldHero()).not.toBeNull();

    await click("Team dashboard");
    await act(async () => retired.click());
    expect(oldHero()).not.toBeNull();
    await click("Replace layout", review());
    expect(review()).toBeNull();
    expect(oldHero()).toBeNull();
    expect(root.querySelector('[aria-label="Hero: Team dashboard"]')).not.toBeNull();
    await click("Undo");
    expect(oldHero()).not.toBeNull();
    await retainedSelection();
    expect(button("Undo").disabled).toBe(true);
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
    for (const template of ["Team dashboard", "Personal tracker", "Welcome screen"]) {
      await click(template);
      expect(root.querySelector('[aria-label="Review suggested layout"]')).toBeNull();
      expect(root.querySelector('[role="alert"]')?.textContent).toContain("No files were changed");
    }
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
    expect(button("Team dashboard").disabled).toBe(true);
    expect(review()).toBeNull();
    await submit();
    await act(async () => retired.click());
    expect(review()).toBeNull();
    expect(root.querySelector('[aria-label="Hero: Make something useful"]')).not.toBeNull();

    await act(async () => finish(next));
    expect(root.querySelector<HTMLInputElement>('.studio-projects input')?.value).toBe(next.name);
    expect(button("Suggest layout").disabled).toBe(false);
    expect(button("Team dashboard").disabled).toBe(false);
    expect(review()).toBeNull();
  } finally { act(() => render(null, root)); root.remove(); }
});

it("keeps keyboard focus-only canvas visits out of draft storage and Undo", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const kv = { get: vi.fn(async () => null), set: vi.fn(async () => {}) };
  const host: Host = { store: new Store(kv), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light",
    onTheme: () => {}, setTitle: () => {} };
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name)!;
  const click = (name: string) => act(async () => { button(name).focus(); button(name).click(); });
  const hero = () => root.querySelector(".canvas-block.kind-hero")?.getAttribute("aria-label");
  const visit = (kind: string, text?: string) => act(async () => {
    const editor = root.querySelector<HTMLElement>(`[contenteditable][aria-label="Edit ${kind} text"]`)!;
    editor.focus();
    expect(document.activeElement).toBe(editor);
    if (text !== undefined) editor.textContent = text;
    button("Live interactive preview").focus();
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () => render(<App initial={draftOf("focus")} host={host} />, root));
    await click("Visual");
    expect(button("Undo").disabled).toBe(true);
    await visit("Hero");
    await visit("Card");
    await act(async () => { await vi.advanceTimersByTimeAsync(450); });
    expect(kv.set).not.toHaveBeenCalled();
    expect(button("Undo").disabled).toBe(true);

    const edited = "  Friday review  ";
    await visit("Hero", edited);
    expect(hero()).toBe(`Hero: ${edited}`);
    await visit("Card");
    await click("Undo");
    expect(hero()).toBe("Hero: Make something useful");
    expect(button("Undo").disabled).toBe(true);
    await visit("Hero");
    expect(button("Redo").disabled).toBe(false);
    await click("Redo");
    expect(hero()).toBe(`Hero: ${edited}`);

    await visit("Hero", "");
    expect(hero()).toBe("Hero: ");
    await visit("Card");
    await click("Undo");
    expect(hero()).toBe(`Hero: ${edited}`);
  } finally {
    act(() => render(null, root));
    vi.useRealTimers();
    root.remove();
  }
});

it("explains the action choices for this block without dropping a saved connection", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const start = draftOf("focus");
  const read = { id: "canvas.widget.boards.v1", appName: "Canvas", title: "List boards", sideEffect: "none", input: { properties: { unpublishedLabel: { type: "string", title: "Label" } } } };
  const write = { id: "notes.save.v1", appName: "Notes", title: "Save note", sideEffect: "local" };
  const initial = applyVisual(start, { ...visualOf(start), blocks: [
    block("Button"), block("Metric"), { ...block("List"), action: read.id, input: { unpublishedLabel: "Private draft" } },
  ] });
  const host: Host = { store: new Store(null), fs: null, fsState: Promise.resolve("standalone"),
    theme: () => "light", onTheme: () => {}, setTitle: () => {} };
  const catalog = (actions: import("../src/core/visual").InstalledAction[]) => act(async () => render(<App initial={initial} host={{ ...host, actions }} />, root));
  const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
  const select = (kind: string) => act(async () => root.querySelector<HTMLElement>(`.canvas-block.kind-${kind}`)!.click());
  const picker = () => {
    const label = [...root.querySelectorAll("label")].find(l => l.textContent === "When this block runs")!;
    return root.querySelector<HTMLSelectElement>("#" + label.htmlFor)!;
  };
  const hint = () => document.getElementById(picker().getAttribute("aria-describedby")!)?.textContent;
  const disconnect = () => act(async () => { button("Disconnect action").focus(); button("Disconnect action").click(); });
  const field = () => root.querySelector<HTMLInputElement>("input[aria-label=Label]") ??
    [...root.querySelectorAll("label")].filter(l => l.textContent === "Label").map(l => root.querySelector<HTMLInputElement>("#" + l.htmlFor))[0];
  try {
    await catalog([]);
    await act(async () => button("Visual").click());
    await select("button");
    expect(picker().disabled).toBe(true);
    expect(hint()).toContain("still edit and preview");
    expect(button("Disconnect action")).toBeUndefined();
    expect(root.textContent).not.toContain("Open Builder inside Mini");

    await catalog([write]);
    expect(picker().disabled).toBe(false);
    expect(hint()).toContain("Preview simulates");
    await select("metric");
    expect(picker().disabled).toBe(true);
    expect(hint()).toContain("read-only");
    expect(picker().textContent).not.toContain(write.title);

    await select("list");
    expect(picker().disabled).toBe(true);
    expect(hint()).toContain("saved connection");
    expect(button("Disconnect action")).toBeDefined();
    await catalog([read, write]);
    expect(picker().disabled).toBe(false);
    expect(picker().value).toBe(read.id);
    expect(picker().textContent).not.toContain(write.title);
    expect(hint()).toContain("installed app");
    expect(field()?.value).toBe("Private draft");
    expect(button("Undo").disabled).toBe(true);

    // A missing catalog entry must not change a draft or prevent an explicit disconnect.
    await catalog([]);
    await disconnect();
    expect(document.activeElement?.textContent).toBe("Connect action / data");
    expect(button("Disconnect action")).toBeUndefined();
    expect(picker().selectedOptions[0]?.textContent).toBe("No actions listed");
    expect(button("Undo").disabled).toBe(false);
    await catalog([read, write]);
    expect(picker().value).toBe("");
    expect(field()).toBeUndefined();

    await act(async () => button("Undo").click());
    expect(picker().value).toBe(read.id);
    expect(field()?.value).toBe("Private draft");
    expect(button("Undo").disabled).toBe(true);
    await disconnect(); // The same explicit control also works for a listed connection.
    expect(picker().value).toBe("");
    expect(field()).toBeUndefined();
    await act(async () => button("Undo").click());
    expect(picker().value).toBe(read.id);
    expect(field()?.value).toBe("Private draft");
  } finally { act(() => render(null, root)); root.remove(); }
});

it.each(["disconnect", "change"] as const)("does not overwrite handwritten source when a connection would %s", async (operation) => {
  const root = document.body.appendChild(document.createElement("div"));
  const writes = vi.fn(async () => {});
  const action = { id: "canvas.widget.boards.v1", appName: "Canvas", title: "List boards", sideEffect: "none",
    input: { properties: { owned: { type: "string", title: "Owned" } } } };
  const next = { ...action, id: "canvas.widget.other.v1", title: "Other boards" };
  const start = draftOf("focus");
  const base = applyVisual(start, { ...visualOf(start), blocks: [{ ...block("Button"), action: action.id, input: { owned: "Keep me" } }] });
  const handwritten = base.files.view + "\n// Keep these handwritten edits";
  const initial = { ...base, files: { ...base.files, view: handwritten } };
  const host: Host = { store: new Store({ get: vi.fn(async () => null), set: writes }), fs: null,
    fsState: Promise.resolve("standalone"), theme: () => "light",
    onTheme: () => {}, setTitle: () => {}, actions: operation === "disconnect" ? [] : [action, next] };
  const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () => render(<App initial={initial} host={host} />, root));
    await act(async () => button("Visual").click());
    await act(async () => root.querySelector<HTMLElement>(".canvas-block.kind-button")!.click());
    const label = [...root.querySelectorAll("label")].find(l => l.textContent === "When this block runs")!;
    const picker = root.querySelector<HTMLSelectElement>("#" + label.htmlFor)!;
    await act(async () => {
      if (operation === "disconnect") button("Disconnect action").click();
      else {
        picker.value = next.id;
        picker.dispatchEvent(new Event("change", { bubbles: true }));
      }
      await vi.advanceTimersByTimeAsync(450);
    });
    expect(button("Undo").disabled).toBe(true);
    expect(writes).not.toHaveBeenCalled();
    expect(button("Disconnect action").disabled).toBe(true);
    expect(picker.disabled).toBe(true);
    expect(document.getElementById(picker.getAttribute("aria-describedby")!)?.textContent).toMatch(/hand-edited.*Code/i);
    expect(root.textContent).not.toContain("Owned");
    await act(async () => button("Code").click());
    await vi.waitFor(() => expect(root.querySelector<HTMLTextAreaElement>(".editor textarea")?.value).toBe(handwritten));
  } finally {
    act(() => render(null, root));
    vi.useRealTimers();
    root.remove();
  }
});
