// @vitest-environment happy-dom
// A photo while someone is being added, with People's real worker behind the screen: pressed, pasted or dropped, and kept with the card.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import type { Contact } from "../src/types";
import { App } from "../src/ui/App";
import worker from "../src/worker";
import { contact, fakeHost } from "./fake-ctx";
import { fakeDraw, undraw } from "./fakeDraw";
import { jpeg, photo, png, svg } from "./pictures";
import { button, call, field, flush, maybe, mount, press, reset, root, rows, says, store, tell, type } from "./uiHarness";

const BOX = "Type what you know, or paste an email signature", ADD = /^Add a photo/;
const ID = `c_${"1".padStart(16, "0")}`;
let host: ReturnType<typeof fakeHost>;
const open = async (...people: Contact[]) => {
  host = fakeHost(worker);
  for (const c of people) host.store.set(`p/${c.id}`, c);
  store.worker = (action, input) => host.run(action as never, input as never);
  await mount(App, []);
  // With nobody here the box is the first page.
  if (people.length) await press("Add someone");
};
const file = (b: Uint8Array<ArrayBuffer>, name = "a.jpg", kind = "image/jpeg") => new File([b], name, { type: kind });
const paste = async (files: File[], on: Element, text = "") => {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { files, getData: () => text } });
  await act(async () => { on.dispatchEvent(e); });
  await flush(20);
  return e.defaultPrevented;
};
const drag = async (kind: string, files: File[], types: string[]) => {
  const e = new Event(kind, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "dataTransfer", { value: { types: ["Files"], files, items: types.map((t) => ({ kind: "file", type: t })) } });
  await act(async () => { root.querySelector(".pp")?.dispatchEvent(e); });
  await flush(20);
};
const choose = async (f: File) => {
  const input = root.querySelector<HTMLInputElement>('main input[type="file"]');
  Object.defineProperty(input, "files", { value: [f], configurable: true });
  await act(async () => { input?.dispatchEvent(new Event("change", { bubbles: true })); });
  await flush(20);
};
const face = () => root.querySelector("main .pp-photo img")?.getAttribute("src");
const cards = () => [...host.store].filter(([k]) => k.startsWith("p/")).map(([, v]) => v as Contact);
const saves = () => call.mock.calls.filter(([a]) => /save|photo\.set|keep/.test(a)).map(([a]) => a);

beforeEach(() => { fakeDraw(); document.documentElement.setAttribute("data-motion", "reduced"); vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); });
afterEach(async () => { await reset(); undraw(); document.documentElement.removeAttribute("data-motion"); vi.useRealTimers(); });

it("takes one pasted into the box, and keeps it with the card as one change with one Undo", async () => {
  await open();
  expect(says()).toContain("Press the circle to add a photo.");
  await type(BOX, "Asha Rao, asha@example.com");
  expect(await paste([file(jpeg(600, 400))], field(BOX))).toBe(true);
  expect(face()).toMatch(/^data:image\/webp/);
  expect(host.store.size).toBe(0);
  await press("Save");
  expect(saves()).toEqual(["people.save.v1"]);
  expect(host.store.get(`photo/${cards()[0]?.photo}`)).toBe(root.querySelector(".pp-row img")?.getAttribute("src"));
  expect(call.mock.calls.some(([a]) => a === "people.photos.v1")).toBe(false);
  await press("Undo");
  expect(host.store.size).toBe(0);
  expect(face()).toBeUndefined();
});

it("leaves a paste that has words to the box, and one in the search box alone", async () => {
  await open(contact(ID, "Zoe Park"));
  expect(await paste([file(png(300), "cells.png", "image/png")], field(BOX), "Asha Rao\tasha@example.com")).toBe(false);
  expect(await paste([file(png(300), "a.png", "image/png")], field("Search people"))).toBe(false);
  expect(face()).toBeUndefined();
});

it("takes one from the round preview or dropped on People, changes it, and takes it off", async () => {
  await open();
  const pressed = vi.fn();
  root.querySelector('main input[type="file"]')?.addEventListener("click", pressed);
  await press("Add a photo");
  expect(pressed).toHaveBeenCalledOnce();
  await choose(file(jpeg(300)));
  const first = face();
  expect(first).toBeTruthy();
  await drag("dragenter", [], ["image/png"]);
  expect([root.querySelector(".pp-drop"), root.querySelector(".pp-photo")?.hasAttribute("data-over")]).toEqual([null, true]);
  await drag("drop", [file(png(90), "b.png", "image/png")], ["image/png"]);
  expect(face()).not.toBe(first);
  await press("Photo");
  await press("Remove photo");
  expect([face(), !!maybe(ADD)]).toEqual([undefined, true]);
  await drag("drop", [file(png(9)), file(png(9))], []);
  expect(says()).toContain("Choose one picture for one person.");
  await choose(file(svg(), "a.png", "image/png"));
  expect(says()).toContain("That is not a picture People can keep.");
  expect(face()).toBeUndefined();
});

it("stays through the form, someone else's page and the box, and focus goes to the name", async () => {
  await open(contact(ID, "Zoe Park"));
  await type(BOX, "Asha Rao");
  await paste([file(jpeg(300))], field(BOX));
  await press("Fill in a form instead");
  expect(document.activeElement).toBe(field("Name"));
  expect(face()).toBeTruthy();
  await press(/^ZPZoe Park/);
  await press("Go on adding");
  expect(face()).toBeTruthy();
  await press("Save");
  expect(cards().find((c) => c.name === "Asha Rao")?.photo).toBeTruthy();
  expect(rows()).toEqual(["Asha Rao", "Zoe Park"]);
});

it("goes to someone who is here already when they have none, and never in place of theirs", async () => {
  await open(contact(ID, "Asha Rao", { emails: [{ value: "asha@example.com" }] }));
  await type(BOX, "Asha Rao, asha@example.com");
  await flush(200);
  expect(maybe("Add to their card")).toBeUndefined();
  await paste([file(jpeg(300))], field(BOX));
  await flush(200);
  await press("Add to their card");
  const id = cards()[0]?.photo;
  expect([cards().length, !!id]).toEqual([1, true]);
  await press("Add someone");
  await type(BOX, "Asha Rao, asha@example.com, +91 98765 55501");
  await paste([file(png(80), "b.png", "image/png")], field(BOX));
  await flush(200);
  await press("Add to their card");
  expect(cards()[0]).toMatchObject({ photo: id, phones: [{ value: "+91 98765 55501" }] });
  expect(says()).toContain("They have a photo already, and it stays.");
});

it("does not go from one person to the next, and counts as something half done", async () => {
  await open(contact(ID, "Zoe Park", { photo: "f_00000000000000001" }));
  host.store.set("photo/f_00000000000000001", photo(1));
  await paste([file(jpeg(300))], field(BOX));
  await tell("intent", { intent: "share.text", data: { text: "Ben Okafor" }, from: "dev.mini.browser" });
  expect(says()).toContain("You have not finished this person");
  await press("Start over with it");
  expect([field(BOX).value, face()]).toEqual(["Ben Okafor", undefined]);
  await press("Undo");
  expect(face()).toBeTruthy();
  expect(button("Save").disabled).toBe(true);
});
