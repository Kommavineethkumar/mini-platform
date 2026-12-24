// @vitest-environment happy-dom
// Several people at once: selecting with the pointer, the keyboard and the menu, across searches, and each thing done to them.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { App } from "../src/ui/App";
import type { Contact } from "../src/types";
import { button, call, field, flush, key, maybe, mount, named, person, press, reset, root, rows, says, store, tell, type } from "./uiHarness";

const some = () => [
  person("Asha Rao", { emails: [{ value: "asha@example.com" }], phones: [{ value: "+91 98400 12345" }], tags: ["Work"] }),
  person("Ben Okafor", { emails: [{ value: "ben@example.com" }], tags: ["choir"] }),
  person("Farid Khan"), person("Mei Chen", { emails: [{ value: "mei@example.com" }] }), person("Zoe Park"),
];
const row = (name: string) => { const r = [...root.querySelectorAll<HTMLElement>(".pp-row")].find((x) => x.querySelector(".pp-row-name")?.textContent === name); if (!r) throw new Error(`No row ${name}`); return r; };
const click = async (name: string, o: MouseEventInit = {}, on: Element = row(name)) => { await act(async () => { on.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...o })); }); await flush(); };
const picked = () => [...root.querySelectorAll('.pp-row[aria-checked="true"] .pp-row-name')].map((x) => x.textContent);
const main = () => root.querySelector("main:not([hidden])");
const title = () => main()?.querySelector("h1")?.textContent;
const at = () => document.activeElement?.querySelector(".pp-row-name")?.textContent;
const spoken = () => root.querySelector(".pp > .sr-only[role=status]")?.textContent;
const calls = (a: string) => call.mock.calls.filter(([x]) => x === a).map(([, i]) => i as Record<string, unknown>);
const idOf = (name: string) => (store.people.find((c) => c.name === name) as Contact).id;
const copied = () => vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); });
afterEach(async () => { await reset(); vi.restoreAllMocks(); vi.useRealTimers(); });

it("selects with Cmd or Ctrl, starting from the open person, and a plain press opens again", async () => {
  await mount(App, some());
  await click("Asha Rao");
  await click("Mei Chen", { metaKey: true });
  expect(picked()).toEqual(["Asha Rao", "Mei Chen"]);
  expect([title(), spoken()]).toEqual(["2 people selected", "2 people selected"]);
  expect(main()?.textContent).toContain("Asha Rao and Mei Chen");
  expect(row("Asha Rao").getAttribute("role")).toBe("checkbox");
  await click("Asha Rao", { ctrlKey: true });
  expect(picked()).toEqual(["Mei Chen"]);
  await click("Zoe Park", {}, row("Zoe Park").querySelector("[data-pick-box]") as Element);
  expect(picked()).toEqual(["Mei Chen", "Zoe Park"]);
  await click("Ben Okafor");
  expect(title()).toBe("Ben Okafor");
  expect(root.querySelectorAll("[role=checkbox]")).toHaveLength(0);
  expect(spoken()).toBe("Nothing selected");
});

it("selects a range with Shift, and a second Shift press moves its end", async () => {
  await mount(App, some());
  await click("Ben Okafor");
  await click("Mei Chen", { shiftKey: true });
  expect(picked()).toEqual(["Ben Okafor", "Farid Khan", "Mei Chen"]);
  await click("Asha Rao", { shiftKey: true });
  expect(picked()).toEqual(["Asha Rao", "Ben Okafor"]);
  await click("Zoe Park", { metaKey: true });
  await click("Mei Chen", { shiftKey: true });
  expect(picked()).toEqual(["Asha Rao", "Ben Okafor", "Mei Chen", "Zoe Park"]);
});

it("does all of it from the keyboard, and Escape ends it on the same row", async () => {
  await mount(App, some());
  await key("/", {}, document.body);
  await key("ArrowDown");
  await key("ArrowDown");
  await key("ArrowDown", { shiftKey: true });
  expect(picked()).toEqual(["Ben Okafor", "Farid Khan"]);
  await key("ArrowUp", { shiftKey: true });
  await key("ArrowUp", { shiftKey: true });
  expect(picked()).toEqual(["Asha Rao", "Ben Okafor"]);
  await key("End");
  expect([at(), picked()]).toEqual(["Zoe Park", ["Asha Rao", "Ben Okafor"]]);
  await key(" ");
  expect(picked()).toEqual(["Asha Rao", "Ben Okafor", "Zoe Park"]);
  await key(" ");
  await key("a", { ctrlKey: true });
  expect(title()).toBe("5 people selected");
  expect(root.querySelectorAll('.pp-row[tabindex="0"]')).toHaveLength(1);
  await key("Escape");
  expect(picked()).toEqual([]);
  expect(at()).toBe("Zoe Park");
});

it("leaves Cmd+A in the search box to the words there", async () => {
  await mount(App, some());
  await key("a", { metaKey: true }, field("Search people"));
  expect(picked()).toEqual([]);
});

