// The address field never draws the engine: when a tab is not in the engine new tabs open in, the field's tooltip says which it is.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import type { Tab } from "../core/types";

vi.mock("../state", () => ({ tabs: signal({ tabs: [], groups: [] }), history: signal([]), bookmarks: signal({ items: [], folders: [] }), settings: signal({ searchEngine: "web" }), searchChoice: signal("web") }));
vi.mock("../tabActions", () => ({ useOcclusion: vi.fn() }));
vi.mock("./common", () => ({ SiteTile: () => null }));
vi.mock("./AskMarks", () => ({ TaskMarks: () => null }));
const { Omnibox } = await import("./Omnibox");

const noop = () => {};
const tab = { id: "a", url: "https://huddle.example/", title: "Huddle", lastActive: 1 } as unknown as Tab;
let root: HTMLDivElement;
const show = (engineBadge?: string) => act(async () => render(h(Omnibox, { tab, engineBadge, onGo: noop, onBeside: noop, onAsk: noop, onSwitch: noop, onSite: noop }), root));
const field = () => root.querySelector(".omni-field")!;

beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

it("says the engine in the tooltip, not on the field", async () => {
  await show();
  expect(field().getAttribute("title")).toBeNull();
  const plain = field().textContent;
  await show("Chromium");
  expect(field().getAttribute("title")).toBe("Opened in Chromium");
  expect(field().textContent).toBe(plain);
});
