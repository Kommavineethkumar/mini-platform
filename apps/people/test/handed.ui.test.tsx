// @vitest-environment happy-dom
// "Add to People" from another app: the Add box or the import opens filled in, nothing is kept before a press, and what the
// person was in the middle of stays.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { App } from "../src/ui/App";
import { button, call, field, flush, maybe, mount, person, press, reset, root, rows, says, store, tell, type } from "./uiHarness";

const BOX = "Type what you know, or paste an email signature";
const CARDS = (...names: string[]) => btoa(names.map((n) => `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${n}\r\nEND:VCARD\r\n`).join(""));
const send = (text: unknown, more: object = {}) => tell("intent", { intent: "share.text", data: { text, ...more }, from: "dev.mini.browser" });
const sendFile = (data: object) => tell("intent", { intent: "share.file", data, from: "dev.mini.files" });
const title = () => root.querySelector("main h1")?.textContent;
const writes = () => call.mock.calls.filter(([a]) => /save|import|merge|remove/.test(a));
const box = () => field(BOX).value;

beforeEach(() => { document.documentElement.setAttribute("data-motion", "reduced"); vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); });
afterEach(async () => { await reset(); document.documentElement.removeAttribute("data-motion"); vi.useRealTimers(); });

it("opens the Add box with the text read into its pieces, and keeps nothing until Save", async () => {
  await mount(App, [person("Zoe Park")]);
  await send("Asha Rao\r\nEditor, Northlight Press\r\nasha@example.com");
  expect(title()).toBe("Add someone");
  expect(box()).toBe("Asha Rao\nEditor, Northlight Press\nasha@example.com");
  expect(document.activeElement).toBe(field(BOX));
  expect([...root.querySelectorAll(".pp-typed-under mark")].map((m) => m.getAttribute("data-kind"))).toEqual(["name", "role", "company", "email"]);
  expect(writes()).toHaveLength(0);
  await press("Save");
  expect(rows()).toEqual(["Asha Rao", "Zoe Park"]);
  await press("Undo");
  expect(rows()).toEqual(["Zoe Park"]);
});

it("takes what it was opened with once the contacts are read, ahead of who was open last", async () => {
  const zoe = person("Zoe Park");
  await mount(App, [zoe], { left: { person: zoe.id, top: 0 }, params: { intent: "share.text", data: { text: "Asha Rao" }, from: "dev.mini.browser" } });
  expect(title()).toBe("Add someone");
  expect(box()).toBe("Asha Rao");
});

it("says who is here already, and adds only what is new to them, with an Undo", async () => {
  await mount(App, [person("Asha Rao", { emails: [{ value: "asha@example.com" }], company: "Northlight Press" })]);
  await send("A. Rao, asha@example.com, +91 98400 12345");
  await flush(200);
  expect(says()).toContain("Asha Rao is here already. This has something new.");
  expect(writes()).toHaveLength(0);
  await press("Add to their card");
  expect(store.people).toHaveLength(1);
  expect(store.people[0]).toMatchObject({ name: "Asha Rao", company: "Northlight Press", phones: [{ value: "+91 98400 12345" }] });
  await press("Undo");
  expect(store.people[0]?.phones).toEqual([]);
});

it("opens the one who is here when the text has nothing new", async () => {
  await mount(App, [person("Asha Rao", { emails: [{ value: "asha@example.com" }] })]);
  await send("asha@example.com");
  await flush(200);
  expect(maybe("Add to their card")).toBeUndefined();
  await press("Open");
  expect(title()).toBe("Asha Rao");
});

it("asks before it touches what was typed: added below, or left out", async () => {
  await mount(App, [person("Zoe Park")]);
  await press("Add someone");
  await type(BOX, "Nadia Haddad");
  await press(/^ZPZoe Park/);
  await send("nadia@example.com");
  expect(title()).toBe("Add someone");
  expect(box()).toBe("Nadia Haddad");
  expect(says()).toContain("You have not finished this person, and new text was sent here.");
  await press("Add it to this person");
  expect(box()).toBe("Nadia Haddad\nnadia@example.com");
  expect(maybe("Leave it out")).toBeUndefined();
  await send("Something else");
  await press("Leave it out");
  expect(box()).toBe("Nadia Haddad\nnadia@example.com");
  expect(says()).not.toContain("new text was sent");
});

