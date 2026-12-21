// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import { h, render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Article } from "../core/reader";

const deny = vi.hoisted(() => vi.fn((): never => { throw new Error("Unexpected Reader focus fixture action"); }));
const highlightStore = signal({});
const highlightsLoaded = signal(false);
const pendingJump = signal(null);
let parked = false;
vi.mock("../highlights", () => ({ highlightStore, highlightsLoaded, pendingJump, loadHighlights: deny, jumpFor: deny }));
vi.mock("../live", () => ({ quietToast: deny }));
vi.mock("./Highlights", () => ({
  useHighlightBar: () => [null, deny],
  HighlightBar: deny, HighlightRail: deny, jumpTo: deny,
}));
vi.mock("@mini/sdk", () => { throw new Error("No SDK in Reader focus fixture"); });
vi.mock("@mini/kit", () => ({
  frameHidden: () => parked,
  Segmented: deny, Checkbox: deny, Button: deny, Range: deny,
  ZoomControl: ({ label, level }: { label: string; level: string }) => h("div", { role: "tablist", "aria-label": label },
    h("button", { type: "button", role: "tab", "aria-selected": level === "full", tabIndex: 0, onClick: deny }, "Full")),
  // Full is all this fixture renders; never initialize model/gesture behavior from the Kit.
  ZoomRegion: ({ children }: { children?: ComponentChildren }) => children,
  Condensed: ({ children }: { children?: ComponentChildren }) => children,
}));
const { ReaderView, DEFAULT_READER } = await import("./Reader");

const words = "The garden path passes two apple trees.";
const article: Article & { url: string } = {
  url: "https://reader-focus.example.invalid/garden", title: "The garden",
  byline: "", siteName: "", minutes: 1, words: 7, text: words, blocks: [{ t: "p", text: words }],
};
const replacement = { ...article, title: "Replacement article" };
const zoom = { condenser: { text: deny, peek: deny }, private: false };
let root: HTMLDivElement;
let outside: HTMLButtonElement;
const show = (enabled: boolean, current = article, tabId = "original-tab") => act(() => {
  render(h(ReaderView, { article: current, prefs: DEFAULT_READER, tab: { id: tabId }, zoom: enabled ? zoom : undefined }), root);
});
const length = () => root.querySelector<HTMLButtonElement>('.reader-zoom [role=tab][aria-selected="true"]');
const heading = () => root.querySelector<HTMLHeadingElement>("h1.rt");

beforeEach(() => {
  deny.mockClear();
  parked = false;
  vi.stubGlobal("fetch", deny);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  root = document.body.appendChild(document.createElement("div"));
  outside = document.body.appendChild(document.createElement("button"));
  outside.textContent = "Newer focus outside Reader";
});
afterEach(async () => {
  try {
    await act(() => render(null, root));
    expect(deny).not.toHaveBeenCalled();
  } finally {
    root.remove();
    outside.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it.each(["owned", "outside", "replacement", "different tab", "parked"] as const)(
  "turns Article length off without losing or stealing keyboard ownership (%s)",
  async (owner) => {
    await show(true);
    const old = length(), title = heading();
    if (!old || !title) throw new Error("Expected article title and enabled Lab length control");
    await act(() => old.focus());
    expect(document.activeElement).toBe(old);
    if (owner === "outside") {
      await act(() => outside.focus());
      expect(document.activeElement).toBe(outside);
    }
    const current = owner === "replacement" ? replacement : article;
    const tabId = owner === "different tab" ? "different-tab" : "original-tab";
    parked = owner === "parked";
    await show(false, current, tabId);
    expect(old.isConnected).toBe(false);
    expect(length()).toBeNull();
    expect(root.querySelector("[data-b]")?.textContent).toBe(words);
    expect(heading()).toBe(title); // a meaningful retained destination, even on retarget
    const afterOff = document.activeElement;

    parked = false;
    await show(true, current, tabId);
    expect(length()).not.toBeNull();
    expect(length()).not.toBe(old);
    expect(document.activeElement).toBe(afterOff);
    if (owner === "owned") expect(afterOff).toBe(title);
    else if (owner === "outside") expect(afterOff).toBe(outside);
    else expect(afterOff).not.toBe(title);
  },
);
