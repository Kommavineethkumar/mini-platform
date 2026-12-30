// @vitest-environment happy-dom
// What comes back in the ready-made apps for the home, for orders and for shifts: milk every week, the rent every month, a standing
// order with what is in it, and a week of shifts once more. By what a person presses and reads, and for a team.
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { makeReady } from "../src/core/ready";
import type { AppDraft, Draft } from "../src/core/types";
import { gainedSince } from "../src/core/ready/since";
import { office } from "./office";

const wait = (what: () => void) => vi.waitFor(what, { timeout: 6000, interval: 10 });
const two = (n: number) => String(n).padStart(2, "0");
const said = (d: Date) => [d.getFullYear(), two(d.getMonth() + 1), two(d.getDate())].join("-");
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return said(d); };
type Kept = Record<string, unknown> & { id: string; demo?: true };
interface Table { all(): Kept[]; get(id: string): Kept | null; add(v: object): Kept; update(id: string, v: object): Kept }
type Person = ReturnType<ReturnType<typeof office>["person"]>;

const draft = async (id: string): Promise<Draft> => {
  const { html, header } = await makeReady(id);
  return { ...withApp(draftOf("focus"), { html: html.replace("const MAIN = ", "window.kept = TABLES;\nconst MAIN = "), header, turns: [], head: -1, snapshots: {} } as unknown as AppDraft), name: header.name } as Draft;
};
function hands(p: Person) {
  const all = <T extends HTMLElement = HTMLElement>(at: string) => [...p.win.document.querySelectorAll(at)] as unknown as T[];
  const seen = (el: HTMLElement) => !el.closest("[hidden]") && (el.closest("dialog") as unknown as { open: boolean } | null)?.open !== false;
  const self = {
    get kept() { return (p.win as unknown as { kept?: Record<string, Table> }).kept ?? {}; },
    fill: (values: Record<string, string>) => {
      for (const [name, value] of Object.entries(values)) {
        const el = all<HTMLSelectElement>(`dialog [name="${name}"]`)[0];
        if (!el) throw new Error(`No field ${name}`);
        el.value = value;
      }
      (all("dialog form")[0] as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new p.win.Event("submit", { bubbles: true, cancelable: true }));
    },
    text: () => all("main > :not([hidden]), header").map((el) => el.textContent).join(" ").replace(/\s+/g, " ").trim(),
    can: (words: string) => all("button").filter(seen).some((b) => b.textContent?.trim().startsWith(words)),
    press: (words: string) => wait(() => { const b = all("button").filter(seen).find((x) => x.textContent?.trim().startsWith(words)); if (!b) throw new Error(`Nothing to press: ${words}. ${self.text()}`); b.click(); }),
    tick: (words: string) => wait(() => { const b = all<HTMLInputElement>("input.tick").filter(seen).find((x) => x.getAttribute("aria-label")?.includes(words)); if (!b) throw new Error(`Nothing to tick: ${words}. ${self.text()}`); b.click(); }),
    toast: () => all("button").filter((b) => b.textContent?.trim() === "Undo").map((b) => b.parentElement?.textContent).join(" "),
  };
  return self;
}
type Hands = ReturnType<typeof hands>;
const alone = async (id: string) => {
  const h = hands(office(await draft(id)).person("Me", "member", { team: false }));
  await wait(() => expect(Object.values(h.kept).some((t) => t.all().length > 0)).toBe(true));
  return h;
};
const own = (t: Table | undefined) => (t?.all() ?? []).filter((r) => !r.demo);

