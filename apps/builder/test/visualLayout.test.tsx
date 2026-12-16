// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App, type Host } from "../src/ui/App";
import { draftOf } from "../src/core/blueprints";
import { canReplaceVisualLayout, layoutFromDescription } from "../src/core/draftCreate";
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
    expect(root.querySelector<HTMLButtonElement>("#" + field.htmlFor)?.textContent?.trim()).toBe("Canvas · Canvas widget");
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

it.each(["Trigger", "Condition"] as const)("sets bot metadata without rewriting the first %s or linked Skill body", async (kind) => {
  const root = document.body.appendChild(document.createElement("div"));
  const store = new Store(null), save = vi.spyOn(store, "save");
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light",
    onTheme: () => {}, setTitle: () => {} };
  const start = { ...draftOf("botpack"), projectId: "bot-local-draft", name: "Planning bot", description: "Original description" };
  const visual = { ...visualOf(start), intent: "bot" as const,
    persona: "Read and report", triggers: "When mentioned", tools: "brief", handoffs: "Ask a person about delays",
    inputs: "A planning note", instructions: "Keep authored instructions", examples: "Question → short brief",
    blocks: [
      { ...block(kind), text: kind === "Condition" ? "priority" : "Trigger" },
      { ...block("AI Step"), text: "Summarize the issue" },
      { ...block("Handoff"), text: "Ask a person" },
    ],
  };
  const initial = applyVisual(start, visual);
  const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
  const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(430); });
  const idea = "A quick project handoff";
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () => render(<App initial={initial} host={host} />, root));
    await act(async () => button("Visual").click());
    const description = root.querySelector<HTMLInputElement>(".studio-helper input")!;
    await act(async () => {
      description.value = idea;
      description.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const submit = root.querySelector<HTMLButtonElement>(".studio-helper button[type=submit]")!;
    await act(async () => submit.click());
    await settle();
    expect(save.mock.lastCall).toBeDefined();
    const d = save.mock.lastCall![0];
    expect(d.visual).toEqual(initial.visual);
    expect(d.files.view).toBe(initial.files.view);
    expect([d.name, d.description, d.projectId, d.id]).toEqual([idea, idea, initial.projectId, initial.id]);
    expect(d.files.skill.split("\n---\n\n")[1]).toBe(initial.files.skill.split("\n---\n\n")[1]);
    expect(d.files.skill).toContain("name: a-quick-project-handoff\ndescription: A quick project handoff");
    expect(canReplaceVisualLayout(d)).toBe(true);
    expect(submit.textContent?.trim()).toBe("Set bot name and description");
    expect(root.textContent).toContain("Your flow and persona stay as they are.");
    await act(async () => button("Undo").click());
    await settle();
    expect(save.mock.lastCall![0]).toEqual(initial);
    expect(button("Undo").disabled).toBe(true);
  } finally { act(() => render(null, root)); vi.useRealTimers(); root.remove(); }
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
    expect(root.querySelector<HTMLButtonElement>("form.studio-helper button[type=submit]")?.disabled).toBe(true);
    for (const template of ["Team dashboard", "Personal tracker", "Welcome screen"]) {
      expect([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === template)?.disabled).toBe(true);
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
    await click("Preview suggestion");
    await vi.waitFor(() => expect(review()?.querySelector<HTMLIFrameElement>("iframe")?.srcdoc).toContain("Welcome page"));
    const retired = button("Replace layout");
    const retiredPreview = button("Back to proposed blocks");
    await click("New project");
    expect(button("Suggest layout").disabled).toBe(true);
    expect(button("Team dashboard").disabled).toBe(true);
    expect(review()).toBeNull();
    await submit();
    await act(async () => { retired.click(); retiredPreview.click(); });
    expect(review()).toBeNull();
    expect(root.querySelector('[aria-label="Hero: Make something useful"]')).not.toBeNull();

    await act(async () => finish(next));
    expect(root.querySelector<HTMLInputElement>('.studio-projects input')?.value).toBe(next.name);
    expect(button("Suggest layout").disabled).toBe(true);
    expect(root.querySelector<HTMLInputElement>(".studio-helper input")?.value).toBe("");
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
    return root.querySelector<HTMLButtonElement>("#" + label.htmlFor)!;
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
    expect(picker().textContent?.trim()).toBe("Canvas · List boards");
    await act(async () => { picker().focus(); picker().click(); });
    const options = document.querySelector('[role="listbox"][aria-label="When this block runs"]');
    expect([...options!.querySelectorAll('[role="option"]')].map(el => el.textContent)).toEqual(["Canvas · List boards"]);
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(hint()).toContain("installed app");
    expect(field()?.value).toBe("Private draft");
    expect(button("Undo").disabled).toBe(true);

    // A missing catalog entry must not change a draft or prevent an explicit disconnect.
    await catalog([]);
    await disconnect();
    expect(document.activeElement?.textContent).toBe("Connect action / data");
    expect(button("Disconnect action")).toBeUndefined();
    expect(picker().textContent?.trim()).toBe("No actions listed");
    expect(button("Undo").disabled).toBe(false);
    await catalog([read, write]);
    expect(picker().textContent?.trim()).toBe("Choose an action");
    expect(field()).toBeUndefined();

    await act(async () => button("Undo").click());
    expect(picker().textContent?.trim()).toBe("Canvas · List boards");
    expect(field()?.value).toBe("Private draft");
    expect(button("Undo").disabled).toBe(true);
    await disconnect(); // The same explicit control also works for a listed connection.
    expect(picker().textContent?.trim()).toBe("Choose an action");
    expect(field()).toBeUndefined();
    await act(async () => button("Undo").click());
    expect(picker().textContent?.trim()).toBe("Canvas · List boards");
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
    const picker = root.querySelector<HTMLButtonElement>("#" + label.htmlFor)!;
    await act(async () => {
      if (operation === "disconnect") button("Disconnect action").click();
      else {
        picker.click();
        picker.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      }
      await vi.advanceTimersByTimeAsync(450);
    });
    expect(button("Undo").disabled).toBe(true);
    expect(writes).not.toHaveBeenCalled();
    expect(button("Disconnect action").disabled).toBe(true);
    expect(picker.disabled).toBe(true);
    expect(document.querySelector('[role="listbox"][aria-label="When this block runs"]')).toBeNull();
    expect(document.getElementById(picker.getAttribute("aria-describedby")!)?.textContent).toMatch(/read-only.*Code/i);
    expect(root.textContent).not.toContain("Owned");
    await act(async () => button("Code").click());
    await vi.waitFor(() => expect(root.querySelector<HTMLTextAreaElement>(".editor textarea")?.value).toBe(handwritten));
  } finally {
    act(() => render(null, root));
    vi.useRealTimers();
    root.remove();
  }
});

