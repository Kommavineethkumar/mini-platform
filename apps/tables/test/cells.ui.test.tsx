// @vitest-environment happy-dom
// Columns drawn in ways of their own, as a person meets them: chosen in the heading's menu, a choice picked, added, coloured and renamed,
// a tick pressed, stars given, a link that waits for a press, and the same in an open row. The file keeps plain words.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<typeof import("@mini/sdk")>()), get mini() { return fx.host.mini; } }));
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces } = await import("../src/api");

const host = new FakeHost();
fx.host = host;
const PLAN = `Task,Status,Paid,Rating,Done,Site
Draft the contract,Open,TRUE,4,60%,https://example.com/a
Book the hall,Done,FALSE,5,100%,not yet
Send the invitations,Open,,2,30%,https://example.com/c
Order the flowers,Late,FALSE,,0%,
`;
let root: HTMLDivElement;
const wait = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const one = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const words = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await wait(); };
const named = (name: string) => all("button, [role=menuitem]").find((b) => (b.getAttribute("aria-label") ?? words(b)) === name || words(b).startsWith(name));
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await wait(); };
const desk = () => everyPlace()[0].desk;
const cell = (row: number, col: number) => desk().view()?.shown.text(row, col);

beforeEach(async () => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1100 });
  host.put("plan.csv", PLAN);
  host.params = { path: "plan.csv" };
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await wait(80);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); forgetPlaces(); host.files.clear(); host.kv.clear(); host.toasts = []; host.params = {}; });


const go = async (row: number, col: number) => { await act(async () => { one('[role="grid"]')?.focus(); }); await key("Home", { ctrlKey: true }); for (let i = 0; i < row; i++) await key("ArrowDown"); for (let i = 0; i < col; i++) await key("ArrowRight"); };
const at = (row: number, col: number) => one(`[role="grid"] [data-v="${row}"] [data-c="${col}"]`);
const showAs = async (name: string, as: string) => { await press(named(`More for ${name}`)); await press(named("Show as…")); await press(all(".as-row").find((b) => words(b).startsWith(as))); };
const say = async (el: HTMLInputElement | null, text: string) => { await act(async () => { if (!el) throw new Error("no box"); el.focus(); el.value = text; el.dispatchEvent(new InputEvent("input", { bubbles: true })); }); await wait(); };

describe("a cell someone is still typing in", () => {
  it("is kept as it is when the view goes for good, and left alone when it is only out of sight", async () => {
    await go(0, 0);
    await key("Enter");
    const box = document.activeElement as HTMLInputElement;
    await say(box, "Draft half of it");
    await act(async () => { host.tell("lifecycle", { state: "hidden" }); });
    await wait();
    expect([document.activeElement === box, cell(0, 0)]).toEqual([true, "Draft the contract"]);
    await act(async () => { host.tell("lifecycle", { state: "discarding" }); });
    await wait();
    expect(cell(0, 0)).toBe("Draft half of it");
    expect(JSON.stringify([...host.kv])).toContain("Draft half of it");
  });
});

