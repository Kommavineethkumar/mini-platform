// @vitest-environment happy-dom
// "Connected" on a person's page, with People's real worker behind it: choosing someone, the word, a name without a card, Undo, a file.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { App } from "../src/ui/App";
import worker from "../src/worker";
import { contact, fakeHost } from "./fake-ctx";
import { button, call, drop, field, flush, key, maybe, mount, press, reset, root, rows, says, store, tell, type } from "./uiHarness";

const id = (n: number) => `c_${String(n).padStart(16, "0")}`;
let host: ReturnType<typeof fakeHost>;
const open = async (names: string[], who = 1) => {
  host = fakeHost(worker);
  names.forEach((name, i) => { host.store.set(`p/${id(i + 1)}`, contact(id(i + 1), name)); });
  store.worker = (action, input) => host.run(action as never, input as never);
  await mount(App, [], { left: { person: who ? id(who) : null, top: 0 } });
};
const chips = () => [...root.querySelectorAll(".pp-linked .mini-chip-t")].map((c) => c.textContent);
const more = async () => { root.querySelector<HTMLElement>('main [aria-haspopup="menu"][aria-label="More"]')?.click(); await flush(); };
const start = async () => { await more(); await press("Connect someone…"); };
const SEARCH = "Search people, or type a name";

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); });
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("shows nothing until there is someone, and connects from More with the keyboard", async () => {
  await open(["Asha Rao", "Dev Rao", "Mira Berg"]);
  expect(root.querySelector(".pp-linked")).toBeNull();
  await start();
  expect(document.activeElement).toBe(field(SEARCH));
  await type(SEARCH, "dev");
  await key("Enter", {}, field(SEARCH));
  expect(says()).toContain("What is Dev Rao to Asha Rao?");
  expect(document.activeElement).toBe(button("partner"));
  await press("partner");
  await press("Connect");
  expect(chips()).toEqual(["Dev Rao, partner"]);
  expect(says()).toContain("Connected Asha Rao and Dev Rao");
  expect(document.querySelector(".pp-linked-form")).toBeNull();
  // With someone there, the row has the way to add more, and the menu no longer does.
  await more();
  expect(maybe("Connect someone…")).toBeUndefined();
  await key("Escape");
  await press(/^DRDev Rao, partner/);
  expect(root.querySelector("main h1")?.textContent).toBe("Dev Rao");
  expect(chips()).toEqual(["Asha Rao, partner"]);
});

it("takes own words, changes them later, and lets them be left out", async () => {
  await open(["Asha Rao", "Dev Rao"]);
  await start();
  await press(/^DRDev Rao/);
  await type("Or in your own words", "friend of the family");
  expect(button("friend").getAttribute("aria-pressed")).toBe("false");
  await key("Enter", {}, field("Or in your own words"));
  expect(chips()).toEqual(["Dev Rao, friend of the family"]);
  await press("Connect someone else");
  expect(document.querySelector(".pp-linked-rows")?.textContent).toContain("Connected, friend of the family");
  await press(/^DRDev RaoConnected/);
  expect(field("Or in your own words").value).toBe("friend of the family");
  await type("Or in your own words", "");
  await press("Save");
  expect(chips()).toEqual(["Dev Rao"]);
});

it("keeps someone without a card as a name, adds them as a person, and takes that back", async () => {
  await open(["Asha Rao"]);
  await start();
  expect(says()).toContain("Type the name of someone to connect.");
  await type(SEARCH, "Mira");
  await press(/^Only the name/);
  await press("child");
  await press("Connect");
  expect(chips()).toEqual(["Mira, child"]);
  await press("Mira, child");
  await press("Add Mira as a person");
  expect(rows()).toEqual(["Asha Rao", "Mira"]);
  expect(says()).toContain("Added Mira");
  await press(/^MMira, child/);
  expect(chips()).toEqual(["Asha Rao, parent"]);
  await key("z", { ctrlKey: true }, document.body);
  expect(rows()).toEqual(["Asha Rao"]);
  await press(/^ARAsha Rao/);
  expect(chips()).toEqual(["Mira, child"]);
});