it("tries only the exact suggested layout in the sandbox without applying it or changing the draft", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const store = new Store(null), save = vi.spyOn(store, "save");
  const ask = vi.fn();
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light",
    onTheme: () => {}, setTitle: () => {}, ask };
  const start = draftOf("focus");
  const initial = applyVisual(start, { ...visualOf(start), blocks: [{ ...block("Hero"), text: "Current draft" }] });
  const button = (word: string, base: ParentNode = root) => [...base.querySelectorAll("button")].find(b => b.textContent?.trim() === word)!;
  const click = (word: string, base?: ParentNode) => act(async () => { const b = button(word, base); b.focus(); b.click(); });
  const review = () => root.querySelector<HTMLElement>('[role="dialog"][aria-label="Review suggested layout"]')!;
  const frame = () => review()?.querySelector<HTMLIFrameElement>('iframe[title="Preview of the app\'s main view"]');
  const hero = (text: string) => root.querySelector(`[aria-label="Hero: ${text}"]`);
  const enter = async (phrase: string) => act(async () => {
    const field = root.querySelector<HTMLInputElement>(".studio-helper input")!;
    field.value = phrase;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const openSuggestion = async (phrase: string) => {
    await enter(phrase);
    await click("Suggest layout");
    await click("Preview suggestion", review());
    await vi.waitFor(() => expect(frame()?.srcdoc).toContain("Check in"));
  };
  try {
    await act(async () => render(<App initial={initial} host={host} />, root));
    await click("Visual");
    await openSuggestion("A studio dashboard with a check-in button");
    expect(root.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(review().textContent).toContain("Not applied");
    const sideBySide = review().querySelector(".proposal-review.with-preview");
    expect(sideBySide?.querySelector('[aria-label="Proposed blocks"]')?.textContent).toContain("Hero: Studio dashboard");
    expect(sideBySide?.querySelector('[aria-label="Suggested layout preview"] iframe')).toBe(frame());
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Suggested layout preview");
    expect(frame()?.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame()?.srcdoc).toContain("Studio dashboard");
    expect(frame()?.srcdoc).not.toContain("Current draft");
    expect(hero("Current draft")).not.toBeNull();
    expect(button("Undo").disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(frame()).toBeNull();
    expect(review().querySelector('ol[aria-label="Proposed blocks"]')).not.toBeNull();
    expect(document.activeElement).toBe(button("Preview suggestion", review()));

    await click("Preview suggestion", review());
    await vi.waitFor(() => expect(frame()?.srcdoc).toContain("Studio dashboard"));
    await click("Back to editing", review());
    expect(review()).toBeNull();
    expect(document.activeElement).toBe(button("Suggest layout"));
    expect(save).not.toHaveBeenCalled();

    await openSuggestion("A studio dashboard with a check-in button");
    const apply = button("Replace layout", review());
    await act(async () => { apply.focus(); apply.click(); apply.click(); });
    expect(review()).toBeNull();
    expect(hero("Studio dashboard")).not.toBeNull();
    await openSuggestion("A review dashboard with a check-in button");
    const staleApply = button("Replace layout", review());
    // Simulate another legitimate edit replacing the source while the preview is open.
    await click("Undo");
    expect(review()).toBeNull();
    expect(hero("Current draft")).not.toBeNull();
    await act(async () => staleApply.click());
    expect(hero("Review dashboard")).toBeNull();
    expect(button("Undo").disabled).toBe(true);
  } finally { act(() => render(null, root)); root.remove(); }
});

it("honors Back from only the focused, ready suggestion frame and ignores retired and unrelated frames", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const store = new Store(null), save = vi.spyOn(store, "save");
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light",
    onTheme: () => {}, setTitle: () => {} };
  const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
  const click = (text: string) => act(async () => { const b = button(text); b.focus(); b.click(); });
  const mounted = () => root.querySelector<HTMLIFrameElement>('[role="dialog"] iframe');
  const sourceOf = async () => {
    await vi.waitFor(() => expect(mounted()?.srcdoc).toContain("<!doctype html>"));
    const frame = mounted()!;
    const source = { postMessage: vi.fn() } as unknown as Window;
    Object.defineProperty(frame, "contentWindow", { value: source });
    const channel = /"(\d+(?:-\d+){3})"(?:, true)?\);<\/script>/.exec(frame.srcdoc)?.[1];
    if (!channel) throw new Error("Preview channel not found");
    return { frame, source, channel };
  };
  const signal = (source: Window, channel: string, type: string, origin = "null") => act(async () => {
    window.dispatchEvent(new MessageEvent("message", { source, origin, data: { miniPreview: 1, channel, payload: JSON.stringify({ type }) } }));
  });
  try {
    await act(async () => render(<App initial={draftOf("focus")} host={host} />, root));
    await click("Visual");
    await act(async () => {
      const field = root.querySelector<HTMLInputElement>(".studio-helper input")!;
      field.value = "A welcome page with a check-in button";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Suggest layout");
    await click("Preview suggestion");
    const first = await sourceOf();
    first.frame.focus();
    expect(document.activeElement).toBe(first.frame);
    await signal(first.source, first.channel, "suggestion-escape");
    expect(mounted()).toBe(first.frame); // before ready
    await signal(first.source, first.channel, "ready");
    button("Back to proposed blocks").focus();
    await signal(first.source, first.channel, "suggestion-escape");
    expect(mounted()).toBe(first.frame); // focus already moved to parent
    first.frame.focus();
    await signal(first.source, first.channel, "suggestion-escape", "https://unrelated.example");
    expect(mounted()).toBe(first.frame);
    await signal(first.source, first.channel, "suggestion-escape");
    expect(mounted()).toBeNull();
    expect(document.activeElement).toBe(button("Preview suggestion"));

    await click("Preview suggestion");
    const second = await sourceOf();
    expect(second.channel).not.toBe(first.channel);
    await signal(second.source, second.channel, "ready");
    second.frame.focus();
    await signal(first.source, second.channel, "suggestion-escape"); // retired / different frame
    await signal(second.source, first.channel, "suggestion-escape"); // stale document in current frame
    expect(mounted()).toBe(second.frame);
    await signal(second.source, second.channel, "suggestion-escape");
    expect(mounted()).toBeNull();

    await click("Back to editing");
    await click("Live interactive preview");
    const normal = await sourceOf();
    normal.frame.focus();
    await signal(normal.source, normal.channel, "ready");
    await signal(normal.source, normal.channel, "suggestion-escape");
    expect(mounted()).toBe(normal.frame);
    expect(save).not.toHaveBeenCalled();
    expect(button("Undo").disabled).toBe(true);
  } finally { act(() => render(null, root)); root.remove(); }
});

it("returns from the current generated draft preview without changing its selection or saving", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const store = new Store(null), save = vi.spyOn(store, "save");
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light",
    onTheme: () => {}, setTitle: () => {} };
  const start = draftOf("focus");
  const visual = { ...visualOf(start), blocks: [{ ...block("Button"), text: "Try a note", action: "notes.create.v1" }] };
  const initial = applyVisual(start, visual);
  const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
  const click = (text: string) => act(async () => { const b = button(text); b.focus(); b.click(); });
  const frame = () => root.querySelector<HTMLIFrameElement>('[role="dialog"] iframe');
  const signal = (source: Window, channel: string, type: string) => act(async () => {
    window.dispatchEvent(new MessageEvent("message", { source, origin: "null",
      data: { miniPreview: 1, channel, payload: JSON.stringify({ type }) } }));
  });
  const sourceOf = async () => {
    await vi.waitFor(() => expect(frame()?.srcdoc).toContain("<!doctype html>"));
    const element = frame()!;
    const source = { postMessage: vi.fn() } as unknown as Window;
    Object.defineProperty(element, "contentWindow", { value: source });
    const channel = /"(\d+(?:-\d+){3})"\);<\/script>/.exec(element.srcdoc)?.[1];
    if (!channel) throw new Error("Preview channel not found");
    return { element, source, channel };
  };
  try {
    await act(async () => render(<App initial={initial} host={host} />, root));
    await click("Visual");
    await click("1. Button · Try a note");
    await click("Live interactive preview");
    const first = await sourceOf();
    first.element.focus();
    await signal(first.source, first.channel, "suggestion-escape"); // not ready
    expect(frame()).toBe(first.element);
    await signal(first.source, first.channel, "ready");
    button("Back to editing").focus();
    await signal(first.source, first.channel, "suggestion-escape"); // focus already returned to parent
    expect(frame()).toBe(first.element);
    first.element.focus();
    await signal(first.source, first.channel, "suggestion-escape");
    expect(frame()).toBeNull();
    expect(document.activeElement).toBe(button("Live interactive preview"));
    expect(button("1. Button · Try a note").getAttribute("aria-pressed")).toBe("true");

    await click("Live interactive preview");
    const second = await sourceOf();
    await signal(second.source, second.channel, "ready");
    second.element.focus();
    await signal(first.source, second.channel, "suggestion-escape");
    await signal(second.source, first.channel, "suggestion-escape");
    expect(frame()).toBe(second.element);
    expect(save).not.toHaveBeenCalled();
    expect(button("Undo").disabled).toBe(true);
  } finally { act(() => render(null, root)); root.remove(); }
});