it("starts over only when told to, and that can be taken back", async () => {
  await mount(App, []);
  await press("Add someone");
  await type(BOX, "Nadia Haddad");
  await send("Ben Okafor, ben@example.com");
  await press("Start over with it");
  expect(box()).toBe("Ben Okafor, ben@example.com");
  await press("Undo");
  expect(box()).toBe("Nadia Haddad");
});

it("keeps a form that is being filled in", async () => {
  await mount(App, []);
  await press("Add someone");
  await press("Fill in a form instead");
  await type("Name", "Nadia Haddad");
  await send("Ben Okafor");
  expect(field("Name").value).toBe("Nadia Haddad");
  expect(maybe("Add it to this person")).toBeUndefined();
  await press("Leave it out");
  expect(field("Name").value).toBe("Nadia Haddad");
});

it("keeps two that arrive together, one after the other", async () => {
  await mount(App, [person("Zoe Park")]);
  await Promise.all([send("Asha Rao"), send("Ben Okafor"), send("Ben Okafor")]);
  await flush();
  expect(box()).toBe("Asha Rao");
  expect(says()).toContain("Ben Okafor");
  expect(says()).not.toContain("more after it");
  await press("Save");
  await flush();
  expect(title()).toBe("Add someone");
  expect(box()).toBe("Ben Okafor");
  expect(document.activeElement).toBe(field(BOX));
  await press("Save");
  expect(rows()).toEqual(["Asha Rao", "Ben Okafor", "Zoe Park"]);
});

it("does not bring the person back to a question they walked away from, until more is sent", async () => {
  await mount(App, [person("Zoe Park")]);
  await press("Add someone");
  await type(BOX, "Nadia Haddad");
  await send("Ben Okafor");
  await press(/^ZPZoe Park/);
  expect(title()).toBe("Zoe Park");
  await send("Ben Okafor");
  expect(title()).toBe("Add someone");
  expect(box()).toBe("Nadia Haddad");
});

it("says plainly what is wrong with empty or endless text, and leaves the page as it was", async () => {
  const zoe = person("Zoe Park");
  await mount(App, [zoe], { left: { person: zoe.id, top: 0 } });
  await send("   ");
  expect(says()).toContain("The text sent to People was empty");
  await send("x".repeat(100_000));
  expect(says()).toContain("too long to be about one person");
  expect(title()).toBe("Zoe Park");
  expect(writes()).toHaveLength(0);
});

it("shows text with no one in it, and does not save it", async () => {
  await mount(App, []);
  await send("the meeting moved to the small room because of the noise");
  expect(says()).toContain("No name yet");
  await press("Save");
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("Add a name first");
  expect(writes()).toHaveLength(0);
});

it("looks a sent contacts file over first, and writes on the press", async () => {
  await mount(App, [person("Zoe Park")]);
  await sendFile({ name: "friends.vcf", mime: "text/vcard", base64: CARDS("Asha Rao", "Ben Okafor") });
  expect(title()).toBe("Import contacts");
  expect(says()).toContain("friends.vcf");
  expect(writes()).toHaveLength(0);
  await press("Add 2 people");
  expect(rows()).toEqual(["Asha Rao", "Ben Okafor", "Zoe Park"]);
});

it("refuses another kind of file, and keeps what was typed", async () => {
  await mount(App, [person("Zoe Park")]);
  await press("Add someone");
  await type(BOX, "Nadia Haddad");
  await sendFile({ name: "photo.png", mime: "image/png", base64: "QQ==" });
  expect(says()).toContain("This is not a contacts file");
  expect(button("Choose another file…")).toBeTruthy();
  await press("Go on adding");
  expect(box()).toBe("Nadia Haddad");
});

it("lets an import be finished before the next thing opens", async () => {
  await mount(App, [person("Zoe Park")]);
  await sendFile({ name: "a.vcf", mime: "text/vcard", base64: CARDS("Asha Rao") });
  await sendFile({ name: "b.vcf", mime: "text/vcard", base64: CARDS("Ben Okafor") });
  await send("Farid Khan");
  expect(says()).toContain("a.vcf");
  await press("Add 1 person"); await flush();
  expect(says()).toContain("b.vcf");
  await press("Cancel"); await flush();
  expect(box()).toBe("Farid Khan");
  expect(rows()).toEqual(["Asha Rao", "Zoe Park"]);
});
