// @vitest-environment happy-dom
// A core page that throws shows the kit's three-part card: announced, focus on Try again, the raw message only behind
// Details, and a quiet way back to Library. A page this build does not have keeps its id out of the words.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const nav = vi.hoisted(() => vi.fn());
const pages = vi.hoisted(() => ({ list: [] as { id: string; component: () => unknown }[] }));
vi.mock("../state/store", () => ({ navigate: nav }));
vi.mock("../state/pages", () => ({
  resolvePage: (route: string) => { const [id = ""] = route.split("/"); return { def: pages.list.find((p) => p.id === id) ?? null, sub: "", id }; },
}));
import { CorePage } from "./CorePage";
import { must } from "../testSupport";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); pages.list = []; nav.mockReset(); vi.restoreAllMocks(); });

const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);

describe("CorePage", () => {
  it("a page that throws is announced, takes focus on Try again, and keeps the raw message behind Details", async () => {
    let boom = true;
    pages.list = [{ id: "activity", component: () => { if (boom) throw new Error("x is undefined at render"); return h("p", { id: "ok" }, "fine"); } }];
    await act(() => { render(h(CorePage, { pageId: "activity" }), root); });
    await flush();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Something in this page stopped working.");
    expect(root.querySelector('[role="heading"][aria-level="1"]')?.textContent).toContain("This page ran into a problem");
    expect(document.activeElement).toBe(button("Try again"));
    expect(root.textContent).not.toContain("x is undefined at render");
    await act(() => { must(button("Details"), "Details").click(); });
    expect(root.querySelector(".mini-fail-details")?.textContent).toContain("x is undefined at render");
    await act(() => { must(button("Go to Library"), "Go to Library").click(); });
    expect(nav).toHaveBeenCalledWith("library");
    boom = false;
    await act(() => { must(button("Try again"), "Try again").click(); });
    expect(root.querySelector("#ok")?.textContent).toBe("fine");
  });

  it("a crashed Library offers no Go to Library", async () => {
    pages.list = [{ id: "library", component: () => { throw new Error("nope"); } }];
    await act(() => { render(h(CorePage, { pageId: "library" }), root); });
    await flush();
    expect(button("Try again")).toBeDefined();
    expect(button("Go to Library")).toBeUndefined();
  });

  it("a page this build does not have says so in plain words, with the id only as a tooltip", async () => {
    await act(() => { render(h(CorePage, { pageId: "seasons" }), root); });
    expect(root.textContent).toContain("This page is not available yet");
    expect(root.textContent).toContain("This version of Mini does not include it.");
    expect(root.textContent).not.toContain("seasons");
    expect(root.querySelector("[title]")?.getAttribute("title")).toBe("Page: seasons");
    await act(() => { must(button("Go to Library"), "Go to Library").click(); });
    expect(nav).toHaveBeenCalledWith("library");
  });
});