it("carries the Compose description into the current Visual project once, without running or overwriting anything", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const store = new Store(null), save = vi.spyOn(store, "save"), ask = vi.fn();
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light",
    onTheme: () => {}, setTitle: () => {}, ask };
  const start = draftOf("focus");
  const initial = applyVisual({ ...start, name: "Exact project", projectId: "prj_exact" },
    { ...visualOf(start), blocks: [{ ...block("Hero"), text: "My untouched draft" }] });
  const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
  const click = (text: string) => act(async () => { const b = button(text); b.focus(); b.click(); });
  const compose = () => root.querySelector<HTMLInputElement>("#db-in")!;
  const visual = () => root.querySelector<HTMLInputElement>(".studio-helper input")!;
  const type = (el: HTMLInputElement, text: string) => act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
  const words = "  A weekly studio dashboard with a check-in button  ";
  const local = "A very different local page";
  const verifyNoWork = () => {
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(root.querySelector('[aria-label="Hero: My untouched draft"]')).not.toBeNull();
    expect(root.querySelector<HTMLInputElement>(".studio-projects input")?.value).toBe("Exact project");
    expect(button("Undo").disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
  };
  try {
    await act(async () => render(<App initial={initial} host={host} />, root));
    expect(button("Use description in Visual")?.disabled).toBe(true);
    await type(compose(), words);
    await click("Use description in Visual");
    expect(visual().value).toBe(words);
    expect(compose().value).toBe(words);
    expect(document.activeElement).toBe(visual());
    expect(button("Suggest layout").disabled).toBe(false);
    verifyNoWork();

    await type(visual(), local);
    await click("Compose");
    expect(compose().value).toBe(words);
    await click("Use description in Visual");
    expect(visual().value).toBe(local);
    expect(compose().value).toBe(words);
    expect(document.activeElement).toBe(visual());
    expect(document.getElementById(visual().getAttribute("aria-describedby")!)?.textContent).toContain("Kept your Visual description");
    verifyNoWork();

    await click("Compose");
    await click("Visual");
    expect(visual().value).toBe(local);
    expect(document.activeElement).not.toBe(visual()); // ordinary navigation does not request handoff focus
    verifyNoWork();
  } finally { act(() => render(null, root)); root.remove(); }
});


