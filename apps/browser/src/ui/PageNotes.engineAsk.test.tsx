// ENG-06: the question before a site rule opens a tab in another engine. Three answers: once, always (not in a private tab), stay.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ComponentChild, h, render } from "preact";
import { act } from "preact/test-utils";
import { EngineAskNote } from "./PageNotes";

let root: HTMLElement | undefined;
const mount = async (vnode: ComponentChild) => {
  const el = document.createElement("div"); document.body.appendChild(el); root = el;
  await act(() => { render(vnode, el); });
};
afterEach(() => { if (root) { render(null, root); root.remove(); root = undefined; } document.body.innerHTML = ""; });
const labels = () => [...document.body.querySelectorAll("button")].map((b) => b.textContent?.trim());
const btn = (label: string): HTMLButtonElement => {
  const b = [...document.body.querySelectorAll("button")].find((x) => x.textContent?.trim() === label);
  if (!b) throw new Error(`no button ${label}`);
  return b;
};

describe("the engine question (ENG-06)", () => {
  it("offers Open in Chromium once, Always open this site in Chromium and Stay here, each on its own press", async () => {
    const once = vi.fn(), always = vi.fn(), stay = vi.fn();
    await mount(h(EngineAskNote, { host: "meet.example", engineName: "Chromium", privateTab: false, onOnce: once, onAlways: always, onStay: stay }));
    expect(document.body.textContent).toContain("meet.example is set to open in Chromium");
    expect(labels()).toEqual(["Stay here", "Always open this site in Chromium", "Open in Chromium once"]);
    expect(once).not.toHaveBeenCalled(); expect(always).not.toHaveBeenCalled(); expect(stay).not.toHaveBeenCalled();
    await act(async () => { btn("Always open this site in Chromium").click(); });
    expect(always).toHaveBeenCalledTimes(1);
    await act(async () => { btn("Open in Chromium once").click(); });
    expect(once).toHaveBeenCalledTimes(1);
    await act(async () => { btn("Stay here").click(); });
    expect(stay).toHaveBeenCalledTimes(1);
  });

  it("does not offer Always in a private tab", async () => {
    await mount(h(EngineAskNote, { host: "meet.example", engineName: "Chromium", privateTab: true, onOnce: () => {}, onAlways: () => {}, onStay: () => {} }));
    expect(labels()).toEqual(["Stay here", "Open in Chromium once"]);
  });
});
