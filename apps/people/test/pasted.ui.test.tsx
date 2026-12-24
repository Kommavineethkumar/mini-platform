// @vitest-environment happy-dom
// A list in the Add box, or sent from another app: the offer, the look before anything is kept, leaving some out, and the way back.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { LIST_TEXT } from "../src/core/list";
import { App } from "../src/ui/App";
import { button, call, field, flush, key, maybe, mount, person, press, reset, root, rows, says, store, tell, type } from "./uiHarness";

const BOX = "Type what you know, or paste an email signature";
const LIST = "Asha Rao, asha@example.com\nTomas Lind, tomas@example.com, Editor\nBen Okafor, ben@example.com";
const title = () => root.querySelector("main h1")?.textContent;
const imports = () => call.mock.calls.filter(([a]) => a === "people.import.v1").map(([, i]) => i as { fileName: string; add: { name: string }[]; fill: { name: string }[] });
const box = (name: string) => { const l = [...root.querySelectorAll("label")].find((x) => x.textContent?.startsWith(name))?.querySelector("input"); if (!l) throw new Error(`No box ${name}`); return l; };
const paste = async (text: string) => { await type(BOX, text); await flush(500); };
const send = (text: string) => tell("intent", { intent: "share.text", data: { text }, from: "dev.mini.browser" });

beforeEach(() => { document.documentElement.setAttribute("data-motion", "reduced"); vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); });
afterEach(async () => { await reset(); document.documentElement.removeAttribute("data-motion"); vi.useRealTimers(); });

it("offers to look at all of them, follows what is left out, writes once, and takes all of it back", async () => {
  await mount(App, [person("Zoe Park"), person("Ben Okafor", { phones: [{ value: "+44 20 7946 0011" }] })]);
  await press("Add someone");
  await paste(LIST);
  expect(says()).toContain("This looks like 3 people.");
  expect(says()).not.toContain("is here already");
  await press("Look at all 3");
  expect(title()).toBe("Add 3 people");
  expect(says()).toContain("2 people to add. 1 you already have gets something new.");
  expect(says()).toContain("Editor, tomas@example.com");
  expect(imports()).toEqual([]);
  expect(document.activeElement).toBe(button("Add 2 and update 1"));
  box("Tomas Lind").click(); await flush();
  await press("Add 1 and update 1");
  expect(imports()).toMatchObject([{ fileName: "a pasted list", add: [{ name: "Asha Rao" }], fill: [{ name: "Ben Okafor" }] }]);
  expect(rows()).toEqual(["Asha Rao", "Ben Okafor", "Zoe Park"]);
  expect(maybe("Go on adding")).toBeUndefined();
  await press("Undo");
  expect(rows()).toEqual(["Ben Okafor", "Zoe Park"]);
  await press("Add someone");
  expect(field(BOX).value).toBe("");
});

it("is only an offer: one card can still be made of the text, and closing the look goes back to it", async () => {
  await mount(App, [person("Zoe Park")]);
  await press("Add someone");
  await paste(LIST);
  await press("Look at all 3");
  await press("Cancel");
  expect([title(), field(BOX).value]).toEqual(["Add someone", LIST]);
  expect(document.activeElement).toBe(field(BOX));
  await flush(500);
  await press("Look at all 3");
  await key("Escape");
  expect(title()).toBe("Add someone");
  await press("Save");
  expect(rows()).toEqual(["Asha Rao", "Zoe Park"]);
  expect(imports()).toEqual([]);
});

it("says nothing for one person, in a form, or once the list is gone from the box", async () => {
  await mount(App, []);
  await press("Add someone");
  await paste("Asha Rao\nEditor\nasha@example.com\nasha@home.example\n+91 98765 55501");
  expect(says()).not.toContain("This looks like");
  await paste(LIST);
  expect(says()).toContain("This looks like 3 people.");
  await press("Fill in a form instead");
  expect(says()).not.toContain("This looks like");
  await press("Type a line instead");
  await paste("");
  expect(says()).not.toContain("This looks like");
});

it("says when all of them are here already, and is done with the text then", async () => {
  await mount(App, [person("Asha Rao", { emails: [{ value: "asha@example.com" }] }), person("Tomas Lind", { emails: [{ value: "tomas@example.com" }] })]);
  await press("Add someone");
  await paste("Asha Rao <asha@example.com>, Tomas Lind <tomas@example.com>");
  await press("Look at both");
  expect(says()).toContain("All 2 people in this list are here already. There is nothing to add.");
  await press("Done");
  expect(maybe("Go on adding")).toBeUndefined();
  expect(button("Add someone")).toBeTruthy();
});

it("tells which lines are left out", async () => {
  await mount(App, []);
  await press("Add someone");
  await paste(`Choir committee:\n${LIST}`);
  await press("Look at all 3");
  expect(says()).toContain("1 line names no one and is left out: “Choir committee:”.");
});

it("offers the same for text from another app, and leaves someone half added alone", async () => {
  await mount(App, [person("Zoe Park")]);
  await send(LIST);
  await flush(200);
  await press("Look at all 3");
  await press("Cancel");
  await type(BOX, "Nadia Haddad");
  await send(LIST);
  await flush(200);
  expect(says()).toContain("You have not finished this person, and new text was sent here.");
  await press("Look at all 3");
  await press("Cancel");
  expect(says()).toContain("new text was sent here.");
  await flush(200);
  await press("Look at all 3");
  await press("Add 3 people");
  expect(rows()).toEqual(["Asha Rao", "Ben Okafor", "Tomas Lind", "Zoe Park"]);
  await press("Go on adding");
  expect(field(BOX).value).toBe("Nadia Haddad");
  expect(says()).not.toContain("new text was sent here.");
});

it("takes a longer list than one person's text, and says what the limits are", async () => {
  await mount(App, []);
  await press("Add someone");
  expect(field(BOX).maxLength).toBe(LIST_TEXT);
  const some = Array.from({ length: 700 }, (_, i) => `a${i}@example.com`).join(", ");
  await paste(some);
  expect(says()).toContain("This looks like 700 people.");
  expect(says()).toContain("This is too long for one person. Only the first 10,000 characters go on the card.");
  await press("Look at all 700");
  // Rows are drawn as they come in sight, not all at once.
  expect(root.querySelectorAll(".pp-import-rows li").length).toBeLessThan(400);
  await press("Cancel");
  await act(async () => {});
  await paste("word ".repeat(LIST_TEXT / 5));
  expect(says()).toContain("This box takes up to 200,000 characters, so the end may be missing. Save a longer list as a CSV file and import that.");
  expect(store.people).toEqual([]);
});