it.each([false, true])("keeps generated names in sync unless source was hand-edited (%s)", async (manual) => {
  const root = document.body.appendChild(document.createElement("div"));
  const start = { ...draftOf("focus"), name: "Original title", projectId: "project:rename" };
  const built = applyVisual(start, { ...visualOf(start), blocks: [{ ...block("Button"), text: "Open board", action: "canvas.widget.boards.v1" }] });
  const initial = { ...built, files: {
    ...built.files, styles: "/* preserve this separate stylesheet */\n",
    ...(manual ? { worker: "// Custom worker change\n" + built.files.worker } : {}),
  } };
  const store = new Store(null);
  const save = vi.spyOn(store, "save").mockResolvedValue(undefined);
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {} };
  try {
    await act(async () => render(<App initial={initial} host={host} />, root));
    await act(async () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Visual")!.click());
    const name = root.querySelector<HTMLInputElement>('input[aria-label="Project name"]')!;
    await act(async () => {
      name.focus();
      name.value = "Renamed project";
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(document.activeElement).toBe(name);
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const renamed = save.mock.calls[0]![0];
    expect(renamed.name).toBe("Renamed project");
    expect(renamed.projectId).toBe(initial.projectId);
    expect(renamed.id).toBe(initial.id);
    expect(renamed.surfaces).toBe(initial.surfaces);
    expect(renamed.capabilities).toBe(initial.capabilities);
    expect(renamed.visual).toBe(initial.visual);
    expect(renamed.files.styles).toBe(initial.files.styles);
    expect(canReplaceVisualLayout(renamed)).toBe(!manual);
    if (manual) expect(renamed.files).toBe(initial.files);
    else {
      expect(renamed.files).toEqual(applyVisual({ ...initial, name: renamed.name }, built.visual!).files);
      expect(renamed.files.view).toBe(initial.files.view);
      expect(renamed.files.worker).toContain(renamed.name);
    }
  } finally { render(null, root); root.remove(); }
});

it("lets a generated Form supply the top-level text while keeping other action inputs editable", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const action = {
    id: "demo.capture.v1", appName: "Demo", title: "Capture answer", sideEffect: "local",
    input: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string" },
        sourceTitle: { type: "string" },
        detail: { type: "object", properties: { text: { type: "string", title: "Nested text" } } },
      },
    },
  };
  const storedInput = { text: "An earlier static value", sourceTitle: "Before", detail: { text: "Kept nested note" } };
  const start = draftOf("focus");
  const form = { ...block("Form"), text: "Feedback", action: action.id, input: storedInput };
  const button = { ...block("Button"), text: "Capture now", action: action.id, input: { text: "Button text" } };
  const initial = applyVisual(start, { ...visualOf(start), blocks: [form, button] });
  const store = new Store(null);
  const save = vi.spyOn(store, "save").mockResolvedValue(undefined);
  const host: Host = { store, actions: [action], fs: null, fsState: Promise.resolve("standalone"), theme: () => "light",
    onTheme: () => {}, setTitle: () => {} };
  const click = (label: string) => act(async () => {
    [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === label)!.click();
  });
  const inspector = () => root.querySelector(".studio-inspector")!;
  const field = (label: string) => {
    const id = [...inspector().querySelectorAll("label")].find(el => el.textContent === label)?.htmlFor;
    return id ? document.getElementById(id) as HTMLInputElement | null : null;
  };
  try {
    await act(async () => render(<App initial={initial} host={host} />, root));
    await click("Visual");
    await click("1. Form · Feedback");
    expect(inspector().textContent).toContain("Filled by the form answer. Builder’s preview doesn’t submit forms.");
    expect(field("text *")).toBeNull();
    expect(field("Nested text")?.value).toBe("Kept nested note");
    expect(field("sourceTitle")?.value).toBe("Before");
    expect(save).not.toHaveBeenCalled();
    const title = field("sourceTitle")!;
    await act(async () => {
      title.value = "After";
      title.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]![0].visual?.blocks[0]?.input).toEqual({ ...storedInput, sourceTitle: "After" });
    expect(save.mock.calls[0]![0].visual?.blocks[1]).toEqual(button);
    await click("2. Button · Capture now");
    expect(inspector().textContent).not.toContain("Filled by the form answer.");
    expect(field("text *")?.value).toBe("Button text");
    expect(field("text *")?.disabled).toBe(false);
  } finally { render(null, root); root.remove(); }
});

