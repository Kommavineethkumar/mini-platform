// @vitest-environment happy-dom
// People beside the real Keep in touch: a person's page, adding them there, noting a talk, and bringing everyone in.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import manifest from "../manifest.json";
import { forget } from "../src/ask";
import type { Contact } from "../src/types";
import { App } from "../src/ui/App";
import { keepInTouch } from "./keepInTouchHost";
import { button, call, flush, maybe, mount, named, openView, person, press, reset, root, rows, says, store, tell } from "./uiHarness";

let kit: ReturnType<typeof keepInTouch>;
const asha = (more: Partial<Contact> = {}) => person("Asha Rao", {
  phones: [{ value: "+91 98400 12345" }], emails: [{ value: "asha@example.com" }], addresses: [{ value: "12 Lake Road" }], about: "Owes me a call", tags: ["choir"], birthday: { month: 3, day: 14, year: 1986 }, ...more,
});
const open = async (a = asha(), o: Parameters<typeof mount>[2] = {}) => { await mount(App, [a, person("Zoe Park")], { left: { person: a.id, top: 0 }, ...o }); await flush(); return a; };
const section = () => root.querySelector('[data-app="keepintouch"]');
const line = () => section()?.querySelector("p")?.textContent;
const ADD = "Add them", BRING = "Bring in from Keep in touch…";
const changes = () => ["person.add", "talked"].flatMap((a) => kit.asked(a));

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); kit = keepInTouch(); store.other = kit.run; });
afterEach(async () => { await reset(); forget(["keepintouch.people.search.v1"]); vi.useRealTimers(); });

it("is not here at all while Keep in touch is not, and nothing speaks of it", async () => {
  store.other = null;
  await open();
  expect(section()).toBeNull();
  await press("More");
  expect(maybe(BRING)).toBeUndefined();
  expect(says()).not.toContain("Keep in touch");
});

it("says when they last talked and how often, notes a talk on a press, and opens them there", async () => {
  const { person: there } = await kit.add("asha rao", { every: "month", lastTalked: "2026-12-05" });
  const a = await open();
  expect(line()).toBe("Last talked 5 December. Say hello every month.");
  // Opening the page only looks: a search by name, and one for whether anyone is there.
  expect(kit.asked("people.search")).toEqual(expect.arrayContaining([{ query: "Asha Rao", limit: 200 }, { limit: 1 }]));
  expect([kit.asked("person.get"), kit.asked("talked")]).toEqual([[], []]);
  await press("We talked today");
  expect(kit.asked("talked")).toEqual([{ id: there.id }]);
  expect(line()).toBe("You talked today. Say hello every month.");
  expect(maybe("We talked today")).toBeUndefined();
  expect(named(document.activeElement)).toBe("Open");
  expect(says()).toContain("You talked to Asha Rao today");
  expect(says()).toContain("Noted in Keep in touch.");
  await act(async () => { section()?.querySelector<HTMLElement>("button")?.click(); });
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.keepintouch", view: "main", params: { person: there.id } });
  // Nothing of it is written on the card.
  expect(store.people[0]).toEqual(a);
  expect(call.mock.calls.filter(([x]) => String(x).startsWith("people.save"))).toEqual([]);
});

it("does not say whose talks they are when two people here have that name, until a birthday tells", async () => {
  await kit.add("Asha Rao", { lastTalked: "2026-12-05" });
  const a = asha();
  await mount(App, [a, person("Asha Rao", { company: "Kite" })], { left: { person: a.id, top: 0 } }); await flush();
  expect(line()).toBe("You know more than one Asha Rao, and it is not clear which one is there. A birthday on both cards tells them apart.");
  expect(maybe("We talked today")).toBeUndefined();
});

it("takes the talk back with Undo, there and on the page, and says why when it cannot", async () => {
  await kit.add("Asha Rao", { lastTalked: "2026-12-05" });
  await open();
  await press("We talked today");
  await press("Undo");
  expect(line()).toBe("Last talked 5 December.");
  expect((await kit.everyone())[0]?.talkedToday).toBe(false);
  expect(says()).toContain("Taken back. The talk with Asha Rao is no longer noted");
  expect(maybe("Undo")).toBeUndefined();
  expect(button("We talked today")).toBeTruthy();
  await press("We talked today");
  kit.failing.set("keepintouch.undo.v1", { code: "conflict", message: "This was changed again since." });
  await press("Undo");
  expect(says()).toContain("This was changed again since.");
  expect(line()).toBe("You talked today.");
});

