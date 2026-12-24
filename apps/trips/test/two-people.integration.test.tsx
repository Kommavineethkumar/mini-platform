// @vitest-environment happy-dom
// Three people in one workspace, each with their own Mini and one Portal between them: tools/e2e/two-people.ts.
import { mineKey } from "@mini/sdk/linked";
import type { Mini } from "@mini/sdk";
import { afterEach, expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { TripRow } from "../src/core";
import type { TripOut } from "../src/worker";

const APP = "dev.mini.trips", COSTS = "dev.mini.sharedcosts";
interface Page { root: HTMLElement; shown: unknown[]; did: string[]; opens(key: string): Promise<void>; leave(): Promise<void>; text(): string; button(name: string | RegExp): HTMLElement | undefined; press(name: string | RegExp): Promise<void>; says(text: string): Promise<unknown>; adds(at: string, text: string): Promise<void>; ticks(what: string): Promise<void> }
const pages: Page[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** The app's own page as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini): Promise<Page> {
  vi.resetModules();
  const shown: unknown[] = [], did: string[] = [];
  let opener: (key: string) => void = () => {};
  const shared = { show: (i: unknown) => { shown.push(i); }, did: (words: string) => { did.push(words); }, linkable: () => {}, onOpen: (f: (key: string) => void) => { opener = f; return () => {}; } };
  const seen = new Proxy(mini, { get: (t, k) => (k === "shared" ? shared : Reflect.get(t, k)) });
  vi.doMock("@mini/sdk", async (orig) => ({ ...await orig<object>(), mini: seen }));
  const [{ render, h }, { act: acting }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  await acting(async () => { render(h(App, {}), root); });
  const name = (b: Element): string => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  // Menus and dialogs are drawn at the end of the body, and one person presses at a time.
  const button = (want: string | RegExp): HTMLElement | undefined => [...root.querySelectorAll<HTMLElement>("button, [role=tab]"), ...document.querySelectorAll<HTMLElement>("[role=menuitem], .mini-dialog button")].find((b) => (typeof want === "string" ? name(b) === want : want.test(name(b))));
  const page: Page = {
    root, shown, did, button,
    // Settled once the keyboard is on the trip's name: that move would close a menu opened a moment before it.
    opens: async (key) => { opener(key); await until("the trip", () => { const h = root.querySelector("h1[tabindex]"); return !!h && document.activeElement === h; }); },
    leave: async () => { await acting(async () => { render(null, root); }); root.remove(); },
    text: () => (root.textContent ?? "").replace(/\s+/g, " "),
    press: async (want) => { const b = await until(`the button ${want}`, () => button(want)).catch((e) => { throw new Error(`${e.message}\n${document.body.textContent}`); }); await acting(async () => { b.click(); }); },
    says: (text) => until(`“${text}”`, () => page.text().includes(text)).catch((e) => { throw new Error(`${e.message}\n${page.text()}`); }),
    adds: async (at, text) => {
      // The line may stand open already: from the trip's menu, or from what was added before.
      if ((await until(`the button ${at}`, () => button(at))).getAttribute("aria-expanded") !== "true") await page.press(at);
      const line = await until("the line", () => root.querySelector<HTMLInputElement>("section input[placeholder]"));
      await acting(async () => { line.value = text; line.dispatchEvent(new Event("input", { bubbles: true })); });
      await acting(async () => { line.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); line.form?.requestSubmit(); });
    },
    ticks: async (what) => {
      const box = await until(`the box of ${what}`, () => [...root.querySelectorAll("li[data-id]")].find((li) => li.textContent?.includes(what))?.querySelector<HTMLElement>("[role=checkbox], input[type=checkbox]"));
      await acting(async () => { box.click(); });
    },
  };
  pages.push(page);
  return page;
}
const closed = (): Promise<unknown> => until("no dialog", () => !document.querySelector(".mini-dialog"));

it.skipIf(!process.env.MINI_E2E_BINARY)("a shared trip is one plan for the workspace: everyone adds to it, a viewer only reads, and it leaves with the sharing", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP, COSTS] });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const trips = async (who: typeof asha): Promise<TripRow[]> => (await who.action("trips.list.v1", {})).trips;
    const full = (who: typeof asha, trip: string): Promise<TripOut> => who.action("trips.get.v1", { trip, bookings: true });
    // Asha's own trips. Only one of them will be shared.
    const lisbon: string = (await asha.action("trips.add.v1", { name: "Lisbon", from: "2030-09-12", to: "2030-09-15" })).trip.id;
    await asha.action("trips.plan.add.v1", { trip: lisbon, text: "Tram 28" });
    await asha.action("trips.booking.add.v1", { trip: lisbon, type: "stay", title: "Hotel Alma", code: "HX7K2P" });
    await asha.action("trips.packing.add.v1", { trip: lisbon, item: "Diary" });
    const secret: string = (await asha.action("trips.add.v1", { name: "Surprise for Ben" })).trip.id;

    const [a, b, v] = await Promise.all([asha.mini(APP), ben.mini(APP), vic.mini(APP)]);
    const pa = await pageOf(a), pb = await pageOf(b), pv = await pageOf(v);
    await pa.says("Lisbon");
    await pa.opens(mineKey(lisbon));
    await pa.press("More");
    await pa.press("Share with Studio…");
    await pa.press("Share trip");
    await pa.says("Shared with Studio by you");
    await closed();

    // It comes to Ben and Vic without either of them doing anything, and is not yet a trip of theirs.
    for (const p of [pb, pv]) { await p.says("Also in Studio"); await p.says("Asha is going"); }
    expect((await ben.action("trips.list.v1", {})).next).toBeUndefined();
    await pb.opens(lisbon);
    await pb.says("Tram 28");
    await pb.press("I’m going");
    await pb.says("You and Asha are going");
    await pa.says("You and Ben are going");
    expect((await ben.action("trips.list.v1", {})).next).toMatchObject({ id: lisbon });
    await expect(ben.action("trips.plan.add.v1", { trip: lisbon, text: "X" })).rejects.toThrow("is shared with Studio. Open Trips to change it.");

    // Both add something, neither waiting for the other's to come, and nothing is lost.
    await pa.adds("Add an idea", "Castle");
    await pb.adds("Add an idea", "Fado");
    for (const p of [pa, pb]) for (const what of ["Castle", "Fado", "Tram 28"]) await p.says(what);
    await pa.says("Added by Ben");
    // Both say what they want to do, for themselves.
    await pa.press("I want this: Fado");
    await pb.press("I want this: Fado");
    await pa.says("You and Ben want this");
    await pb.says("You and Asha want this");
    expect((await full(ben, lisbon)).ideas[0]).toMatchObject({ text: "Fado", iWant: true, wants: ["Asha"] });

    // For an afternoon they split: both say at once that they sit the boat trip out, and Ben then comes along after all.
    await pa.adds("Add to Friday 13 September", "10:00 Boat trip");
    await pb.says("Boat trip");
    for (const p of [pa, pb]) { await p.press("More for Boat trip"); await p.press("Sit this out"); }
    await pa.says("You and Ben sit this out");
    await pb.says("You and Asha sit this out");
    await until("nothing next for Ben", async () => !JSON.stringify(await ben.action("trips.next.v1", {})).includes("Boat trip"));
    await pb.press("Join again: Boat trip");
    await pb.says("Asha sits this out");
    await until("it is next for Ben again", async () => JSON.stringify(await ben.action("trips.next.v1", {})).includes("Boat trip"));
    expect(JSON.stringify(await asha.action("trips.next.v1", {}))).not.toContain("Boat trip");

    // Ben deletes what Asha added. She finds it, sees whose doing it was, and it is there again for both.
    await pb.press("More for Castle");
    await pb.press(/^Delete/);
    await until("no Castle with Asha", () => !pa.text().includes("Castle"));
    await pa.press("More");
    await pa.press("Recently deleted…");
    await until("whose doing it was", () => /CastleDeleted by Ben, .*An idea/.test(document.querySelector(".past-deleted")?.textContent ?? ""));
    await pa.press("Bring back Castle");
    for (const p of [pa, pb]) await p.says("Castle");
    await pa.press("Close");
    await closed();

    // Asha's code and packing list reached nobody.
    const room = await b.collab.room(`trip.${lisbon}`, { scope: "team" });
    await until("the room", () => JSON.stringify(room.entries()).includes("Hotel Alma"));
    expect(JSON.stringify(room.entries())).not.toMatch(/HX7K2P|Diary/);
    expect((await full(ben, lisbon)).bookings).toMatchObject([{ title: "Hotel Alma", codeWith: "Asha", hasCode: false }]);

    // A thing for everyone: Ben brings it, Asha sees that, and it is on Ben's list to pack. The hotel says who booked it.
    await pa.press("Packing");
    await pa.adds("Add for everyone", "First-aid kit");
    await pb.press("Packing");
    await pb.press("I’ll bring it: First-aid kit");
    await pb.says("You bring it");
    await pa.says("Ben brings it");
    await until("Ben’s own count", async () => (await ben.action("trips.list.v1", {})).next?.packing?.total === 1);
    await pb.press("Bookings");
    await pb.says("Asha booked it and has the code");
    // Asha says that the hotel is for her, and Ben that it is for him too.
    await pa.press("Bookings");
    await pa.press("More for Hotel Alma");
    await pa.press("Edit…");
    await pa.press("You");
    await pa.press("Save changes");
    await closed();
    await pb.says("For Asha");
    await pb.press("More for Hotel Alma");
    await pb.press("It is for me too");
    await pa.says("For you and Ben");
    // Asha says what is still to book, Ben takes it, and she sees that.
    await pa.adds("Add something to book", "Hotel in Porto");
    await pb.press("I’ll book it: Hotel in Porto");
    await pb.says("You will book it");
    await pa.says("Ben will book it");
    await pb.press("Plan");
    await pa.press("Plan");

    // Before they go: a visa for each of them, which both tick at once, and one thing that Ben takes on.
    await pa.press("More");
    await pa.press("To do before you go");
    await pa.adds("Add something to do", "Get a visa");
    await pa.says("0 of 1 done");
    await pa.press("More for Get a visa");
    await pa.press("Everyone does it");
    await pa.says("0 of 2 done");
    await pa.adds("Add something to do", "Tell the neighbour");
    for (const p of [pa, pb]) { await p.says("Not yet: you and"); await p.says("Tell the neighbour"); }
    await Promise.all([pa, pb].map((p) => p.ticks("Get a visa")));
    for (const p of [pa, pb]) await p.says("Everyone has done it");
    await pb.press("I’ll do it: Tell the neighbour");
    await pa.says("Ben does it");
    await until("Ben’s own count", async () => (await ben.action("trips.list.v1", {})).next?.toDo === 1);

    // What Asha paid shows on her trip, read from her own Shared costs through Mini. She has not shared that group, so Ben's trip has none.
    const { group } = await asha.action("sharedcosts.group.add.v1", { name: "Lisbon", people: ["Ben"], currency: "EUR", trip: lisbon });
    await asha.action("sharedcosts.cost.add.v1", { group: group.id, what: "Hotel Alma", amount: "240" });
    await pa.press("Costs");
    await pa.says("€240");
    await pa.says("You get back €120");
    await pb.press("Costs");
    await pb.says("Split what this trip costs");
    await pa.press("Plan");
    await pb.press("Plan");

    // Vic reads all of it and is offered nothing that would fail.
    await pv.opens(lisbon);
    await pv.says("You can look at it, not change it.");
    await pv.says("Castle");
    await pv.says("Asha and Ben want this");
    await pv.says("Asha sits this out");
    await pv.says("Everyone has done it");
    expect(pv.button(/^(Add|More for|I’m going|I want|I’ll|Join)/)).toBeUndefined();
    expect(pv.shown.at(-1)).toEqual({ key: lisbon, title: "Lisbon" });

    // Everyone hears of what each of them did by hand, and of nothing that only came to them.
    expect(pa.did).toEqual(["shared it", "added to the plan", "picked an idea", "added to the plan", "sits something out", "brought something back to the plan", "added something to bring", "changed a booking", "added something to book", "added something to do", "changed who does what", "added something to do", "finished something to do"]);
    expect(pb.did).toEqual(["is going", "added to the plan", "picked an idea", "sits something out", "took something off the plan", "changed who brings what", "changed a booking", "changed who books what", "finished something to do", "changed who does what"]);
    expect(pv.did).toEqual([]);

    // The other trip reached nobody, not even its name.
    for (const p of [pb, pv]) expect(p.root.innerHTML).not.toContain("Surprise");
    for (const who of [ben, vic]) expect((await trips(who)).map((x) => x.id)).toEqual([lisbon]);
    for (const p of pages) expect(JSON.stringify(p.shown)).not.toContain("Surprise");

    // Asha takes it back: she has everything in it, and Ben has what he added himself.
    await pa.press("More");
    await pa.press("Stop sharing…");
    await pa.press("Stop sharing");
    await until("the trip as hers", () => !pa.text().includes("Shared with Studio"));
    await until("nothing left with Vic", async () => (await trips(vic)).length === 0);
    const left = await until("Ben’s own trip", async () => { const r = await trips(ben); return r.length === 1 && r[0]?.id !== lisbon ? r[0] : null; });
    expect((await full(ben, left.id)).ideas.map((e) => e.text)).toEqual(["Fado"]);
    const own = await full(asha, lisbon);
    expect(own.ideas.map((e) => e.text).sort()).toEqual(["Castle", "Fado", "Tram 28"]);
    expect(own.bookings).toMatchObject([{ code: "HX7K2P" }, { title: "Hotel in Porto", open: true }]);
    expect(own.todo).toMatchObject([{ text: "Get a visa", done: true }, { text: "Tell the neighbour", done: false }]);
    // What Ben said that he would book or do goes with him.
    expect((await full(ben, left.id)).todo).toMatchObject([{ text: "Tell the neighbour" }]);
    expect((await full(ben, left.id)).bookings).toMatchObject([{ title: "Hotel in Porto", open: true }]);
    expect((await full(ben, left.id)).packing.groups.flatMap((g) => g.items.map((i) => i.name))).toEqual(["First-aid kit"]);
    expect((await trips(asha)).map((x) => x.id).sort()).toEqual([lisbon, secret].sort());
    await until("an empty room", () => room.entries().length === 0);
    room.close();

    // A trip without dates: Asha suggests some, Ben can too, and whoever goes sees the same dates once one of them picks those.
    const porto: string = (await asha.action("trips.add.v1", { name: "Porto" })).trip.id;
    await pa.press("All trips");
    await until("Porto", () => pa.text().includes("Porto"));
    await pa.opens(mineKey(porto));
    await pa.press("More");
    await pa.press("Share with Studio…");
    await pa.press("Share trip");
    await pa.press("Suggest dates");
    const [first, last] = await until("the boxes", () => { const all = [...document.querySelectorAll<HTMLInputElement>(".mini-dialog input")]; return all.length === 2 ? all : null; });
    for (const [at, day] of [[first, "2030-05-14"], [last, "2030-05-21"]] as const) if (at) { at.value = day; at.dispatchEvent(new Event("input", { bubbles: true })); at.dispatchEvent(new Event("change", { bubbles: true })); }
    await pa.press("Suggest");
    await pa.says("14 to 21 May 2030");
    await closed();
    await pb.says("Porto");
    await pb.opens(porto);
    await pb.press("I’m going");
    await pb.press("I can: 14 to 21 May 2030");
    await pb.says("You and Asha can");
    await pa.says("14 to 21 May 2030 suits everyone who is going.");
    await pa.press("Use these dates");
    for (const p of [pa, pb]) await p.says("Tue 14 May");
    await until("Porto for Vic", async () => (await trips(vic)).some((x) => x.id === porto && x.dates === "14 to 21 May 2030"));
    expect(pa.did.slice(-3)).toEqual(["shared it", "suggested dates", "set the dates"]);
    expect(pb.did.slice(-2)).toEqual(["is going", "said which dates suit them"]);
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);
