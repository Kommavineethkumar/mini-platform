// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({ setTitle: vi.fn(), status: { status: "idle", remainingSeconds: 0, progress: 0, todayCount: 2 } as Record<string, unknown> }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:one" },
    on: () => () => {},
    ui: { setTitle: mocks.setTitle, openView: vi.fn() },
    call: async (name: string) => name === "focus.presets.list.v1" ? { presets: [{ title: "Deep work", minutes: 50 }] } : mocks.status,
  },
}));
import { App, focusTitle } from "../src/App";

const host = document.createElement("div"); document.body.append(host);
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const hostInShell = (on: boolean) => Object.defineProperty(window, "parent", { configurable: true, get: () => (on ? ({} as Window) : window) });
async function mount() { await act(async () => { render(<App />, host); }); for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); }); }

afterEach(() => { render(null, host); vi.clearAllMocks(); if (realParent) Object.defineProperty(window, "parent", realParent); else hostInShell(false); });

describe("Focus chrome", () => {
  it("standalone keeps the Focus masthead", async () => {
    hostInShell(false);
    await mount();
    expect(host.querySelector("h1")?.textContent).toBe("Focus");
    expect(mocks.setTitle).toHaveBeenLastCalledWith("Start a block", "Focus");
  });

  it("in the shell omits the duplicate masthead and titles the timer session", async () => {
    hostInShell(true);
    mocks.status = { status: "active", remainingSeconds: 600, progress: .2, todayCount: 1, session: { title: "Write spec", status: "active" } };
    await mount();
    expect(host.querySelector(".masthead")).toBeNull();
    expect(host.querySelector("h1.sr-only")?.textContent).toBe("Write spec");
    expect(mocks.setTitle).toHaveBeenLastCalledWith("Write spec", "Focus");
    expect(host.querySelector(".time")?.textContent).toBe("10:00");
  });

  it("idle setup previews the chosen preset on the dial and in the start CTA", async () => {
    hostInShell(false);
    mocks.status = { status: "idle", remainingSeconds: 0, progress: 0, todayCount: 2 };
    await mount();
    expect(host.querySelector(".dial .time")?.textContent).toBe("50:00");
    const pill = host.querySelector<HTMLButtonElement>(".durations button");
    expect(pill?.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector(".cta")?.textContent).toContain("Start 50m focus");
    expect(host.querySelector(".stats")?.textContent).toContain("2 blocks completed today");
  });

  it("names paused and completed sessions", () => {
    expect(focusTitle({ status: "paused", remainingSeconds: 1, progress: 0, todayCount: 0, session: { title: "", status: "paused" } })).toBe("Focus block · Paused");
    expect(focusTitle({ status: "idle", remainingSeconds: 0, progress: 1, todayCount: 1, session: { title: "x", status: "completed" } })).toBe("Block complete");
  });
});
