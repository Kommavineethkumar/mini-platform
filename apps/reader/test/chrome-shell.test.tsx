// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Empty, readerTitle } from "../src/App";

const host = document.createElement("div");
document.body.append(host);
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const hostInShell = (on: boolean) => Object.defineProperty(window, "parent", { configurable: true, get: () => (on ? ({} as Window) : window) });
afterEach(() => { render(null, host); if (realParent) Object.defineProperty(window, "parent", realParent); else hostInShell(false); });

const mount = async () => { await act(async () => { render(<Empty recent={[]} notice="" onPick={vi.fn()} onOpen={vi.fn()} />, host); }); };

describe("Reader chrome in and out of Mini's shell", () => {
  it("titles the open document with the app name and position as the subtitle", () => {
    expect(readerTitle(false, "", 1, 1)).toEqual(["Reader", undefined]);
    expect(readerTitle(true, "Attention", 3, 12)).toEqual(["Attention", "Reader · Page 3 of 12"]);
  });

  it("standalone keeps the Reader banner on the open screen", async () => {
    hostInShell(false);
    await mount();
    expect(host.querySelector(".hero")).toBeTruthy();
    expect(host.querySelector("h1")?.textContent).toBe("Reader");
  });

  it("hosted drops the duplicate icon and name but keeps the open controls and a heading", async () => {
    hostInShell(true);
    await mount();
    expect(host.querySelector(".hero")).toBeNull();
    const h1 = host.querySelector("h1")!;
    expect(h1.textContent).toBe("Open a PDF");
    expect(h1.classList.contains("sr")).toBe(true);
    expect(host.querySelector('[aria-label="Workspace PDF path"]')).toBeTruthy();
    expect(host.textContent).toContain("Open a PDF…");
  });
});
