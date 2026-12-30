// @vitest-environment happy-dom
// Why someone was found, the way back up to the search, days beyond the first twelve, a wish from the row, several tags at once,
// and a whole card copied or saved with a word that it was.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
const copied: string[] = [];
vi.mock("@mini/kit/src/copyText", () => ({ copyText: async (text: string) => { copied.push(text); return true; } }));
vi.mock("../src/ui/device", async (real) => ({ ...(await real<object>()), saveFile: () => true }));
import { App } from "../src/ui/App";
import { whyFound } from "../src/core/find";
import { field, flush, key, mount, person, press, reset, root, says, store, type } from "./uiHarness";

const asha = () => person("Asha Rao", { role: "Editor", company: "Northlight", phones: [{ value: "+91 98400 12345", label: "mobile" }], emails: [{ value: "asha@example.com" }], addresses: [{ value: "12 MG Road\nPune 411001" }], tags: ["Choir"], about: "Met at the station in June while waiting for the late train, keeps bees and likes pears" });
const under = () => [...root.querySelectorAll(".pp-row .pp-row-under")].map((r) => r.textContent);
beforeEach(() => { copied.length = 0; vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); });
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("says under a name what the search found, unless the name says it", async () => {
  await mount(App, [asha(), person("Ben Okafor")]);
  for (const [typed, said] of [["asha", "Editor, Northlight"], ["98400", "+91 98400 12345"], ["choir", "Tagged Choir"], ["asha@ex", "asha@example.com"], ["pune", "12 MG Road Pune 411001"], ["editor", "Editor, Northlight"], ["bees", "…train, keeps bees and likes pears"]] as const) {
    await type("Search people", typed);
    expect(under(), typed).toEqual([said]);
  }
  await type("Search people", "");
  expect(under()).toEqual(["Editor, Northlight"]);
});
it("names the person on their page that a search found, and every word counts", () => {
  expect(whyFound(person("Ravi"), "tomas", "Asha Park\nTomas")).toEqual({ kind: "with", text: "Tomas" });
  expect(whyFound(asha(), "asha choir")).toEqual({ kind: "tag", text: "Choir" });
  expect(whyFound(asha(), "+91 98400 12345")).toEqual({ kind: "phone", text: "+91 98400 12345" });
  expect(whyFound(asha(), "rao")).toBeNull();
});
it("goes from the search into the list and back up with the arrows", async () => {
  await mount(App, [asha(), person("Ben Okafor")]);
  field("Search people").focus();
  await key("ArrowDown");
  expect(document.activeElement?.textContent).toContain("Asha Rao");
  await key("ArrowUp");
  expect(document.activeElement).toBe(field("Search people"));
});
it("shows the days past the first twelve on a press, and the keyboard goes on there", async () => {
  await mount(App, Array.from({ length: 15 }, (_, i) => person(`P${String(i).padStart(2, "0")}`, { birthday: { month: 12, day: 28 } })), { params: {} });
  const days = () => root.querySelectorAll(".pp-soon-row").length;
  expect(days()).toBe(12);
  await press("Show 3 more");
  expect(days()).toBe(15);
  expect(document.activeElement?.textContent).toContain("P12");
});
it("has a text or an email beside a day that is here or has just been, and none beside a later one", async () => {
  await mount(App, [person("Today", { birthday: { month: 12, day: 24 }, phones: [{ value: "020 1111", label: "fax" }, { value: "+91 98400 12345" }] }), person("Past", { birthday: { month: 12, day: 22 }, emails: [{ value: "past@example.com" }] }), person("Later", { birthday: { month: 12, day: 30 }, phones: [{ value: "+91 98400 55555" }] }), person("Bare", { birthday: { month: 12, day: 24 } })]);
  expect([...root.querySelectorAll(".pp-soon-list a")].map((a) => [a.getAttribute("aria-label"), a.getAttribute("href")])).toEqual([["Text Today", "sms:+919840012345"], ["Write to Past", "mailto:past@example.com"]]);
});
it("puts on several tags at once, as they are written elsewhere, and none twice", async () => {
  const c = person("Ben Okafor", { tags: ["work"] });
  await mount(App, [c, asha()], { left: { person: c.id, top: 0 } });
  await press("Tag");
  const box = field("New tag");
  box.value = "choir, #family, Work, ";
  await key("Enter", {}, box);
  expect(store.people.find((x) => x.id === c.id)?.tags).toEqual(["work", "Choir", "family"]);
  expect(says()).toContain("Tagged “Choir” and “family”");
});
it("copies a whole card without the person's own words about them", async () => {
  const c = asha();
  await mount(App, [c], { left: { person: c.id, top: 0 } });
  const more = [...root.querySelectorAll<HTMLElement>('main button[aria-label="More"]')][0];
  more?.click(); await flush();
  await press("Copy all details");
  expect(copied).toEqual(["Asha Rao\nRole: Editor\nCompany: Northlight\nPhone (mobile): +91 98400 12345\nEmail: asha@example.com\nAddress: 12 MG Road, Pune 411001"]);
  expect(says()).toContain("Copied the details of Asha Rao");
});
it("says that a file was saved, and what it is called", async () => {
  await mount(App, [asha(), person("Ben Okafor")]);
  root.querySelector<HTMLElement>('aside button[aria-label="More"]')?.click(); await flush();
  await press("Save all as a file…");
  await flush(20);
  expect(says()).toContain("Saved as a file");
  expect(says()).toContain("contacts.vcf");
});
it("moves on to the new day at midnight while it stays open", async () => {
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: new Date(2026, 11, 31, 23, 58) });
  await mount(App, [person("Asha Rao", { birthday: { month: 1, day: 1, year: 1990 } })]);
  const when = () => root.querySelector(".pp-soon-row .pp-soon-when")?.textContent;
  expect(when()).toMatch(/^Tomorrow/);
  await act(async () => { await vi.advanceTimersByTimeAsync(3 * 60_000); });
  expect(when()).toMatch(/^Today/);
});
it("says of each day to remember how soon it is, also when two have one name", async () => {
  const c = person("Asha Rao", { dates: [{ label: "Date", month: 12, day: 25 }, { label: "Date", month: 12, day: 31 }] });
  await mount(App, [c], { left: { person: c.id, top: 0 } });
  expect([...root.querySelectorAll(".pp-days .pp-soon")].map((x) => x.textContent)).toEqual(["tomorrow", "in 7 days"]);
});