it("starts from the More menu for someone without shortcuts, and every press then selects", async () => {
  await mount(App, some());
  await press("More");
  await press("Select people");
  expect([title(), spoken(), at()]).toEqual(["Select people", "Press people to select them", "Asha Rao"]);
  expect(maybe("Add a tag")).toBeUndefined();
  await click("Farid Khan");
  await click("Zoe Park");
  expect(title()).toBe("2 people selected");
  await click("Farid Khan"); await click("Zoe Park");
  expect(title()).toBe("Select people");
  await press("Select all 5 in the list");
  expect(title()).toBe("5 people selected");
  await press("Stop selecting");
  expect(title()).toBe("Coming up");
  expect(at()).toBe("Zoe Park");
});

it("gathers people from several searches, and all means what is shown", async () => {
  await mount(App, some());
  await click("Zoe Park", { metaKey: true });
  await type("Search people", "example.com");
  expect(says()).toContain("They are left out of the list by your search.");
  await key("ArrowDown", {}, field("Search people"));
  await key("a", { metaKey: true });
  expect(title()).toBe("4 people selected");
  expect(says()).toContain("1 of them is left out of the list by your search.");
  await type("Search people", "farid");
  await key("Enter", {}, field("Search people"));
  expect(title()).toBe("5 people selected");
  await key("Escape", {}, field("Search people"));
  expect(rows()).toHaveLength(5);
  expect(picked()).toHaveLength(5);
  await press("choir");
  expect(says()).toContain("4 of them are left out of the list by the tag you chose.");
});

it("tags several at once, as the tag is written already, keeps them selected, and takes it back with one Undo", async () => {
  await mount(App, some());
  await click("Asha Rao"); await click("Mei Chen", { metaKey: true }); await click("Zoe Park", { metaKey: true });
  await press("Add a tag");
  const box = document.activeElement as HTMLInputElement;
  expect(box.closest("label")?.textContent).toContain("Tag for 3 people");
  expect(maybe("choir")).toBeTruthy();
  await act(async () => { box.value = "#work"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { box.form?.requestSubmit(); });
  await flush();
  expect(calls("people.tag.v1")).toEqual([{ ids: ["Asha Rao", "Mei Chen", "Zoe Park"].map(idOf), add: "Work" }]);
  expect(says()).toContain("Added “Work” to 2 people. 1 person had it already.");
  expect(picked()).toEqual(["Asha Rao", "Mei Chen", "Zoe Park"]);
  expect(named(document.activeElement)).toBe("Add a tag");
  // Everyone has it now, so it is not offered again.
  await press("Add a tag");
  expect([...document.querySelectorAll(".pp-tag-form .chip")].map((c) => c.textContent)).toEqual(["choir"]);
  await press("choir");
  expect(says()).toContain("Added “choir” to 3 people");
  await key("z", { metaKey: true }, document.body);
  expect(store.people.map((c) => c.tags)).toEqual([["Work"], ["choir"], [], ["Work"], ["Work"]]);
});

it("takes a tag off from the More menu, with focus on the first of them", async () => {
  await mount(App, some());
  await click("Asha Rao"); await click("Ben Okafor", { metaKey: true });
  await press("More for the selected people");
  await press("Take off a tag…");
  expect(document.activeElement?.textContent).toContain("choir");
  await key("Escape");
  expect(document.querySelector(".mini-menu")).toBeNull();
  expect(title()).toBe("2 people selected");
  await press("More for the selected people");
  await press("Take off a tag…");
  await press(/^Work/);
  expect(says()).toContain("Took “Work” off 1 person");
  expect(store.people.map((c) => c.tags)).toEqual([[], ["choir"], [], [], []]);
});

it("copies one address each, ready to paste, and says who had none", async () => {
  await mount(App, some());
  const wrote = copied();
  await click("Asha Rao"); await click("Mei Chen", { shiftKey: true });
  await press("Copy email addresses");
  expect(wrote).toHaveBeenLastCalledWith("asha@example.com, ben@example.com, mei@example.com");
  expect(says()).toContain("Copied 3 email addresses. 1 person has no email address.");
  await press("More for the selected people");
  await press("Copy phone numbers");
  expect(wrote).toHaveBeenLastCalledWith("+91 98400 12345");
  expect(picked()).toHaveLength(4);
  await press("Stop selecting");
  await click("Farid Khan"); await click("Zoe Park", { metaKey: true });
  expect(maybe("Copy email addresses")).toBeUndefined();
});

it("saves just them as a contacts file", async () => {
  await mount(App, some());
  const made = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { expect(this.download).toBe("2 people.vcf"); });
  await click("Asha Rao"); await click("Mei Chen", { metaKey: true });
  await press("Save as a contacts file…");
  const file = made.mock.calls[0]?.[0] as Blob | undefined;
  const text = (await file?.text()) ?? "";
  expect(text.match(/BEGIN:VCARD/g)).toHaveLength(2);
  expect(text).not.toContain("Ben Okafor");
});

