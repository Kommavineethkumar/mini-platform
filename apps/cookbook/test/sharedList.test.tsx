// @vitest-environment happy-dom
// Shopping in a team workspace: the real page over the real worker, with the team's room in memory.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { boughtKey } from "../src/buyAgain";
import { getsKey, gotKey, knownKey, lineKey } from "../src/shared";
import worker from "../src/worker";
import { createTeam } from "./teamRoom";

const team = createTeam();
const h = vi.hoisted(() => ({
  host: null as unknown as TestHost, title: "" as string | undefined, collab: undefined as unknown, open: undefined as ((key: string) => void) | undefined, show: vi.fn(), linkable: vi.fn(), did: vi.fn(), refuse: null as string | null,
  listeners: new Map<string, Set<(e: unknown) => void>>(),
}));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => {
    if (h.refuse && action.includes(h.refuse)) throw new Error("Mini is not answering. Try again in a moment.");
    return JSON.parse(JSON.stringify(await h.host.run(worker, action, input)));
  };
  const on = (name: string, fn: (e: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); h.listeners.set(name, set.add(fn)); return () => set.delete(fn); };
  return { mini: {
    call, typed: () => ({ call }), on, cap: async () => ({}), context: { workspace: "acc/ws" }, onViewParams: () => () => {}, ui: { setTitle: (_n: string, s?: string) => { h.title = s; } },
    kv: { get: async (key: string) => h.host.kv.get(key) }, get collab() { return h.collab; },
    shared: { show: h.show, did: h.did, linkable: h.linkable, onOpen: (fn: (key: string) => void) => { h.open = fn; return () => {}; } },
  } };
});
import { App } from "../src/App";

