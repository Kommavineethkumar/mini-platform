// @vitest-environment happy-dom
// The view with a team behind it: what Asha sees who shares, Ben who opens it, and Vic who may only look.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { addBring, updateBring } from "../src/bring";
import { suggestDates } from "../src/dates";
import { addDays, localDay } from "../src/days";
import { TeamTrips } from "../src/teamRooms";
import worker, { type TripOut } from "../src/worker";
import { schedule } from "./neighbourApps";
import { later, type Person, Team } from "./teamHarness";

const shell = vi.hoisted(() => ({
  call: null as null | ((action: string, input: unknown) => Promise<unknown>), cap: null as null | ((...a: unknown[]) => Promise<unknown>),
  collab: undefined as unknown, params: {} as Record<string, unknown>, shown: [] as unknown[], linkable: [] as unknown[], did: [] as string[], sent: [] as unknown[], apps: [] as unknown[], opened: [] as unknown[], opener: null as null | ((key: string) => void),
}));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host")), off = () => () => {};
  return {
    ...await orig<typeof import("@mini/sdk")>(),
    mini: {
      call, typed: () => ({ call }), cap: (...a: unknown[]) => shell.cap?.(...a), request: () => Promise.resolve(shell.apps), intents: { send: async (o: unknown) => { shell.sent.push(o); return { ok: true, status: "opened" }; } }, ui: { setTitle: () => {}, openView: (v: unknown) => { shell.opened.push(v); } }, app: { id: "dev.mini.trips" }, context: { workspace: "local:ws_1" }, view: { id: "main", slot: "pane" }, settings: {},
      get collab() { return shell.collab; }, on: off, activities: { onOpen: () => () => {} }, onViewParams: (f: (v: unknown) => void) => { f(shell.params); return () => {}; }, onActive: (f: (v: boolean) => void) => { f(true); return () => {}; }, activeInterval: off,
      shared: { show: (i: unknown) => { shell.shown.push(i); }, did: (words: string) => { shell.did.push(words); }, gone: (key: string) => { shell.did.push(`gone ${key}`); }, linkable: (i: unknown) => { shell.linkable.push(i); }, onOpen: (f: (key: string) => void) => { shell.opener = f; return () => {}; } },
    },
  };
});
import { App } from "../src/App";

let team: Team, asha: { host: TestHost; trips: TeamTrips }, lisbon: string, root: HTMLElement;
const stops: (() => void)[] = [];
const run = (host: TestHost, action: string, input: object): Promise<{ trip: { id: string } }> => host.run(worker, `trips.${action}.v1`, input);
const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await act(async () => { await later(2); }); };
const text = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");
async function until<T>(what: string, read: () => T | Promise<T>): Promise<NonNullable<T>> {
  for (let i = 0; i < 150; i++) { const v = await read(); if (v) return v as NonNullable<T>; await act(async () => { await later(10); }); }
  throw new Error(`Never: ${what}. There is: ${text()}`);
}
const says = (t: string): Promise<unknown> => until(`“${t}”`, () => text().includes(t));
const nameOf = (e: Element): string => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim();
const names = (q = "button, [role=menuitem]"): string[] => [...document.querySelectorAll(q)].map(nameOf);
const button = (name: string): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=tab]")].find((e) => nameOf(e) === name);
const press = async (name: string): Promise<void> => { const b = await until(`the button ${name}, of ${names().join(" | ")}`, () => button(name)); await act(async () => { b.click(); }); await settle(); };
const type = async (label: string, value: string): Promise<void> => {
  const el = await until(label, () => [...document.querySelectorAll<HTMLInputElement>("input, textarea")].find((i) => i.getAttribute("aria-label") === label || [...(i.labels ?? [])].some((l) => l.textContent?.trim().startsWith(label))));
  await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
};

/** Opens the app as this person, on a Mini of their own. */
async function open(person: Person, host = createTestHost({ manifest }), params: Record<string, unknown> = {}): Promise<TestHost> {
  shell.collab = person.collab;
  shell.cap = host.ctx.cap as never;
  shell.call = (action, input) => host.run(worker, action, input);
  shell.params = params;
  await act(async () => { render(<App />, root); });
  await settle();
  return host;
}
beforeEach(async () => {
  team = new Team();
  shell.shown = []; shell.linkable = []; shell.did = []; shell.sent = []; shell.apps = []; shell.opened = [];
  shell.opener = null;
  const host = createTestHost({ manifest });
  asha = { host, trips: new TeamTrips({ cap: host.ctx.cap, collab: team.person("u1", "Asha").collab, changed: () => {}, tell: () => {}, did: () => {}, onActive: (cb) => { cb(true); return () => {}; } }) };
  lisbon = (await run(host, "add", { name: "Lisbon", from: "2030-09-12", to: "2030-09-15" })).trip.id;
  await run(host, "plan.add", { trip: lisbon, text: "Tram 28" });
  await run(host, "booking.add", { trip: lisbon, type: "stay", title: "Hotel Alma", code: "HX7K2P" });
  await run(host, "packing.add", { trip: lisbon, item: "Diary" });
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); for (const s of stops.splice(0)) s(); });
async function ashaShares(codes = false): Promise<void> { stops.push(asha.trips.start()); await asha.trips.has("x"); await asha.trips.share(lisbon, codes); }

