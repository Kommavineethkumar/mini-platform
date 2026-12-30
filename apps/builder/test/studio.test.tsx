// @vitest-environment happy-dom
// The new parts of the studio as a person meets them: Draft with Agent, the readiness card and the Widget Preview tab.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blueprint, draftOf } from "../src/core/blueprints";
import { toggleCapability, toggleSurface } from "../src/core/edit";
import { Store } from "../src/core/persist";
import { readiness } from "../src/core/readiness";
import { App, type Host } from "../src/ui/App";
import { ReadinessCard } from "../src/ui/Readiness";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const PROMPT = "Release checklist tracker with a dashboard widget";

async function go(tool: string) {
  const b = [...root.querySelectorAll(".bd-side button")].find((x) => x.textContent?.trim().startsWith(tool));
  if (!b) throw new Error(`no ${tool} in the side nav`);
  if (b.getAttribute("aria-current") !== "page") await act(async () => { (b as HTMLElement).click(); });
  await settle();
}
/** The studio lands on Compose; `tool` is the side-nav button to press next. */
async function open(id = "focus", over: Partial<Host> = {}, tool = "Set up your app") {
  const host: Host = { store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, ...over };
  await act(async () => { render(h(App, { initial: draftOf(id), host }), root); });
  await vi.waitFor(() => expect(root.querySelector('[role="radiogroup"]')).toBeTruthy());
  if (tool !== "Set up your app") await go(tool);
  await settle();
}
const input = () => root.querySelector("#db-in") as HTMLInputElement;
async function describeIt(words: string) {
  await act(async () => { input().value = words; input().dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { root.querySelector("form.db-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
}
const button = (word: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === word) as HTMLButtonElement;
const pickedNow = async () => { await go("Set up your app"); return picked(); };
const picked = () => root.querySelector('[role="radio"][aria-checked="true"]')!.textContent ?? "";
const sheet = () => root.querySelector(".db-sheet");
const code = () => root.querySelector("textarea.code") as HTMLTextAreaElement;
async function editCode(value: string) {
  await go("Code");
  await vi.waitFor(() => expect(root.querySelector("textarea.code")).toBeTruthy());
  await act(async () => { code().value = value; code().dispatchEvent(new Event("input", { bubbles: true })); });
}

describe("Draft with Agent", () => {
  it("has a labelled prompt bar, and Draft is off until something is typed", async () => {
    await open();
    expect(input().getAttribute("placeholder")).toBe("Describe what to build…");
    expect(root.querySelector('label[for="db-in"]')!.textContent).toBe("Describe what to build");
    expect(button("Draft").disabled).toBe(true);
    expect(root.querySelector("#db-help")!.textContent).toContain("drafts from its own templates");
    expect(sheet()).toBeNull();
  });

  it("stands on Set up your app, and stays in sight elsewhere only while a proposal waits", async () => {
    await open();
    const bar = () => root.querySelector<HTMLElement>(".draftbar");
    expect(bar()?.hidden).toBe(false);
    await go("Code");
    expect(bar()?.hidden).toBe(true);
    await go("Set up your app");
    await describeIt(PROMPT);
    await go("Code");
    expect(bar()?.hidden).toBe(false);
  });

  it("offline: shows a summary of what changes, and touches nothing until Apply", async () => {
    await open();
    await describeIt(PROMPT);
    expect(sheet()!.getAttribute("aria-label")).toBe("Proposed draft");
    expect(document.activeElement).toBe(sheet());
    expect(sheet()!.querySelector("[data-source]")!.getAttribute("data-source")).toBe("template");
    expect(sheet()!.textContent).toContain("Drafted from Builder's own templates.");
    expect(sheet()!.querySelector(".db-title")!.textContent).toContain("Release checklist tracker");
    expect(sheet()!.textContent).toMatch(/Readiness \d+ of 100/);
    const fields = [...sheet()!.querySelectorAll(".db-diff tbody th")].map((t) => t.textContent);
    expect(fields).toEqual(expect.arrayContaining(["Template", "id", "name", "actions", "widgets", "capabilities"]));
    expect(sheet()!.querySelector('[aria-label="Files that change"]')!.textContent).toContain("src/worker.ts");
    expect(sheet()!.querySelector('[data-tone="warn"]')!.textContent).toContain("The project you have open stays as it is.");
    expect(await pickedNow()).toContain(blueprint("focus").title); // nothing applied yet
    await go("Code");
    await vi.waitFor(() => expect(root.querySelector("textarea.code")).toBeTruthy());
    expect((root.querySelector("textarea.code") as HTMLTextAreaElement).value).not.toContain("release.");
  });

  it("Apply opens the tailored project and announces it", async () => {
    const store = new Store(null);
    const save = vi.spyOn(store, "save");
    await open("focus", { store });
    await describeIt(PROMPT);
    await act(async () => { button("Accept").click(); });
    await settle();
    expect(sheet()).toBeNull();
    expect(await pickedNow()).toContain(blueprint("live").title);
    await go("Code");
    await vi.waitFor(() => expect(root.querySelector("textarea.code")).toBeTruthy());
    expect((root.querySelector("textarea.code") as HTMLTextAreaElement).value).toContain("release.items.list.v1");
    expect(root.querySelector('.draftbar [role="status"]')!.textContent).toBe("Applied: Release checklist tracker.");
    expect(input().value).toBe("");
    expect(save.mock.calls[0][0]).toMatchObject({ blueprint: "focus" }); // what was open is kept first
  });

  it("an accepted proposal is an app of the person's own, or takes the place of the one it was drafted for, never a draft in no list", async () => {
    const store = new Store(null);
    await open("focus", { store });
    await describeIt(PROMPT);
    await act(async () => { button("Accept").click(); });
    await vi.waitFor(async () => expect((await store.projects()).filter((p) => !p.id.startsWith("legacy:")).map((p) => p.name)).toEqual(["Release checklist tracker"]));
    const [mine] = (await store.projects()).filter((p) => !p.id.startsWith("legacy:"));
    // The same template again: this project changes, and Undo brings back what it was.
    await describeIt("Packing checklist with a dashboard widget");
    expect(sheet()?.textContent).toContain("replaces the code and details of the project you have open");
    await act(async () => { button("Accept").click(); });
    await vi.waitFor(async () => expect((await store.project(mine?.id ?? "")).name).toBe("Packing checklist"));
    expect((await store.projects()).filter((p) => !p.id.startsWith("legacy:"))).toHaveLength(1);
    await act(async () => { button("Undo").click(); });
    await vi.waitFor(async () => expect((await store.project(mine?.id ?? "")).name).toBe("Release checklist tracker"));
  });

  it("a template that is changed is an app of the person's own, which Start lists; one that is only looked at is not", async () => {
    const store = new Store(null);
    await open("focus", { store });
    const template = [...root.querySelectorAll<HTMLElement>('[role="radio"]')].find((b) => b.textContent?.includes(blueprint("live").title));
    await act(async () => { template?.click(); });
    await settle();
    expect((await store.projects()).filter((p) => !p.id.startsWith("legacy:"))).toEqual([]);
    const name = [...root.querySelectorAll<HTMLInputElement>(".bd-cols input")].find((i) => i.value === "Pulse");
    if (!name) throw new Error("no name field");
    for (const text of ["P", "Pa", "Packing"]) await act(async () => { name.value = text; name.dispatchEvent(new Event("input", { bubbles: true })); });
    await vi.waitFor(async () => expect((await store.projects()).filter((p) => !p.id.startsWith("legacy:")).map((p) => p.name)).toEqual(["Packing"]), { timeout: 3000 });
    // Undo goes back to the template as it was, a step at a time.
    for (let i = 0; i < 3; i++) await act(async () => { button("Undo").click(); });
    expect(name.value).toBe("Pulse");
    expect(button("Undo").disabled).toBe(true);
  });

  it("rejects a proposal if the editor changes while the agent is responding, then allows a new review", async () => {
    let answer!: (value: string) => void;
    const ask = vi.fn().mockImplementationOnce(() => new Promise<string>((resolve) => { answer = resolve; })).mockResolvedValue("not a plan");
    const store = new Store(null);
    const save = vi.spyOn(store, "save");
    await open("focus", { ask, store });
    await describeIt(PROMPT);
    await editCode("edited while drafting");
    await act(async () => { answer("not a plan"); });
    expect(sheet()!.textContent).toContain("Draft again and review");
    expect(button("Accept").disabled).toBe(true);
    expect(code().value).toBe("edited while drafting");
    await describeIt(PROMPT);
    expect(button("Accept").disabled).toBe(false);
    await act(async () => { button("Accept").click(); });
    await settle();
    expect(save.mock.calls[0][0].files.view).toBe("edited while drafting");
    expect(sheet()).toBeNull();
  });

  it("rejects a proposal after edits made while it is being reviewed", async () => {
    await open();
    await describeIt(PROMPT);
    await editCode("edited after the proposal");
    expect(sheet()!.textContent).toContain("Draft again and review");
    expect(button("Accept").disabled).toBe(true);
    button("Accept").click();
    expect(code().value).toBe("edited after the proposal");
    expect(await pickedNow()).toContain(blueprint("focus").title);
  });

  it("preserves edits made while Apply waits for the current project to save", async () => {
    let finishSave!: () => void;
    const store = new Store(null);
    vi.spyOn(store, "save").mockImplementationOnce((d) => new Promise((resolve) => { finishSave = () => resolve(d); }));
    await open("focus", { store });
    await describeIt(PROMPT);
    await act(async () => { button("Accept").click(); });
    await editCode("edited while saving");
    await act(async () => { finishSave(); });
    expect(code().value).toBe("edited while saving");
    expect(await pickedNow()).toContain(blueprint("focus").title);
    expect(button("Accept").disabled).toBe(true);
    expect(sheet()!.textContent).toContain("Draft again and review");
  });

  it("Discard and Escape close the sheet, leave the project alone and return focus to the field", async () => {
    await open();
    await describeIt(PROMPT);
    await act(async () => { button("Discard").click(); });
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(input());
    expect(input().value).toBe(PROMPT);
    await describeIt(PROMPT);
    await act(async () => { sheet()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(sheet()).toBeNull();
    expect(await pickedNow()).toContain(blueprint("focus").title);
  });

  it("uses the agent's plan when Agent answers with one", async () => {
    const ask = vi.fn(async (_prompt: string) => 'Sure.\n```json\n{"blueprint":"live","name":"Ship list","description":"Track release steps","ns":"ship","surfaces":["main","widget"],"why":"it is a checklist"}\n```');
    await open("focus", { ask });
    expect(root.querySelector("#db-help")!.textContent).toContain("You see what will change before anything is applied.");
    await describeIt(PROMPT);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0]).toContain(JSON.stringify(PROMPT));
    expect(sheet()!.querySelector("[data-source]")!.getAttribute("data-source")).toBe("agent");
    expect(sheet()!.textContent).toContain("Drafted with Mini's agent");
    expect(sheet()!.querySelector(".db-title")!.textContent).toContain("Ship list");
    await act(async () => { button("Accept").click(); });
    await settle();
    await go("Code");
    await vi.waitFor(() => expect(root.querySelector("textarea.code")).toBeTruthy());
    expect((root.querySelector("textarea.code") as HTMLTextAreaElement).value).toContain("ship.items.list.v1");
  });

  it("falls back to its own templates when Agent is not installed or answers with something else", async () => {
    await open("focus", { ask: async () => { throw new Error("not_found"); } });
    await describeIt(PROMPT);
    expect(sheet()!.textContent).toContain("The agent is not available");
    expect(sheet()!.querySelector("[data-source]")!.getAttribute("data-source")).toBe("template");
    expect(sheet()!.querySelector(".db-title")!.textContent).toContain("Release checklist tracker");
    render(null, root);
    await open("focus", { ask: async () => "I would rather chat." });
    await describeIt(PROMPT);
    expect(sheet()!.textContent).toContain("was not a plan Builder could use");
    expect(sheet()!.querySelector("[data-source]")!.getAttribute("data-source")).toBe("template");
  });
});

describe("readiness card", () => {
  it("is in the studio with a named score and meter", async () => {
    await open("live", {}, "Check before sharing");
    const card = root.querySelector('section[aria-label="Checks"]')!;
    expect(card.querySelector(".rd-score")!.textContent).toContain("100 of 100 · Ready");
    expect(card.querySelector("progress")!.getAttribute("aria-label")).toBe("Readiness score");
    expect(card.querySelectorAll("[data-check]")).toHaveLength(7);
    expect(card.querySelectorAll(".rd.pass")).toHaveLength(7);
    // Nothing needs a look, so what passed waits folded.
    expect(card.querySelector("h3")?.textContent).toBe("Everything looks good");
    expect(card.querySelector<HTMLDetailsElement>("details")?.open).toBe(false);
    expect(card.querySelector("details summary")?.textContent).toBe("7 checks passed");
  });

  it("names an unused permission and offers the repair", async () => {
    const onFix = vi.fn();
    await act(async () => { render(h(ReadinessCard, { result: readiness(toggleCapability(draftOf("live"), "host.fs", true)), onFix }), root); });
    const row = root.querySelector('[data-check="caps.unused"]')!;
    expect(row.className).toContain("warn");
    expect(row.textContent).toContain("To check: ");
    expect(row.textContent).toContain("Files (read) is asked for, but the code never uses it.");
    const fix = row.querySelector('button[aria-label^="Fix: "]') as HTMLButtonElement;
    await act(async () => { fix.click(); });
    expect(onFix).toHaveBeenCalledWith(expect.objectContaining({ kind: "removeCapability", id: "host.fs" }));
    expect(root.querySelector(".rd-score")!.textContent).not.toContain("100 of 100");
  });
});

describe("Widget Preview tab", () => {
  const tabEls = () => [...root.querySelectorAll('[role="tablist"][aria-label="Preview"] [role="tab"]')] as HTMLElement[];
  const tabs = () => tabEls().map((t) => (t.textContent ?? "").trim());
  it("sits beside the app view when the manifest declares widgets, with the size toggle", async () => {
    await open("live", {}, "Code");
    await vi.waitFor(() => expect(tabs().length).toBeGreaterThan(0));
    expect(tabs()).toEqual(expect.arrayContaining(["Widget preview"]));
    expect(tabs().slice(0, 2)).toEqual(["View", "Widget preview"]);
    const tab = tabEls().find((t) => t.textContent.trim() === "Widget preview")!;
    await act(async () => { tab.click(); });
    await settle();
    expect([...root.querySelectorAll('[role="radiogroup"][aria-label="Tile size"] [role="radio"]')].map((b) => b.textContent)).toEqual(["Small", "Medium", "Large"]);
    expect([...root.querySelectorAll('[role="radiogroup"][aria-label="Widget data"] [role="radio"]')].map((b) => b.textContent)).toEqual(["Live", "Sample"]);
  });
  it("is absent when there are no widgets", async () => {
    await open("botpack", {}, "Code");
    await vi.waitFor(() => expect(tabs().length).toBeGreaterThan(0));
    expect(tabs()).not.toContain("Widget preview");
  });
});

describe("Widget tool", () => {
  it("is its own tool: the tile simulator without the other preview tabs", async () => {
    await open("live", {}, "Home widget");
    await vi.waitFor(() => expect(root.querySelector("[data-widget-sim]")).toBeTruthy());
    expect(root.querySelector('[role="tablist"][aria-label="Preview"]')).toBeNull();
    expect(root.querySelector(".bd-title")!.textContent).toBe("Home widget");
    expect([...root.querySelectorAll('[role="radiogroup"][aria-label="Tile size"] [role="radio"]')].map((b) => b.textContent)).toEqual(["Small", "Medium", "Large"]);
  });
  it("says there is no widget yet and offers to add one when the blueprint can have one", async () => {
    const host: Host = { store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {} };
    await act(async () => { render(h(App, { initial: toggleSurface(draftOf("focus"), "widget", false), host }), root); });
    await go("Home widget");
    expect(root.textContent).toContain("This app has no widget yet");
    expect(root.querySelector("[data-widget-sim]")).toBeNull();
    const add = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Add a widget")!;
    expect(add).toBeTruthy();
    await act(async () => { add.click(); });
    await vi.waitFor(() => expect(root.querySelector("[data-widget-sim]")).toBeTruthy());
  });
  it("does not offer a widget to a blueprint that cannot have one", async () => {
    await open("botpack", {}, "Home widget");
    expect(root.textContent).toContain("This app has no widget yet");
    expect(root.textContent).toContain("does not offer a widget");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Add a widget")).toBe(false);
  });
});

describe("Bot tool", () => {
  it("shows the bot simulator on its own, or says there is no bot yet", async () => {
    await open("botpack", {}, "Try the bot");
    await vi.waitFor(() => expect(root.querySelector('section[aria-label="Live preview"]')).toBeTruthy());
    expect(root.querySelector('[role="tablist"][aria-label="Preview"]')).toBeNull();
    await go("Home widget");
    expect(root.textContent).toContain("This app has no widget yet");
  });
});
