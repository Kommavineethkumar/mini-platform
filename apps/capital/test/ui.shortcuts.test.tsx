// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:one" },
    view: { params: {} },
    on: () => () => {},
    ui: { setTitle: vi.fn() },
    intents: { send: vi.fn() },
    call: async (name: string) => name.includes("analytics.weekly")
      ? { count: 0, outputCount: 0, interruptions: 0, recommendation: "", categoryCounts: {}, modes: { human: 0, agent: 0, oversight: 0 }, timeBands: { morning: 0, afternoon: 0, evening: 0 } }
      : { hours: [], backlog: [], tasks: [] },
  },
}));
import { App } from "../src/App";
import { isTyping, sectionIndexFor } from "../src/shortcuts";

const host = document.createElement("div"); document.body.append(host);
async function mount() { await act(async () => { render(<App />, host); }); await act(async () => { await Promise.resolve(); }); }
const current = () => host.querySelector("nav button[aria-current='page']")?.textContent;
const press = async (init: KeyboardEventInit, target: EventTarget = window) => {
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });
};

afterEach(() => { render(null, host); });

describe("Capital keyboard shortcuts", () => {
  it("maps Alt+digit to a section and ignores other modifiers", () => {
    expect(sectionIndexFor(new KeyboardEvent("keydown", { altKey: true, code: "Digit3" }), 5)).toBe(2);
    expect(sectionIndexFor(new KeyboardEvent("keydown", { altKey: true, ctrlKey: true, code: "Digit3" }), 5)).toBe(-1);
    expect(sectionIndexFor(new KeyboardEvent("keydown", { altKey: true, code: "Digit9" }), 5)).toBe(-1);
    const input = document.createElement("input"); document.body.append(input);
    expect(isTyping(input)).toBe(true); expect(isTyping(document.body)).toBe(false); input.remove();
  });

  it("switches sections with Alt+1–5, but not while typing", async () => {
    await mount();
    expect(current()).toBe("Today");
    await press({ altKey: true, code: "Digit3", key: "3" });
    expect(current()).toBe("Backlog");
    await press({ altKey: true, code: "Digit1", key: "1" });
    expect(current()).toBe("Today");
    const field = document.createElement("input"); host.append(field);
    await press({ altKey: true, code: "Digit4", key: "4" }, field);
    expect(current()).toBe("Today");
    field.remove();
  });

  it("opens the shortcuts sheet with ?, closes it with Escape and returns focus", async () => {
    await mount();
    const opener = host.querySelector("nav button") as HTMLButtonElement; opener.focus();
    await press({ key: "?", shiftKey: true });
    const sheet = host.querySelector("dialog.shortcuts-sheet") as HTMLDialogElement;
    expect(sheet).toBeTruthy();
    expect(sheet.getAttribute("aria-labelledby")).toBe("shortcuts-heading");
    expect(sheet.querySelectorAll("kbd").length).toBeGreaterThan(4);
    expect(sheet.textContent).toContain("Plan an hour");
    expect(document.activeElement?.textContent).toBe("Done");
    await press({ key: "Escape" }, sheet);
    expect(host.querySelector("dialog.shortcuts-sheet")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("does not open the sheet while typing in a field", async () => {
    await mount();
    const field = document.createElement("input"); host.append(field);
    await press({ key: "?", shiftKey: true }, field);
    expect(host.querySelector("dialog.shortcuts-sheet")).toBeNull();
    field.remove();
  });
});
