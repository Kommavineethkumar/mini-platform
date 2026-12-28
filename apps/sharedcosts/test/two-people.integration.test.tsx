// @vitest-environment happy-dom
// Three people in one workspace, each with their own Mini and one Portal between them: tools/e2e/two-people.ts.
import type { Mini } from "@mini/sdk";
import { mineKey } from "@mini/sdk/linked";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { GroupRow } from "../src/answers";

const APP = "dev.mini.sharedcosts", SPENDING = "dev.mini.spending";
interface Page { root: HTMLElement; shown: unknown[]; did: string[]; opens(key: string): Promise<void>; leave(): Promise<void>; text(): string; button(name: string | RegExp): HTMLElement | undefined; press(name: string | RegExp): Promise<void>; says(text: string): Promise<unknown> }
const pages: Page[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** The app's own page as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini): Promise<Page> {
  vi.resetModules();
  const shown: unknown[] = [], did: string[] = [];
  let opener: (key: string) => void = () => {};
  const shared = { show: (i: unknown) => { shown.push(i); }, did: (words: string) => { did.push(words); }, onOpen: (f: (key: string) => void) => { opener = f; return () => {}; } };
  const seen = new Proxy(mini, { get: (t, k) => (k === "shared" ? shared : Reflect.get(t, k)) });
  vi.doMock("@mini/sdk", async (orig) => ({ ...await orig<object>(), mini: seen }));
  const [{ render, h }, { act: acting }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  await acting(async () => { render(h(App, {}), root); });
  const name = (b: Element): string => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  // Menus and dialogs are drawn at the end of the body, and one person presses at a time. An open one comes first: its button can have the words of the one that opened it.
  const button = (want: string | RegExp): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>("[role=menuitem], .mini-dialog button"), ...root.querySelectorAll<HTMLElement>("button")].find((b) => (typeof want === "string" ? name(b) === want : want.test(name(b))));
  const page: Page = {
    root, shown, did, button,
    // Settled once the keyboard is on the group's name: that move would close a menu opened a moment before it.
    opens: async (key) => { opener(key); await until("the group", () => { const h = root.querySelector("h1[tabindex]"); return !!h && document.activeElement === h; }); },
    leave: async () => { await acting(async () => { render(null, root); }); root.remove(); },
    text: () => (root.textContent ?? "").replace(/\s+/g, " "),
    press: async (want) => { const b = await until(`the button ${want}`, () => button(want)).catch((e) => { throw new Error(`${e.message}\n${document.body.textContent}`); }); await acting(async () => { b.click(); }); },
    says: (text) => until(`“${text}”`, () => page.text().includes(text)).catch((e) => { throw new Error(`${e.message}\n${page.text()}`); }),
  };
  pages.push(page);
  return page;
}
const type = (at: string, value: string): Promise<void> => fill(`.mini-dialog [data-at="${at}"] input`, value);
const fill = async (at: string, value: string): Promise<void> => {
  const field = await until(at, () => document.querySelector<HTMLInputElement>(at));
  await act(async () => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); });
};
const closed = (): Promise<unknown> => until("no dialog", () => !document.querySelector(".mini-dialog"));