describe("what comes back in the ready-made apps", { timeout: 30_000 }, () => {
  it("shopping: what is bought every week waits under Later until its day", async () => {
    const h = await alone("shopping"), items = h.kept.items as Table;
    items.add({ item: "Milk", amount: "2 l", aisle: "Milk and eggs", repeats: "Every week" });
    items.add({ item: "Batteries", aisle: "Household" });
    await wait(() => expect(h.text()).toMatch(/2 things left to buy.*Milk ?every week/));
    await h.tick("Milk");
    await wait(() => expect(own(items)).toHaveLength(3));
    expect(own(items).filter((r) => r.item === "Milk").map((r) => [r.got, r.buyOn, r.amount, r.repeats])).toEqual([[true, null, "2 l", "Does not repeat"], [false, day(7), "2 l", "Every week"]]);
    await wait(() => expect(h.text()).toMatch(/1 thing left to buy/));
    await wait(() => expect(h.toast()).toMatch(/In the basket: Milk\. Next: /));
    await h.press("Later");
    await wait(() => expect(h.text()).toMatch(/Next 7 days.*Milk/));
    expect(h.text()).not.toContain("Batteries");
    // Its day is there: it is on the list again.
    items.update(own(items).find((r) => r.item === "Milk" && !r.got)?.id ?? "", { buyOn: day(0) });
    await h.press("To buy");
    await wait(() => expect(h.text()).toMatch(/2 things left to buy/));
    // Clearing the basket leaves what comes back.
    await h.press("Clear the basket");
    await wait(() => expect(own(items).map((r) => [r.item, r.got])).toEqual(expect.arrayContaining([["Milk", false], ["Batteries", false]])));
    expect(own(items)).toHaveLength(2);
  });
  it("budget: a category that is spent to the cent is not over", async () => {
    const h = await alone("budget"), { categories, spending } = h.kept as Record<string, Table>;
    const home = categories.add({ name: "Home", monthlyLimit: 107 });
    for (const [what, amount] of [["Paint", 35.7], ["Lamp", 35.6], ["Screws", 35.7]] as const) spending.add({ what, amount, category: home.id, date: day(0), paid: "Paid" });
    await h.press("Overview");
    await wait(() => expect(h.text()).toContain("$107 of $107"));
    expect(h.text()).toContain("$0 left");
  });
  it("shopping: Undo takes the next one back", async () => {
    const h = await alone("shopping"), items = h.kept.items as Table;
    const milk = items.add({ item: "Milk", aisle: "Milk and eggs", repeats: "Every week" });
    await wait(() => expect(h.text()).toContain("Milk"));
    await h.tick("Milk");
    await wait(() => expect(own(items)).toHaveLength(2));
    await h.press("Undo");
    await wait(() => expect(own(items)).toHaveLength(1));
    expect(items.get(milk.id)).toMatchObject({ got: false, repeats: "Every week" });
  });
  it("budget: what is still to pay is not spent, and paying the rent brings the next one", async () => {
    const h = await alone("budget"), spending = h.kept.spending as Table;
    const home = (h.kept.categories as Table).add({ name: "Home", monthlyLimit: 900 });
    spending.add({ what: "Paint", amount: 40, date: day(0), category: home.id });
    const rent = spending.add({ what: "Rent", amount: 700, date: day(0), category: home.id, paid: "To pay", repeats: "Every month" });
    await wait(() => expect(h.text()).toMatch(/Spent ?\$40 ?1 expense ?Left ?\$860.*To pay ?\$700 ?1 expense/));
    await h.press("To pay");
    await wait(() => expect(h.text()).toMatch(/Today.*Rent/));
    expect(h.text()).not.toContain("Paint");
    await h.tick("Rent");
    await wait(() => expect(own(spending)).toHaveLength(3));
    const next = spending.get(`${rent.id}_r2`);
    expect(next).toMatchObject({ what: "Rent", amount: 700, category: home.id, paid: "To pay", repeats: "Every month" });
    expect(String(next?.date) > day(27)).toBe(true);
    await wait(() => expect(h.toast()).toMatch(/Paid: Rent\. Next: /));
    await h.press("Overview");
    await wait(() => expect(h.text()).toMatch(/Spent ?\$740 ?2 expenses/));
    await h.press("Expenses");
    await wait(() => expect(h.text()).toMatch(/Paint.*Rent|Rent.*Paint/));
  });
  it("budget: rent that is written down as paid comes back too, once", async () => {
    const h = await alone("budget"), spending = h.kept.spending as Table;
    spending.add({ what: "Coffee", amount: 3, date: day(-1) });
    await h.press("New expense");
    h.fill({ what: "Rent", amount: "700", date: day(0), paid: "Paid", repeats: "Every month" });
    await wait(() => expect(own(spending).map((r) => [r.what, r.paid, r.repeats])).toEqual([["Coffee", "Paid", "Does not repeat"], ["Rent", "Paid", "Does not repeat"], ["Rent", "To pay", "Every month"]]));
    // One that does not come back is only itself.
    await h.press("New expense");
    h.fill({ what: "Tea", amount: "4", date: day(0) });
    await wait(() => expect(own(spending)).toHaveLength(4));
  });
  it("orders: the next standing order is not paid, and takes over what was in the last with one press", async () => {
    const h = await alone("orders"), orders = h.kept.orders as Table, lines = h.kept.lines as Table;
    const o = orders.add({ customer: "Harbour Hotel", deliverOn: day(0), paid: "Paid", address: "1 Quay street", repeats: "Every week" });
    lines.add({ order: o.id, item: "Bread rolls", amount: 120, price: 0.6 });
    lines.add({ order: o.id, item: "Butter 5 kg", amount: 2, price: 41 });
    orders.update(o.id, { status: "Delivered" });
    const next = `${o.id}_r2`;
    expect(orders.get(next)).toMatchObject({ customer: "Harbour Hotel", status: "New", paid: "Not paid", deliverOn: day(7), address: "1 Quay street", repeats: "Every week" });
    await h.press("To deliver");
    await h.press("Harbour Hotel");
    await wait(() => expect(h.text()).toMatch(/Nothing in this order yet\..*Same as last time120 × Bread rolls, 2 × Butter 5 kg/));
    await h.press("Same as last time");
    await wait(() => expect(lines.all().filter((l) => l.order === next).map((l) => [l.item, l.amount, l.price])).toEqual([["Bread rolls", 120, 0.6], ["Butter 5 kg", 2, 41]]));
    await wait(() => expect(h.text()).toMatch(/Total ?\$154 ?2 items/));
    expect(h.can("Same as last time")).toBe(false);
    await h.press("Undo");
    await wait(() => expect(lines.all().filter((l) => l.order === next)).toHaveLength(0));
  });
  it("orders: a new customer has no last time", async () => {
    const h = await alone("orders"), orders = h.kept.orders as Table;
    orders.add({ customer: "Mei Tanaka", deliverOn: day(1) });
    await h.press("To deliver");
    await h.press("Mei Tanaka");
    await wait(() => expect(h.text()).toContain("Nothing in this order yet."));
    expect(h.can("Same as last time")).toBe(false);
  });
  it("rota: copies the week, leaves out what is there, and gives nobody two shifts at once", async () => {
    const h = await alone("rota"), shifts = h.kept.shifts as Table, people = h.kept.people as Table;
    const noor = people.add({ name: "Noor Ali" }), liam = people.add({ name: "Liam Byrne" });
    shifts.add({ shift: "Desk", person: noor.id, starts: `${day(1)}T09:00`, hours: 4, notes: "Keys next door" });
    shifts.add({ shift: "Van", person: liam.id, starts: `${day(2)}T10:00`, hours: 3 });
    shifts.add({ shift: "Sorting", person: noor.id, starts: `${day(3)}T10:00`, hours: 3 });
    // Next week: the van has somebody else already, and Noor is at a meeting when there is sorting.
    shifts.add({ shift: "Van", person: noor.id, starts: `${day(9)}T10:00`, hours: 3 });
    shifts.add({ shift: "Meeting", person: noor.id, starts: `${day(10)}T09:00`, hours: 2 });
    shifts.add({ shift: "Last week", person: noor.id, starts: `${day(-1)}T09:00`, hours: 2 });
    await wait(() => expect(h.text()).toMatch(/Same again next weekCopies 2 shifts/));
    await h.press("Same again next week");
    await wait(() => expect(own(shifts)).toHaveLength(8));
    expect(own(shifts).slice(-2).map((r) => [r.shift, r.person, r.starts, r.hours])).toEqual([["Desk", noor.id, `${day(8)}T09:00`, 4], ["Sorting", null, `${day(10)}T10:00`, 3]]);
    await wait(() => expect(h.can("Same again next week")).toBe(false));
    await h.press("Undo");
    await wait(() => expect(own(shifts)).toHaveLength(6));
  });
  it("rota: nothing to copy while it shows examples", async () => {
    const h = await alone("rota");
    expect(h.text()).toContain("These are examples");
    expect(h.can("Same again next week")).toBe(false);
  });
  it("orders in a team: one delivers, the other fills the next, and whoever may only look is offered nothing", async () => {
    const o = office(await draft("orders"), { levels: true });
    const ana = o.person("Ana"), ben = o.person("Ben"), vic = o.person("Vic"), [a, b, v] = [ana, ben, vic].map(hands) as [Hands, Hands, Hands];
    const bar = (p: Person, words: string) => wait(() => expect(p.bar()).toContain(words));
    await bar(ana, "Only you"); ana.press("Share"); await bar(ana, "Share this app"); ana.press("Share with Sales"); await bar(ana, "Shared with Sales");
    for (const p of [ben, vic]) { await bar(p, "Ana shares"); p.press("Open the shared records"); await bar(p, "Shared with"); }
    o.say("Ana", "view", "Vic");
    const orders = a.kept.orders as Table, theirs = b.kept.orders as Table, id = orders.add({ customer: "Harbour Hotel", deliverOn: day(0), repeats: "Every week" }).id;
    (a.kept.lines as Table).add({ order: id, item: "Bread rolls", amount: 120, price: 0.6 });
    await wait(() => expect([theirs.get(id)?.customer, (b.kept.lines as Table).all().filter((l) => l.order === id).length]).toEqual(["Harbour Hotel", 1]));
    theirs.update(id, { status: "Delivered" });
    const next = `${id}_r2`;
    await wait(() => expect([orders, v.kept.orders as Table].map((t) => t.get(next)?.deliverOn)).toEqual([day(7), day(7)]));
    for (const h of [a, v]) { await h.press("To deliver"); await h.press("Harbour Hotel"); await wait(() => expect(h.text()).toContain("Nothing in this order yet.")); }
    expect(v.can("Same as last time")).toBe(false);
    await a.press("Same as last time");
    await wait(() => expect((b.kept.lines as Table).all().filter((l) => l.order === next).map((l) => l.item)).toEqual(["Bread rolls"]));
    await wait(() => expect(v.text()).toContain("Bread rolls"));
  });
  it("offers it to an orders app somebody already has", async () => {
    const { html } = await makeReady("orders"), was = html.replace(/"repeats": "repeat: deliverOn \| paid", ?/, "");
    expect(was).not.toBe(html);
    expect(gainedSince(was, html, "Orders and deliveries")?.idea.ask).toBe("Let an order come back every day, week or month");
  });
});
