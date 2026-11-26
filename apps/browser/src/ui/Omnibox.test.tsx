import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import type { Tab } from "../core/types";

// Only the address bar is real; state, tab actions and the site tile are stubs.
const tabs = signal<unknown>({ tabs: [], groups: [] });
const history = signal<unknown>({ items: [] });
const bookmarks = signal<unknown>({ items: [], folders: [] });
const settings = signal<unknown>({ searchEngine: "web" });
vi.mock("../state", () => ({ tabs, history, bookmarks, settings }));
vi.mock("../tabActions", () => ({ useOcclusion: vi.fn() }));
vi.mock("./common", () => ({ SiteTile: () => null }));
const { Omnibox } = await import("./Omnibox");

let root: HTMLDivElement;
const input = () => {
  const el = root.querySelector<HTMLInputElement>('input[aria-label="Address and search"]');
  if (!el) throw new Error("the address field is not rendered");
  return el;
};
const noop = () => {};
const show = async (url: string) => {
  await act(async () => render(h(Omnibox, { tab: { id: "a", url, title: "A", lastActive: 1 } as unknown as Tab, onGo: noop, onBeside: noop, onAsk: noop, onSwitch: noop, onSite: noop }), root));
};

beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

describe("Omnibox focus", () => {
  it("selects the whole address after focus swaps the short display text for the full URL, so typing replaces it", async () => {
    await show("https://example.com/path");
    expect(input().value).toBe("example.com");
    await act(async () => { input().focus(); });
    expect(input().value).toBe("https://example.com/path");
    expect(input().selectionStart).toBe(0);
    expect(input().selectionEnd).toBe("https://example.com/path".length);
  });
});
