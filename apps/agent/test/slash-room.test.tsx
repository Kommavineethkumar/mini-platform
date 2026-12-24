// @vitest-environment happy-dom
// The "/" and "@" lists open upward from the box: on the welcome screen the box sits high, so a list as tall as the room
// above it would be cut off at the top of the pane. The list takes the room there is, and scrolls inside it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { slashSuggestions } from "../src/core/skills";
import { Composer } from "../src/ui/parts";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); vi.restoreAllMocks(); });

const c = {
  followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
  loadSkills: async () => {}, draftOf: async () => "", saveDraft: vi.fn(), consumePrefill: () => {}, send: vi.fn(async () => true), set: vi.fn(),
  openTabs: async () => [], setEnsemble: vi.fn(), setResearch: () => {},
};
const state = { conv: undefined, session: { running: false, queue: [] }, skills: [], models: [{ id: "m1", name: "M1" }], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off" };
const type = async (v: string) => {
  const ta = root.querySelector<HTMLTextAreaElement>("textarea");
  if (!ta) throw new Error("no textarea");
  await act(async () => { ta.value = v; ta.setSelectionRange(v.length, v.length); ta.dispatchEvent(new Event("input", { bubbles: true })); });
};
const roomAbove = (top: number) => vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ top, bottom: top + 10, left: 0, right: 100, width: 100, height: 10, x: 0, y: top, toJSON: () => ({}) });

describe("the / and @ lists near the top of the pane", () => {
  it("keeps the / list inside the room above the box", async () => {
    roomAbove(200);
    await act(async () => { render(<Composer c={c as never} s={state as never} hero={{ tagline: "t", starters: [] }} />, root); });
    await type("/");
    const list = root.querySelector<HTMLElement>(".slash");
    expect(list).toBeTruthy();
    expect(list?.style.maxHeight).toBe("186px");
  });

  it("keeps the usual height when there is room, and a usable one when there is hardly any", async () => {
    roomAbove(900);
    await act(async () => { render(<Composer c={c as never} s={state as never} />, root); });
    await type("/");
    expect(root.querySelector<HTMLElement>(".slash")?.style.maxHeight).toBe("300px");
    roomAbove(40);
    await type("");
    await type("/");
    expect(root.querySelector<HTMLElement>(".slash")?.style.maxHeight).toBe("120px");
  });

  it("counts the room from the top of the part that scrolls, not from under the pane's header", async () => {
    const pane = document.createElement("div");
    pane.style.overflowY = "auto";
    root.append(pane);
    // The pane begins under a 44px header; the box is 256px down the window: 212px of room, less the margin.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const top = this === pane ? 44 : 256;
      return { top, bottom: top + 10, left: 0, right: 100, width: 100, height: 10, x: 0, y: top, toJSON: () => ({}) };
    });
    await act(async () => { render(<Composer c={c as never} s={state as never} hero={{ tagline: "t", starters: [] }} />, pane); });
    await type("/");
    expect(root.querySelector<HTMLElement>(".slash")?.style.maxHeight).toBe("198px");
    render(null, pane);
    pane.remove();
  });

  it("measures again when the box moves while the list is open", async () => {
    roomAbove(200);
    await act(async () => { render(<Composer c={c as never} s={state as never} hero={{ tagline: "t", starters: [] }} />, root); });
    await type("/");
    expect(root.querySelector<HTMLElement>(".slash")?.style.maxHeight).toBe("186px");
    roomAbove(150);
    await type("/s");
    expect(root.querySelector<HTMLElement>(".slash")?.style.maxHeight).toBe("136px");
  });
});

describe("the / list's words", () => {
  it("shows plain argument hints for /schedule and /goal, not command syntax", () => {
    for (const name of ["schedule", "goal"]) {
      const row = slashSuggestions(`/${name}`, [])[0];
      expect(row?.name).toBe(name);
      expect(row?.argumentHint ?? "").not.toMatch(/[|<>]/);
    }
  });
});
