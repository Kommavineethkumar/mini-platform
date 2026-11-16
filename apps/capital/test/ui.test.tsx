// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({ setTitle: vi.fn() }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:one" },
    view: { params: {} },
    on: () => () => {},
    ui: { setTitle: mocks.setTitle },
    call: async (name: string) => name.includes("analytics.weekly")
      ? { count: 0, outputCount: 0, interruptions: 0, recommendation: "", categoryCounts: {}, modes: { human: 0, agent: 0, oversight: 0 }, timeBands: { morning: 0, afternoon: 0, evening: 0 } }
      : { hours: [], backlog: [], tasks: [] },
  },
}));
import { App } from "../src/App";

const host = document.createElement("div"); document.body.append(host);
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const hostInShell = (on: boolean) => Object.defineProperty(window, "parent", { configurable: true, get: () => (on ? ({} as Window) : window) });
async function mount() { await act(async () => { render(<App />, host); }); await act(async () => { await Promise.resolve(); }); }
const tab = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("nav button")].find(b => b.textContent === label)!;

afterEach(() => { render(null, host); vi.clearAllMocks(); if (realParent) Object.defineProperty(window, "parent", realParent); else hostInShell(false); });

describe("Capital chrome", () => {
  it("standalone keeps its masthead and names the view for the shell", async () => {
    hostInShell(false);
    await mount();
    expect(host.querySelector("h1")?.textContent).toBe("Capital");
    expect(host.querySelector(".masthead")).not.toBeNull();
    expect(mocks.setTitle).toHaveBeenLastCalledWith("Today", "Capital");
  });

  it("in the shell drops the duplicate masthead, keeps the section bar, and retitles on navigation", async () => {
    hostInShell(true);
    await mount();
    expect(host.querySelector(".masthead")).toBeNull();
    expect(host.textContent).not.toContain("Make the next hour count.");
    const h1 = host.querySelector("h1")!;
    expect(h1.classList.contains("sr-only")).toBe(true);
    expect(h1.textContent).toBe("Today");
    await act(async () => { tab("Backlog").click(); });
    expect(mocks.setTitle).toHaveBeenLastCalledWith("Backlog", "Capital");
    expect(host.querySelector("h1")?.textContent).toBe("Backlog");
    expect(tab("Backlog").getAttribute("aria-current")).toBe("page");
  });
});