it("keeps an existing connection and its values until a different action is explicitly chosen", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const first = { id: "notes.create.v1", appName: "Notes", title: "Create a note", sideEffect: "local",
    input: { properties: { text: { type: "string" }, sourceTitle: { type: "string" } } } };
  const next = { id: "canvas.widget.boards.v1", appName: "Canvas", title: "Canvas widget", sideEffect: "none" };
  const start = draftOf("focus");
  const original = { ...block("Button"), action: first.id, input: { text: "Kept text", sourceTitle: "Kept origin" },
    text: "Keep this label", padding: 32 };
  const sibling = { ...block("Card"), text: "Keep this other block" };
  const initial = applyVisual(start, { ...visualOf(start), blocks: [original, sibling] });
  const store = new Store(null);
  const save = vi.spyOn(store, "save").mockResolvedValue(undefined);
  let finish!: (next: import("../src/core/types").Draft) => void;
  vi.spyOn(store, "create").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const host: Host = { store, actions: [first, next], fs: null, fsState: Promise.resolve("standalone"), theme: () => "light",
    onTheme: () => {}, setTitle: () => {} };
  const byText = (text: string) => [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === text)!;
  const picker = () => root.querySelector<HTMLButtonElement>('.studio-inspector [aria-haspopup="listbox"]')!;
  const box = () => document.querySelector('[role="listbox"][aria-label="When this block runs"]');
  const key = (target: EventTarget, value: string) => act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: value }));
  });
  const click = (el: HTMLButtonElement) => act(async () => { el.focus(); el.click(); });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const savePause = () => act(async () => { await vi.advanceTimersByTimeAsync(450); });
  try {
    await act(async () => render(<App initial={initial} host={host} />, root));
    await click(byText("Visual"));
    await click(byText("1. Button · Keep this label"));
    expect(picker()).toBeTruthy();
    picker().focus();
    await key(picker(), "ArrowDown");
    expect(box()?.querySelector('[aria-selected="true"]')?.textContent).toBe("Notes · Create a note");
    await key(document.activeElement!, "ArrowDown");
    expect(document.activeElement?.textContent).toBe("Canvas · Canvas widget");
    await key(document.activeElement!, "Escape");
    expect(box()).toBeNull();
    expect(document.activeElement).toBe(picker());
    expect(picker().textContent).toContain("Notes · Create a note");
    expect(byText("Undo").disabled).toBe(true);
    await savePause();
    expect(save).not.toHaveBeenCalled();
    await click(picker());
    const retiredBlockChoice = box()!.querySelectorAll<HTMLButtonElement>('[role="option"]')[1]!;
    await click(byText("2. Card · Keep this other block"));
    expect(box()).toBeNull();
    await act(async () => { retiredBlockChoice.click(); });
    await savePause();
    expect(save).not.toHaveBeenCalled();
    expect(picker().textContent).toContain("Choose an action");
    await click(byText("1. Button · Keep this label"));
    await click(picker());
    await click(box()!.querySelectorAll<HTMLButtonElement>('[role="option"]')[1]!);
    await savePause();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![0].visual?.blocks).toEqual([{ ...original, action: next.id, input: {} }, sibling]);
    await click(byText("Undo"));
    expect(picker().textContent).toContain("Notes · Create a note");
    await click(byText("Disconnect action"));
    await savePause();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]![0].visual?.blocks).toEqual([{ ...original, action: undefined, input: undefined }, sibling]);
    expect(picker().textContent).toContain("Choose an action");
    await click(picker());
    const retiredProjectChoice = box()!.querySelectorAll<HTMLButtonElement>('[role="option"]')[1]!;
    await click(byText("New project"));
    expect(box()).toBeNull();
    expect(picker()).toBeNull();
    const beforeRetiredChoice = save.mock.calls.length;
    await act(async () => { retiredProjectChoice.click(); });
    await savePause();
    expect(save).toHaveBeenCalledTimes(beforeRetiredChoice);
    await act(async () => finish({ ...draftOf("focus"), name: "Another project", projectId: "project:other" }));
    expect(picker()).toBeNull();
  } finally { act(() => render(null, root)); root.remove(); vi.useRealTimers(); }
});


