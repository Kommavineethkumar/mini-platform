// @vitest-environment happy-dom
// Settings › General › Quicklinks: Try it opens the address as it is typed, with a sample word where the search goes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { must } from "../../testSupport";
import { QuicklinksEditor, tryUrl } from "./Quicklinks";

const { openUrl } = vi.hoisted(() => ({ openUrl: vi.fn() }));
vi.mock("../../state/openUrl", async (orig) => ({ ...(await orig<typeof import("../../state/openUrl")>()), openUrl }));

let root: HTMLElement;
const save = vi.fn(async () => {});
const tries = () => [...root.querySelectorAll<HTMLButtonElement>(".ql-try")];
const type = (label: string, v: string) => act(() => { const i = must(root.querySelector<HTMLInputElement>(`[aria-label="${label}"]`), label); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
beforeEach(() => { openUrl.mockClear(); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe("Try it", () => {
  it("fills in the address and the sample word", () => {
    expect(tryUrl("github.com/search?q={query}&l={query}")).toBe("https://github.com/search?q=hello&l=hello");
    expect(tryUrl(" https://example.com ")).toBe("https://example.com");
  });
  it("opens what is typed now, and is offered only for a quicklink that would work", () => {
    act(() => render(h(QuicklinksEditor, { value: [{ title: "GH", url: "https://github.com" }, { title: "Docs", url: "https://docs.example" }], save }), root));
    expect(tries().map((b) => b.textContent)).toEqual(["Try it", "Try it"]);
    type("Quicklink 1 address", "github.com/search?q={query}");
    expect(tries()[0]?.textContent).toBe("Try it with “hello”");
    expect(tries()[0]?.getAttribute("aria-label")).toBe("Try it with “hello”: GH");
    act(() => must(tries()[0]).click());
    expect(openUrl).toHaveBeenCalledExactlyOnceWith("https://github.com/search?q=hello");
    type("Quicklink 1 address", "not an address");
    expect(tries()).toHaveLength(1);
  });
});
