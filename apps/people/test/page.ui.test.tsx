// @vitest-environment happy-dom
// A person's page: copying, editing in place, a card that changed elsewhere, About, tags, when to talk again, and removing.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { App } from "../src/ui/App";
import { button, call, field, flush, key, mount, named, person, press, reset, root, rows, says, store, type } from "./uiHarness";

const asha = () => person("Asha Rao", { role: "Editor", phones: [{ value: "+91 98400 12345", label: "mobile" }], emails: [{ value: "asha@example.com" }], links: [{ value: "javascript:alert(1)" }, { value: "asha.example/writing" }], about: "Met at the book fair." });
const open = async (more = {}) => { const a = { ...asha(), ...more }; await mount(App, [a, person("Zoe Park")], { left: { person: a.id, top: 0 } }); };
const first = () => store.people[0];

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); });
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("copies a detail on a press and says so on its row; opens only web and mail links", async () => {
  await open();
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await press("Copy phone, mobile: +91 98400 12345");
  expect(write).toHaveBeenCalledWith("+91 98400 12345");
  expect(root.querySelector(".pp-facts li")?.textContent).toContain("Copied");
  expect([...root.querySelectorAll<HTMLAnchorElement>("main a")].map((a) => a.getAttribute("href"))).toEqual(["mailto:asha@example.com", "https://asha.example/writing"]);
  write.mockRestore();
});

it("edits in place, asks before leaving changes out, and gives focus back to Edit", async () => {
  await open();
  await press("Edit");
  expect(document.activeElement).toBe(field("Name"));
  expect(root.querySelector(".mini-dialog")).toBeNull();
  await type("Company", "Northlight");
  await key("Escape", {}, field("Company"));
  expect(says()).toContain("Save what you changed?");
  await press("Go on editing");
  await key("Enter", { metaKey: true }, field("Company"));
  expect(first()?.company).toBe("Northlight");
  expect(first()?.about).toBe("Met at the book fair.");
  expect(named(document.activeElement)).toBe("Edit");
  await press("Undo");
  expect(first()?.company).toBeUndefined();
});

it("keeps unsaved fields while someone else is looked at", async () => {
  await open();
  await press("Edit");
  await type("Name", "Asha R. Rao");
  await press(/^ZPZoe Park/);
  await press(/^ARAsha Rao/);
  expect(field("Name").value).toBe("Asha R. Rao");
});

it("says when the card changed somewhere else, keeps what was typed, and saves over it only when told to", async () => {
  await open();
  await press("Edit");
  await type("Name", "Asha R. Rao");
  store.people = store.people.map((c, i) => (i ? c : { ...c, role: "Publisher", updatedAt: 999 }));
  await press("Save");
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("This card changed somewhere else");
  expect(field("Name").value).toBe("Asha R. Rao");
  await press("Save mine");
  expect(first()?.name).toBe("Asha R. Rao");
  expect(root.querySelector("main h1")?.textContent).toBe("Asha R. Rao");
});

it("keeps About when the box is left, once, and also when someone else is opened", async () => {
  await open();
  const saves = () => call.mock.calls.filter(([a]) => a === "people.save.v1").length;
  await type("About Asha Rao", "Met at the book fair. Two daughters.");
  field("About Asha Rao").blur(); await flush();
  expect(first()?.about).toBe("Met at the book fair. Two daughters.");
  expect(saves()).toBe(1);
  await type("About Asha Rao", "Likes a call.");
  await press(/^ZPZoe Park/);
  expect(first()?.about).toBe("Likes a call.");
  expect(saves()).toBe(2);
});

it("adds and takes off a tag, and stars", async () => {
  await open();
  await press("Add a tag");
  await type("New tag", "family");
  await key("Enter", {}, field("New tag"));
  expect(first()?.tags).toEqual(["family"]);
  await press("Take off the tag family");
  expect(first()?.tags).toEqual([]);
  await press("Star, to keep at the top");
  expect(root.querySelector(".pp-letter")?.textContent).toBe("Starred");
  await press("Starred. Take the star off");
  expect(first()?.starred).toBeUndefined();
});

it("sets when to talk again, moves it on after a talk, and clears it", async () => {
  await open();
  await press("Choose when");
  await press("Every month");
  expect(first()?.keepUp).toEqual({ by: "2027-01-23", everyDays: 30 });
  expect(root.querySelector(".pp-talk")?.textContent).toContain("Talk again by 23 January");
  await press("We talked today");
  expect(call).toHaveBeenCalledWith("people.talked.v1", { id: first()?.id, on: "2026-12-24" });
  expect(root.querySelector(".pp-talk")?.textContent).toContain("Last talked today");
  await press("Change when to talk again");
  await press("Pick a day…");
  await type("The day to talk again by", "2027-02-01");
  await press("Set day");
  expect(first()?.keepUp).toEqual({ by: "2027-02-01", lastTalked: "2026-12-24" });
  await press("Change when to talk again");
  await press("Clear");
  expect(first()?.keepUp).toBeUndefined();
});

it("removes without asking, and brings the card back with Undo or Mod+Z", async () => {
  await open();
  const more = () => root.querySelector<HTMLElement>('main [aria-haspopup="menu"][aria-label="More"]');
  more()?.click(); await flush();
  await press("Remove from People");
  expect(rows()).toEqual(["Zoe Park"]);
  expect(document.activeElement?.textContent).toContain("Zoe Park");
  await key("z", { ctrlKey: true }, document.body);
  expect(rows()).toEqual(["Asha Rao", "Zoe Park"]);
  expect(button("Add someone")).toBeTruthy();
});