it.each(["view", "worker", "skill", "bot"] as const)("keeps %s exact when the visual layout cannot safely own the source", async (key) => {
  const root = document.body.appendChild(document.createElement("div"));
  const base = draftOf("focus");
  const initial = applyVisual(base, { ...visualOf(base), blocks: [block("Hero"), block("Card")] });
  const manual = { ...initial, files: { ...initial.files, [key]: initial.files[key] + "\n" } };
  const store = new Store(null), save = vi.spyOn(store, "save").mockResolvedValue(undefined);
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"),
    theme: () => "light", onTheme: () => {}, setTitle: () => {} };
  const button = (text: string, within: ParentNode = root) =>
    [...within.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
  const click = (text: string, within?: ParentNode) => act(async () => button(text, within).click());
  const studio = () => root.querySelector<HTMLElement>(".visual-studio")!;
  const first = () => studio().querySelector<HTMLElement>(".canvas-block.kind-hero")!;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () => render(<App initial={manual} host={host} />, root));
    await click("Visual");
    expect(studio().textContent).toContain("Visual can’t safely update these files.");
    expect(button("Hero", studio()).disabled).toBe(true);
    expect(studio().querySelector<HTMLButtonElement>(".intent-start button")?.disabled).toBe(true);
    expect(studio().querySelector('[aria-label="Edit Hero text"]')).toBeNull();
    expect(first().getAttribute("draggable")).not.toBe("true");
    await act(async () => first().click()); // Selection and inspection still work.
    const inspector = studio().querySelector(".studio-inspector")!;
    expect(inspector.querySelector("textarea")?.disabled).toBe(true);
    expect(inspector.querySelector<HTMLInputElement>('input[type="range"]')?.disabled).toBe(true);
    expect(button("Remove block", inspector).disabled).toBe(true);
    await act(async () => {
      const content = inspector.querySelector("textarea")!;
      content.value = "Not an edit";
      content.dispatchEvent(new Event("input", { bubbles: true }));
      first().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, altKey: true }));
      button("Hero", studio()).dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(650);
    });
    expect(studio().querySelectorAll(".canvas-block")).toHaveLength(2);
    expect(first().getAttribute("aria-label")).toBe("Hero: Make something useful");
    expect(button("Undo").disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
    await click("Edit in Code", studio());
    expect(root.querySelector('section[aria-label="Code"]')).not.toBeNull();
    // Project name/Code remain ordinary independent edits; there is no added save or migration.
    await act(async () => { await vi.advanceTimersByTimeAsync(650); });
    expect(save).not.toHaveBeenCalled();
  } finally {
    act(() => render(null, root));
    vi.useRealTimers();
    root.remove();
  }
});

