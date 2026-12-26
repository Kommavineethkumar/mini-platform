// @vitest-environment happy-dom
// A note as slides: on by its keys, to a slide by its number, the speaker's side, all of them at a glance, and out by Escape in steps.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({ kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", () => ({ mini: { context: {}, settings: {}, kv: { get: async (k: string) => mocks.kv.get(k), set: async (k: string, v: unknown) => { mocks.kv.set(k, v); } }, on: () => () => {}, ui: { toastError: vi.fn() } } }));
import { Present } from "../src/present/Present";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const NOTE = "Plan\nFor spring\n\n## One\n\nFirst words here.\n\nSpeaker notes: say hello\n\n## Two\n\n- a\n- b\n\n## Three\n\nThe end.";
const onClose = vi.fn();
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const start = async (text = NOTE) => { await act(async () => { render(<Present text={text} draw={{ pictures: undefined }} onClose={onClose} />, host); }); await settle(); };
const key = async (k: string, o: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }); await act(async () => { (document.activeElement ?? window).dispatchEvent(e); }); await settle(); return e.defaultPrevented; };
const count = () => host.querySelector(".show-count")?.textContent;
const said = () => host.querySelector('.show > [role="status"]')?.textContent;

afterEach(async () => { await act(async () => { render(null, host); }); onClose.mockClear(); });

describe("a note as slides", () => {
  it("goes on and back, stays on the last, and goes to a number", async () => {
    await start();
    expect([count(), said()]).toEqual(["1 / 4", "Slide 1 of 4: Plan"]);
    await key("ArrowRight"); await key(" ");
    expect(said()).toBe("Slide 3 of 4: Two");
    await key("End"); await key("ArrowRight");
    expect(count()).toBe("4 / 4");
    await key("2"); await key("Enter");
    expect(count()).toBe("2 / 4");
  });

  it("keeps the speaker's words off the slide, and shows them beside it when asked", async () => {
    await start(); await key("ArrowRight");
    expect(host.querySelector(".show-stage")?.textContent).not.toContain("say hello");
    await key("n");
    expect(host.querySelector(".show-notes")?.textContent).toContain("say hello");
    expect(mocks.kv.get("present/look")).toMatchObject({ notes: true });
    await key("n");
  });

  it("leaves the overview first and the slides next, and lets no key of Notes through", async () => {
    await start(); await key("o");
    expect(host.querySelectorAll(".show-card")).toHaveLength(4);
    await key("Escape");
    expect(onClose).not.toHaveBeenCalled();
    expect(await key("n", { ctrlKey: true })).toBe(true);
    await key("Escape");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("a change to the note while it is shown is on the slides", async () => {
    await start(); await key("End");
    await start("Plan\n\n## One\n\nNew words.");
    expect([count(), host.querySelector(".show-stage")?.textContent?.includes("New words.")]).toEqual(["2 / 2", true]);
  });
});
