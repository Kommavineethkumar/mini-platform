// @vitest-environment happy-dom
// Settings › Models › Find more assistants: "/" jumps to the search and Esc clears it, a long list opens in place, one that is in
// says Added, and adding one asks first.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { must } from "../../testSupport";
import { AcpRegistry, REGISTRY_SHOWN, matchRegistry, registryCount, type AcpRegistryProps, type AcpRegistryRow } from "./AcpRegistry";

const agent = (id: string, over: Partial<AcpRegistryRow> = {}): AcpRegistryRow => ({ id, name: `${id[0]?.toUpperCase()}${id.slice(1)}`, version: "1.2.0", description: `The ${id} agent.`, distribution: "npx", ...over });
const ROWS: readonly AcpRegistryRow[] = [
  agent("goose", { description: "Writes code on your computer." }), agent("kimi"), agent("qwen", { distribution: "uvx" }), agent("stakpak", { distribution: null }),
  agent("vibe"), agent("droid"), agent("cline", { description: "Edits code with you." }), agent("auggie"),
];

let root: HTMLElement;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const register = vi.fn(async (_id: string): Promise<unknown> => ({}));
const draw = (over: Partial<AcpRegistryProps> = {}) => act(() => render(h(AcpRegistry, { list, register, ...over }), root));
const list = vi.fn(async () => ROWS);
const mount = async (over: Partial<AcpRegistryProps> = {}) => { draw(over); await flush(); };

const find = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search assistants"]'), "the search");
const type = (text: string) => act(() => { find().value = text; find().dispatchEvent(new Event("input", { bubbles: true })); });
const press = (key: string, target: EventTarget = document.body) => act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const names = () => [...root.querySelectorAll(".set-row .ti")].map((t) => t.textContent);
const count = () => root.querySelector(".acp-count")?.textContent;
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
const click = (label: string) => act(() => must(button(label), label).click());
const dialog = () => document.querySelector('[role="dialog"]');

beforeEach(() => {
  list.mockReset(); list.mockResolvedValue(ROWS);
  register.mockReset(); register.mockResolvedValue({});
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });

describe("the search", () => {
  it("jumps to the search on /, and shows the key hint until something is typed", async () => {
    await mount();
    expect(root.querySelector('[title="Press / to search"]')?.textContent).toBe("/");
    press("/");
    expect(document.activeElement).toBe(find());
    type("goose");
    expect(root.querySelector('[title="Press / to search"]')).toBeNull();
    // "/" typed in the search itself stays a character.
    const typed = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
    act(() => { find().dispatchEvent(typed); });
    expect(typed.defaultPrevented).toBe(false);
  });

  it("leaves / alone in another field and while the question is up", async () => {
    await mount();
    const other = document.createElement("input"); document.body.appendChild(other); other.focus();
    press("/", other);
    expect(document.activeElement).toBe(other);
    click("Add Goose");
    expect(dialog()).not.toBeNull();
    press("/");
    expect(document.activeElement).not.toBe(find());
  });

  it("narrows by name, id and description, says how many match, and Esc clears it", async () => {
    await mount();
    expect(count()).toBe("8 assistants");
    type("code");
    expect(names()).toEqual(["Goose", "Cline"]);
    expect(count()).toBe("2 of 8 assistants match");
    press("Escape", find());
    expect(find().value).toBe("");
    expect(count()).toBe("8 assistants");
  });

  it("offers Clear search when nothing matches, and puts the keyboard back in the search", async () => {
    await mount();
    type("zzz");
    expect(root.textContent).toContain("No assistant matches “zzz”");
    click("Clear search");
    expect(find().value).toBe("");
    expect(document.activeElement).toBe(find());
  });

  it("matches every word typed, in any order, and words the count plainly", () => {
    expect(matchRegistry(ROWS, " COMPUTER  goose ").map((r) => r.id)).toEqual(["goose"]);
    expect(matchRegistry(ROWS, "goose edits")).toEqual([]);
    expect(matchRegistry(ROWS, "  ")).toBe(ROWS);
    expect(registryCount(1, 1, "")).toBe("1 assistant");
    expect(registryCount(0, 8, "zzz")).toBe("");
  });
});

describe("the list", () => {
  it("shows a few rows first and the rest on a press", async () => {
    await mount();
    expect(names()).toHaveLength(REGISTRY_SHOWN);
    click("Show all 8");
    expect(names()).toHaveLength(8);
    expect(button("Show all 8")).toBeUndefined();
  });

  it("says which ones are already added, and offers one again once it is removed", async () => {
    await mount({ added: ["Goose"] });
    expect(button("Add Goose")).toBeUndefined();
    expect(root.textContent).toContain("Added");
    expect(root.textContent).toContain("Not available here");
    draw({ added: [] });
    expect(button("Add Goose")).toBeDefined();
  });

  it("says so when the registry cannot be reached, and tries again", async () => {
    list.mockRejectedValueOnce(new Error("Could not reach the ACP Registry."));
    await mount();
    expect(root.textContent).toContain("Mini cannot load the ACP Registry");
    press("/"); // no search on the page: nothing to jump to, and nothing breaks
    click("Try again");
    await flush();
    expect(names()).toContain("Goose");
  });
});

describe("adding one", () => {
  it("asks first, then adds it and says so", async () => {
    register.mockImplementation(async () => { draw({ added: ["Kimi"] }); return {}; });
    await mount();
    act(() => must(button("Add Kimi")).focus());
    click("Add Kimi");
    expect(register).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain("Version 1.2.0, started with npx");
    click("Add assistant");
    await flush();
    expect(register).toHaveBeenCalledExactlyOnceWith("kimi");
    expect(dialog()).toBeNull();
    expect(button("Add Kimi")).toBeUndefined();
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Kimi is added.");
  });

  it("keeps the question up with what went wrong when it could not be added", async () => {
    register.mockRejectedValue(new Error("This agent has no supported distribution with an available runner."));
    await mount();
    click("Add Goose");
    click("Add assistant");
    await flush();
    expect(dialog()?.textContent).toContain("no supported distribution");
    expect(button("Add Goose")).toBeDefined();
  });
});