it.each([false, true])("edits a new sample or already generated text and keeps pre-edit state in one Undo (%s)", async (materialized) => {
  const root = document.body.appendChild(document.createElement("div"));
  const base = draftOf("focus");
  const start = materialized ? applyVisual(base, visualOf(base)) : base;
  const initial = { ...start, files: { ...start.files, styles: "/* independent styling */" } };
  const store = new Store(null), save = vi.spyOn(store, "save").mockResolvedValue(undefined);
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"),
    theme: () => "light", onTheme: () => {}, setTitle: () => {} };
  const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
  const hero = () => root.querySelector<HTMLElement>('[aria-label="Edit Hero text"]')!;
  const click = (text: string) => act(async () => button(text).click());
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () => render(<App initial={initial} host={host} />, root));
    await click("Visual");
    const inline = hero();
    expect(inline.getAttribute("contenteditable")).toBe("true");
    await act(async () => { hero().focus(); hero().blur(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(650); });
    expect(save).not.toHaveBeenCalled();
    await act(async () => {
      hero().focus();
      hero().textContent = "Authored in Visual";
      hero().blur();
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(650); });
    expect(save).toHaveBeenCalledTimes(1);
    const edited = save.mock.calls[0]![0];
    expect(edited.visual?.blocks[0]?.text).toBe("Authored in Visual");
    expect(edited.files.styles).toBe(initial.files.styles);
    expect(canReplaceVisualLayout(edited)).toBe(true);
    await click("Undo");
    await act(async () => { await vi.advanceTimersByTimeAsync(650); });
    expect(button("Undo").disabled).toBe(true);
    expect(root.querySelector('[aria-label="Hero: Make something useful"]')).not.toBeNull();
    expect(save.mock.calls.at(-1)?.[0]).toEqual(initial);
    expect(hero().textContent).toBe("Make something useful");
    if (materialized) expect(hero()).toBe(inline);
    const savedAfterUndo = save.mock.calls.length;
    await act(async () => { hero().focus(); hero().blur(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(650); });
    expect(save).toHaveBeenCalledTimes(savedAfterUndo);
    expect(button("Undo").disabled).toBe(true);
    expect(button("Redo").disabled).toBe(false);
  } finally {
    act(() => render(null, root));
    vi.useRealTimers();
    root.remove();
  }
});