describe("whoever shares", () => {
  it("is told what the others will see, shares with one press, and takes it back", async () => {
    await open(team.person("u1", "Asha"), asha.host, { trip: lisbon });
    expect(shell.shown).toEqual([null]);
    await press("More");
    await press("Share with Mini HQ…");
    await says("Everyone in Mini HQ sees the plan and the bookings");
    await says("Your packing list stays yours alone.");
    await says("The others see that you have the code, not the code itself.");
    expect([...document.querySelectorAll(".mini-dialog .btn.primary")].map((b) => b.textContent)).toEqual(["Share trip"]);
    await press("Share trip");
    await says("Shared with Mini HQ: Lisbon");
    expect(document.querySelector(".tr-shared")?.textContent).toBe("Shared with Mini HQ by you");
    await says("You are going");
    expect(button("I’m going")).toBeUndefined();
    expect(JSON.stringify([...team.room(`trip.${lisbon}`).values()])).not.toMatch(/HX7K2P|Diary/);
    expect(shell.shown.at(-1)).toEqual({ key: lisbon, title: "Lisbon" });
    // Mini knows that the trip is on screen by then, so the others hear that it was shared.
    expect(shell.did).toEqual(["shared it"]);
    await press("More");
    expect(names("[role=menuitem]").some((n) => /^Delete/.test(n))).toBe(false);
    expect(names("[role=menuitem]").length).toBeLessThanOrEqual(10);
    // A countdown is the person's own: the others hear nothing of it.
    await press("Count down to it"); expect(shell.sent).toEqual([{ intent: "create.countdown", data: { title: "Lisbon", date: "2030-09-12" } }]); expect(shell.did).toEqual(["shared it"]);
    await press("More");
    await press("Stop sharing…");
    await says("The trip is yours alone again");
    await press("Stop sharing");
    await says("Yours alone again: Lisbon");
    expect(shell.did).toEqual(["shared it", `gone ${lisbon}`]);
    expect(document.querySelector(".tr-shared")).toBeNull();
    expect(shell.shown.at(-1)).toBeNull();
    await press("More");
    expect(names("[role=menuitem]")).toContain("Delete trip");
  });
  it("keeps the trip when it does not go through", async () => {
    await open(team.person("u1", "Asha"), asha.host, { trip: lisbon });
    team.before = () => { throw Object.assign(new Error("no"), { collabCode: "collab_offline" }); };
    await press("More");
    await press("Share with Mini HQ…");
    await press("Share trip");
    expect(document.querySelector(".mini-dialog [role=alert]")?.textContent).toContain("Nothing was changed. Try again when you are online.");
    expect(document.querySelector(".tr-shared")).toBeNull();
  });
  it("is not offered it in a personal Mini, or an older one", async () => {
    const person = team.person("u1", "Asha");
    person.mode = "personal";
    await open(person, asha.host, { trip: lisbon });
    await press("More");
    expect(names("[role=menuitem]").join()).not.toMatch(/Share|sharing/);
    await act(async () => { render(null, root); });
    shell.collab = undefined;
    await act(async () => { render(<App />, root); });
    await settle();
    await press("More");
    expect(names("[role=menuitem]").join()).not.toMatch(/Share|sharing/);
  });
});

