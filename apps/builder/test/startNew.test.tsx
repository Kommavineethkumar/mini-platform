// @vitest-environment happy-dom
// BLD-01: "What are you making?" with four kinds, then "Name your …" with Create. App and Widget are made from the starters as a
// project of their own; an add-on and a theme say where they are made and make nothing.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BLUEPRINTS, draftOf } from "../src/core/blueprints";
import { KINDS, addonCommand, checkName, draftForKind, kindPlan, starterFor } from "../src/core/kinds";
import { validateDraft } from "../src/core/validate";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";
import { StartNew } from "../src/ui/StartNew";

let root: HTMLElement | undefined;
afterEach(() => { if (root) { render(null, root); root.remove(); root = undefined; } vi.restoreAllMocks(); });
const el = () => root as HTMLElement;
const text = () => document.body.textContent ?? "";
const button = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const press = (label: string) => act(async () => { button(label)?.click(); });
const typeName = (v: string) => act(async () => {
  const i = document.body.querySelector(".mini-sheet input") as HTMLInputElement;
  i.value = v; i.dispatchEvent(new Event("input", { bubbles: true }));
});

describe("kinds (pure)", () => {
  it("lists App, Add-on, Theme and Widget in that order and keeps every starter", () => {
    expect(KINDS.map((k) => k.title)).toEqual(["App", "Add-on", "Theme", "Widget"]);
    expect(BLUEPRINTS.map((b) => b.id)).toEqual(["focus", "quick", "watch", "triage", "live", "botpack"]);
  });

  it("checks the name", () => {
    expect(checkName("  ").error).toBe("Give it a name.");
    expect(checkName("x".repeat(41)).error).toContain("under 41");
    expect(checkName("  Focus   timer ").name).toBe("Focus timer");
  });

  it("an app keeps the open starter when it has a view, a widget is the widget alone", () => {
    expect(starterFor("app", "watch")).toBe("watch");
    expect(starterFor("widget", "quick")).toBe("live");
    expect(starterFor("widget", "focus")).toBe("focus");
    expect(kindPlan("app", "Focus timer", "focus").surfaces).toContain("main");
    expect(kindPlan("widget", "Focus today", "quick").surfaces).toEqual(["widget"]);
  });

  it("makes a named, valid draft as a new project", () => {
    for (const kind of ["app", "widget"] as const) {
      const d = draftForKind(kind, "Focus timer", draftOf("focus"), "p-new");
      expect(d.name).toBe("Focus timer");
      expect(d.projectId).toBe("p-new");
      expect(validateDraft(d).filter((i) => i.severity === "error")).toEqual([]);
    }
    expect(() => draftForKind("app", "", draftOf("focus"), "p")).toThrow("Give it a name.");
  });

  it("an add-on starts from the terminal as a plugin", () => {
    expect(addonCommand("Blame lens")).toBe("mini app new blame-lens --kind plugin --for dev.mini.editor");
  });
});

describe("the start sheet", () => {
  const mount = async (onCreate = vi.fn(async () => true), onClose = vi.fn()) => {
    root = document.createElement("div"); document.body.append(root);
    await act(async () => { render(h(StartNew, { draft: draftOf("focus"), onCreate, onClose }), el()); });
    return { onCreate, onClose };
  };

  it("asks what you are making, then for a name, and Create opens the new draft", async () => {
    const { onCreate, onClose } = await mount();
    expect(text()).toContain("What are you making?");
    for (const k of ["App", "Add-on", "Theme", "Widget"]) expect(text()).toContain(k);
    await act(async () => { ([...document.querySelectorAll(".kind")].find((b) => b.textContent?.startsWith("App")) as HTMLElement).click(); });
    expect(text()).toContain("Name your app");
    expect(document.activeElement).toBe(document.querySelector(".mini-sheet input"));
    await press("Create");
    expect(onCreate).not.toHaveBeenCalled();
    expect(text()).toContain("Give it a name.");
    await typeName("Focus timer");
    await press("Create");
    expect(onCreate).toHaveBeenCalledTimes(1);
    const next = (onCreate.mock.calls[0] as unknown as [{ name: string; projectId?: string }])[0];
    expect(next.name).toBe("Focus timer");
    expect(next.projectId).toBeTruthy();
    expect(onClose).toHaveBeenCalled();
  });

  it("offers the templates by name, and starts from the one picked", async () => {
    const { onCreate } = await mount();
    await act(async () => { [...document.querySelectorAll<HTMLElement>(".kind")].find((b) => b.textContent?.startsWith("App"))?.click(); });
    const pick = document.querySelector<HTMLSelectElement>('[role="dialog"] select');
    expect([...(pick?.options ?? [])].map((o) => o.text)).toEqual(["Focus timer and notes", "Saved snippets", "Website checker", "Task ranking", "Checklist", "Team bot"]);
    await act(async () => { if (pick) { pick.value = "live"; pick.dispatchEvent(new Event("change", { bubbles: true })); } });
    await typeName("Packing");
    await press("Create");
    expect(onCreate.mock.calls[0]).toEqual([expect.objectContaining({ blueprint: "live", name: "Packing" }), expect.anything()]);
  });

  it("an add-on opens the add-on maker with Create and terminal command; a theme opens the theme maker", async () => {
    const { onCreate } = await mount();
    await act(async () => { ([...document.querySelectorAll(".kind")].find((b) => b.textContent?.startsWith("Add-on")) as HTMLElement).click(); });
    await vi.waitFor(() => expect(document.querySelector("[data-testid=start-addon]")).not.toBeNull());
    expect(document.querySelector("[data-testid=start-addon]")?.textContent).toContain("mini app new");
    expect(button("Create")).toBeDefined();
    await press("Back");
    await act(async () => { ([...document.querySelectorAll(".kind")].find((b) => b.textContent?.startsWith("Theme")) as HTMLElement).click(); });
    expect(document.querySelector("[data-testid=start-theme]")).not.toBeNull();
    expect((document.querySelector("[data-testid=start-theme] input") as HTMLInputElement | null)?.placeholder).toContain("Describe a theme");
    expect(button("Create")).toBeUndefined();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("in Builder, New… makes a new project and keeps the one that was open", async () => {
    const store = new Store(null);
    const save = vi.spyOn(store, "save");
    root = document.createElement("div"); document.body.append(root);
    const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {} };
    await act(async () => { render(h(App, { initial: draftOf("focus"), host }), el()); });
    await vi.waitFor(() => expect(button("New…")).toBeDefined());
    await press("New…");
    await act(async () => { ([...document.querySelectorAll(".kind")].find((b) => b.textContent?.startsWith("Widget")) as HTMLElement).click(); });
    await typeName("Focus today");
    await press("Create");
    await vi.waitFor(() => expect(el().querySelector(".bd-org b")?.textContent).toBe("Focus today"));
    expect(save.mock.calls[0]?.[0].name).toBe("Focus");
    expect(text()).not.toContain("What are you making?");
  });
});