it("runs nothing else that an answer names as a way back, and has no Undo then", async () => {
  await kit.add("Asha Rao");
  await kit.add("Zoe Park");
  const [asha, zoe] = await kit.everyone();
  const run = kit.run, used: string[] = [];
  const odd: unknown[] = [
    { action: "keepintouch.person.delete.v1", input: { ids: [asha?.id] }, title: "Remove" }, { action: "keepintouch.undo.v1", input: { id: zoe?.id, change: "x" } }, { action: "keepintouch.undo.v1", input: { id: asha?.id } },
    { action: "keepintouch.undo.v1" }, { action: ["keepintouch.undo.v1"], input: { id: asha?.id, change: "x" } }, "keepintouch.undo.v1", null,
  ];
  for (const undo of odd) {
    store.other = async (action, input) => { used.push(action); return action === "keepintouch.talked.v1" ? { person: { ...asha, talkedToday: true }, date: "2026-12-24", already: false, undo } : run(action, input); };
    forget(["keepintouch.people.search.v1"]);
    await open();
    await press("We talked today");
    expect(maybe("Undo")).toBeUndefined();
    expect(says()).toContain("To take it back, open it there.");
    const other = store.other;
    await reset();
    store.other = other;
  }
  expect(used.filter((a) => /undo|delete/.test(a))).toEqual([]);
});

it("offers no Undo for adding someone, whose way back could delete anyone there", async () => {
  await open();
  await press(ADD);
  expect(says()).toContain("To take it back, delete them there.");
  expect(maybe("Undo")).toBeUndefined();
});

it("adds someone there on a press, with no more than their name and their days", async () => {
  await open(asha({ dates: [{ label: "Wedding day", month: 6, day: 2, year: 2014 }] }));
  expect(line()).toBe("Their name, birthday and other dates go to Keep in touch, which the Agent can read.");
  expect(changes()).toEqual([]);
  await press(ADD);
  expect(changes()).toEqual([{ name: "Asha Rao", birthday: "1986-03-14", dates: [{ title: "Wedding day", date: "2014-06-02" }] }]);
  const [there] = await kit.everyone();
  expect(await kit.whole(there?.id ?? "")).toMatchObject({ name: "Asha Rao", birthday: "1986-03-14", has: [], notes: [], dates: [{ title: "Wedding day", date: "2014-06-02", yearly: true }] });
  expect(line()).toBe("No talk noted yet.");
  expect(says()).toContain("Asha Rao is in Keep in touch");
});

it("does not guess between two of one name, and says when one has another birthday", async () => {
  await kit.add("Asha Rao");
  await kit.add("Asha Rao", { sameName: true, birthday: "1990-06-01" });
  await open();
  expect(line()).toBe("Several people there have this name, so it is not clear who is meant.");
  expect([maybe(ADD), maybe("We talked today")]).toEqual([undefined, undefined]);
  await reset(); forget(["keepintouch.people.search.v1"]);
  kit = keepInTouch(); store.other = kit.run;
  await kit.add("Asha Rao", { birthday: "1990-06-01" });
  await open();
  expect(line()).toBe("Asha Rao is there with another birthday, so it may be someone else.");
  expect(maybe(ADD)).toBeUndefined();
});

it("never says that they are missing when the search fails or is refused, and tries again on a press", async () => {
  await kit.add("Asha Rao");
  kit.failing.set("keepintouch.people.search.v1", { code: "worker_error", message: "Busy" });
  await open();
  expect(line()).toBe("Keep in touch could not be read. Try again");
  expect(maybe(ADD)).toBeUndefined();
  kit.failing.set("keepintouch.people.search.v1", { code: "denied_by_rule", message: "No" });
  await press("Try again");
  expect(line()).toBe("People is not allowed to read Keep in touch. Try again");
  kit.failing.clear();
  await press("Try again");
  expect(line()).toBe("No talk noted yet.");
});

it("says why adding did not work, and looks again", async () => {
  await open();
  await kit.add("Asha Rao", { birthday: "1986-03-14" });
  await press(ADD);
  expect(says()).toContain("Asha Rao is here already.");
  expect(line()).toBe("No talk noted yet.");
});