describe("a teammate", () => {
  it("finds the trip in the list, says they go, adds to it, and undoes it", async () => {
    await ashaShares();
    const host = await open(team.person("u2", "Ben"));
    await says("Also in Mini HQ");
    await says("Asha is going");
    await act(async () => { shell.opener?.(lisbon); });
    await says("Shared with Mini HQ by Asha");
    await says("Added by Asha");
    await press("I’m going");
    await says("You and Asha are going");
    await press("Add an idea");
    const line = await until("the line", () => document.querySelector<HTMLInputElement>(".trips input"));
    await act(async () => { line.value = "Fado"; line.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { line.form ? line.form.requestSubmit() : line.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await until("Fado in the room", () => JSON.stringify([...team.room(`trip.${lisbon}`).values()]).includes("Fado"));
    await settle();
    const holds = () => JSON.stringify([...team.room(`trip.${lisbon}`).values()]).includes("Fado");
    await press("More for Fado");
    await press("Delete");
    await until("Fado gone", () => !holds());
    await press("Undo");
    await until("Fado back", holds);
    expect(shell.did).toEqual(["is going", "added to the plan", "took something off the plan", "took a change back"]);
    expect((await host.run<{ next?: { id: string } }>(worker, "trips.list.v1", {})).next?.id).toBe(lisbon);
    await press("More");
    expect(names("[role=menuitem]")).toContain("I’m not going");
    expect(names("[role=menuitem]").join()).not.toMatch(/Stop sharing|Delete/);
  });
  it("finds what somebody deleted, and brings it back for everyone", async () => {
    await ashaShares();
    await open(team.person("u2", "Ben"));
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await says("Tram 28");
    await press("More");
    await press("Recently deleted…");
    await says("Nothing was deleted in the last 30 days.");
    await press("Close");
    await press("More for Tram 28");
    await press("Delete");
    const holds = () => [...team.room(`trip.${lisbon}`).values()].some((e) => e.value.text === "Tram 28");
    await until("Tram 28 gone", () => !holds());
    await press("More");
    await press("Recently deleted…");
    await says("Everyone in Mini HQ sees these.");
    await until("the row", () => document.querySelector(".past-deleted li")?.textContent?.includes("Deleted by you, just now · An idea"));
    await press("Bring back Tram 28");
    await says("Nothing was deleted in the last 30 days.");
    expect(holds()).toBe(true);
    // The Undo of the deletion has nothing left to undo.
    expect(names()).not.toContain("Undo");
    await press("Close");
    await until("it on the page", () => root.textContent?.includes("Tram 28"));
    expect(shell.did).toEqual(["took something off the plan", "brought something back to the plan"]);
    await until("an empty past", () => team.room(`trip.${lisbon}-past`).size === 0);
  });
  it("can leave what they do for the trip to the others when they do not go after all", async () => {
    await run(asha.host, "todo.add", { trip: lisbon, text: "Change money" });
    await ashaShares();
    const host = await open(team.person("u2", "Ben"));
    await act(async () => { shell.opener?.(lisbon); });
    await press("I’m going");
    const { trips } = asha, room = () => JSON.stringify([...team.room(`trip.${lisbon}`).values()]);
    const { booking } = await trips.run(async (ctx) => worker["trips.booking.add.v1"]({ trip: lisbon, type: "car", title: "Small car", from: "2030-09-12", bookedBy: "" }, ctx));
    await trips.run(async (ctx) => worker["trips.booking.update.v1"]({ trip: lisbon, item: booking.id, willBook: "Ben", instead: true }, ctx));
    const { name } = await trips.run((ctx) => addBring(ctx, lisbon, "2 tents"));
    const tents = (await run(host, "get", { trip: lisbon }) as unknown as TripOut).bring?.find((b) => b.name === name)?.id ?? "";
    await trips.run((ctx) => updateBring(ctx, lisbon, tents, { who: "u2" }));
    await press("Bookings"); await says("You will book it");
    await press("Packing"); await until("tents of theirs", () => /Tents.*You/.test(text()));
    await press("More"); await press("I’m not going");
    await says("Not going to “Lisbon”?");
    expect([...document.querySelectorAll(".tr-theirs li")].map((li) => li.textContent)).toEqual(["Bring Tents × 2", "Book Small car"]);
    await says("They see that nobody does them yet.");
    await press("Cancel");
    await says("Asha are going");
    await press("More"); await press("I’m not going"); await press("I’m not going");
    await says("Left to the others: 2 things");
    await until("the button I’m going", () => button("I’m going"));
    expect(shell.did.at(-1)).toBe("changed who does what");
    expect(room()).not.toMatch(/"brought":\["u2"|"open","u2"/);
    await press("Undo");
    await until("Ben in the room", async () => (await run(host, "get", { trip: lisbon }) as unknown as TripOut).bring?.[0]?.who === "u2");
    // Whoever does something for the trip again goes again, too.
    await says("You and Asha are going");
    await press("More"); await press("I’m not going"); await press("I’m not going");
    await says("Left to the others: 2 things");
    await trips.writer().fresh(lisbon);
    await trips.run((ctx) => updateBring(ctx, lisbon, tents, { who: "u1" }));
    await press("Undo");
    await says("“Tents” was taken or changed since, so it was left as it is.");
    await says("You and Asha are going");
    expect(room()).toMatch(/"open",\{"id":"u2"/);
  });
  it("says which ideas they want, and no idea moves away while they do", async () => {
    await ashaShares();
    await open(team.person("u2", "Ben"));
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await press("Add an idea");
    const line = await until("the line", () => document.querySelector<HTMLInputElement>(".trips input"));
    await act(async () => { line.value = "Fado"; line.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { line.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); line.form?.requestSubmit(); });
    await says("Star what you want to do");
    const star = (what: string) => until(what, () => button(`I want this: ${what}`)), order = () => names("button").filter((n) => n.startsWith("I want this"));
    await star("Fado");
    const was = order();
    expect(was).toEqual(["I want this: Tram 28", "I want this: Fado"]);
    expect((await star("Fado")).getAttribute("aria-pressed")).toBe("false");
    await press("I want this: Fado");
    expect((await star("Fado")).getAttribute("aria-pressed")).toBe("true");
    const fado = [...team.room(`trip.${lisbon}`).values()].find((e) => e.value.text === "Fado")?.id.slice(2) ?? "";
    await asha.trips.want(lisbon, fado, true);
    await says("You and Asha want this");
    expect(order()).toEqual(was);
    // Looked at again, what most of them want comes first.
    await press("Bookings");
    await press("Plan");
    expect(order()).toEqual([...was].reverse());
    await press("I want this: Fado");
    await says("Asha wants this");
    expect((await star("Fado")).getAttribute("aria-pressed")).toBe("false");
  });
  it("suggests dates, says which suit them, and sets the ones that suit everyone", async () => {
    await run(asha.host, "update", { trip: lisbon, from: "", to: "" });
    await ashaShares();
    await open(team.person("u2", "Ben"));
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await press("I’m going");
    await says("Suggest dates, and everyone can say which suit them.");
    await press("Suggest dates");
    await type("First day", "2030-05-14");
    await type("Last day", "2030-05-21");
    await press("Suggest");
    await says("Which dates suit you?");
    // Whoever suggests dates can make them, so there is nothing more to press.
    const can = () => until("the button", () => button("I can: 14 to 21 May 2030"));
    expect((await can()).getAttribute("aria-pressed")).toBe("true");
    expect(names()).not.toContain("Use these dates");
    const id = [...team.room(`trip.${lisbon}`).keys()].find((k) => k.startsWith("d."))?.slice(2) ?? "";
    await asha.trips.can(lisbon, id, true);
    await says("14 to 21 May 2030 suits everyone who is going.");
    await press("I can: 14 to 21 May 2030");
    await until("no best one", () => !button("Use these dates"));
    expect((await can()).getAttribute("aria-pressed")).toBe("false");
    await press("I can: 14 to 21 May 2030");
    await press("Use these dates");
    await says("Tue 14 May");
    await until("the keyboard on the page", () => document.activeElement !== document.body);
    expect(text()).not.toContain("Which dates suit you?");
    expect(shell.did).toEqual(["is going", "suggested dates", "said which dates suit them", "set the dates"]);
    await press("Undo");
    await says("Which dates suit you?");
    // The next suggestion is as long as the one before it.
    await press("Suggest dates");
    await type("First day", "2030-06-01");
    expect((await until("the last day", () => [...document.querySelectorAll<HTMLInputElement>(".mini-dialog input")][1])).value).toBe("2030-06-08");
    await press("Cancel");
    await press("More for 14 to 21 May 2030");
    await press("Delete");
    await says("Suggest dates, and everyone can say which suit them.");
  });
  it("sees who has a code, and keeps their own to themselves unless they say otherwise", async () => {
    await ashaShares();
    await open(team.person("u2", "Ben"), undefined, {});
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await says("Shared with Mini HQ by Asha");
    await press("Bookings");
    await says("Asha booked it and has the code");
    await press("Add booking");
    await type("Title", "Dinner");
    const code = await until("the code field", () => document.querySelector<HTMLInputElement>('input[placeholder="HX7K2P"]'));
    await act(async () => { code.value = "BEN1"; code.dispatchEvent(new Event("input", { bubbles: true })); });
    await says("Keep the code and phone number to myself");
    await act(async () => { document.querySelector<HTMLElement>('[role="dialog"] .btn.primary')?.click(); });
    await says("Only you see the code and phone number");
    expect(JSON.stringify([...team.room(`trip.${lisbon}`).values()])).not.toContain("BEN1");
  });
  it("says that they booked what nobody had", async () => {
    await ashaShares();
    await open(team.person("u2", "Ben"));
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await says("Shared with Mini HQ by Asha");
    await press("Bookings");
    await press("Add booking");
    await type("Title", "Ferry");
    const who = await until("who booked it", () => [...document.querySelectorAll("select")].find((s) => s.labels?.[0]?.textContent === "Booked by"));
    expect([...who.options].map((o) => o.textContent)).toEqual(["You", "Asha", "Nobody yet"]);
    await act(async () => { who.value = ""; who.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { document.querySelector<HTMLElement>('[role="dialog"] .btn.primary')?.click(); });
    await says("Nobody will book it yet");
    await press("I’ll book it: Ferry");
    await press("I booked it: Ferry");
    await until("the code field with the keyboard", () => (document.activeElement as HTMLInputElement | null)?.placeholder === "HX7K2P");
    await act(async () => { document.querySelector<HTMLElement>('[role="dialog"] .btn.primary')?.click(); });
    await says("You booked it");
    expect(names().filter((n) => n.endsWith(": Ferry"))).toEqual([]);
  });
  it("says who will book what is left, and hands it back or over", async () => {
    await run(asha.host, "booking.add", { trip: lisbon, title: "Train to Porto", type: "train", bookedBy: "" });
    await ashaShares();
    const { booking } = await worker["trips.booking.add.v1"]({ trip: lisbon, title: "Hotel in Porto", type: "stay", willBook: "me" }, asha.trips.ctx());
    await open(team.person("u2", "Ben"));
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await says("Shared with Mini HQ by Asha");
    await press("Bookings");
    await says("Asha will book it");
    await says("1 thing without anyone");
    // What Asha took has no button of its own: taking it over is meant, so it is in the menu.
    expect(names().filter((n) => n.includes("Porto"))).toEqual(["I’ll book it: Train to Porto", "More for Train to Porto", "More for Hotel in Porto"]);
    await press("I’ll book it: Train to Porto");
    await says("All taken");
    await press("More for Train to Porto");
    await press("I can’t book it");
    await says("1 thing without anyone");
    await press("More for Hotel in Porto");
    await press("I’ll book it instead");
    await until("Ben on it", () => JSON.stringify(team.room(`trip.${lisbon}`).get(`b.${booking.id}`)?.value.booked).includes('"Ben"'));
    await says("You will book it");
  });
  it("lets the first of two who say it at once book it, also from the menu", async () => {
    const { booking } = await asha.host.run(worker, "trips.booking.add.v1", { trip: lisbon, title: "Train to Porto", type: "train", bookedBy: "" }) as { booking: { id: string } };
    await ashaShares();
    await open(team.person("u2", "Ben"));
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await press("Bookings");
    await press("More for Train to Porto");
    // Asha's word gets to the Portal first, and Ben has not heard of it yet.
    const room = team.room(`trip.${lisbon}`), id = `b.${booking.id}`;
    team.before = () => { team.before = null; const e = room.get(id); if (e) room.set(id, { ...e, by: "u1", seq: e.seq + 0.5, value: { ...e.value, booked: ["open", { id: "u1", name: "Asha" }] } }); };
    await press("I’ll book it");
    await says("Asha will book it already.");
    expect(JSON.stringify(room.get(id)?.value.booked)).not.toContain("Ben");
  });
  it("gives a phone number to whoever will book, and asks about a code typed beside it", async () => {
    await run(asha.host, "booking.add", { trip: lisbon, title: "Hotel in Porto", type: "stay", bookedBy: "" });
    await open(team.person("u1", "Asha"), asha.host, { trip: lisbon });
    await press("More");
    await press("Share with Mini HQ…");
    await press("Share trip");
    await says("Shared with Mini HQ: Lisbon");
    const its = () => JSON.stringify([...team.room(`trip.${lisbon}`).values()].filter((e) => JSON.stringify(e).includes("Porto")));
    const asks = () => [...document.querySelectorAll<HTMLInputElement>('.mini-dialog input[type="checkbox"]')].map((b) => [b.labels?.[0]?.textContent ?? b.getAttribute("aria-label"), b.checked]);
    const save = () => act(async () => { document.querySelector<HTMLElement>('[role="dialog"] .btn.primary')?.click(); });
    await press("Bookings");
    await press("More for Hotel in Porto");
    await press("Edit…");
    expect(asks()).toEqual([]);
    await press("More details");
    await type("Phone", "+351 5");
    expect(asks()).toEqual([["Keep the phone number to myself", false]]);
    await save();
    await until("the phone number in the room", () => its().includes("+351 5"));
    await press("I’ll book it: Hotel in Porto");
    await press("I booked it: Hotel in Porto");
    await type("Booking code", "SECRET7");
    expect(asks()).toEqual([["Keep the code to myself", true]]);
    await save();
    await says("You booked it");
    expect(its()).toContain("+351 5");
    expect(its()).not.toContain("SECRET7");
  });
  it("says whom a booking is for, leaves out what is not theirs, and joins in with one press", async () => {
    await ashaShares();
    shell.apps = [{ id: "dev.mini.sharedcosts" }];
    await open(team.person("u2", "Ben"));
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await press("I’m going");
    await press("Bookings");
    await press("Add booking");
    await type("Title", "Ferry");
    const chips = (): string[] => [...document.querySelectorAll(".tr-for button[aria-pressed=true]")].map((b) => b.textContent ?? "");
    expect(chips()).toEqual(["Everyone"]);
    await press("Asha");
    expect(chips()).toEqual(["Asha"]);
    await says("Nobody else is reminded of it, or sees it as what comes next.");
    await act(async () => { document.querySelector<HTMLElement>('[role="dialog"] .btn.primary')?.click(); });
    await says("For Asha");
    expect(shell.did.at(-1)).toBe("added a booking");
    const cards = (): string[] => [...document.querySelectorAll(".tr-booking h2")].map((h) => h.textContent ?? "");
    expect(cards()).toEqual(["Hotel Alma", "Ferry"]);
    const mine = await until("the filter", () => [...document.querySelectorAll<HTMLElement>(".tr-bookings-bar button")].find((b) => b.textContent?.startsWith("For me")));
    await act(async () => { mine.click(); });
    await until("only his", () => cards().join() === "Hotel Alma");
    await act(async () => { mine.click(); });
    await press("More for Ferry");
    await press("It is for me too");
    await says("For you and Asha");
    // Whom it is for is whom its cost is split between.
    await press("More for Ferry");
    await press("Add its cost…");
    expect(shell.opened.at(-1)).toMatchObject({ params: { forTrip: { cost: { what: "Ferry", paidBy: "me", splitBetween: ["me", "Asha"] } } } });
    await press("More for Ferry");
    await press("It is not for me");
    await until("Asha alone again", () => text().includes("For Asha"));
  });
  it("shows who gets there when, brings the booking into sight, and adds their own way there", async () => {
    await ashaShares();
    await open(team.person("u2", "Ben"));
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await press("I’m going");
    await press("Bookings");
    await says("Hotel Alma");
    expect(text()).not.toContain("Getting there");
    await act(async () => { await worker["trips.booking.add.v1"]({ trip: lisbon, type: "flight", title: "TP 551", from: "2030-09-12", fromTime: "08:10", toTime: "10:05", for: ["me"] }, asha.trips.ctx()); });
    await says("You have no way there yet.");
    expect(text()).toContain("Getting there");
    await until("Asha's row", () => names().some((n) => n.startsWith("AshaArrives Thu 12 Sep, 10:05")));
    await act(async () => { document.querySelector<HTMLElement>(".tr-way button")?.click(); });
    await until("her flight in sight", () => (document.activeElement as HTMLElement | null)?.getAttribute("aria-label") === "TP 551");
    await press("Add how I get there");
    expect([...document.querySelectorAll(".tr-for button[aria-pressed=true]")].map((b) => b.textContent)).toEqual(["You"]);
    expect(document.querySelector<HTMLSelectElement>(".mini-dialog select")?.value).toBe("flight");
    await type("Title", "Iberia 3100");
    expect(document.querySelector<HTMLSelectElement>(".mini-dialog select")?.value).toBe("flight");
    await type("Leaves, day", "2030-09-12");
    await type("Leaves, time", "12:00");
    await type("Arrives, time", "13:20");
    await act(async () => { document.querySelector<HTMLElement>('[role="dialog"] .btn.primary')?.click(); });
    await says("All there by Thu 12 Sep, 13:20");
    expect(text()).not.toContain("no way there yet");
    await says("For you");
  });
  it("offers free seats in a car, and a teammate takes one with one press", async () => {
    await ashaShares();
    await open(team.person("u2", "Ben"));
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await press("I’m going");
    await press("Bookings");
    await says("Hotel Alma");
    await act(async () => { await worker["trips.booking.add.v1"]({ trip: lisbon, type: "car", title: "Van", from: "2030-09-12", fromTime: "08:00", for: ["me"], freeSeats: 2 }, asha.trips.ctx()); });
    await until("the seats", () => names().some((n) => n.startsWith("AshaPick up Thu 12 Sep, 08:00") && n.includes("2 seats free")));
    await press("Ride with Asha: Van");
    await says("You ride with Asha: Van");
    await says("For you and Asha");
    expect(text()).toContain("1 seat free");
    expect(text()).not.toContain("no way there yet");
    await press("Undo");
    await says("You have no way there yet.");
    // The same from the menu of the booking, and the driver's form.
    await press("More for Van");
    await press("Take a free seat");
    await says("For you and Asha");
    await press("More for Van");
    await press("Edit…");
    const seats = () => document.querySelector<HTMLInputElement>('.mini-dialog input[type="number"]');
    expect(seats()?.value).toBe("1");
    await type("Free seats", "3");
    await act(async () => { document.querySelector<HTMLElement>('[role="dialog"] .btn.primary')?.click(); });
    await says("3 seats free");
    await press("More for Van");
    await press("Edit…");
    // Only a car has them, and only when it is for some of the group.
    await press("Everyone");
    expect(seats()).toBeNull();
    await press("Cancel");
    // Whoever does not go gives the seat up, and the driver keeps theirs.
    await press("More"); await press("I’m not going");
    await says("For Asha");
    expect(text()).toContain("4 seats free");
    await says("Free again: your seat in “Van”");
    // They go after all, and have it again.
    await press("Undo");
    await says("For you and Asha");
    await says("You and Asha are going");
    expect(text()).toContain("3 seats free");
    // Nobody is left in a full car: it stays full.
    await press("More for Van"); await press("Edit…");
    await type("Free seats", "0");
    await act(async () => { document.querySelector<HTMLElement>('[role="dialog"] .btn.primary')?.click(); });
    await says("No seat free");
    await press("More for Van"); await press("Edit…");
    await act(async () => { [...document.querySelectorAll<HTMLElement>(".tr-for button")].find((b) => b.textContent === "You")?.click(); });
    expect(seats()?.value).toBe("0");
    await act(async () => { document.querySelector<HTMLElement>('[role="dialog"] .btn.primary')?.click(); });
    await says("For Asha");
    expect(text()).not.toMatch(/seats? free/);
  });
  it("starts the costs with those who go, and is told how everyone gets to add to them", async () => {
    await ashaShares();
    shell.apps = [{ id: "dev.mini.sharedcosts" }];
    const host = await open(team.person("u2", "Ben")), groups: unknown[] = [];
    shell.call = (action, input) => (action === "sharedcosts.groups.list.v1" ? Promise.resolve({ groups }) : action === "sharedcosts.costs.list.v1" ? Promise.resolve({ entries: [] }) : host.run(worker, action, input));
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await press("Costs");
    await says("Share the group there, and everyone adds to one list.");
    await press("Start the costs");
    expect(shell.opened).toEqual([{ app: "dev.mini.sharedcosts", view: "main", params: { forTrip: { id: lisbon, name: "Lisbon", people: ["Asha"] } } }]);
    const own = { id: "g1", trip: lisbon, name: "Lisbon", currency: "EUR", costs: 1, total: 30, mine: "You get back €15" };
    groups.push(own);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await says("Only you see these costs. Share the group in Shared costs, and everyone can add to it.");
    // The one the team shares goes before the person's own.
    groups.push({ ...own, id: "g2", total: 210, shared: { with: "Mini HQ", by: "Asha", mine: false } });
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await says("Shared with Mini HQ by AshaOpen in Shared costs");
    await says("€210");
    await press("Bookings");
    await press("More for Hotel Alma");
    await press("Add its cost…");
    expect(shell.opened.at(-1)).toMatchObject({ params: { forTrip: { cost: { what: "Hotel Alma", paidBy: "Asha" } } } });
    expect(JSON.stringify(shell.opened)).not.toContain("HX7K2P");
  });
  it("brings something for everyone, and packs it with their own", async () => {
    await ashaShares();
    await open(team.person("u2", "Ben"));
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await says("Shared with Mini HQ by Asha");
    await press("Packing");
    await says("Add what only one of you needs to bring");
    await press("Add for everyone");
    const line = await until("the line", () => document.querySelector<HTMLInputElement>("section input"));
    await act(async () => { line.value = "First-aid kit"; line.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { line.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await says("1 thing without anyone");
    await press("I’ll bring it: First-aid kit");
    await says("You bring it");
    await says("All taken care of");
    expect(document.querySelector("ul")?.getAttribute("role")).toBe("list");
    await says("0 of 1 packed");
    const box = await until("its box", () => document.querySelector<HTMLInputElement>('.tr-pack input[type="checkbox"]'));
    await act(async () => { box.click(); });
    await until("the tick in the room", () => JSON.stringify([...team.room(`trip.${lisbon}`).values()]).includes('},true]'));
    await press("More for First-aid kit");
    expect(names("[role=menuitem]")).toEqual(["Edit…", "I can’t bring it", "Delete"]);
    await press("I can’t bring it");
    await says("Nobody brings it yet");
    await press("Undo");
    await says("You bring it");
    await press("Write my own");
    await until("the line for clothes", () => document.querySelector('input[aria-label="Add to Clothes"]'));
    await type("Add to Clothes", "Speaker");
    await act(async () => { document.querySelector('input[aria-label="Add to Clothes"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await press("More for Speaker");
    await press("Bring it for everyone");
    await until("it in the room", () => JSON.stringify([...team.room(`trip.${lisbon}`).values()]).includes("Speaker"));
  });
  it("is told when the trip goes, and stands in the list again", async () => {
    await ashaShares();
    await open(team.person("u2", "Ben"));
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await says("Tram 28");
    await act(async () => { await asha.trips.stop(lisbon); });
    await until("no trip", () => !text().includes("Tram 28"));
    await says("“Lisbon” is not shared with Mini HQ any more.");
    expect(text()).not.toContain("That trip is not there any more.");
    expect(shell.shown.at(-1)).toBeNull();
    await act(async () => { shell.opener?.(lisbon); });
    await says("That trip is not shared with you here, or not any more.");
  });
  it("edits what is there now, and does not save over what a teammate changed since", async () => {
    await ashaShares();
    await open(team.person("u2", "Ben"));
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await says("Tram 28");
    const item = [...team.room(`trip.${lisbon}`).keys()].find((k) => k.startsWith("p."))?.slice(2) ?? "";
    const change = async (t: string) => { await act(async () => { await worker["trips.plan.update.v1"]({ trip: lisbon, item, text: t }, asha.trips.ctx()); }); await says(t); };
    await press("More for Tram 28");
    await change("Tram 12");
    await press("Edit…");
    const field = () => document.querySelector<HTMLInputElement>(".mini-dialog input");
    expect(field()?.value).toBe("Tram 12");
    await change("Tram 24");
    await type("What", "Tram 12 early");
    await press("Save changes");
    expect(document.querySelector(".mini-dialog [role=alert]")?.textContent).toBe("Asha changed this while you had it open. Close it and look at it again.");
    expect(JSON.stringify([...team.room(`trip.${lisbon}`).values()])).toContain("Tram 24");
  });
  it("has its days go along on their own Schedule, and says so when a teammate moved the trip", async () => {
    // Schedule takes nothing years ahead.
    const at = (n: number) => addDays(localDay(Date.now()), 30 + n), days = (from: number) => [`Lisbon ${at(from)}..${at(from + 3)}`];
    await run(asha.host, "update", { trip: lisbon, from: at(0), to: at(3) });
    await ashaShares();
    const calendar = schedule(), host = createTestHost({ manifest });
    shell.apps = [{ id: "dev.mini.schedule" }];
    await open(team.person("u2", "Ben"), host);
    shell.call = async (action, input) => (action in calendar.actions ? calendar.actions[action as keyof typeof calendar.actions](input) : host.run(worker, action, input));
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await says("Tram 28");
    await until("Schedule in the menu", async () => { await press("More"); return button("Add to Schedule"); });
    await press("Add to Schedule");
    await until("its days there", () => calendar.days.length);
    expect([calendar.days, text().includes("as it was before")]).toEqual([days(0), false]);
    // Their own change takes its days along, and so does the way back.
    await press("More"); await press("Edit trip…");
    await type("First day", at(1)); await type("Last day", at(4));
    await press("Save changes");
    await says("Changed on your Schedule too");
    expect([calendar.days, text().includes("as it was before")]).toEqual([days(1), false]);
    await press("Undo");
    await until("the days as they were", () => calendar.days[0] === days(0)[0]);
    // Without dates nothing can stand there. The way back puts it there again.
    await press("More"); await press("Edit trip…"); await press("Not sure yet"); await press("Save changes");
    await says("Taken off your Schedule too");
    expect(calendar.days).toEqual([]);
    await press("Undo");
    await until("its days there again", () => calendar.days[0] === days(0)[0]);
    // When Schedule does not take them back, that is said, and one press tries again until it does.
    await press("More"); await press("Edit trip…"); await press("Not sure yet"); await press("Save changes");
    await says("Taken off your Schedule too");
    const add = calendar.actions["schedule.event.create.v1"];
    calendar.actions["schedule.event.create.v1"] = (() => Promise.reject(new Error("Schedule is still opening."))) as never;
    await press("Undo");
    await says("Its days could not be put back on your Schedule");
    await press("Try again");
    await says("Its days could not be put back on your Schedule");
    expect(calendar.days).toEqual([]);
    calendar.actions["schedule.event.create.v1"] = add;
    await press("Try again");
    await says("On your Schedule: Lisbon");
    expect(calendar.days).toEqual(days(0));
    // A teammate's change moves nothing of theirs. The page says it, and one press moves them.
    await act(async () => { await worker["trips.update.v1"]({ trip: lisbon, from: at(7), to: at(10) }, asha.trips.ctx()); });
    await says("Your Schedule shows this trip as it was before.");
    expect(calendar.days).toEqual(days(0));
    await press("Update");
    await says("Updated on your Schedule");
    await until("no word of it", () => !text().includes("as it was before"));
    expect(calendar.days).toEqual(days(7));
    // The trip ends for them, and nothing in it is theirs: its days stay until they say otherwise.
    await act(async () => { await asha.trips.stop(lisbon); });
    await says("“Lisbon” is not shared with Mini HQ any more. Its days are still on your Schedule.");
    expect(calendar.days).toEqual(days(7));
    await press("Take them off");
    await says("Taken off your Schedule: Lisbon");
    expect(calendar.days).toEqual([]);
  });
  it("keeps the dates they are typing when a teammate suggests some first", async () => {
    await run(asha.host, "update", { trip: lisbon, from: "", to: "" });
    await ashaShares();
    await open(team.person("u2", "Ben"));
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await press("Suggest dates");
    await type("First day", "2030-06-01");
    await act(async () => { await suggestDates(asha.trips.ctx(), lisbon, "2030-05-14", "2030-05-21"); });
    await says("Which dates suit you?");
    expect([...document.querySelectorAll<HTMLInputElement>(".mini-dialog input")].map((i) => i.value)).toEqual(["2030-06-01", "2030-06-01"]);
  });
  it("changes the trip right after opening it, or hears that there is no connection", async () => {
    await ashaShares();
    const host = await open(team.person("u2", "Ben"));
    await says("Also in Mini HQ");
    const again = async (room: (name: string, of: () => Promise<unknown>) => Promise<unknown>) => {
      await act(async () => { render(null, root); });
      const ben = team.person("u2", "Ben"), first = ben.collab.room.bind(ben.collab);
      ben.collab.room = ((name: string, o: never) => room(name, () => first(name, o))) as never;
      await open(ben, host, { trip: lisbon });
      await press("More for Tram 28");
      await press("Delete");
    };
    await again(() => Promise.reject(new Error("no")));
    await says("This needs a connection to Mini HQ. Nothing was changed. Try again when you are online.");
    expect(text()).toContain("Tram 28");
    let go = (): void => {};
    const wait = new Promise<void>((ok) => { go = ok; });
    await again(async (name, of) => { if (name === "trips") await wait; return of(); });
    expect(text()).not.toMatch(/Deleted: Tram 28|not shared|Open Trips/);
    await act(async () => { go(); });
    await says("Deleted: Tram 28");
  });
  it("who may only look reads which dates suit whom", async () => {
    await run(asha.host, "update", { trip: lisbon, from: "", to: "" });
    await ashaShares();
    const { id } = await suggestDates(asha.trips.ctx(), lisbon, "2030-05-14", "2030-05-21");
    await asha.trips.can(lisbon, id, true);
    await open(team.person("u3", "Vic", "viewer"));
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await says("Asha can");
    expect(names().filter((n) => /^(Suggest|I can|Use|More for|Set)/.test(n))).toEqual([]);
  });
  it("who may only look is offered nothing that would fail, and still packs", async () => {
    await run(asha.host, "booking.add", { trip: lisbon, title: "Hotel in Porto", bookedBy: "" });
    await ashaShares();
    const tram = [...team.room(`trip.${lisbon}`).values()].find((e) => e.value.text === "Tram 28")?.id.slice(2) ?? "";
    await asha.trips.want(lisbon, tram, true);
    const vic = team.person("u3", "Vic", "viewer"), who = vi.fn();
    Object.assign(vic.collab, { who });
    await open(vic);
    await says("Also in Mini HQ");
    await act(async () => { shell.opener?.(lisbon); });
    await says("You can look at it, not change it.");
    await press("Ask for access…");
    expect(who).toHaveBeenCalledWith({ ask: true });
    await says("Tram 28");
    await says("Asha wants this");
    expect(names().filter((n) => /^(Add|More for|I’m going|I want)/.test(n))).toEqual([]);
    await press("Bookings");
    await says("Hotel Alma");
    await says("Nobody will book it yet");
    expect(names().filter((n) => /^(Add|Paste|More for|I’ll|I booked)/.test(n))).toEqual([]);
    // Their own ticket is theirs to keep, on this computer.
    expect(names().filter((n) => /ticket/.test(n))).toEqual(["Keep your ticket of Hotel Alma here"]);
    await press("Packing");
    await says("For everyone");
    expect(names().filter((n) => /everyone|bring/.test(n))).toEqual([]);
    await press("More");
    expect(names("[role=menuitem]").join()).not.toMatch(/Edit|Share|sharing|Delete|going/);
  });
});

describe("linked to something in another app", () => {
  const GONE = "That trip is not there any more.";
  it("opens the person's own trip from its link, tells Mini that it can be linked, and tells the team nothing", async () => {
    await open(team.person("u1", "Asha"), asha.host);
    expect(shell.linkable).toEqual([null]);
    await act(async () => { shell.opener?.(`mine:${lisbon}`); });
    await says("Tram 28");
    expect(shell.linkable.at(-1)).toEqual({ key: `mine:${lisbon}`, title: "Lisbon" });
    expect(shell.shown.filter(Boolean)).toEqual([]);
  });
  it("says so when the trip is gone, and does not open the person's own for a bare key", async () => {
    await open(team.person("u1", "Asha"), asha.host);
    await act(async () => { shell.opener?.("mine:nope"); });
    await says(GONE);
    await act(async () => { shell.opener?.(lisbon); });
    await says("That trip is not shared with you here, or not any more.");
    expect(text()).not.toContain("Tram 28");
  });
  it("keeps what was begun when a link is pressed", async () => {
    await open(team.person("u1", "Asha"), asha.host);
    await act(async () => { shell.opener?.(`mine:${lisbon}`); });
    await says("Tram 28");
    await press("Packing");
    await press("More");
    await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => /^Edit/.test(b.textContent ?? ""))?.click(); });
    await until("a window", () => !!document.querySelector('[role="dialog"]'));
    await act(async () => { shell.opener?.(`mine:${lisbon}`); });
    await says("Finish or close what is open in Trips first.");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });
  // Its state and facts are a preview of their own (worker.test.ts).
  const named = async (host: TestHost, input: object, at: object = team.context) => { team.keep(host.kv, "trips"); return ((await host.run(worker, "trips.linked.items.v1", input, { context: at as never })) as { items: { key: string; title: string; kind?: string; detail?: string }[] }).items.map(({ key, title, kind, detail }) => ({ key, title, kind, detail })); };
  it("keeps the one key of the person's own trip while it is shared, and after, and answers to the team's key only while it is", async () => {
    const mine = `mine:${lisbon}`, row = { key: mine, title: "Lisbon", kind: "Trip", detail: "12 to 15 September 2030" }, host = asha.host, both = { keys: [lisbon, mine] };
    expect(await named(host, both)).toEqual([row]);
    await ashaShares();
    // "Copy link" gives the team's key, so a link to it can be made with that one too.
    expect(await named(host, both)).toEqual([row, { ...row, key: lisbon }]);
    expect(await named(host, { keys: [lisbon] })).toEqual([{ ...row, key: lisbon }]);
    expect(await named(host, { query: "lisbon" })).toEqual([row]);
    // The list of what is shared stays out of sight in a personal Mini, and so does its name.
    for (const at of [{ workspace: "local:ws_1" }, { ...team.context, project: "p2" }]) expect(await named(host, both, at)).toEqual([]);
    await open(team.person("u1", "Asha"), host);
    await act(async () => { shell.opener?.(mine); });
    await says("Tram 28");
    await says("Shared with Mini HQ by you");
    expect(shell.linkable.at(-1)).toEqual({ key: mine, title: "Lisbon" });
    // To the team it goes by the key that everyone has for it.
    expect(shell.shown.at(-1)).toEqual({ key: lisbon, title: "Lisbon" });
    await asha.trips.run((ctx) => (worker["trips.update.v1"] as (i: unknown, c: unknown) => Promise<unknown>)({ trip: lisbon, name: "Lisbon and Porto", to: "2030-09-16" }, ctx));
    expect(await named(host, { keys: [mine] })).toEqual([{ ...row, title: "Lisbon and Porto", detail: "12 to 16 September 2030" }]);
    await asha.trips.stop(lisbon);
    expect(await named(host, both)).toEqual([{ ...row, title: "Lisbon and Porto", detail: "12 to 16 September 2030" }]);
    await until("no team in it", () => !text().includes("Shared with Mini HQ"));
    expect(new Set(shell.linkable.slice(1).map((l) => (l as { key: string }).key))).toEqual(new Set([mine]));
  });
  it.each(["member", "viewer"])("names a teammate's trip by the key that everyone has for it, to a %s too, until it is not shared any more", async (role) => {
    await ashaShares();
    const host = await open(team.person("u2", "Ben", role)), both = { keys: [lisbon, `mine:${lisbon}`] }, row = { key: lisbon, title: "Lisbon", kind: "Trip", detail: "12 to 15 September 2030" };
    await says("Also in Mini HQ");
    expect(await named(host, both)).toEqual([row]);
    expect(await named(host, { query: "lisbon" })).toEqual([row]);
    await act(async () => { shell.opener?.(`mine:${lisbon}`); });
    await says(GONE);
    expect(text()).not.toContain("Tram 28");
    await act(async () => { shell.opener?.(lisbon); });
    await says("Tram 28");
    expect(shell.linkable.at(-1)).toEqual({ key: lisbon, title: "Lisbon" });
    expect(shell.shown.at(-1)).toEqual({ key: lisbon, title: "Lisbon" });
    // Not in another workspace, project or account, nor in their personal Mini.
    for (const at of [{ workspace: "local:ws_1" }, { ...team.context, workspace: "local:ws_2" }, { ...team.context, project: "p2" }, { ...team.context, account: "other" }]) expect(await named(host, both, at)).toEqual([]);
    await asha.trips.stop(lisbon);
    await until("it to go", () => !text().includes("Tram 28"));
    expect(await named(host, both)).toEqual([]);
    expect(shell.linkable.at(-1)).toBeNull();
  });
  it("names nothing of a team that the person was taken off, or that took the trip out, before Trips is opened again", async () => {
    await ashaShares();
    const host = await open(team.person("u2", "Ben")), of = `collab/v1/t/${team.key}/trips/`, own = (await run(host, "add", { name: "Grandma" })).trip.id;
    await says("Also in Mini HQ");
    const ask = async () => ((await host.run(worker, "trips.linked.items.v1", { keys: [lisbon, `mine:${lisbon}`, `mine:${own}`] }, { context: team.context as never })) as { items: { title: string }[] }).items.map((i) => i.title);
    await act(async () => { render(null, root); });
    team.keep(host.kv, "trips");
    expect((await ask()).sort()).toEqual(["Grandma", "Lisbon"]);
    host.kv.set(`${of}access-removed`, true);
    expect(await ask()).toEqual(["Grandma"]);
    host.kv.delete(`${of}access-removed`);
    host.kv.set(`${of}e/${lisbon}`, { tomb: true, seq: 99, by: "u1", at: 1 });
    expect(await ask()).toEqual(["Grandma"]);
  });
  it("a bare key opens nothing of the person's own, also when somebody in the team shares a trip with the same id", async () => {
    await ashaShares();
    const host = createTestHost({ manifest }), head = { v: 1, id: lisbon, name: "Surprise for Asha" };
    host.kv.set(`trip:${lisbon}`, head);
    await open(team.person("u2", "Ben"), host);
    expect(await named(host, { keys: [lisbon, `mine:${lisbon}`] })).toEqual([{ key: `mine:${lisbon}`, title: "Surprise for Asha", kind: "Trip", detail: "No dates yet" }]);
    await act(async () => { shell.opener?.(lisbon); });
    await says("That trip is not shared with you here, or not any more.");
    expect(shell.linkable.filter(Boolean)).toEqual([]);
  });
});
