// @vitest-environment happy-dom
// A length for one block: typed in the row of lengths, used once, saved nowhere.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";
import { onceAsked } from "../src/moreTime";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const el = <T extends HTMLElement>(sel: string): T => { const e = root.querySelector<T>(sel); if (!e) throw new Error(`no ${sel}`); return e; };
const other = () => { const b = [...root.querySelectorAll<HTMLButtonElement>(".duration")].at(-1); if (!b) throw new Error("no lengths"); return b; };
const press = async (b: HTMLElement) => { await act(async () => { b.focus(); b.click(); }); await flush(); };
const type = async (text: string) => { await act(async () => { const i = el<HTMLInputElement>(".duration-in"); i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const key = async (k: string) => { await act(async () => { el(".duration-in").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await flush(); };
const cta = () => el(".cta");
const session = () => host.store().get("focus.session") as { durationMin: number };

beforeEach(() => { host.reset(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("reads a length a block can have, and nothing else", () => {
  expect(["10", " 40 ", "180"].map(onceAsked)).toEqual([10, 40, 180]);
  expect(["9", "181", "", "4.5", "-40", "1e2", "forty"].map(onceAsked)).toEqual(Array(7).fill(undefined));
});

describe("Other", () => {
  it("starts a block of any length, with nothing saved", async () => {
    await mount();
    expect(other().textContent).toBe("Other");
    await press(other());
    expect(document.activeElement).toBe(el(".duration-in"));
    await type("40");
    expect(cta().textContent).toBe("Start 40m focus");
    expect(el(".dial-caption").textContent).toBe("Just this block");
    await key("Enter");
    expect(document.activeElement).toBe(cta());
    expect(other().textContent).toBe("40m");
    expect(other().getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelectorAll('.duration[aria-pressed="true"]')).toHaveLength(1);
    await press(cta());
    expect(session().durationMin).toBe(40);
    expect(host.store().has("focus.presets")).toBe(false);
  });

  it("says which lengths there are when this is not one, and goes on from the field", async () => {
    await mount();
    await press(other());
    await type("5");
    await key("Enter");
    expect(el('[role="alert"]').textContent).toBe("Choose 10 to 180 minutes.");
    expect(cta().textContent).toBe("Start 25m focus");
    await type("55");
    expect(root.querySelector('[role="alert"]')).toBeNull();
    await key("Enter");
    expect(cta().textContent).toBe("Start 55m focus");
  });

  it("Escape puts back what was there, and a saved length takes its place again", async () => {
    await mount();
    await press(other());
    await type("40");
    await key("Escape");
    expect(cta().textContent).toBe("Start 25m focus");
    expect(document.activeElement).toBe(other());
    await press(other());
    await type("40");
    await key("Enter");
    await press(el('.duration[aria-label^="50m"]'));
    expect(cta().textContent).toBe("Start 50m focus");
    expect(other().textContent).toBe("Other");
  });

  it("Again brings back a length that is no preset", async () => {
    const at = new Date().toISOString();
    host.store().set("focus.digests", [{ id: at, title: "Write spec", startedAt: at, completedAt: at, plannedMin: 40, focusedMin: 31, summary: "Focused 31 min" }]);
    await mount();
    await press(el('button[aria-label="Set up Write spec again"]'));
    expect(cta().textContent).toBe("Start 40m focus");
    expect(other().textContent).toBe("40m");
  });
});
