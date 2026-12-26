// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { body, button, cap, click, local, mount, must, post, reset, root, saveLocal, send, settle } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { plainCheckin } from "../src/spoken";

const ON = { labsAtAGlance: true };
const long = body("- One\n- Two\n- Three\n- Four\n- Five zebra", "", "- Keys\n- Phone\n- Lamp\n- Desk\n- Chair");
const list = [
  post("4", local(2026, 12, 10), long), post("3", local(2026, 12, 9), "Free <b>text</b>\n## as is"),
  post("2", local(2026, 12, 8), body("- <img src=x onerror=boom()>", "- Next one", "")), post("1", local(2026, 12, 7), body("", "", "")),
];
/** As it was written, with the form's own headings drawn as headings, and without the box that was left empty. */
const written = long.split("\n\n## ").filter(p => !p.endsWith("\nNone")).map(p => { const [head = "", ...lines] = p.replace(/^## /, "").split("\n"); return [head, ...lines].join("\n"); }).join("\n");
/** Its headings and lines as they read; a finished line has its star beside it. */
const reads = (i: number) => [...must(entry(i).querySelector(".body"), "body").querySelectorAll("h3, p, .hl-words")].map(e => e.textContent).join("\n");
const entry = (i: number) => must(root.querySelectorAll(".entry")[i], `entry ${i}`);
const items = (i: number) => [...entry(i).querySelectorAll("li")].map(l => l.textContent);
const search = async (text: string) => { await act(() => { const el = must(root.querySelector<HTMLInputElement>('input[placeholder="Search check-ins"]'), "search"); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: local(2026, 12, 10, 16) }); saveLocal(list); });
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("off: the text shows as it was written, and on it reads nothing more", async () => {
  await mount(App);
  expect(root.querySelector(".glance")).toBeNull();
  expect(root.querySelectorAll(".entry .body")).toHaveLength(3);
  expect(entry(3).textContent).toContain("Nothing listed.");
  expect(reads(0)).toBe(written);
  expect(entry(1).querySelector(".body")?.textContent).toBe("Free <b>text</b>\n## as is");
  const calls = cap.mock.calls.length;
  await reset();
  saveLocal(list);
  await mount(App, ON);
  expect(cap.mock.calls.length).toBe(calls);
});

it("shows the parts as lists with counts, other shapes as they are, and markup as plain words", async () => {
  await mount(App, ON);
  expect([...entry(0).querySelectorAll("h3")].map(h => h.textContent)).toEqual(["Completed 5", "Blockers 5"]);
  expect(entry(0).querySelector('[data-part="blockers"] h3 svg')).not.toBeNull();
  expect(entry(0).textContent).not.toContain("##");
  expect(entry(1).querySelector(".glance")).toBeNull();
  expect(entry(1).querySelector(".body")?.textContent).toBe("Free <b>text</b>\n## as is");
  expect(items(2)).toEqual(["<img src=x onerror=boom()>", "Next one"]);
  expect(root.querySelector(".entry img, .entry b")).toBeNull();
  expect(entry(3).querySelector(".glance-none")?.textContent).toBe("Nothing listed.");
});

it("folds long parts and opens all of them with one button", async () => {
  await mount(App, ON);
  expect(items(0)).toEqual(["One", "Two", "Three", "Keys", "Phone", "Lamp"]);
  const more = must(button("Show all, 4 more lines"), "show all");
  expect(more.getAttribute("aria-expanded")).toBe("false");
  await act(() => more.click());
  expect(items(0)).toHaveLength(10);
  await click("Show fewer lines");
  expect(items(0)).toHaveLength(6);
});

it("opens a check-in whose folded lines a search finds, and folds it again after", async () => {
  await mount(App, ON);
  await search("zebra");
  expect(root.querySelectorAll(".entry")).toHaveLength(1);
  expect(items(0)).toContain("Five zebra");
  await click("Show fewer lines");
  expect(items(0)).not.toContain("Five zebra");
  await search("chair");
  expect(items(0)).toContain("Chair");
  await search("");
  expect(items(0)).toHaveLength(6);
});

it("shows all of a check-in another list leads to", async () => {
  await mount(App, { ...ON, labsBlockersStay: true });
  await act(() => must([...root.querySelectorAll<HTMLButtonElement>(".standing-row")].find(b => b.textContent?.includes("Chair")), "blocker").click());
  await settle();
  expect(root.querySelector(".entry-marked")).toBe(entry(0));
  expect(items(0)).toHaveLength(10);
});

it("copies the text, and goes back to it at once when turned off", async () => {
  const write = vi.fn(async (_text: string) => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
  await mount(App, ON);
  await click("More for this check-in");
  await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent === "Copy as text"), "copy").click(); });
  expect(write).toHaveBeenCalledWith(plainCheckin({ body: long, health: "on_track" }));
  await send("settings", {});
  expect(root.querySelector(".glance")).toBeNull();
  expect(reads(0)).toBe(written);
});

it("sits beside the other experiments", async () => {
  await mount(App, { ...ON, labsRoundUp: true, labsWhosIn: true, labsHealthWeeks: true, labsBlockersStay: true, labsLeftOff: true });
  expect(root.querySelectorAll(".glance").length).toBe(2);
  expect(button("Round-up")).toBeDefined();
});
