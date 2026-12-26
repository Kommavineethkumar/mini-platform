// @vitest-environment happy-dom
// Answers worked out in the command bar: the card, its follow-on rows, and the recent ones.
import { act } from "preact/test-utils";
import { h, render } from "preact";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ANSWERS_KEY, answersOn, pastAnswers } from "../state/calcHistory";
import { paletteOpen } from "../state/store";
import { Palette } from "./Palette";
import { flush, must, usePaletteRecallEnv } from "./paletteRecall.fixture";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), saveCoreSettings: async () => ({}), iconUrl: () => "", invoke: async () => ({ status: "ok", invocation: "i", output: {} }), usage: async () => ({ enabled: false, proactive: false, apps: [], recent: [] }), usageRecord: async () => ({ recorded: true }) } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const env = usePaletteRecallEnv(), written: string[] = [];
const open = async () => { act(() => render(null, env.root)); act(() => render(h(Palette, {}), env.root)); await flush(); };
const type = async (text: string, wait = 60) => { const el = env.field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(wait); };
const key = async (k: string) => { await act(async () => { env.field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await flush(30); };
const card = () => must(env.root.querySelector<HTMLElement>(".pal-instant"));
const titles = () => env.options().slice(0, 4).map((o) => o.querySelector(".a")?.textContent);

beforeEach(() => {
  pastAnswers.value = []; answersOn.value = true; written.length = 0; paletteOpen.value = true;
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { written.push(t); } } });
});

describe("an answer in the command bar", () => {
  it("leads with the answer and three more from it, each copied with Return", async () => {
    await open(); await type("12 km to mi");
    expect(titles()[0]).toBe("7.456454307 mi");
    expect(env.options().slice(1, 4).every((o) => o.id.startsWith("pal-calc:"))).toBe(true);
    expect(card().querySelector(".num")?.textContent).toBe("7.456454307 mi");
    await key("ArrowDown");
    const line = must(card().querySelector(".pal-more-row[data-on] .pal-more-is")).textContent;
    expect(line).toBe(titles()[1]);
    await key("Enter");
    expect(written).toEqual([must(line).replace(/,/g, "")]);
  });
  it("draws the month for a day and the clocks for a time", async () => {
    await open(); await type("days until 25 december");
    expect(card().querySelector(".pal-month [data-on]")?.textContent).toBe("25");
    await type("3pm utc in tokyo");
    expect([...card().querySelectorAll(".pal-more-name")].map((n) => n.textContent)).toContain("New York");
    expect(card().querySelector(".pal-month")).toBeNull();
  });
  it("keeps an answer that was read, goes on from it, and lists them for =", async () => {
    await open(); await type("120 + 45", 1600);
    expect(pastAnswers.value.map((a) => a.q)).toEqual(["120 + 45"]);
    await type(""); await type("* 2", 1600);
    expect(titles()[0]).toBe("330");
    expect(env.options()[0].textContent).toContain("330"); // Kept, it does not go on from itself.
    expect(card().textContent).toContain("120 + 45");
    await type("=");
    expect(env.root.querySelector('[role="group"]')?.getAttribute("aria-label")).toBe("Your recent answers");
    expect(titles().slice(0, 2)).toEqual(["330", "165"]);
    await key("Enter");
    expect(written).toEqual(["330"]);
  });
  it("keeps nothing that was typed past, nor a bare amount, nor with the list off", async () => {
    await open(); await type("1 + 1"); await type("5 km", 1600);
    expect(pastAnswers.value).toEqual([]);
    localStorage.setItem("mini.palette.answers.off", "1"); await open(); await type("2 + 2", 1600);
    expect(localStorage.getItem(ANSWERS_KEY)).toBeNull();
  });
});
