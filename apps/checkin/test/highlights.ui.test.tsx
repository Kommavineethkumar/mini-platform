// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { markId, reactId, thanksId, wordsIn, type HighlightValue } from "../src/highlights";
import { key } from "../src/service";
import { body, button, click, fake, local, LOCAL, mount, must, post, reset, root, saveLocal, send, settle, SHARED, state } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { joinRooms, makeRoom } from "./roomHarness";

const NOW = local(2026, 12, 10, 16), HOUR = 3_600_000;
const list = [post("2", NOW - HOUR, body("- Shipped the importer\n- Wrote notes", "", ""), { id: "u1", name: "Asha" }), post("1", NOW - 2 * HOUR, body("- Ran interviews", "", ""), { id: "me1", name: "Me" })];
const people = [{ id: "u1", name: "Asha", role: "member" }, { id: "me1", name: "Me", role: "member" }, { id: "u3", name: "Cara", role: "member" }];
const open = (viewer = false) => { const good = makeRoom<HighlightValue>("highlights", { viewer }), talk = makeRoom("replies", { viewer }); joinRooms([good, talk]); return good; };
let room: ReturnType<typeof open>;
const mini = fake as unknown as Record<string, unknown>;
const about = (on: string, line: string) => ({ on, said: list.find(u => u.id === on)?.createdAt ?? 0, words: wordsIn(line), line });
const mark = (on: string, line: string, by: string, who: string, at = NOW - HOUR / 2) => room.put(markId(on, wordsIn(line), by), { kind: "mark", ...about(on, line), who, whoName: "", name: "" }, by, at);
const thank = (on: string, line: string, by: string, to: string, text: string, at = NOW - HOUR / 2) => room.put(thanksId(on, wordsIn(line), by), { kind: "thanks", ...about(on, line), to, toName: "", text, name: "" }, by, at);
const entry = (id: string) => must(root.querySelector<HTMLElement>(`[data-row="${id}"]`), `check-in ${id}`);
const stars = (id: string) => [...entry(id).querySelectorAll<HTMLButtonElement>("button.hl-star")];
const tap = async (el: HTMLElement | undefined) => { await act(async () => { must(el, "it").click(); }); await settle(); };
const item = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')].find(m => m.textContent === name);
const press = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { must(document.activeElement, "focus").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  Object.assign(state, { context: SHARED, updates: list, people });
  mini.kv = { get: async (k: string) => structuredClone(state.store.get(k)), set: async (k: string, v: unknown) => { state.store.set(k, structuredClone(v)); } };
  room = open();
});
afterEach(async () => { await reset(); delete mini.collab; delete mini.kv; vi.useRealTimers(); });

it("marks a finished line and takes it off again; the stars of a check-in are one stop for the keyboard", async () => {
  await mount(App);
  expect(stars("2").map(s => [s.getAttribute("aria-label"), s.tabIndex])).toEqual([["Highlight “Shipped the importer”", 0], ["Highlight “Wrote notes”", -1]]);
  await act(async () => { stars("2")[0]?.focus(); });
  await press("ArrowDown");
  expect(document.activeElement).toBe(stars("2")[1]);
  await tap(stars("2")[1]);
  expect(room.get(markId("2", "wrote notes", "me1"))?.value).toMatchObject({ kind: "mark", line: "Wrote notes", who: "u1", said: NOW - HOUR });
  expect(stars("2")[1]?.getAttribute("aria-pressed")).toBe("true");
  await tap(stars("2")[1]);
  expect(room.entries()).toEqual([]);
  room.fail = Object.assign(new Error("x"), { collabCode: "collab_forbidden" });
  await tap(stars("2")[0]);
  expect(entry("2").querySelector('[role="alert"]')?.textContent).toContain("This line was not highlighted. Your access to this project is view only.");
});

it("thanks a teammate for a line in a few words, keeps the words when it fails, and takes it back with Undo", async () => {
  await mount(App);
  expect(button("Thank Me")).toBeUndefined();
  await click("Thank Asha");
  const area = () => must(entry("2").querySelector<HTMLTextAreaElement>(".hl-box textarea"), "box");
  expect(document.activeElement).toBe(area());
  await act(async () => { area().value = "Saved me a day"; area().dispatchEvent(new Event("input", { bubbles: true })); });
  room.fail = new Error("Offline");
  await click("Send thanks");
  expect(area().value).toBe("Saved me a day");
  room.fail = null;
  await act(async () => { area().focus(); });
  await press("Enter", { ctrlKey: true });
  const id = thanksId("2", "shipped the importer", "me1");
  expect(room.get(id)?.value).toMatchObject({ kind: "thanks", to: "u1", text: "Saved me a day", line: "Shipped the importer" });
  expect(entry("2").querySelector(".hl-given")?.textContent).toContain("You thanked Asha for Shipped the importer“Saved me a day”");
  expect(document.activeElement?.textContent).toBe("Thank");
  await act(async () => { button("Take back your thanks")?.focus(); });
  await click("Take back your thanks");
  expect(room.get(id)).toBeUndefined();
  expect(document.activeElement?.textContent).toBe("Undo");
  await tap(document.activeElement as HTMLElement);
  expect(room.get(id)?.value).toMatchObject({ text: "Saved me a day" });
});