describe("cells drawn in ways of their own", () => {
  it("offers what fits a column, and draws it without touching the file", async () => {
    await press(named("More for Status"));
    expect(words(named("Show as…") ?? null)).toContain("Looks like choices");
    await press(named("Show as…"));
    expect(all(".as-row").map((b) => words(b.querySelector(".as-tx > span")))).toEqual(["As it is written", "Coloured choices", "Long text"]);
    expect(words(one(".as-not"))).toBe("No cell here is a yes or a no, a number from 1 to 5, a number from 0 to 100, a web address, an email address or a phone number.");
    await press(all(".as-row").find((b) => words(b).startsWith("Coloured choices")));
    expect([words(at(0, 1)?.querySelector(".v-chip") ?? null), desk().unsaved(desk().front as never)]).toEqual(["Open", 0]);
    await showAs("Rating", "Rating"); await showAs("Done", "Progress"); await showAs("Site", "Link"); await showAs("Paid", "Tick box");
    expect([at(0, 3)?.querySelector(".stars")?.getAttribute("aria-label"), !!at(0, 4)?.querySelector(".prog"), words(at(0, 4)), words(at(1, 5)), !!at(1, 5)?.querySelector("a")]).toEqual(["4 of 5", true, "60%", "not yet", false]);
    const a = at(0, 5)?.querySelector("a");
    expect([a?.getAttribute("href"), a?.target, a?.rel, desk().unsaved(desk().front as never)]).toEqual(["https://example.com/a", "_blank", "noopener noreferrer", 0]);
  });

  it("picks, adds, colours and renames a choice, and renaming is one step", async () => {
    await showAs("Status", "Coloured choices");
    await go(1, 1);
    await key("Enter");
    const box = () => one<HTMLInputElement>(".pick-find input");
    expect([document.activeElement === box(), all(".pick-o .v-chip").map(words)]).toEqual([true, ["Done", "Late", "Open"]]);
    await key("ArrowDown"); await key("Enter");
    expect([cell(1, 1), one(".pick")]).toEqual(["Late", null]);
    // The last "Done" is gone from the table, and can still be picked. A letter opens the list with it typed.
    await go(3, 1);
    await key("w");
    expect([box()?.value, words(one(".pick-add"))]).toEqual(["w", "Add “w”"]);
    await say(box(), "Waiting");
    await key("Enter");
    expect(cell(3, 1)).toBe("Waiting");
    await go(0, 1);
    await key("Enter");
    expect(all(".pick-o .v-chip").map(words)).toEqual(["Done", "Late", "Open", "Waiting"]);
    await press(named("Change Open"));
    await press(one('.pick-hues [aria-label="Violet"]'));
    await say(one<HTMLInputElement>(".pick-name input"), "Started");
    await press(named("Rename"));
    expect([cell(0, 1), cell(2, 1), host.toasts.at(-1)?.text]).toEqual(["Started", "Started", "Renamed “Open” to “Started” in 2 rows"]);
    expect(at(0, 1)?.querySelector<HTMLElement>(".v-chip")?.getAttribute("style")).toContain("--peer-6");
    await act(async () => { await desk().undo(); });
    await wait();
    expect([cell(0, 1), cell(2, 1), cell(3, 1)]).toEqual(["Open", "Open", "Waiting"]);
    expect(at(0, 1)?.querySelector<HTMLElement>(".v-chip")?.getAttribute("style")).toContain("--peer-6");
  });

  it("turns a tick by a press and by Return, gives stars, and is the same in an open row", async () => {
    await showAs("Paid", "Tick box"); await showAs("Rating", "Rating"); await showAs("Done", "Progress");
    await act(async () => { at(1, 2)?.querySelector<HTMLElement>("[data-tick]")?.click(); });
    await wait();
    expect(cell(1, 2)).toBe("TRUE");
    await go(2, 2);
    await key("Enter");
    expect(cell(2, 2)).toBe("TRUE");
    await go(3, 3);
    await key("Enter");
    await press(one('.rate [aria-label="3 of 5"]'));
    expect(cell(3, 3)).toBe("3");
    await key("Escape");
    await go(3, 3);
    await key("Enter", { shiftKey: true });
    await press(one('.rowp .rate [aria-label="5 of 5"]'));
    await press(one('.rowp [role="checkbox"]'));
    const slide = one<HTMLInputElement>('.rowp input[type="range"]');
    await act(async () => { if (slide) { slide.value = "45"; slide.dispatchEvent(new InputEvent("input", { bubbles: true })); slide.dispatchEvent(new Event("change", { bubbles: true })); } });
    await wait();
    expect([cell(3, 2), cell(3, 3), cell(3, 4)]).toEqual(["TRUE", "5", "45%"]);
  });
});
