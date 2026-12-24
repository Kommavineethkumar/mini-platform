// @vitest-environment happy-dom
// Flow ACC-14: "Save this workspace as a template" asks for a name first. The field starts with the suggested name, selected;
// Enter saves under what is typed, Escape and Cancel save nothing, an empty or taken name is refused in words, and with
// nothing open the command says so instead of opening the dialog.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, openView, toasts } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { recipeNameProblem, recipeSaveOpen, saveCurrentLayout, savedLayouts, suggestRecipeName } from "../state/savedLayouts";
import { runCommand } from "./commands";
import { RecipeSaveDialog } from "./RecipeSaveDialog";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveLayout: vi.fn(async () => ({})), layout: async () => null, apps: async () => apps.peek(), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;

function Shell() {
  return h("div", null, h("button", { id: "where-i-was" }, "Where I was"), recipeSaveOpen.value ? h(RecipeSaveDialog, {}) : null);
}

let root: HTMLElement;
/** `v`, or a failed test when it is missing. */
const must = <T>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const dialog = () => root.querySelector<HTMLElement>('[role="dialog"]');
const nameField = () => dialog()?.querySelector<HTMLInputElement>("input.inp") ?? null;
const button = (text: string) => [...(dialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text);
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function key(k: string) {
  const t = (document.activeElement ?? document.body) as HTMLElement;
  await act(async () => { t.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
}
async function typeName(text: string) {
  const el = must(nameField(), "the name field");
  el.value = text;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
}

beforeEach(() => {
  localStorage.setItem("mini.firstRunSeen", "true");
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
  apps.value = [app("dev.mini.editor", "Editor"), app("dev.mini.agent", "Agent")];
  layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; toasts.value = []; savedLayouts.value = [];
  openView({ appId: "dev.mini.editor" });
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Shell, {}), root));
  root.querySelector<HTMLElement>("#where-i-was")?.focus();
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  recipeSaveOpen.value = false; savedLayouts.value = []; apps.value = []; layout.value = { mode: 1, items: [] };
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("Save this workspace as a template asks for a name (ACC-14)", () => {
  it("opens with the suggested name, selected, and saves nothing until Save", async () => {
    const suggested = suggestRecipeName();
    expect(suggested).toBe("Editor");
    await act(async () => { runCommand("saveRecipe"); });
    await flush();
    expect(dialog()?.textContent).toContain("Save this workspace as a template");
    const f = must(nameField(), "the name field");
    expect(f.value).toBe(suggested);
    expect(document.activeElement).toBe(f);
    expect([f.selectionStart, f.selectionEnd]).toEqual([0, suggested.length]);
    expect(savedLayouts.value).toEqual([]);
  });

  it("Enter saves under the typed name as a template and says so", async () => {
    await act(async () => { runCommand("saveRecipe"); });
    await flush();
    await typeName("  PR   review ");
    await key("Enter");
    expect(recipeSaveOpen.value).toBe(false);
    expect(savedLayouts.value.map((s) => [s.name, s.kind])).toEqual([["PR review", "recipe"]]);
    expect(toasts.value.at(-1)?.text).toBe("Saved “PR review” as a template. Start from it in the command bar.");
  });

  it("Escape and Cancel close it with nothing saved", async () => {
    await act(async () => { runCommand("saveRecipe"); });
    await flush();
    await key("Escape");
    expect(recipeSaveOpen.value).toBe(false);
    await act(async () => { runCommand("saveRecipe"); });
    await flush();
    await act(async () => { must(button("Cancel"), "Cancel").click(); });
    expect(recipeSaveOpen.value).toBe(false);
    expect(savedLayouts.value).toEqual([]);
  });

  it("refuses an empty name or one already taken, in words, and keeps the dialog open", async () => {
    saveCurrentLayout({ name: "Morning", recipe: true });
    await act(async () => { runCommand("saveRecipe"); });
    await flush();
    await typeName("   ");
    await key("Enter");
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe("A template needs a name. Type one, or press Escape to cancel.");
    await typeName("morning");
    await act(async () => { must(button("Save"), "Save").click(); });
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe("Another saved layout is already called “Morning”. Pick a different name.");
    expect(savedLayouts.value.length).toBe(1);
    await typeName("Evening");
    await key("Enter");
    expect(savedLayouts.value.map((s) => s.name)).toEqual(["Evening", "Morning"]);
  });

  it("with nothing open, says so and opens nothing", async () => {
    layout.value = { mode: 1, items: [] };
    expect(runCommand("saveRecipe")).toBe(true);
    expect(recipeSaveOpen.value).toBe(false);
    expect(toasts.value.at(-1)?.text).toBe("Open an app in this workspace first, then save it as a template.");
  });

  it("checks names apart from the dialog too", () => {
    const list = [{ name: "A" }] as never;
    expect(recipeNameProblem(list, "a")).toContain("already called “A”");
    expect(recipeNameProblem(list, "B")).toBeNull();
  });
});
