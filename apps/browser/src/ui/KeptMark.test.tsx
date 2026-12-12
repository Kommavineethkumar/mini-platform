// Labs, X-ray: the address field's mark for a tab that keeps the outlines on. Shown only with the switch on, only for
// that tab and a web page, never in an Agent tab; a press opens site information.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings, type Tab } from "../core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
vi.mock("../state", () => ({ settings }));
const { xrayKept } = await import("../xrayKeepState");
const { KeptMark, KEPT_MARK_LABEL } = await import("./KeptMark");

const tab = (url: string, over: Partial<Tab> = {}): Tab => ({ id: "t1", url, title: "", pinned: false, private: false, agent: false, lastActive: 0, ...over }) as Tab;
let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  settings.value = { ...DEFAULT_SETTINGS, labsXray: true };
  xrayKept.value = new Set(["t1"]);
});
afterEach(() => { render(null, root); root.remove(); });

const mark = () => root.querySelector<HTMLButtonElement>(".xray-kept-mark");
const show = async (t: Tab, onOpen = vi.fn()) => { await act(() => render(h(KeptMark, { tab: t, onOpen }), root)); return onOpen; };

describe("X-ray keep-on mark in the address field", () => {
  it("says the outlines are kept on in this tab and opens site information", async () => {
    const onOpen = await show(tab("https://news.test/story"));
    expect(mark()?.getAttribute("aria-label")).toBe(KEPT_MARK_LABEL);
    mark()?.click();
    expect(onOpen).toHaveBeenCalledWith(mark());
  });

  it("follows the kept set", async () => {
    await show(tab("https://news.test/story"));
    await act(() => { xrayKept.value = new Set(); });
    expect(mark()).toBeNull();
  });

  it("shows nothing for another tab, a page that is not a web page, an Agent tab, or with the switch off", async () => {
    await show(tab("https://news.test/", { id: "t2" }));
    expect(mark()).toBeNull();
    await show(tab("mini://newtab"));
    expect(mark()).toBeNull();
    await show(tab("https://news.test/", { agent: true }));
    expect(mark()).toBeNull();
    settings.value = { ...DEFAULT_SETTINGS, labsXray: false };
    await show(tab("https://news.test/"));
    expect(mark()).toBeNull();
  });
});