it.skipIf(!process.env.MINI_E2E_BINARY)("a shared group is one list for the workspace: each sees what they owe, a viewer only reads, and it leaves with the sharing", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP, SPENDING] });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const groups = async (who: typeof asha): Promise<GroupRow[]> => (await who.action("sharedcosts.groups.list.v1", { archived: true })).groups;
    // Asha's own groups. Only one of them will be shared.
    const flat: string = (await asha.action("sharedcosts.group.add.v1", { name: "Flat", people: ["Ben", "Cara"], currency: "INR" })).group.id;
    await asha.action("sharedcosts.cost.add.v1", { group: flat, what: "Rent", amount: 900, paidBy: "me" });
    const secret: string = (await asha.action("sharedcosts.group.add.v1", { name: "Gift for Ben", people: ["Cara"], currency: "INR" })).group.id;

    for (const who of [asha, ben]) await who.action("spending.currency.set.v1", { currency: "INR" });
    const spent = async (who: typeof asha): Promise<string[]> => (await who.action("spending.search.v1", { query: "My share" })).entries.map((e: { what: string; amount: number }) => `${e.what} ${e.amount}`);
    const [a, b, v] = await Promise.all([asha.mini(APP), ben.mini(APP), vic.mini(APP)]);
    const pa = await pageOf(a), pb = await pageOf(b), pv = await pageOf(v);
    await pb.says("Who paid, and who owes whom?");
    await pa.opens(mineKey(flat));
    await pa.says("You get back ₹600");
    await pa.press("More");
    await pa.press("Share with Studio…");
    await pa.press("Share group");
    await pa.says("Shared with Studio by you");
    await closed();

    // It comes to Ben and Vic without either of them doing anything.
    for (const p of [pb, pv]) { await p.says("Shared by Asha"); await p.says("2 payments to settle"); }
    await pb.opens(flat);
    await pb.says("Which one are you?");
    expect(pb.text()).not.toContain("You owe");
    await pb.press("Ben");
    await pb.says("You owe ₹300");
    // What the Agent, the launcher and a widget read is the same, for each their own.
    expect((await groups(ben))[0]).toMatchObject({ id: flat, myBalance: -300, shared: { by: "Asha", mine: false } });
    expect(JSON.stringify(await ben.action("sharedcosts.widget.balances.v1"))).toContain("You owe ₹300");
    await expect(ben.action("sharedcosts.cost.add.v1", { group: flat, what: "X", amount: 5, paidBy: "Ben" })).rejects.toThrow("is shared with Studio. Open Shared costs to change it.");

    // Ben writes his shares into his own Spending, from here on. It is between him and his Mini.
    await pb.press("More");
    await pb.press("My shares in Spending");
    await pb.press("Write my shares into Spending");
    await pb.press("Save");
    await closed();

    // Ben pays for something, and Asha sees it come, with his name, and what it does to her balance.
    await pb.press("Add cost");
    await type("what", "Internet");
    await type("amount", "1500");
    await act(async () => { [...document.querySelectorAll<HTMLElement>('.mini-dialog [data-at="paid"] button')].find((x) => x.textContent === "Me")?.click(); });
    await pb.press("Add cost");
    await closed();
    await pa.says("Internet");
    await pa.says("Ben paid");
    await pa.says("You get back ₹100");
    await pb.says("You get back ₹700");
    // Rent is from the same day, so his part of it is there too. Asha, who turned nothing on, has nothing, and the room knows nothing of it.
    await until("Ben’s shares", async () => (await spent(ben)).sort().join() === "Internet 500,Rent 300");
    expect(await spent(asha)).toEqual([]);
    const seen = await a.collab.room(`group.${flat}`, { scope: "team" });
    expect(JSON.stringify(seen.entries())).toMatch(/Internet/);
    expect(JSON.stringify(seen.entries())).not.toMatch(/spen[dt]/i);
    seen.close();

    // Both write something down in the same moment, and nothing is lost.
    const paid = [await until("Asha’s button", () => pa.button(/^Paid: Cara pays you/)), await until("Ben’s button", () => pb.button(/^Paid: Cara pays you/))];
    for (const x of paid) x.click();
    for (const p of [pa, pb]) await p.says("Everyone is even");

    // Vic reads all of it and is offered nothing that would fail.
    await pv.opens(flat);
    await pv.says("You can look, not change.");
    await pv.says("Internet");
    await pv.says("Everyone is even");
    expect(pv.button(/^(Add cost|Paid|More for)/)).toBeUndefined();
    expect(pv.text()).not.toContain("Which one are you?");
    expect(pv.shown.at(-1)).toEqual({ key: flat, title: "Flat" });

    // Asha writes down that she paid Ben, and Ben says that it came. Everyone reads both, and no balance waits for it.
    await pa.press("More");
    await pa.press("Record a payment");
    await fill(".mini-dialog .fields .pair + .pair input", "10");
    await pa.press("Record payment");
    await closed();
    for (const p of [pa, pv]) await p.says("Payment, not confirmed by Ben yet");
    await pb.says("Did this payment reach you?");
    for (const p of [pa, pv]) expect(p.text()).not.toContain("Did this payment reach you?");
    await pb.says("You owe ₹10");
    await pb.press("Confirm: Asha paid you ₹10");
    for (const p of [pa, pv]) await p.says("Payment, confirmed by Ben");
    await until("no question", () => !pb.text().includes("Did this payment reach you?"));
    await pb.says("You owe ₹10");

    // The rent does not look right to Ben. Asha is asked, everyone reads what he said, and her word stays beside the cost.
    await pb.press("More for Rent");
    await pb.press("Ask about this cost…");
    await pb.press("The amount is wrong");
    await pb.press("Ask");
    await closed();
    await pa.says("Can you check this cost?");
    await pv.says("Ben asks to check this: “The amount is wrong”");
    for (const p of [pb, pv]) expect(p.text()).not.toContain("Can you check this cost?");
    await pa.press("It is right: Rent ₹900");
    for (const p of [pb, pv]) await p.says("Asha said that it is right");
    await until("no question", () => !pa.text().includes("Can you check this cost?"));

    // Everyone hears of what each of them did by hand, with no amounts, and not of Ben's own Spending.
    expect(pa.did).toEqual(["shared it", "wrote down a payment", "wrote down a payment", "answered a question about a cost"]);
    expect(pb.did).toEqual(["added a cost", "wrote down a payment", "confirmed a payment", "asked about a cost"]);
    expect(pv.did).toEqual([]);

    // The other group reached nobody, not even its name.
    for (const p of [pb, pv]) expect(p.root.innerHTML).not.toContain("Gift for Ben");
    for (const who of [ben, vic]) expect((await groups(who)).map((g) => g.id)).toEqual([flat]);
    for (const p of pages) expect(JSON.stringify(p.shown)).not.toContain("Gift");

    // Asha takes it back: she has everything in it, and the others have nothing left of it.
    await pa.press("More");
    await pa.press("Stop sharing…");
    await pa.press("Stop sharing");
    await pa.says("Flat is yours alone again.");
    for (const p of [pb, pv]) { await p.says("“Flat” is no longer shared with Studio."); await p.says("Who paid, and who owes whom?"); }
    for (const who of [ben, vic]) expect(await groups(who)).toEqual([]);
    const own = await asha.action("sharedcosts.costs.list.v1", { group: flat });
    expect(own.entries.map((e: { what: string }) => e.what).sort()).toEqual(["Cara paid Ben", "Cara paid you", "Internet", "Rent", "You paid Ben"].sort());
    expect(own.people.map((p: { name: string }) => p.name)).toEqual(["Me", "Ben", "Cara"]);
    expect((await groups(asha)).map((g) => g.id).sort()).toEqual([flat, secret].sort());
    const room = await b.collab.room(`group.${flat}`, { scope: "team" });
    await until("an empty room", () => room.entries().length === 0);
    room.close();
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("in a project a group is shared with that project, and is read there without the app being open", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), [a, b] = await Promise.all([asha.mini(APP), ben.mini(APP)]);
    const id: string = (await asha.action("sharedcosts.group.add.v1", { name: "Offsite", people: ["Ben"], currency: "EUR" })).group.id;
    await asha.action("sharedcosts.cost.add.v1", { group: id, what: "Train", amount: 80, paidBy: "me", note: "Two seats" });
    const pa = await pageOf(a), pb = await pageOf(b);
    await pa.opens(mineKey(id));
    await pa.press("More");
    await pa.press("Share with the project Launch…");
    await pa.press("Share group");
    await pa.says("Shared with the project Launch by you");
    await pb.opens(id);
    await pb.press("Ben");
    await pb.says("Shared with the project Launch by Asha");
    await pb.says("You owe €40");
    // Ben deletes the only cost. Asha finds it, sees whose doing it was, and it is there again for both.
    await pb.press("More for Train");
    await pb.press(/^Delete/);
    await pa.says("No costs yet");
    await pa.press("More");
    await pa.press("Recently deleted…");
    await until("whose doing it was", () => /TrainDeleted by Ben, .*€80, today/.test(document.querySelector(".past-deleted")?.textContent ?? ""));
    await pa.press("Bring back Train");
    for (const p of [pa, pb]) await p.says("Train");
    await pb.says("You owe €40");
    await pa.press("Close");
    await closed();
    // Said once the Portal has it, which can be after the page shows it.
    await until("the words about it", () => pa.did.at(-1) === "brought back a cost");
    await pb.leave();
    await until("the Agent’s answer", async () => (await ben.action("sharedcosts.balances.v1", { group: "Offsite" })).people?.some((p: { me: boolean; balance: number }) => p.me && p.balance === -40));
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);