it("offers the card that has the name by now, and finds the person by a name on their page", async () => {
  await open(["Asha Rao", "Mira Berg", "Zoe Park"]);
  host.store.set(`link/${id(1)}|n_${"a".repeat(16)}`, { id: `${id(1)}|n_${"a".repeat(16)}`, of: id(1), name: "Mira Berg", word: "child", updatedAt: 1 });
  host.store.set(`link/${id(3)}|n_${"b".repeat(16)}`, { id: `${id(3)}|n_${"b".repeat(16)}`, of: id(3), name: "Tomas Lind", updatedAt: 1 });
  await tell("visibility", true);
  await press("Mira Berg, child");
  await press("Connect with the card of Mira Berg");
  await press(/^MBMira Berg, child/);
  expect(chips()).toEqual(["Asha Rao, parent"]);
  await type("Search people", "tomas");
  expect(rows()).toEqual(["Zoe Park"]);
});

it("takes one off, and Undo in Recent changes brings it back", async () => {
  await open(["Asha Rao", "Dev Rao"]);
  await start();
  await press(/^DRDev Rao/);
  await press("Connect");
  await press("Take off Dev Rao");
  expect(root.querySelector(".pp-linked")).toBeNull();
  root.querySelector<HTMLElement>('aside [aria-label="More"]')?.click(); await flush();
  await press("Recent changes…");
  await press("Undo: Asha Rao and Dev Rao are no longer connected");
  expect(chips()).toEqual(["Dev Rao"]);
});

it("says why when it cannot be kept, with what was chosen still there", async () => {
  await open(["Asha Rao", "Dev Rao"]);
  await start();
  await press(/^DRDev Rao/);
  await press("friend");
  host.store.delete(`p/${id(2)}`);
  await press("Connect");
  expect(document.querySelector(".pp-linked-form")?.textContent).toContain("not in People any more");
  expect(button("friend").getAttribute("aria-pressed")).toBe("true");
});

it("says “you” on the person's own page", async () => {
  await open(["Asha Rao", "Dev Rao"], 2);
  host.store.set("me", { id: id(2) });
  await host.run("people.connect.v1", { of: id(1), to: id(2), word: "manager" });
  await tell("visibility", true);
  expect(chips()).toEqual(["Asha Rao, reports to you"]);
});

it("says in the look of a file that connections come, in one line, and exports them but not from a code", async () => {
  await open(["Zoe Park"], 0);
  await drop("c.vcf", "BEGIN:VCARD\r\nFN:Asha Rao\r\nX-SPOUSE:Dev Rao\r\nEND:VCARD\r\nBEGIN:VCARD\r\nFN:Dev Rao\r\nEND:VCARD\r\nBEGIN:VCARD\r\nFN:Zoe Park\r\nX-CHILD:Mira\r\nEND:VCARD\r\n");
  expect(says()).toContain("2 people come with who they are connected to, such as a partner or a child.");
  await press("Something new for 1 person");
  expect(says()).toContain("a connection");
  await press("Add 2 and update 1");
  await press(/^ARAsha Rao/);
  expect(chips()).toEqual(["Dev Rao, partner"]);
  const made = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
  const went = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const last = async () => await (made.mock.calls.at(-1)?.[0] as Blob | undefined)?.text();
  await more(); await press("Save as a file…");
  expect(await last()).toContain("X-ABRELATEDNAMES:Dev Rao");
  await more(); await press("Show as a QR code…");
  await press("Save as a file");
  expect(await last()).toContain("Asha Rao");
  expect(await last()).not.toContain("Dev Rao");
  made.mockRestore(); went.mockRestore();
});

it("shows the people without waiting for the connections, and nothing about them when they cannot be read", async () => {
  await open(["Asha Rao"]);
  await reset();
  const h = host;
  store.worker = (action, input) => action === "people.links.v1" ? Promise.reject(new Error("no")) : h.run(action as never, input as never);
  await mount(App, [], { left: { person: id(1), top: 0 } });
  expect(rows()).toEqual(["Asha Rao"]);
  await more();
  expect(maybe("Connect someone…")).toBeUndefined();
  expect(call).toHaveBeenCalledWith("people.links.v1", expect.anything());
});

it("says who the search found, before Enter takes the first of them", async () => {
  await open(["Asha Rao", "Dev Rao", "Mira Berg"]);
  await start();
  const said = document.querySelector('.pp-linked-form [role="status"]');
  expect(said?.textContent).toBe("");
  await type(SEARCH, "dev");
  expect(said?.textContent).toBe("1 person here. Enter chooses Dev Rao.");
  await type(SEARCH, "nobody");
  expect(said?.textContent).toBe("No one of that name here. You can connect only the name.");
});