it("is not on the person's own card, nor for a card that only has an email", async () => {
  const a = asha();
  store.me = { id: a.id };
  await open(a);
  expect(section()).toBeNull();
  await reset(); store.other = kit.run;
  await open(person("asha@example.com", { emails: [{ value: "asha@example.com" }] }));
  expect(section()).toBeNull();
  expect(kit.asked("people.search")).not.toContainEqual(expect.objectContaining({ query: expect.anything() }));
});

it("brings everyone in through the look of an import: matched, nothing written before the press, one Undo", async () => {
  await kit.add("Asha Rao", { phone: "+91 98400 12345", email: "asha@home.example", circles: ["Friends"], note: "Likes tea", how: "from the choir" });
  await kit.add("Tomas Lind", { birthday: "05-04", address: "4 Quay Street" });
  await open();
  expect(kit.asked("person.get")).toEqual([]);
  await press("More");
  await press(BRING);
  expect(kit.asked("person.get")).toHaveLength(2);
  expect(root.querySelector("main h1")?.textContent).toBe("Bring in from Keep in touch");
  expect(says()).toContain("1 person to add. 1 you already have gets something new.");
  expect(says()).toContain("Notes, gift ideas, talks and how you know them stay in Keep in touch.");
  expect(says()).not.toContain("Reading Keep in touch…");
  expect(store.people).toHaveLength(2);
  await press("Add 1 and update 1");
  expect(rows()).toEqual(["Asha Rao", "Tomas Lind", "Zoe Park"]);
  expect(store.people[0]).toMatchObject({ emails: [{ value: "asha@example.com" }, { value: "asha@home.example" }], tags: ["choir", "Friends"], about: "Owes me a call" });
  expect(JSON.stringify(store.people)).not.toMatch(/Likes tea|from the choir/);
  await press("Undo");
  expect(rows()).toEqual(["Asha Rao", "Zoe Park"]);
  expect(changes()).toHaveLength(2);
});

it("says how the rest can come when there are more than one search gives", async () => {
  store.other = async (action, input) => action === "keepintouch.people.search.v1"
    ? { people: Array.from({ length: Math.min(340, (input as { limit: number }).limit) }, (_, i) => ({ id: `p${i}`, name: `Person ${i} Lind`, talkedToday: false })), total: 340 }
    : { person: { id: (input as { id: string }).id, name: `Person ${(input as { id: string }).id.slice(1)} Lind` } };
  await open();
  await press("More");
  await press(BRING);
  await flush();
  expect(button("Add 200 people")).toBeTruthy();
  expect(says()).toContain("These are the first 200 of 340 people there. For the rest, choose “Export as contacts” under More in Keep in touch, then import that file here.");
});

it("brings nothing in when someone cannot be read, passes over someone deleted meanwhile, and is offered to an empty People", async () => {
  const { person: gone } = await kit.add("Asha Rao");
  await kit.add("Tomas Lind");
  await mount(App, []); await flush();
  kit.failing.set("keepintouch.person.get.v1", { code: "worker_error", message: "Busy" });
  await press("Bring in from Keep in touch");
  expect(says()).toContain("Keep in touch could not be read, so nothing was brought in.");
  kit.failing.clear();
  store.other = (action, input) => (input as { id?: string }).id === gone.id ? Promise.reject(Object.assign(new Error("That person is not here."), { code: "not_found" })) : kit.run(action, input);
  await press("Bring in from Keep in touch");
  expect(button("Add 1 person")).toBeTruthy();
});

it("goes with the workspace: what another one holds is asked for anew", async () => {
  await kit.add("Asha Rao");
  await open();
  expect(line()).toBe("No talk noted yet.");
  store.other = null; forget(["keepintouch.people.search.v1"]);
  await tell("context", {});
  expect(section()).toBeNull();
});

it("uses only the actions of Keep in touch that the manifest names", async () => {
  await kit.add("Zoe Park");
  const used = new Set<string>(), run = kit.run;
  store.other = (action, input) => { used.add(action); return run(action, input); };
  await open();
  await press(ADD);
  await press("We talked today");
  await press("Undo");
  await press("More");
  await press(BRING);
  const allowed = manifest.capabilities.find((c) => c.id === "actions.invoke")?.actions?.filter((a) => a.startsWith("keepintouch."));
  expect([...used].sort()).toEqual([...(allowed ?? [])].sort());
});
