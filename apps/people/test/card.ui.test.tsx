// @vitest-environment happy-dom
// Showing a card as a code, marking your own, and "Show my card" from the list and from Mini's launcher.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { App } from "../src/ui/App";
import { button, call, flush, maybe, mount, person, press, reset, root, says, store, tell } from "./uiHarness";

const LONG = `${"Long Street ".repeat(12)}Chennai`;
const asha = () => person("Asha Rao", { about: "Met at the book fair.", phones: [{ value: "+91 98400 12345" }], emails: [{ value: "asha@example.com" }], addresses: [{ value: LONG }], birthday: { month: 5, day: 4 }, keepUp: { by: "2026-12-26" } });
const box = (name: string) => { const b = [...document.querySelectorAll<HTMLLabelElement>(".mini-dialog label")].find((l) => l.textContent?.startsWith(name))?.querySelector("input"); if (!b) throw new Error(`No box ${name}`); return b; };
const ticked = () => [...document.querySelectorAll<HTMLInputElement>(".mini-dialog label input:checked")].map((b) => b.closest("label")?.querySelector("bdi")?.textContent);
const code = () => document.querySelector(".mini-dialog svg.pp-code path")?.getAttribute("d");
const title = () => document.querySelector(".mini-dialog h2")?.textContent;
const sets = () => call.mock.calls.filter(([a]) => a === "people.me.set.v1").map(([, i]) => (i as { me: unknown }).me);
const open = async (o: Parameters<typeof mount>[2] = {}) => { const a = asha(); await mount(App, [a, person("Zoe Park")], { left: { person: a.id, top: 0 }, ...o }); return a; };
const more = async (row: string) => { await press("More"); await press(row); };
const pageMore = async (row: string) => { const b = [...root.querySelectorAll<HTMLElement>("main button")].find((x) => x.getAttribute("aria-label") === "More"); b?.click(); await flush(); await press(row); };

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); });
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("draws a person's code, dark on light, and again as boxes change; says when it is too much", async () => {
  await open();
  await pageMore("Show as a code…");
  expect(title()).toBe("Asha Rao");
  expect(ticked()).toEqual(["Asha Rao", "+91 98400 12345", "asha@example.com"]);
  expect(box("Asha Rao").disabled).toBe(true);
  expect(document.querySelector(".mini-dialog svg.pp-code rect")?.getAttribute("fill")).toBe("#fff");
  expect(document.querySelector(".mini-dialog svg.pp-code path")?.getAttribute("fill")).toBe("#000");
  expect(document.querySelector(".pp-code-parts")?.textContent).not.toContain("book fair");
  const first = code();
  box("4 May").click(); await flush();
  expect(code()).not.toBe(first);
  box(LONG).click(); await flush();
  expect(code()).toBeUndefined();
  expect(says()).toContain("That is too much for one code. Leave out the address.");
  box(LONG).click(); await flush();
  expect(code()).toBeTruthy();
  // Someone else's card: nothing about it is remembered, and nothing left the page.
  expect(sets()).toEqual([]);
  await press("Close");
  expect(title()).toBeUndefined();
});

it("copies and saves exactly what is ticked", async () => {
  await open();
  await pageMore("Show as a code…");
  box("+91").click(); await flush();
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await press("Copy as text");
  expect(write).toHaveBeenCalledWith("Asha Rao\nEmail: asha@example.com");
  expect(button("Copied")).toBeTruthy();
  const made = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
  const went = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { expect(this.download).toBe("Asha Rao.vcf"); });
  await press("Save as a file");
  const text = await (made.mock.calls[0]?.[0] as Blob | undefined)?.text();
  expect(text).toContain("asha@example.com");
  for (const s of ["+91", "Long Street", "BDAY", "book fair"]) expect(text).not.toContain(s);
  expect(went).toHaveBeenCalledOnce();
  write.mockRestore(); made.mockRestore(); went.mockRestore();
});

it("marks one card as yours, shows it from the list, remembers what was ticked, and takes the mark off", async () => {
  const a = await open();
  await press("More");
  expect(maybe("Show my card…")).toBeUndefined();
  await press("Import contacts…");
  expect(root.querySelector(".pp-talk")).toBeTruthy();
  expect(says()).toContain("Asha Rao: talk again");
  await pageMore("This is me");
  expect(root.querySelector("main h1")?.textContent).toContain("You");
  expect(root.querySelector(".pp-talk")).toBeNull();
  expect(says()).not.toContain("Asha Rao: talk again");
  await more("Show my card…");
  expect(title()).toBe("Your card");
  box("4 May").click(); await flush();
  await press("Close");
  expect(store.me).toEqual({ id: a.id, show: ["phone:+91 98400 12345", "email:asha@example.com", "birthday"] });
  await more("Show my card…");
  expect(ticked()).toContain("4 May");
  await press("Close");
  await pageMore("This is me");
  expect(store.me).toBeNull();
  await press("More");
  expect(maybe("Show my card…")).toBeUndefined();
});

it("gives the mark back to the card that had it, with Undo", async () => {
  const a = await open();
  store.me = { id: a.id, show: ["birthday"] };
  await tell("visibility", true);
  await press(/^ZPZoe Park/);
  await pageMore("This is me");
  expect(store.me?.id).not.toBe(a.id);
  await press("Undo");
  expect(store.me).toEqual({ id: a.id, show: ["birthday"] });
});

it("opens your card from the launcher", async () => {
  const a = asha();
  store.me = { id: a.id };
  await mount(App, [a], { params: { card: true } });
  expect(title()).toBe("Your card");
});

it("asks which card is yours when none is marked, then shows it", async () => {
  await open({ params: { card: true } });
  expect(says()).toContain("Pick your own card, or add it.");
  expect(title()).toBeUndefined();
  await press(/^ARAsha Rao/);
  await press("This is me");
  expect(title()).toBe("Your card");
  expect(says()).not.toContain("Pick your own card");
});

it("starts with adding yourself when nobody is here, and asks on the card that is made", async () => {
  await mount(App, []);
  await tell("command", { name: "view.params", args: { card: true } });
  expect(says()).toContain("Add your own card first");
  await press("Add yourself");
  store.people = [person("Asha Rao")];
  await tell("visibility", true);
  await press("Close");
  expect(says()).toContain("Pick your own card, or add it.");
  await press(/^ARAsha Rao/);
  expect(says()).toContain("Is this your own card?");
  await press("Not now");
  expect(says()).not.toContain("Pick your own card");
});
