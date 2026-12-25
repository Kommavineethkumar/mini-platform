// @vitest-environment happy-dom
// Their time on the screens: the line on a page, the field that keeps it, and the times of several people.
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { App } from "../src/ui/App";
import { call, field, flush, key, maybe, mount, person, press, reset, root, rows, says, store, tell, type } from "./uiHarness";

const was = process.env.TZ;
process.env.TZ = "Asia/Kolkata";
afterAll(() => { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; });
const at = (iso: string) => vi.setSystemTime(new Date(iso));
// 14:30 in India, 10:00 in Stockholm, 4:00 in New York.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T09:00:00Z") }); });
afterEach(async () => { await reset(); vi.useRealTimers(); });

const line = () => root.querySelector(".pp-their-time")?.textContent;
const hint = () => root.querySelector(".pp-place .hint")?.textContent;
const options = () => [...root.querySelectorAll('[role="option"]')].map((o) => o.textContent);
const open = async (more = {}) => { const a = person("Asha Rao", more); await mount(App, [a, person("Zoe Park")], { left: { person: a.id, top: 0 } }); };
const saved = () => store.people[0];
const saves = () => call.mock.calls.filter(([a]) => a === "people.save.v1").length;
const click = async (name: string, o: MouseEventInit = {}) => {
  const r = [...root.querySelectorAll<HTMLElement>(".pp-row")].find((x) => x.textContent?.includes(name));
  if (!r) throw new Error(`No row ${name}`);
  r.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...o }));
  await flush();
};

it("says what time it is there, in words when it is night, and stays out of the list", async () => {
  await open({ zone: "America/New_York" });
  expect(line()).toBe("4:00 AM there, 10 h 30 min behind you. It is night there.");
  expect(rows()).toEqual(["Asha Rao", "Zoe Park"]);
  expect(root.querySelector(".pp-list")?.textContent).not.toMatch(/AM|PM|New York/);
});

it("is not there without a zone, with one this engine does not know, or on the person's own card", async () => {
  await open();
  expect(line()).toBeUndefined();
  await reset();
  await open({ zone: "Mars/Base" });
  expect(line()).toBeUndefined();
  await reset();
  const a = person("Asha Rao", { zone: "Europe/Stockholm" });
  store.me = { id: a.id };
  await mount(App, [a], { left: { person: a.id, top: 0 } });
  expect(line()).toBeUndefined();
});

it("goes on with the minute while it is on screen, stands still while hidden, and is right when it comes back", async () => {
  at("2026-12-24T09:00:59.950Z");
  await open({ zone: "Europe/Stockholm" });
  expect(line()).toBe("10:00 AM there, 4 h 30 min behind you");
  at("2026-12-24T09:01:59.990Z");
  await flush(80);
  expect(line()).toContain("10:01 AM there");
  await tell("visibility", false);
  at("2026-12-24T09:45:00Z");
  await flush(80);
  expect(line()).toContain("10:01 AM there");
  await tell("visibility", true);
  expect(line()).toContain("10:45 AM there");
});

it("keeps a place typed as a city, chosen from the list with the keyboard", async () => {
  await open();
  await press("Edit");
  await press("More details");
  await type("Their time", "san");
  expect(options().length).toBeGreaterThan(1);
  const box = field("Their time");
  const list = root.querySelector('[role="listbox"]');
  expect([box.getAttribute("role"), box.getAttribute("aria-expanded"), box.getAttribute("aria-controls")]).toEqual(["combobox", "true", list?.id]);
  const second = options()[1];
  await key("ArrowDown", {}, box);
  expect(document.getElementById(box.getAttribute("aria-activedescendant") ?? "")?.textContent).toBe(second);
  await type("Their time", "san fr");
  expect(options()).toEqual(["San FranciscoUnited States, same time as Los Angeles"]);
  await key("Enter", {}, box);
  expect([box.value, options(), hint()]).toEqual(["San Francisco", [], "Los Angeles time. 1:00 AM there now."]);
  expect(saves()).toBe(0);
  await press("Save");
  expect(saved()?.zone).toBe("America/Los_Angeles");
  expect(line()).toContain("1:00 AM there");
});