it("removes them in one change, moves to the next row, and brings all back with one Undo", async () => {
  await mount(App, some());
  await click("Ben Okafor"); await click("Farid Khan", { metaKey: true });
  const ids = [idOf("Ben Okafor"), idOf("Farid Khan")];
  await press("Remove");
  expect(calls("people.remove.v1")).toEqual([{ ids }]);
  expect(rows()).toEqual(["Asha Rao", "Mei Chen", "Zoe Park"]);
  expect([title(), at()]).toEqual(["Coming up", "Mei Chen"]);
  expect(says()).toContain("Removed 2 people");
  await press("Undo");
  expect(rows()).toHaveLength(5);
  expect(picked()).toEqual([]);
});

it("keeps the selection and says why when a change is refused", async () => {
  await mount(App, some());
  await click("Ben Okafor"); await click("Farid Khan", { metaKey: true });
  store.fail.set("people.remove.v1", { code: "internal", message: "Mini could not remove this, so nothing was changed. Try again." });
  await press("Remove");
  expect(says()).toContain("Mini could not remove this");
  expect(picked()).toEqual(["Ben Okafor", "Farid Khan"]);
});

it("lets go of someone who is removed in another view", async () => {
  await mount(App, some());
  await click("Ben Okafor"); await click("Farid Khan", { metaKey: true });
  store.people = store.people.filter((c) => c.name !== "Farid Khan");
  await tell("storage.changed", {}); await flush(320);
  expect([title(), spoken()]).toEqual(["1 person selected", "1 person selected"]);
  const kept = store.people;
  store.people = store.people.filter((c) => c.name !== "Ben Okafor");
  await tell("storage.changed", {}); await flush(320);
  expect(title()).toBe("Coming up");
  // Back from an Undo there, they are not selected again.
  store.people = kept;
  await tell("storage.changed", {}); await flush(320);
  expect(root.querySelectorAll("[role=checkbox]")).toHaveLength(0);
});

it("keeps what was being edited, and saving it does not undo the tag", async () => {
  await mount(App, some());
  await click("Ben Okafor");
  await press("Edit");
  await type("Name", "Ben O. Okafor");
  await click("Farid Khan", { metaKey: true });
  await press("Add a tag");
  await press("Work");
  await press("Stop selecting");
  expect(field("Name").value).toBe("Ben O. Okafor");
  await press("Save");
  expect(store.people.find((c) => c.name === "Ben O. Okafor")?.tags).toEqual(["choir", "Work"]);
});

it("is a bar under the list in a narrow pane, with everything in reach", async () => {
  await mount(App, some(), { slot: "sidebar-panel" });
  await press("More");
  await press("Select people");
  await click("Asha Rao"); await click("Ben Okafor");
  const bar = () => root.querySelector(".pp-several-bar");
  expect(root.querySelector("main")).toBeNull();
  expect(bar()?.textContent).toContain("2 people selected");
  expect([...(bar()?.querySelectorAll("button") ?? [])].map(named)).toEqual(["More for the selected people", "Stop selecting", "Add a tag", "Copy email addresses"]);
  await press("More for the selected people");
  expect([...document.querySelectorAll('.mini-menu [role="menuitem"]')].map((x) => x.textContent)).toEqual(["Save as a contacts file…", "Copy phone numbers", "Take off a tag…", "Select all 5 in the list", "Remove from People"]);
  await press("Remove from People");
  expect(rows()).toEqual(["Farid Khan", "Mei Chen", "Zoe Park"]);
  expect(bar()).toBeNull();
});

it("holds 5,000 people without drawing them all", async () => {
  await mount(App, Array.from({ length: 5000 }, (_, i) => person(`Person ${i}`)));
  await key("/", {}, document.body);
  await key("ArrowDown");
  await key("a", { metaKey: true });
  expect(title()).toBe("5000 people selected");
  expect(main()?.textContent).toContain("Person 5, and 4994 more");
  expect(rows().length).toBeLessThan(40);
  await press("Remove");
  expect(calls("people.remove.v1")[0]?.ids).toHaveLength(5000);
  expect(button("Import a contacts file")).toBeTruthy();
}, 30_000);

it("brings text sent from another app into sight, also when the Add page waits behind the selection", async () => {
  await mount(App, some());
  await press("Add someone");
  await click("Mei Chen", { metaKey: true });
  expect(title()).toBe("1 person selected");
  await tell("intent", { intent: "share.text", data: { text: "Ravi Menon, ravi@example.com" }, from: "dev.mini.browser" });
  expect(title()).toBe("Add someone");
  expect(picked()).toEqual([]);
  expect(field("Type what you know, or paste an email signature").value).toBe("Ravi Menon, ravi@example.com");
});
