// @vitest-environment happy-dom
// A contacts file: the look before anything is written, leaving some out, one Undo; saving; recent changes; and two cards for one person.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { App } from "../src/ui/App";
import { button, call, drop, flush, key, maybe, mount, person, press, reset, root, rows, says, store } from "./uiHarness";

const VCF = ["Asha Rao|asha@example.com|", "Ben Okafor|ben@example.com|", "Zoe Park|zoe@example.com|+44 20 7946 0011"].map((l) => { const [n, e, t] = l.split("|"); return `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${n}\r\nEMAIL:${e}\r\n${t ? `TEL:${t}\r\n` : ""}END:VCARD\r\n`; }).join("");
const calls = (a: string) => call.mock.calls.filter(([x]) => x === a).map(([, i]) => i as Record<string, never>);
const box = (name: string) => { const l = [...root.querySelectorAll("label")].find((x) => x.textContent?.startsWith(name))?.querySelector("input"); if (!l) throw new Error(`No box ${name}`); return l; };

beforeEach(() => { document.documentElement.setAttribute("data-motion", "reduced"); vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); });
afterEach(async () => { await reset(); document.documentElement.removeAttribute("data-motion"); vi.useRealTimers(); });

it("looks a dropped file over first, follows what is left out, writes once, and takes all of it back", async () => {
  await mount(App, [person("Zoe Park", { emails: [{ value: "zoe@example.com" }] })]);
  await drop("contacts.vcf", VCF);
  expect(says()).toContain("2 people to add. 1 you already have gets something new.");
  expect(calls("people.import.v1")).toHaveLength(0);
  expect(document.activeElement).toBe(button("Add 2 and update 1"));
  await press("New: 2 people");
  box("Ben Okafor").click(); await flush();
  expect(says()).toContain("New: 1 of 2");
  await press("Something new for 1 person");
  box("Zoe Park").click(); await flush();
  await press("Add 1 person");
  expect(calls("people.import.v1")).toHaveLength(1);
  expect(rows()).toEqual(["Asha Rao", "Zoe Park"]);
  expect(says()).toContain("Added 1 person");
  await press("Undo");
  expect(rows()).toEqual(["Zoe Park"]);
});

it("says when a file cannot be read, and offers another", async () => {
  await mount(App, []);
  await drop("contacts.vcf", "%PNG\u0000\u0001");
  expect(says()).toContain("This file could not be read");
  expect(button("Choose another file…")).toBeTruthy();
  await press("Close");
  expect(button("Import a contacts file")).toBeTruthy();
});

const pair = () => [
  person("Asha Rao", { company: "Northlight Press", emails: [{ value: "asha@example.com" }], phones: [{ value: "+91 98400 12345" }] }),
  person("A. Rao", { company: "Northlight", emails: [{ value: "Asha@example.com" }], tags: ["work"] }),
];

it("merges two cards with the values the person chose, and splits them again with Undo", async () => {
  await mount(App, pair());
  expect(says()).toContain("2 cards may be the same person");
  await press(/^Look/);
  expect(root.querySelectorAll(".pp-sheet li[data-lit]")).toHaveLength(2);
  expect(button("Kept: company Northlight Press").getAttribute("aria-pressed")).toBe("true");
  await press("Keep: company Northlight");
  expect(button("Kept: company Northlight").getAttribute("aria-pressed")).toBe("true");
  await press("Merge");
  expect(calls("people.merge.v1")[0]?.result).toMatchObject({ name: "Asha Rao", company: "Northlight", tags: ["work"] });
  expect(root.querySelector('main [role="status"]')?.textContent).toContain("Merged into one card, Asha Rao");
  await flush(1200);
  // The last pair: the one card made of the two opens.
  expect(root.querySelector("main h1")?.textContent).toBe("Asha Rao");
  expect(store.people).toHaveLength(1);
  await press("Undo");
  expect(store.people).toHaveLength(2);
});

it("stops asking about two different people, and goes on to the next pair", async () => {
  await mount(App, [...pair(), person("Farid Khan", { phones: [{ value: "+1 415 555 0100" }] }), person("Farid Khan", { company: "Khan Catering" })]);
  await press(/^Look/);
  const why = () => root.querySelector(".pp-same-why")?.textContent;
  const first = why();
  await press("Next");
  expect(why()).not.toBe(first);
  await press("Next");
  expect(why()).toBe(first);
  await press("Two different people");
  expect(calls("people.notsame.v1")).toHaveLength(1);
  expect(why()).not.toBe(first);
  await press("Two different people");
  await press("Done");
  expect(says()).not.toContain("may be the same person");
});

it("takes back that two cards are two people, also after the page was closed", async () => {
  await mount(App, pair());
  await press(/^Look/);
  await press("Two different people");
  expect(says()).toContain("Kept as two people: Asha Rao");
  await press("Done");
  expect(maybe(/^Look/)).toBeUndefined();
  await press("Undo");
  expect(calls("people.notsame.v1").at(-1)).toMatchObject({ again: true });
  expect(maybe(/^Look/)).toBeTruthy();
});

it("lists recent changes with an Undo each, and closes with Escape back to More", async () => {
  await mount(App, [person("Zoe Park"), person("Ben Okafor")]);
  await press(/^ZPZoe Park/);
  root.querySelector<HTMLElement>('main [aria-haspopup="menu"][aria-label="More"]')?.click(); await flush();
  await press("Remove from People");
  expect(rows()).toEqual(["Ben Okafor"]);
  await press("More");
  await press("Recent changes…");
  expect(says()).toContain("gone for good after 30 days");
  await press(/^Undo: Removed/);
  expect(rows()).toEqual(["Ben Okafor", "Zoe Park"]);
  await key("Escape");
  expect(maybe("Close")).toBeUndefined();
});

it("saves everyone as a file", async () => {
  await mount(App, [person("Zoe Park")]);
  const made = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
  const went = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { expect(this.download).toBe("contacts.vcf"); });
  await press("More");
  await press("Save all as a file…");
  const file = made.mock.calls[0]?.[0] as Blob | undefined;
  expect(await file?.text()).toContain("Zoe Park");
  expect(went).toHaveBeenCalledOnce();
  made.mockRestore(); went.mockRestore();
});

it("offers to try again when the recent changes cannot be read, and gives the keyboard to the list", async () => {
  await mount(App, [person("Zoe Park"), person("Ben Okafor")]);
  await press(/^ZPZoe Park/);
  root.querySelector<HTMLElement>('main [aria-haspopup="menu"][aria-label="More"]')?.click(); await flush();
  await press("Remove from People");
  store.fail.set("people.changes.v1", { message: "Mini was busy." });
  await press("More");
  await press("Recent changes…");
  expect(says()).toContain("Mini was busy.");
  store.fail.clear();
  await press("Try again");
  expect(says()).not.toContain("Mini was busy.");
  expect(maybe("Try again")).toBeUndefined();
  expect(document.activeElement).toBe(button("Undo: Removed 1"));
});
