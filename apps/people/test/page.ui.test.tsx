// @vitest-environment happy-dom
// A person's page: copying, editing in place, a card that changed elsewhere, About, tags, and removing.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { App } from "../src/ui/App";
import { button, call, field, flush, key, mount, named, person, press, reset, root, rows, says, store, tell, type } from "./uiHarness";

const asha = () => person("Asha Rao", { role: "Editor", phones: [{ value: "+91 98400 12345", label: "mobile" }], emails: [{ value: "asha@example.com" }], links: [{ value: "javascript:alert(1)" }, { value: "asha.example/writing" }], about: "Met at the book fair." });
const open = async (more = {}) => { const a = { ...asha(), ...more }; await mount(App, [a, person("Zoe Park")], { left: { person: a.id, top: 0 } }); };
const first = () => store.people[0];

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); });
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("copies a detail on a press and says so on its row; opens only web, mail, phone and message links", async () => {
  await open();
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await press("Copy phone, mobile: +91 98400 12345");
  expect(write).toHaveBeenCalledWith("+91 98400 12345");
  expect(root.querySelector(".pp-facts li")?.textContent).toContain("Copied");
  expect([...root.querySelectorAll<HTMLAnchorElement>("main a")].map((a) => a.getAttribute("href"))).toEqual(["sms:+919840012345", "tel:+919840012345", "mailto:asha@example.com", "https://asha.example/writing"]);
  write.mockRestore();
});

it("offers no call or text for a fax, a code or a number that is not one", async () => {
  await open({ phones: [{ value: "+44 20 7946 0958", label: "Work fax" }, { value: "*21*5551234#" }, { value: "1-800-FLOWERS" }], emails: [], links: [] });
  expect(root.querySelectorAll(".pp-facts li")).toHaveLength(3);
  expect(root.querySelectorAll("main a")).toHaveLength(0);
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

it("ties what is wrong with a day or a place to its box while a card is changed", async () => {
  await open();
  await press("Edit");
  const about = (label: string) => (field(label).getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
  await type("Year of the birthday, if you know it", "12"); await type("Day of the birthday", "4");
  await press("Save");
  expect(field("Month of the birthday").getAttribute("aria-invalid")).toBe("true");
  expect(about("Day of the birthday")).toMatch(/^Give the birthday a day and a month/);
  await type("Day of the birthday", ""); await type("Year of the birthday, if you know it", "");
  await type("Their time", "Nowhere at all");
  await press("Save");
  expect(field("Their time").getAttribute("aria-invalid")).toBe("true");
  expect(about("Their time")).toContain("Choose a place from the list under");
  expect(field("Day of the birthday").getAttribute("aria-invalid")).toBeNull();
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

it("does not write over what changed somewhere else while the fields were open and the page had heard of it", async () => {
  await open();
  const elsewhere = async (more: object) => { store.people = store.people.map((c, i) => (i ? c : { ...c, ...more, updatedAt: c.updatedAt + 1000 })); await tell("storage.changed", {}); await flush(320); };
  await press("Edit");
  await elsewhere({ role: "Publisher" });
  await press("Save");
  expect([first()?.role, call.mock.calls.filter(([a]) => a === "people.save.v1").length]).toEqual(["Publisher", 0]);
  await press("Edit");
  await type("Name", "Asha R. Rao");
  await elsewhere({ role: "Writer", tags: ["choir"] });
  await press("Save");
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("This card changed somewhere else");
  await press("Save mine");
  expect(first()).toMatchObject({ name: "Asha R. Rao", role: "Writer", tags: ["choir"] });
});

it("keeps two changes of one card that are made before the first is saved", async () => {
  await open({ tags: ["choir", "family", "work"] });
  await act(async () => { button("Take off the tag choir").click(); button("Take off the tag family").click(); button("Star, to keep at the top").click(); });
  await flush();
  expect(says()).not.toContain("changed somewhere else");
  expect(first()).toMatchObject({ tags: ["work"], starred: true });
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

it("does not write over what was written about them somewhere else meanwhile, unless the box is left once more", async () => {
  await open();
  await type("About Asha Rao", "Mine.");
  store.people = store.people.map((c, i) => (i ? c : { ...c, about: "Theirs.", updatedAt: c.updatedAt + 1000 }));
  await tell("storage.changed", {}); await flush(320);
  expect(field("About Asha Rao").value).toBe("Mine.");
  field("About Asha Rao").blur(); await flush();
  expect(first()?.about).toBe("Theirs.");
  expect(says()).toContain("what you wrote is not saved yet");
  field("About Asha Rao").focus(); field("About Asha Rao").blur(); await flush();
  expect(first()?.about).toBe("Mine.");
  await type("About Asha Rao", "Mine, and more.");
  field("About Asha Rao").blur(); await flush();
  expect(first()?.about).toBe("Mine, and more.");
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
