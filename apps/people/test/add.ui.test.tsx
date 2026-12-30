// @vitest-environment happy-dom
// Adding someone: a typed line, what it was read as, putting a piece right, the form, and someone who is here already.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { App } from "../src/ui/App";
import { button, call, field, flush, key, maybe, mount, named, person, press, reset, root, rows, says, store, type } from "./uiHarness";

const BOX = "Type what you know, or paste an email signature";
const marks = () => [...root.querySelectorAll(".pp-typed-under mark")].map((m) => [m.textContent, m.getAttribute("data-kind")]);
const saved = () => call.mock.calls.filter(([a]) => a === "people.save.v1").map(([, i]) => (i as { contact: Record<string, unknown> }).contact);
const choose = async (name: string) => { const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === name); if (!row) throw new Error(`No ${name} in the menu`); row.click(); await flush(); };

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); });
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("marks what it read under the very same words, and keeps the card with Mod+Enter", async () => {
  await mount(App, [person("Zoe Park")]);
  await press("Add someone");
  expect(document.activeElement).toBe(field(BOX));
  const text = "Asha Rao, asha@example.com, 4 May";
  await type(BOX, text);
  expect(root.querySelector(".pp-typed-under")?.textContent?.trim()).toBe(text);
  expect(marks()).toEqual([["Asha Rao", "name"], ["asha@example.com", "email"], ["4 May", "birthday"]]);
  await key("Enter", { ctrlKey: true }, field(BOX));
  expect(saved()[0]).toMatchObject({ name: "Asha Rao", emails: [{ value: "asha@example.com" }], birthday: { month: 5, day: 4 }, from: { kind: "typed" } });
  expect(rows()).toEqual(["Asha Rao", "Zoe Park"]);
  expect(root.querySelector("main h1")?.textContent).toBe("Asha Rao");
  expect(document.activeElement?.getAttribute("data-row")).toBe(store.people[1]?.id);
  await press("Undo");
  expect(rows()).toEqual(["Zoe Park"]);
});

it("puts a piece right by pressing it, swaps two that were mixed up, and keeps that while more is typed", async () => {
  await mount(App, [person("Zoe Park")]);
  await press("Add someone");
  await type(BOX, "Blue Door, Ben Okafor");
  expect(marks()[0]).toEqual(["Blue Door", "name"]);
  await press(/: Ben Okafor\. Change what this is$/);
  await choose("Name");
  expect(marks()).toEqual([["Blue Door", "company"], ["Ben Okafor", "name"]]);
  await type(BOX, "Blue Door, Ben Okafor, ben@example.com, +44 20 7946 0011");
  await press("Phone: +44 20 7946 0011. Change what this is");
  await choose("Leave out");
  await press("Save");
  expect(saved()[0]).toMatchObject({ name: "Ben Okafor", company: "Blue Door", emails: [{ value: "ben@example.com" }], phones: [] });
});

it("keeps what was typed while someone else is looked at", async () => {
  await mount(App, [person("Zoe Park")]);
  await press("Add someone");
  await type(BOX, "Nadia Haddad");
  await press(/^ZPZoe Park/);
  await press("Go on adding");
  expect(field(BOX).value).toBe("Nadia Haddad");
});

it("says when the person is here already, and adds only what is new to their card", async () => {
  await mount(App, [person("Asha Rao", { emails: [{ value: "asha@example.com" }] })]);
  await press("Add someone");
  await type(BOX, "Asha Rao, asha@example.com, +91 98400 12345");
  await flush(200);
  expect(says()).toContain("Asha Rao is here already.");
  // A second card for the same person is not the main way on.
  expect([...root.querySelectorAll("main .btn.primary")].map((b) => b.textContent)).toEqual(["Add to their card"]);
  expect(says()).toContain("Save as someone else");
  await press("Add to their card");
  expect(store.people).toHaveLength(1);
  expect(store.people[0]?.phones.map((p) => p.value)).toEqual(["+91 98400 12345"]);
  expect(root.querySelector("main h1")?.textContent).toBe("Asha Rao");
});

/** The words a box points at. */
const about = (label: string) => (field(label).getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
it("offers the same as a form, filled with what was read, and says plainly what is wrong with it", async () => {
  await mount(App, []);
  await type(BOX, "Asha Rao, asha@example.com");
  await press("Fill in a form instead");
  expect(field("Name").value).toBe("Asha Rao");
  expect(document.activeElement).toBe(field("Name"));
  await type("Email", "");
  await type("Name", " ");
  await press("Save");
  expect(saved()).toHaveLength(0);
  expect(root.querySelector('[role="alert"]')?.textContent).toMatch(/name/);
  expect([field("Name").getAttribute("aria-invalid"), about("Name")]).toEqual(["true", "Add a name first."]);
  await type("Name", "Asha Rao");
  expect(field("Name").getAttribute("aria-invalid")).toBeNull();
  await type("Email", "asha@example.org");
  await press("Another phone");
  expect(named(document.activeElement)).toBe("Phone 2");
  await type("Phone 2", "+91 98400 12345");
  await type("Day of the birthday", "31");
  await press("Save");
  expect(says()).toContain("Give the birthday a day and a month");
  // The box says it too, for a person who hears one box at a time.
  expect(about("Day of the birthday")).toMatch(/^Give the birthday a day and a month/);
  expect(field("Month of the birthday").getAttribute("aria-invalid")).toBe("true");
  await type("Day of the birthday", "");
  await press("Save");
  expect(saved()[0]).toMatchObject({ name: "Asha Rao", emails: [{ value: "asha@example.org" }], phones: [{ value: "+91 98400 12345" }] });
  expect(maybe("Save")).toBeUndefined();
});

it("adds one card, not two, with Mod+Enter in a box of the form", async () => {
  await mount(App, [person("Zoe Park")]);
  await press("Add someone");
  await press("Fill in a form instead");
  await type("Name", "Asha Rao");
  await key("Enter", { ctrlKey: true }, field("Name"));
  expect(rows()).toEqual(["Asha Rao", "Zoe Park"]);
});

it("keeps the words in the box when the card cannot be saved", async () => {
  await mount(App, []);
  store.fail.set("people.save.v1", { message: "People holds 5000 contacts, and that is the most it can." });
  await type(BOX, "Asha Rao");
  await press("Save");
  expect(says()).toContain("People holds 5000 contacts");
  expect(field(BOX).value).toBe("Asha Rao");
  expect(button("Save").disabled).toBe(false);
});

it("puts the keyboard in the box of an address that was just added", async () => {
  const a = person("Asha Rao");
  await mount(App, [a], { left: { person: a.id, top: 0 } });
  await press("Edit");
  await press("Add an address");
  expect(document.activeElement).toBe(root.querySelector('[data-group="addresses"] textarea'));
});

it("says that someone is here already in a line that was there before", async () => {
  await mount(App, [person("Asha Rao", { emails: [{ value: "asha@example.com" }] })]);
  await press("Add someone");
  const said = root.querySelector('.pp-add-foot [role="status"]');
  expect(said?.textContent).toBe("");
  await type(BOX, "Asha Rao, asha@example.com, +91 98400 12345");
  await flush(200);
  expect(said?.textContent).toBe("Asha Rao is here already. This has something new.");
});