it("gives a short answer from the menu, joins and leaves one by its chip", async () => {
  room.put(reactId("2", "u3"), { kind: "react", on: "2", say: ["well"], name: "Cara" }, "u3", NOW);
  await mount(App);
  await tap(entry("2").querySelector<HTMLElement>(".hl-answer") ?? undefined);
  await click("React to Asha’s check-in");
  await tap(item("This helps me"));
  expect(room.get(reactId("2", "me1"))?.value).toMatchObject({ say: ["well", "helps"] });
  expect([...entry("2").querySelectorAll(".hl-answer")].map(c => c.getAttribute("aria-label"))).toEqual(["Well done: You and Cara", "This helps me: You"]);
  for (const chip of ["Well done: You and Cara", "This helps me: You"]) await click(chip);
  expect(room.get(reactId("2", "me1"))).toBeUndefined();
});

it("tells whoever was thanked once, and not again in the next window", async () => {
  thank("1", "Ran interviews", "u3", "me1", "It changed our plan");
  await mount(App);
  expect(root.querySelector(".hl-news")?.textContent).toContain("“It changed our plan”Cara, for Ran interviews");
  await click("Dismiss");
  expect(root.querySelector(".hl-news")).toBeNull();
  const store = new Map(state.store);
  await reset();
  Object.assign(state, { context: SHARED, updates: list, people, store });
  await mount(App);
  expect(root.querySelector(".hl-news")).toBeNull();
  await act(async () => { thank("1", "", "u1", "me1", "", NOW); });
  await settle();
  expect(root.querySelector(".hl-news h2")?.textContent).toBe("Asha thanked you");
});

it("gathers them on a page that finds, copies, opens the check-in and takes back", async () => {
  mark("2", "Shipped the importer", "me1", "u1"); mark("1", "Ran interviews", "u3", "me1"); thank("2", "Wrote notes", "u3", "u1", "So clear"); thank("2", "", "me1", "u1", "");
  const copied = vi.fn(async (_: string) => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copied } });
  await mount(App);
  await click("Highlights");
  const lines = () => [...root.querySelectorAll(".hl-title")].map(t => t.textContent);
  expect(lines()).toEqual(["Shipped the importer", "Wrote notes", "Thanks to Asha", "Ran interviews"]);
  const search = must(root.querySelector<HTMLInputElement>(".hl-find input"), "search");
  await act(async () => { search.value = "clear"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(lines()).toEqual(["Wrote notes"]);
  await click("Copy");
  expect(copied.mock.calls[0]?.[0]).toContain("Thanks from Cara: “So clear”");
  await act(async () => { search.value = "nowhere"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Show all");
  await click("More for “Shipped the importer”");
  await tap(item("Take it off the highlights"));
  expect(lines()).not.toContain("Shipped the importer");
  await click("Undo");
  expect(lines()).toContain("Shipped the importer");
  // Somebody else marked my line: it is mine, so I may take it off.
  await click("More for “Ran interviews”");
  await tap(item("Take it off the highlights"));
  expect(lines()).not.toContain("Ran interviews");
  await click("More for “Wrote notes”");
  expect(item("Take back my thanks")).toBeUndefined();
  await tap(item("Open the check-in"));
  expect(entry("2").classList.contains("entry-marked")).toBe(true);
});

it("lets a viewer read all of it and change nothing", async () => {
  room = open(true);
  mark("2", "Shipped the importer", "u3", "u1"); thank("2", "Shipped the importer", "u3", "u1", "Great");
  await mount(App);
  expect(stars("2")).toEqual([]);
  expect(entry("2").querySelector("span.hl-star")?.textContent).toBe("Highlight. Marked by Cara");
  expect(entry("2").textContent).toContain("Cara thanked Asha");
  expect(button("Thank Asha")).toBeUndefined();
  await click("Highlights");
  await click("More for “Shipped the importer”");
  expect(item("Take it off the highlights")).toBeUndefined();
});

it("on one's own is a private record: no thanks, kept on this device, and it follows another window", async () => {
  await reset();
  state.context = LOCAL;
  saveLocal([post("9", NOW - HOUR, body("- Fixed the tap", "", ""))]);
  await mount(App);
  expect(root.querySelector(".hl-thank")).toBeNull();
  await click("Highlight “Fixed the tap”");
  expect(state.store.get(key(LOCAL, "highlights"))).toMatchObject([{ on: "9", line: "Fixed the tap" }]);
  await click("Highlights");
  expect(root.textContent).toContain("1 highlight this week");
  expect(root.textContent).toContain("Only you see it.");
  state.store.set(key(LOCAL, "highlights"), []);
  await send("storage.changed", { key: key(LOCAL, "highlights"), workspace: LOCAL.workspace });
  expect(root.textContent).toContain("No highlights yet");
  await click("Go to the check-ins");
  expect(root.querySelector(".composer")).not.toBeNull();
});