it("leaves a focused inline edit and composition alone while selection changes", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const base = draftOf("focus");
  const initial = applyVisual(base, { ...visualOf(base), blocks: [block("Hero")] });
  const store = new Store(null), save = vi.spyOn(store, "save").mockResolvedValue(undefined);
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"),
    theme: () => "light", onTheme: () => {}, setTitle: () => {} };
  const hero = () => root.querySelector<HTMLElement>('[aria-label="Edit Hero text"]')!;
  const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () => render(<App initial={initial} host={host} />, root));
    await act(async () => button("Visual").click());
    const originalNode = hero();
    await act(async () => {
      originalNode.focus();
      originalNode.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      originalNode.textContent = "日本";
      originalNode.dispatchEvent(new CompositionEvent("compositionupdate", { data: "日本", bubbles: true }));
      originalNode.closest<HTMLElement>(".canvas-block")!.click();
    });
    expect(hero()).toBe(originalNode);
    expect(document.activeElement).toBe(originalNode);
    expect(originalNode.textContent).toBe("日本");
    await act(async () => { await vi.advanceTimersByTimeAsync(650); });
    expect(save).not.toHaveBeenCalled();
    await act(async () => {
      originalNode.dispatchEvent(new CompositionEvent("compositionend", { data: "日本", bubbles: true }));
      originalNode.blur();
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(650); });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![0].visual?.blocks[0]?.text).toBe("日本");
  } finally {
    act(() => render(null, root));
    vi.useRealTimers();
    root.remove();
  }
});

it("shows only needed action-source details and never invents an owner for repeated IDs", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const first = { id: "notes.first.v1", appId: "dev.notes.north", appName: "Notes", title: "Summarize", sideEffect: "local" };
  const sameApp = { ...first, id: "notes.north.other.v1" };
  const otherApp = { ...first, id: "notes.south.v1", appId: "dev.notes.south" };
  const ownerless = { ...first, id: "notes.unknown.v1", appId: undefined };
  const single = { ...first, id: "canvas.clear.v1", appName: "Canvas", title: "Clear" };
  const sameId = { ...first, id: "notes.shared.v1", title: "Busy" };
  const secondClaim = { ...sameId, appId: otherApp.appId };
  const known = { ...block("Button"), text: "Try this", action: first.id, input: { text: "Keep this" } };
  const base = draftOf("focus"), initial = applyVisual(base, { ...visualOf(base), blocks: [known] });
  const store = new Store(null), save = vi.spyOn(store, "save").mockResolvedValue(undefined);
  const host: Host = { store, actions: [first, otherApp, sameApp, ownerless, single, sameId, secondClaim],
    fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {} };
  const picker = () => root.querySelector<HTMLButtonElement>('.studio-inspector [aria-haspopup="listbox"]')!;
  const hint = () => document.getElementById(picker().getAttribute("aria-describedby")!)?.textContent;
  const options = () => [...document.querySelectorAll<HTMLButtonElement>('[role="listbox"][aria-label="When this block runs"] [role="option"]')];
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
  const key = (el: EventTarget, value: string) => act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }));
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(500); });
  try {
    await act(async () => render(<App initial={initial} host={host} />, root));
    await act(async () => button("Visual").click());
    await act(async () => button("1. Button · Try this").click());
    expect(hint()).toContain("App: dev.notes.north · Action: notes.first.v1");
    picker().focus();
    await key(picker(), "ArrowDown");
    const given = options().map(row => [row.querySelector(".t")?.textContent, row.querySelector(".mini-opt-sub")?.textContent]);
    expect(given).toEqual([
      ["Notes · Summarize", "App: dev.notes.north · Action: notes.first.v1"],
      ["Notes · Summarize", "App: dev.notes.south"],
      ["Notes · Summarize", "App: dev.notes.north · Action: notes.north.other.v1"],
      ["Notes · Summarize", "App unknown · Action: notes.unknown.v1"],
      ["Canvas · Clear", undefined],
      ["Action owner unclear", "Action: notes.shared.v1"],
    ]);
    expect(options()[0]?.getAttribute("aria-selected")).toBe("true");
    await key(document.activeElement!, "ArrowDown");
    await key(document.activeElement!, "Escape");
    expect(document.activeElement).toBe(picker());
    await flush();
    expect(save).not.toHaveBeenCalled();
    await key(picker(), "ArrowDown");
    await act(async () => options()[1]!.click());
    await flush();
    expect(save).toHaveBeenCalledTimes(1);
    const saved = save.mock.calls[0]![0];
    expect(saved.visual?.blocks).toEqual([{ ...known, action: otherApp.id, input: {} }]);
    expect(JSON.stringify(saved)).not.toContain(otherApp.appId);
    expect(hint()).toContain("App: dev.notes.south");
    expect(hint()).not.toContain(otherApp.id);
    await act(async () => button("Undo").click());
    expect(hint()).toContain("App: dev.notes.north · Action: notes.first.v1");
  } finally {
    act(() => render(null, root));
    vi.useRealTimers();
    root.remove();
  }
});