let root: HTMLElement, restore: () => void;
const settle = async (): Promise<void> => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 15)); }); };
const run = <T = unknown>(action: string, input: unknown): Promise<T> => h.host.run<T>(worker, action, input);
const nameOf = (e: Element): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const controls = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("button, input, select, [role=menuitem]")];
const has = (name: string): boolean => controls().some((e) => nameOf(e) === name);
function find(name: string): HTMLElement {
  const hit = controls().find((e) => nameOf(e) === name) ?? controls().find((e) => nameOf(e).startsWith(name));
  if (!hit) throw new Error(`No control named ${name}. There are: ${controls().map(nameOf).join(" | ")}`);
  return hit;
}
const press = async (name: string): Promise<void> => { const e = find(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
const write = async (name: string, value: string): Promise<void> => { const e = find(name) as HTMLInputElement; await act(async () => { e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); };
const text = (): string => document.body.textContent ?? "";
const items = (): string[] => [...document.querySelectorAll("[data-item]")].map((e) => `${e.hasAttribute("data-ticked") ? "x " : ""}${[...e.querySelectorAll(".item-text > *")].map((s) => s.textContent).join(", ")}`);
const mine = async (): Promise<string[]> => (await run<{ groups: { items: { name: string }[] }[] }>("cookbook.shopping.list.v1", {})).groups.flatMap((g) => g.items.map((i) => i.name));
const asha = { id: "asha", name: "Asha" };
const thing = (name: string, more = {}) => ({ name, group: "veg", at: 1, parts: [{ text: name.toLowerCase(), who: asha }], ...more });
const put = async (id: string, value: unknown, by = "asha"): Promise<void> => { await act(async () => { team.put("shopping", by, id, value); }); await settle(); };
const ids = (): string[] => team.all("shopping").map((e) => e.id).sort();
async function open(side: "Yours" | "Shared" = "Shared"): Promise<void> { await act(async () => { render(<App />, root); }); await settle(); await press("Shopping"); if (side === "Shared") await press("Flat 4"); }

beforeEach(() => {
  h.host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = h.host.clock.install();
  team.reset(); team.say(team.scope()); Object.assign(h, { collab: team.collab, title: "", refuse: null }); h.listeners.clear(); h.show.mockClear(); h.did.mockClear();
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); });

describe("buying again", () => {
  const got = async (id: string, name: string, more = {}): Promise<void> => { await put(lineKey(id), thing(name, more)); await put(gotKey(id), { name: "Asha" }); };
  const boxes = (): string[] => [...document.querySelectorAll('[role="dialog"] li')].map((e) => e.textContent ?? "");
  it("offers what people wrote themselves once it was bought and cleared, and puts it back with its amount", async () => {
    await put(lineKey("a"), thing("Bread", { group: "bakery" }));
    await open(); await press("More"); expect(has("Buy again")).toBe(false); await press("More");
    await got("m", "Milk", { group: "dairy", parts: [{ text: "2 l milk", n: 2, unit: "l", who: asha }] });
    await got("p", "Paneer", { parts: [{ text: "200 g paneer", n: 200, unit: "g", dish: "Palak paneer", who: asha }] });
    await press("More"); await press("More"); await press("Clear ticked");
    expect(team.all("shopping").find((e) => e.id === boughtKey("milk"))?.value).toEqual({ name: "Milk", group: "dairy", day: "2026-12-24", times: 1, amount: "2 l" });
    expect(ids()).toEqual([boughtKey("milk"), lineKey("a")].sort());
    await press("More"); await press("Buy again");
    expect(boxes()).toEqual(["Milk2 l, last bought today"]);
    await press("Milk"); await press("Add 1 thing");
    expect(items().sort()).toEqual(["Bread", "Milk, 2 l"]);
    expect(h.did).toHaveBeenLastCalledWith("added a thing");
    await press("More"); expect(has("Buy again")).toBe(false); await press("More");
    await press("Undo"); expect(items()).toEqual(["Bread"]);
  });
  it("puts what is bought most often first, and stops offering a thing for everyone", async () => {
    const b = (name: string, more = {}) => ({ name, group: "other", day: "2026-12-10", times: 1, ...more });
    await put(boughtKey("Bin bags"), b("Bin bags")); await put(boughtKey("Coffee"), b("Coffee", { times: 4, day: "2026-12-22" }));
    await put("b:zz", { name: "Broken", group: "other", day: "soon", times: 1 }, "me1");
    await open(); await press("Buy something again");
    expect(boxes()).toEqual(["CoffeeLast bought 2 days ago", "Bin bagsLast bought 2 weeks ago"]);
    expect((find("Stop offering") as HTMLButtonElement).disabled).toBe(true);
    await press("Bin bags"); await press("Stop offering");
    expect(text()).toContain("Bin bags is not offered any more.");
    expect(ids()).not.toContain(boughtKey("Bin bags"));
    await press("Undo"); expect(ids()).toContain(boughtKey("Bin bags"));
  });
  it("keeps what is ticked, and says so, when it cannot be saved", async () => {
    await put(boughtKey("Coffee"), { name: "Coffee", group: "other", day: "2026-12-22", times: 1 }); await put(boughtKey("Tea"), { name: "Tea", group: "other", day: "2026-12-22", times: 1 });
    await open(); await press("Buy something again"); await press("Coffee"); await press("Tea");
    // Someone stops offering the tea meanwhile.
    await act(async () => { team.drop("shopping", boughtKey("Tea")); }); await settle();
    expect(boxes()).toHaveLength(1);
    team.state.refuse = new Error("no answer");
    await press("Add 1 thing");
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBeTruthy();
    expect(items()).toEqual([]);
    team.state.refuse = undefined;
    await press("Add 1 thing"); expect(items()).toEqual(["Coffee"]);
  });
  it("offers nothing to someone who only looks", async () => {
    await put(boughtKey("Coffee"), { name: "Coffee", group: "other", day: "2026-12-22", times: 1 });
    team.say(team.scope({ role: "viewer" }));
    await open(); expect(text()).toContain("Nothing is on it yet."); expect(has("Buy something again")).toBe(false);
  });
});

describe("whose list", () => {
  it("says nothing of sharing in a personal workspace, and opens no room", async () => {
    team.say({ ...team.scope(), kind: "personal" });
    await run("cookbook.shopping.add.v1", { text: "milk" });
    await open("Yours");
    expect(has("Flat 4")).toBe(false);
    await press("More");
    expect(has("Move to the shared list")).toBe(false);
    expect(team.state.opened).toEqual([]);
  });
  it("puts what is typed on the shared list in the room and nowhere else, and takes it back", async () => {
    await open();
    expect(text()).toContain("Everyone in Flat 4 can add to it");
    await write("Add something to buy", "2 onions, milk");
    await press("Add");
    expect(items().sort()).toEqual(["Milk", "Onions, 2"].sort());
    expect(await mine()).toEqual([]);
    expect(h.title).toBe("2 things to buy");
    expect(h.show).toHaveBeenLastCalledWith({ key: "shopping", title: "Shopping list" });
    await press("Undo");
    expect(ids()).toEqual([]);
  });
  it("tells Mini nothing about one's own list", async () => {
    await run("cookbook.shopping.add.v1", { text: "milk" });
    await open("Yours");
    expect(h.show.mock.calls.every(([what]) => what === null)).toBe(true);
  });
  it("opens on the shared list when only that has something to buy, until one is picked", async () => {
    await put(lineKey("a1"), thing("Leeks"));
    await open("Yours");
    expect(items()).toEqual(["Leeks"]);
    await press("Yours"); await press("Dishes"); await press("Shopping");
    expect(items()).toEqual([]);
  });
  it("opens the shared list from a teammate's link", async () => {
    await put(lineKey("a1"), thing("Leeks"));
    await act(async () => { render(<App />, root); }); await settle();
    await act(async () => { h.open?.("something else"); }); await settle();
    expect(items()).toEqual([]);
    await act(async () => { h.open?.("shopping"); }); await settle();
    expect(items()).toEqual(["Leeks"]);
  });
});

describe("what is kept of the team's rooms", () => {
  it("does not make the page ask for one's own cookbook again, while a change of one's own does", async () => {
    await open("Yours");
    const emit = async (key: string): Promise<void> => { await act(async () => { for (const fn of h.listeners.get("storage.changed") ?? []) fn({ key }); await new Promise((r) => setTimeout(r, 200)); }); await settle(); };
    await run("cookbook.shopping.add.v1", { text: "bread" });
    await emit("collab/v1/t/w:acc/org/ws/shopping/e/l:a1"); await emit("me:w:acc/org/ws");
    expect(items()).toEqual([]);
    await emit("shopping");
    expect(items()).toEqual(["Bread"]);
  });
});

describe("shopping together", () => {
  it("shows what others add and tick as it happens, with who got it", async () => {
    await open();
    await put(lineKey("a1"), thing("Leeks"));
    await put(lineKey("a2"), thing("Limes", { at: 2 }));
    expect(items()).toEqual(["Leeks", "Limes"]);
    await put(gotKey("a1"), { name: "Asha" });
    expect(items()).toEqual(["Limes", "x Leeks, Asha got it"]);
    expect(find("Flat 4").textContent).toBe("Flat 41 to buy");
    await press("What Limes is for, and changes");
    expect(text()).toContain("limes, added by Asha");
  });
  it("ticks without touching the thing, and unticks", async () => {
    await put(lineKey("a1"), thing("Leeks"));
    const seq = team.all("shopping")[0]?.seq;
    await open();
    await press("Leeks");
    expect(items()).toEqual(["x Leeks, You got it"]);
    expect(team.all("shopping").map((e) => [e.id, e.by])).toEqual([["l:a1", "asha"], ["g:a1", "me1"]]);
    expect(team.all("shopping")[0]?.seq).toBe(seq);
    await press("Leeks");
    expect(ids()).toEqual(["l:a1"]);
  });
  it("adds to a thing someone else asked for instead of listing it twice", async () => {
    await put(lineKey("a1"), thing("Leeks", { parts: [{ text: "2 leeks", n: 2, who: asha }] }));
    await open();
    await write("Add something to buy", "3 leeks");
    await press("Add");
    expect(items()).toEqual(["Leeks, 5"]);
    await write("Add something to buy", "leeks");
    await press("Add");
    expect(text()).toContain("Leeks is already on the list.");
  });
  it("keeps the next thing typed while the last one is still being added", async () => {
    await open();
    await write("Add something to buy", "milk");
    await act(async () => { find("Add").click(); });
    await write("Add something to buy", "eggs");
    await settle();
    expect(items()).toEqual(["Milk"]);
    expect((find("Add something to buy") as HTMLInputElement).value).toBe("eggs");
  });
  it("clears what is ticked, and Undo brings it back without a name on it", async () => {
    await put(lineKey("a1"), thing("Leeks")); await put(gotKey("a1"), { name: "Asha" }); await put(gotKey("gone"), { name: "Asha" });
    await open();
    await press("Clear ticked");
    expect(ids()).toEqual([boughtKey("Leeks")]);
    await press("Undo");
    expect(items()).toEqual(["x Leeks"]);
  });
  it("tells teammates what was done by hand and never which things, and leaves out Undo and what others did", async () => {
    await open();
    await write("Add something to buy", "2 onions, milk"); await press("Add");
    await press("Milk");
    await put(lineKey("a1"), thing("Leeks")); await put(gotKey("a1"), { name: "Asha" });
    await press("Clear ticked"); await press("Undo");
    expect(h.did.mock.calls.map(([w]) => w)).toEqual(["added 2 things", "got something", "cleared what was bought"]);
  });
  it("tells nobody of a change to one's own list, or of one that was refused", async () => {
    await open("Yours");
    await write("Add something to buy", "milk"); await press("Add");
    await press("Flat 4");
    team.state.refuse = Object.assign(new Error("conflict on l:a1"), { code: "x", collabCode: "collab_conflict" });
    await write("Add something to buy", "eggs"); await press("Add");
    expect(text()).toContain("Someone else just changed this.");
    expect(h.did).not.toHaveBeenCalled();
  });
  it("tries again when two people add to the same thing at once, and says so if it cannot", async () => {
    await open();
    team.state.refuse = Object.assign(new Error("conflict on l:a1"), { code: "x", collabCode: "collab_conflict" });
    await write("Add something to buy", "milk");
    await press("Add");
    expect(text()).toContain("Someone else just changed this. Look at it again, then try once more.");
    expect((find("Add something to buy") as HTMLInputElement).value).toBe("milk");
  });
});

describe("who gets what", () => {
  const more = (name: string): Promise<void> => press(`What ${name} is for, and changes`);
  it("is said for one thing, seen by all, and left to others again", async () => {
    await put(lineKey("a1"), thing("Leeks")); await put(lineKey("a2"), thing("Limes", { at: 2, group: "other" }));
    await open(); await more("Leeks"); await press("I’ll get it");
    expect(items()).toEqual(["Leeks, You get it", "Limes"]);
    expect(text()).toContain("You get 1 of them");
    expect(text()).toContain("Everyone in Flat 4 sees that you get Leeks.");
    expect(team.all("shopping").at(-1)).toMatchObject({ id: getsKey("a1"), by: "me1" });
    expect(nameOf(document.activeElement as Element)).toBe("Leave it to others");
    await press("Leave it to others");
    expect(items()).toEqual(["Leeks", "Limes"]);
    expect(h.did.mock.calls.map(([w]) => w)).toEqual(["said what they get", "left something to others"]);
  });
  it("is said for all of a group that nobody gets yet, and Undo takes only that back", async () => {
    for (const [n, name] of ["Leeks", "Limes", "Onions"].entries()) await put(lineKey(`a${n}`), thing(name, { at: n + 1 }));
    await put(getsKey("a0"), { name: "Asha" });
    await open(); await press("I’ll get the other 2");
    expect(items()).toEqual(["Leeks, Asha gets it", "Limes, You get it", "Onions, You get it"]);
    expect(nameOf(document.activeElement as Element)).toContain("Leave these to others");
    await press("Undo");
    expect(items()).toEqual(["Leeks, Asha gets it", "Limes", "Onions"]);
  });
  it("stays with whoever said it since, when a word is taken back", async () => {
    await put(lineKey("a1"), thing("Leeks"));
    await open(); await more("Leeks"); await press("I’ll get it"); await put(getsKey("a1"), { name: "Asha" });
    await press("Undo"); expect(items()).toEqual(["Leeks, Asha gets it"]);
    await put(getsKey("a1"), { name: "Ben" }, "me1"); await press("Leave it to others"); await put(getsKey("a1"), { name: "Asha" });
    await press("Undo"); expect(items()).toEqual(["Leeks, Asha gets it"]);
  });
  it("can be taken over from someone, without a way to put their word back", async () => {
    await put(lineKey("a1"), thing("Leeks")); await put(getsKey("a1"), { name: "Asha" });
    await open(); await more("Leeks"); await press("I’ll get it instead");
    expect(items()).toEqual(["Leeks, You get it"]);
    expect(has("Undo")).toBe(false);
  });
  it("goes when the thing is got or taken off", async () => {
    await put(lineKey("a1"), thing("Leeks")); await put(getsKey("a1"), { name: "Asha" });
    await open(); await press("Leeks");
    expect(items()).toEqual(["x Leeks, You got it"]);
    await more("Leeks");
    expect(has("I’ll get it")).toBe(false);
    await press("Clear ticked");
    expect(ids()).toEqual([boughtKey("Leeks")]);
  });
  it("comes back with Undo when I take my thing off, unless someone else said it meanwhile", async () => {
    await put(lineKey("a1"), thing("Leeks")); await put(getsKey("a1"), { name: "Ben" }, "me1"); await put(lineKey("a2"), thing("Limes", { at: 2 })); await put(getsKey("a2"), { name: "Asha" });
    await open(); await more("Leeks"); await press("Remove"); expect(items()).toEqual(["Limes, Asha gets it"]);
    // The focus goes to what is beside it, so the arrow keys go on working.
    expect(document.activeElement?.closest("[data-item]")?.getAttribute("data-item")).toBe("a2");
    await press("Undo"); expect(items()).toEqual(["Leeks, You get it", "Limes, Asha gets it"]);
    // Whose word it was is theirs to say again.
    await more("Limes"); await press("Remove"); await press("Undo"); expect(items()).toEqual(["Leeks, You get it", "Limes"]);
  });
  it("is not offered on one's own list, nor to someone who may only look", async () => {
    await run("cookbook.shopping.add.v1", { text: "2 leeks, onions" });
    await open("Yours");
    expect(controls().some((e) => nameOf(e).startsWith("I’ll get"))).toBe(false);
    await more("Leeks");
    expect(has("I’ll get it")).toBe(false);
  });
  it("says so when someone took the thing off in the meantime", async () => {
    await put(lineKey("a1"), thing("Leeks"));
    await open(); await more("Leeks");
    const button = find("I’ll get it");
    await act(async () => { team.drop("shopping", lineKey("a1")); button.click(); }); await settle();
    expect(text()).toContain("That is not on the shopping list any more.");
    expect(ids()).toEqual([]);
  });
});

describe("who goes shopping", () => {
  const choose = async (name: string, value: string): Promise<void> => { const e = find(name) as HTMLSelectElement; await act(async () => { e.value = value; e.dispatchEvent(new Event("change", { bubbles: true })); }); };
  const times = (): string[] => [...(find("Time") as HTMLSelectElement).options].map((o) => o.value);
  const goes = async (person: string, value: object): Promise<void> => { await act(async () => { team.put("trips", person, `t:${person}`, value); }); await settle(); };
  it("is said for oneself, seen by all, changed, and taken off again", async () => {
    await open();
    await press("More"); await press("Say when you go shopping");
    expect(text()).toContain("Everyone in Flat 4 sees it above the list");
    await choose("Time", "18:00"); await press("Save");
    expect(team.all("trips")).toMatchObject([{ id: "t:me1", by: "me1", value: { name: "Ben", date: "2026-12-24", time: "18:00" } }]);
    expect(text()).toMatch(/You go shopping today at 6:00\sPM/);
    expect(text()).not.toContain("Add what you need before then.");
    expect(h.did).toHaveBeenLastCalledWith("said when they go shopping");
    await press("Change");
    expect((find("Time") as HTMLSelectElement).value).toBe("18:00");
    await choose("Time", ""); await press("Save");
    expect(text()).toContain("You go shopping today");
    await press("I’m back");
    expect(team.all("trips")).toEqual([]);
    await press("Undo");
    expect(team.all("trips")).toMatchObject([{ value: { date: "2026-12-24" } }]);
  });
  it("names someone else's trip and asks for what is still needed until then", async () => {
    await open();
    await goes("asha", { name: "Asha", date: "2026-12-24", time: "18:00" });
    expect(text()).toMatch(/Asha goes shopping today at 6:00\sPM/);
    expect(text()).toContain("Add what you need before then.");
    expect(has("I’m back")).toBe(false);
    await goes("asha", { name: "Asha", date: "2026-12-24", time: "09:00" });
    expect(text()).toMatch(/Asha was going shopping today at 9:00\sAM/);
    expect(text()).not.toContain("Add what you need before then.");
    await press("Yours");
    expect(text()).not.toContain("Asha was going shopping");
  });
  it("offers no time that is over, and says so when it could not be saved", async () => {
    await open();
    await press("More"); await press("Say when you go shopping");
    expect(times().slice(0, 2)).toEqual(["", "10:30"]);
    await choose("Day", "2026-12-25"); await choose("Time", "09:00");
    expect(times()).toContain("07:00");
    await choose("Day", "2026-12-24");
    expect((find("Time") as HTMLSelectElement).value).toBe("");
    team.state.refuse = new Error("No answer.");
    await press("Save");
    expect(document.querySelector("[role=alert]")?.textContent).toBeTruthy();
    expect(team.all("trips")).toEqual([]);
  });
  it("is not offered to someone who only looks, who still sees who goes", async () => {
    team.say(team.scope({ role: "viewer" }));
    await open();
    await goes("asha", { name: "Asha", date: "2026-12-25" });
    expect(text()).toContain("Asha goes shopping tomorrow");
    expect(text()).not.toContain("Add what you need before then.");
    expect(has("More")).toBe(false);
  });
});

describe("moving one's own list", () => {
  const plan = async (): Promise<void> => {
    await run("cookbook.dish.add.v1", { name: "Palak paneer", ingredients: ["200 g paneer", "salt"], steps: ["Cook."] });
    await run("cookbook.shopping.add.v1", { dish: "Palak paneer" });
    await run("cookbook.shopping.add.v1", { text: "milk" });
    await run("cookbook.shopping.add.v1", { text: "soap" });
    await run("cookbook.shopping.tick.v1", { name: "soap" });
  };
  it("says who will see what, moves what is left to buy, and Undo puts it back", async () => {
    await plan();
    await open("Yours");
    await press("More");
    await press("Move to the shared list");
    expect(text()).toContain("Everyone in Flat 4 sees it, with the amounts and the dishes and days it is for.");
    expect(ids()).toEqual([]);
    await press("Move 2 things");
    expect(items().sort()).toEqual(["Milk", "Paneer, 200 g"]);
    expect(JSON.stringify(team.all("shopping"))).not.toContain("src");
    expect(await mine()).toEqual(["Soap"]);
    await press("Undo");
    expect(ids()).toEqual([]);
    expect((await mine()).sort()).toEqual(["Milk", "Paneer", "Soap"]);
  });
  it("leaves nothing on the shared list when one's own could not be cleared", async () => {
    await plan();
    await open();
    await press("Move 2 things from your list");
    h.refuse = "shopping.remove";
    await press("Move 2 things");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Mini is not answering.");
    expect(ids()).toEqual([]);
  });
  it("says why it could not be moved also when a teammate got one of the things meanwhile", async () => {
    await plan(); await open(); await press("Move 2 things from your list"); h.refuse = "shopping.remove";
    team.state.first = () => queueMicrotask(() => { const e = team.all("shopping").find((x) => x.value.name === "Milk"); if (e) team.put("shopping", "asha", gotKey(e.id.slice(2)), { name: "Asha" }); });
    await press("Move 2 things");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Mini is not answering."); expect(items()).toEqual(["x Milk, Asha got it"]);
  });
});

describe("when the list cannot be changed or reached", () => {
  it("keeps what was being typed when its writer may only look from now on, to be copied", async () => {
    await open(); await write("Add something to buy", "2 onions");
    await act(async () => { team.become("viewer"); }); await settle();
    expect((find("Add something to buy") as HTMLInputElement).value).toBe("2 onions"); expect((find("Add") as HTMLButtonElement).disabled).toBe(true);
    expect(text()).toContain("You can only look at this list now, so this cannot be added. Copy your words if you still need them.");
    await act(async () => { team.become("member"); }); await settle(); await press("Add");
    expect(items()).toHaveLength(1);
  });
  it("lets a viewer read it and offers nothing else", async () => {
    team.say(team.scope({ role: "viewer" }));
    const who = vi.fn(); Object.assign(team.collab, { who });
    await put(lineKey("a1"), thing("Leeks"));
    await run("cookbook.shopping.add.v1", { text: "milk" });
    await open();
    expect(text()).toContain("You can look at this list but not change it.");
    await press("Ask for access…");
    expect(who).toHaveBeenCalledWith({ ask: true });
    expect((find("Leeks") as HTMLInputElement).disabled).toBe(true);
    for (const name of ["Add something to buy", "Clear ticked", "More"]) expect(has(name)).toBe(false);
    await press("What Leeks is for, and changes");
    expect(has("Remove")).toBe(false);
    await press("Yours"); await press("More");
    expect(has("Move to the shared list")).toBe(false);
  });
  it("says so when it is offline or cannot be reached", async () => {
    await put(lineKey("a1"), thing("Leeks"));
    await open();
    await act(async () => { team.setStatus("offline"); }); await settle();
    expect(text()).toContain("You are offline. What you change is sent when you are back.");
    await act(async () => { render(null, root); });
    team.state.unreachable = true;
    await open();
    expect(text()).toContain("Mini cannot reach your team just now");
  });
});

describe("two people at the shared list in the same moment", () => {
  const more = (name: string): Promise<void> => press(`What ${name} is for, and changes`);
  const line = (id: string) => team.all("shopping").find((e) => e.id === lineKey(id))?.value;
  const CHANGED = "It was changed again since, so it was left as it is.", FIRST = "Someone else just changed this. Look at it again, then try once more.";
  it("does not take off a thing whose amount a teammate changes just then", async () => {
    await put(lineKey("a1"), thing("Leeks")); await open(); await more("Leeks");
    const now = thing("Leeks", { parts: [{ text: "5 leeks", n: 5, who: asha }] }); team.state.first = () => team.put("shopping", "asha", lineKey("a1"), now);
    await press("Remove"); expect(text()).toContain(FIRST); expect(line("a1")).toEqual(now);
  });
  it("keeps a ticked thing that a teammate puts back just as the rest is cleared", async () => {
    for (const [id, name] of [["a1", "Leeks"], ["a2", "Limes"]] as const) { await put(lineKey(id), thing(name)); await put(gotKey(id), { name: "Asha" }); }
    await open(); team.state.first = () => team.drop("shopping", gotKey("a1"));
    await press("Clear ticked"); expect(items()).toEqual(["Leeks"]); expect(text()).toContain("Took Limes off the list.");
    await press("Undo"); expect(items().sort()).toEqual(["Leeks", "x Limes"]);
  });
  it("adds each thing once when one of them has to be tried again", async () => {
    await put(lineKey("a1"), thing("Leeks", { parts: [{ text: "2 leeks", n: 2, who: asha }] })); await open();
    team.state.first = () => team.put("shopping", "asha", lineKey("a1"), thing("Leeks", { parts: [{ text: "3 leeks", n: 3, who: asha }] }));
    await write("Add something to buy", "1 leek, 4 eggs"); await press("Add");
    expect(items().sort()).toEqual(["Eggs, 4", "Leeks, 4"]); await press("Undo"); expect(items()).toEqual(["Leeks, 3"]);
  });
  it("leaves a thing that a teammate got, or will get, when it is taken back, and says so", async () => {
    await open(); await write("Add something to buy", "leeks, limes, eggs"); await press("Add");
    const id = (name: string) => team.all("shopping").find((e) => e.value.name === name)?.id.slice(2) ?? "";
    await put(gotKey(id("Leeks")), { name: "Asha" }); await put(getsKey(id("Limes")), { name: "Kim" }, "kim");
    await press("Undo"); expect(items().sort()).toEqual(["Limes, Kim gets it", "x Leeks, Asha got it"]); expect(text()).toContain("2 of them were changed since, so they stay.");
  });
  it("shows everyone where a thing is bought and what it costs, and keeps that when it is bought", async () => {
    await put(lineKey("a1"), thing("Leeks")); await open(); await more("Leeks"); await press("Change"); await write("Where you buy it", "Metro"); await write("Cost (", "2"); await press("Save");
    expect(items()).toEqual(["Leeks, Metro, $2"]); expect(team.all("shopping").find((e) => e.id === knownKey("Leeks"))?.value).toMatchObject({ name: "Leeks", from: "Metro" });
    await press("Undo"); expect(items()).toEqual(["Leeks"]); expect(ids()).toEqual([lineKey("a1")]);
    await put(knownKey("Leeks"), { name: "Leeks", from: "Market", paid: { minor: 300, code: "EUR", amount: "" } }); expect(items()).toEqual(["Leeks, Market, €3"]);
    await more("Leeks"); await press("Remove"); await write("Add something to buy", "leeks"); await press("Add"); expect(items()).toEqual(["Leeks, Market, €3"]);
    await act(async () => { team.say(team.scope({ role: "viewer" })); }); await settle(); expect(items()).toEqual(["Leeks, Market, €3"]); expect(has("Change")).toBe(false);
  });
  it("says so when an amount was changed again before Undo", async () => {
    await put(lineKey("a1"), thing("Leeks")); await open(); await more("Leeks"); await press("Change"); await write("Amount", "3"); await press("Save");
    await put(lineKey("a1"), thing("Leeks", { parts: [{ text: "9 leeks", n: 9, who: asha }] }));
    await press("Undo"); expect(text()).toContain(CHANGED); expect(items()).toEqual(["Leeks, 9"]);
  });
  it("keeps what a teammate says they get in the very moment it is left to others, or taken back", async () => {
    await put(lineKey("a1"), thing("Leeks")); await put(getsKey("a1"), { name: "Ben" }, "me1"); await open(); await more("Leeks");
    team.state.first = () => team.put("shopping", "asha", getsKey("a1"), { name: "Asha" }); await press("Leave it to others"); expect(items()).toEqual(["Leeks, Asha gets it"]);
    await press("I’ll get it instead"); await put(getsKey("a1"), { name: "Ben" }, "me1"); await press("Leave it to others"); expect(items()).toEqual(["Leeks"]);
    team.state.first = () => team.put("shopping", "asha", getsKey("a1"), { name: "Asha" }); await press("Undo"); expect(items()).toEqual(["Leeks, Asha gets it"]);
  });
  it("leaves a thing nobody gets to whoever says first that they get it", async () => {
    await put(lineKey("a1"), thing("Leeks")); await put(lineKey("a2"), thing("Limes", { at: 2 })); await open(); await more("Leeks");
    const said = (id: string) => () => team.put("shopping", "asha", getsKey(id), { name: "Asha" });
    team.state.first = said("a1"); await press("I’ll get it"); expect(items()).toEqual(["Leeks, Asha gets it", "Limes"]); expect(text()).toContain("Someone else just said that they get it.");
  });
  it("leaves the tick to whoever was first", async () => {
    await put(lineKey("a1"), thing("Leeks")); await open(); team.state.first = () => team.put("shopping", "asha", gotKey("a1"), { name: "Asha" });
    await press("Leeks"); expect(items()).toEqual(["x Leeks, Asha got it"]); expect(text()).toContain("Someone got that already.");
  });
  it("offers a thing as a teammate bought it since, when it is taken back that it is not offered", async () => {
    const milk = { name: "Milk", group: "dairy", day: "2026-12-20", times: 1 }, since = { ...milk, day: "2026-12-24", times: 2, amount: "2 l" };
    await put(boughtKey("milk"), milk); await open(); await press("More"); await press("Buy again"); await press("Milk"); await press("Stop offering");
    expect(ids()).toEqual([]); await put(boughtKey("milk"), since); await press("Undo");
    expect(team.all("shopping").map((e) => e.value)).toEqual([since]);
  });
});