it("takes a place typed in full without a choice, says when one is not finished, and clears", async () => {
  await open({ zone: "Europe/Stockholm" });
  await press("Edit");
  const box = field("Their time");
  expect([box.value, hint()]).toEqual(["Sweden", "10:00 AM there now."]);
  await type("Their time", "Pun");
  await key("Enter", { metaKey: true }, box);
  expect(says()).toContain("Choose a place from the list under “Their time”, or clear it.");
  expect(saved()?.zone).toBe("Europe/Stockholm");
  await type("Their time", "Pune");
  expect(hint()).toBe("India time. 2:30 PM there now.");
  await key("Enter", { metaKey: true }, box);
  expect(saved()?.zone).toBe("Asia/Kolkata");
  expect(line()).toBe("Same time as you");
  await press("Edit");
  await type("Their time", "Nowhere at all");
  expect(hint()).toBe("No place of that name here. Try a bigger city nearby, or the country.");
  await type("Their time", "");
  await press("Save");
  expect(saved()?.zone).toBeUndefined();
});

it("closes the list with Escape and stays in the form", async () => {
  await open();
  await press("Edit"); await press("More details");
  await type("Their time", "Pun");
  expect(options().length).toBeGreaterThan(0);
  await key("Escape", {}, field("Their time"));
  expect([options(), field("Their time").value]).toEqual([[], "Pun"]);
});

it("offers the city of the address, and keeps nothing before a press", async () => {
  await open({ addresses: [{ value: "1 Example Street, 111 22 Stockholm" }] });
  expect(line()).toBeUndefined();
  await press("Edit");
  await type("Company", "Northlight");
  await press("Save");
  expect(saved()).not.toHaveProperty("zone");
  await press("Edit");
  await press("Stockholm time?");
  expect(field("Their time").value).toBe("Stockholm");
  expect(maybe("Stockholm time?")).toBeUndefined();
  await press("Save");
  expect(saved()?.zone).toBe("Europe/Stockholm");
});

it("shows the times of several people, and an hour that suits them all", async () => {
  await mount(App, [person("Asha Rao", { zone: "Asia/Kolkata" }), person("Elin Berg", { zone: "Europe/Stockholm" }), person("Nils Ek", { zone: "Europe/Paris" }), person("Zoe Park")]);
  await click("Elin Berg"); await click("Nils Ek", { metaKey: true });
  expect(says()).not.toContain("Their times now");
  await click("Asha Rao", { metaKey: true });
  const times = () => [...root.querySelectorAll(".pp-times li")].map((l) => l.textContent);
  expect(times()).toEqual(["10:00 AMElin Berg, Nils Ek", "2:30 PMAsha Rao"]);
  expect(root.querySelector(".pp-times")?.textContent).toContain("A time that suits everyone today: now to 6:00 PM your time.");
  await click("Zoe Park", { metaKey: true });
  expect(root.querySelector(".pp-times")?.textContent).toContain("1 person without a time zone is not counted.");
});

it("says only the hour in the bar of a narrow pane", async () => {
  await mount(App, [person("Asha Rao", { zone: "Asia/Kolkata" }), person("Elin Berg", { zone: "Europe/Stockholm" })], { slot: "sidebar-panel" });
  await click("Asha Rao", { metaKey: true }); await click("Elin Berg", { metaKey: true });
  expect(root.querySelector(".pp-several-bar")?.textContent).toContain("A time that suits everyone today: now to 6:00 PM your time.");
  expect(root.querySelector(".pp-times")).toBeNull();
});

it("says that no place has the name while it is typed, in a line that was there before", async () => {
  await open({ zone: "Europe/Stockholm" });
  await press("Edit");
  const said = root.querySelector('.pp-place [role="status"]');
  expect(said?.textContent).toBe("");
  await type("Their time", "Nowhere at all");
  expect(said?.textContent).toBe("No place of that name here. Try a bigger city nearby, or the country.");
});
