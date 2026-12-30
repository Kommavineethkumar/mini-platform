// @vitest-environment happy-dom
// The dishes a team keeps together: the real page over the real worker, with the team's rooms in memory.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { teamDishKey, wishKey } from "../src/teamDishes";
import worker from "../src/worker";
import { createTeam } from "./teamRoom";

const team = createTeam();
const h = vi.hoisted(() => ({
  host: null as unknown as TestHost, title: "" as string | undefined, collab: undefined as unknown, open: undefined as ((key: string) => void) | undefined, params: undefined as ((p: unknown) => void) | undefined, show: vi.fn(), linkable: vi.fn(), did: vi.fn(), toast: vi.fn(), gone: vi.fn(), refuse: null as string | null,
  listeners: new Map<string, Set<(e: unknown) => void>>(),
}));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => {
    if (h.refuse && action.includes(h.refuse)) throw new Error("Mini is not answering. Try again in a moment.");
    return JSON.parse(JSON.stringify(await h.host.run(worker, action, input)));
  };
  const on = (name: string, fn: (e: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); h.listeners.set(name, set.add(fn)); return () => set.delete(fn); };
  return { mini: {
    call, typed: () => ({ call }), on, cap: async () => ({}), context: { workspace: "acc/ws" }, onViewParams: (fn: (p: unknown) => void) => { h.params = fn; return () => {}; }, ui: { toast: h.toast, setTitle: (_n: string, s?: string) => { h.title = s; } },
    kv: { get: async (key: string) => h.host.kv.get(key) }, get collab() { return h.collab; },
    shared: { show: h.show, did: h.did, gone: h.gone, linkable: h.linkable, onOpen: (fn: (key: string) => void) => { h.open = fn; return () => {}; } },
  } };
});
import { App } from "../src/App";

let root: HTMLElement, restore: () => void;
const settle = async (): Promise<void> => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 15)); }); };
const run = <T = unknown>(action: string, input: unknown): Promise<T> => h.host.run<T>(worker, action, input);
const nameOf = (e: Element): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
/** What can be pressed: with a dialog open, what is in it. */
const controls = (): HTMLElement[] => [...([...document.querySelectorAll("[role=dialog]")].at(-1) ?? document).querySelectorAll<HTMLElement>("button, input, select, [role=menuitem], [role=option]")];
const has = (name: string): boolean => controls().some((e) => nameOf(e) === name);
function find(name: string): HTMLElement {
  const hit = controls().find((e) => nameOf(e) === name) ?? controls().find((e) => nameOf(e).startsWith(name));
  if (!hit) throw new Error(`No control named ${name}. There are: ${controls().map(nameOf).join(" | ")}`);
  return hit;
}
const press = async (name: string): Promise<void> => { const e = find(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
const text = (): string => document.body.textContent ?? "";
const dal = { name: "Dal", serves: 4, ingredients: ["200 g lentils", "2 onions"], steps: ["Wash the lentils.", "Cook them."] };
const put = async (room: string, id: string, value: unknown, by = "asha"): Promise<void> => { await act(async () => { team.put(room, by, id, value); }); await settle(); };
const dish = (id: string, more = {}, by = "Asha"): Promise<void> => put("dishes", teamDishKey(id), { ...dal, who: { id: by.toLowerCase(), name: by }, own: `d_${id}`, ...more });
const wish = (id: string, who: string): Promise<void> => put("dishes", wishKey(id, who.toLowerCase()), { name: who }, who.toLowerCase());
const rows = (): string[] => [...document.querySelectorAll("[data-dish]")].map((r) => { const at = r.querySelector(".wished"); return [r.querySelector(".words")?.textContent, [...(at?.childNodes ?? [])].filter((n) => !(n as Element).classList?.contains("faces")).map((n) => n.textContent).join("")].filter(Boolean).join(": "); });
const own = async (): Promise<string[]> => (await run<{ dishes: { name: string }[] }>("cookbook.dishes.search.v1", {})).dishes.map((d) => d.name);
async function open(side?: "Yours" | "Shared"): Promise<void> { await act(async () => { render(<App />, root); }); await settle(); if (side) await press(side === "Shared" ? "Flat 4" : side); }

beforeEach(() => {
  h.host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = h.host.clock.install();
  team.reset(); team.say(team.scope()); Object.assign(h, { collab: team.collab, title: "", refuse: null }); h.listeners.clear(); h.show.mockClear(); h.linkable.mockClear(); h.did.mockClear(); h.gone.mockClear();
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); });

describe("whose dishes", () => {
  it("says nothing of sharing in a personal workspace, and opens no room", async () => {
    team.say({ ...team.scope(), kind: "personal" });
    await run("cookbook.dish.add.v1", dal);
    await open();
    expect(has("Flat 4")).toBe(false);
    await press("More for Dal");
    expect(has("Share with the team")).toBe(false);
    expect(team.state.opened).toEqual([]);
  });
  it("shares the dishes that are chosen, without notes and tags, and takes them back", async () => {
    await run("cookbook.dish.add.v1", { ...dal, notes: "Mum's way", tags: ["quick"] }); await run("cookbook.dish.add.v1", { name: "Secret soup" });
    await open("Shared");
    expect(text()).toContain("Everyone in Flat 4 can cook them, plan them and say which they would like.");
    await press("Share your dishes");
    await press("Share");
    expect(text()).toContain("Choose a dish to share.");
    expect(text()).toContain("Your notes and tags stay with you.");
    await press("Dal"); await press("Share 1 dish");
    expect(rows()).toEqual(["Dal"]); expect(text()).toContain("From you");
    expect(JSON.stringify(team.all("dishes"))).not.toMatch(/Mum|quick|Secret/);
    expect(await own()).toEqual(["Dal", "Secret soup"]);
    expect(h.title).toBe("1 dish");
    await press("Undo");
    expect(team.all("dishes")).toEqual([]);
  });
  it("tells teammates that dishes were shared or taken off, never which, and nothing of Undo", async () => {
    await run("cookbook.dish.add.v1", dal); await dish("a1");
    await open("Shared");
    const said = () => h.did.mock.calls.map(([w]) => w);
    await press("Share your dishes"); await press("Dal"); await press("Share 1 dish"); await press("Undo");
    expect(said()).toEqual(["shared a dish"]); expect(h.gone).toHaveBeenCalledTimes(1);
    await press("More for Dal"); await press("Take off the shared dishes");
    expect(said()).toEqual(["shared a dish", "took a dish off"]);
    expect(h.gone).toHaveBeenLastCalledWith("dish:a1");
  });
  it("shares one from its own page, and later its newest version in the same place", async () => {
    const { dish: { id } } = await run<{ dish: { id: string } }>("cookbook.dish.add.v1", dal);
    await open("Yours");
    await press("Dal"); await press("More"); await press("Share with the team");
    expect(text()).toContain("Everyone in Flat 4 sees this dish as it is now, with its ingredients and steps.");
    await press("Share");
    expect(text()).toContain("Shared Dal.");
    await run("cookbook.dish.update.v1", { id, serves: 6 });
    await press("More"); await press("Share with the team");
    expect(text()).toContain("It takes the place of the one you shared before.");
    await press("Share");
    expect(team.all("dishes").map((e) => e.value.serves)).toEqual([6]);
    await press("Undo");
    expect(team.all("dishes").map((e) => e.value.serves)).toEqual([4]);
  });
  it("leaves a version that someone changed since when it is undone", async () => {
    await run("cookbook.dish.add.v1", dal);
    await open("Yours");
    await press("More for Dal"); await press("Share with the team"); await press("Share");
    const [e] = team.all("dishes");
    await put("dishes", e?.id ?? "", { ...e?.value, serves: 9 });
    await press("Undo");
    expect(text()).toContain("It was changed again since, so it was left as it is.");
    expect(team.all("dishes")).toHaveLength(1);
  });
  it("opens on the team's when one has none of their own, and tells Mini nothing about one's own", async () => {
    await dish("a1");
    await open();
    expect(rows()).toEqual(["Dal"]);
    expect(h.show).toHaveBeenLastCalledWith({ key: "dishes", title: "Dishes" });
    h.show.mockClear();
    await press("Yours");
    expect(text()).toContain("What is for dinner this week?");
    expect(h.show.mock.calls.every(([what]) => what === null)).toBe(true);
  });
  it("opens what the launcher or a widget names, on the side it belongs to", async () => {
    const mine = await run<{ dish: { id: string } }>("cookbook.dish.add.v1", { name: "Onion tart", steps: ["Bake it."] });
    await dish("a1");
    await open("Yours");
    const on = (e: HTMLElement): boolean => e.matches("[aria-selected=true], [aria-checked=true], [aria-pressed=true]");
    const go = async (params: object) => { await act(async () => { h.params?.(params); }); await settle(); };
    await go({ shared: "dish:a1" }); expect(text()).toContain("Wash the lentils.");
    await go({ dish: mine.dish.id }); expect(text()).toContain("Bake it."); await press("All dishes"); expect(rows()).toEqual(["Onion tart"]);
    await go({ shared: "shopping" }); expect(on(find("Flat 4"))).toBe(true);
    await go({ tab: "shopping" }); expect(on(find("Yours"))).toBe(true);
    await go({ shared: "no such thing" }); expect(text()).not.toContain("Wash the lentils.");
  });
  it("opens one from a teammate's link, and says when it is gone", async () => {
    await dish("a1");
    await open("Yours");
    await act(async () => { h.open?.("dish:a1"); }); await settle();
    expect(text()).toContain("Wash the lentils."); expect(text()).toContain("Shared by Asha");
    expect(h.show).toHaveBeenLastCalledWith({ key: "dish:a1", title: "Dal" });
    await act(async () => { team.drop("dishes", teamDishKey("a1")); }); await settle();
    expect(text()).toContain("This is not among the shared dishes any more");
    await press("Go to the shared dishes");
    expect(text()).toContain("A cookbook for all of you");
  });
});

describe("linked to something in another app", () => {
  const link = async (key: string): Promise<void> => { await act(async () => { h.open?.(key); }); await settle(); };
  it("opens the person's own dish from its link, and tells Mini which one can be linked", async () => {
    const { dish: { id } } = await run<{ dish: { id: string } }>("cookbook.dish.add.v1", { name: "Onion tart", steps: ["Bake it."] });
    await dish("a1");
    await act(async () => { render(<App />, root); });
    expect(text()).not.toContain("Onion tart");
    await link(`mine:${id}`);
    expect(text()).toContain("Bake it.");
    expect(h.linkable).toHaveBeenLastCalledWith({ key: `mine:${id}`, title: "Onion tart" });
    expect(h.show.mock.calls.filter(([item]) => item)).toEqual([]);
    await press("All dishes");
    expect(h.linkable).toHaveBeenLastCalledWith(null);
    await link("dish:a1");
    expect(text()).toContain("Wash the lentils.");
    const [shown] = h.show.mock.lastCall ?? [];
    expect(shown).toMatchObject({ key: "dish:a1" });
    expect(h.linkable).toHaveBeenLastCalledWith(shown);
    await press("The shared dishes");
    expect(h.linkable).toHaveBeenLastCalledWith(null);
  });
  it("says so when it is gone, and never takes one of the team's for it", async () => {
    await dish("a1"); await run("cookbook.dish.add.v1", { name: "Onion tart" });
    await open("Yours");
    await link("mine:a1");
    expect(text()).toContain("That dish is not there any more."); expect(text()).not.toContain("Wash the lentils.");
    expect(rows()).toEqual(["Onion tart"]);
  });
  it("asks before it leaves a dish that is being written", async () => {
    const { dish: { id } } = await run<{ dish: { id: string } }>("cookbook.dish.add.v1", { name: "Onion tart", steps: ["Bake it."] });
    await open("Yours"); await press("Add dish");
    const name = find("Name") as HTMLInputElement;
    await act(async () => { name.value = "Soup"; name.dispatchEvent(new Event("input", { bubbles: true })); }); await settle();
    await link(`mine:${id}`);
    expect(text()).toContain("Leave without saving?"); expect(text()).not.toContain("Bake it.");
    await press("Discard");
    expect(text()).toContain("Bake it.");
  });
});

describe("saying what one would like", () => {
  it("shows it beside what others said, and takes it back", async () => {
    await dish("a1"); await wish("a1", "Asha");
    await open("Shared");
    expect(rows()).toEqual(["Dal: Asha would like this"]);
    await press("I’d like Dal");
    expect(rows()).toEqual(["Dal: You and Asha would like this"]);
    expect(team.all("dishes").find((e) => e.id === wishKey("a1", "me1"))?.value).toEqual({ name: "Ben" });
    expect(has("I’d like Dal")).toBe(false);
    const button = find("Take back your wish for Dal"); button.focus();
    await press("Take back your wish for Dal");
    expect(document.activeElement).toBe(find("I’d like Dal"));
    expect(rows()).toEqual(["Dal: Asha would like this"]);
    await press("Undo");
    expect(rows()).toEqual(["Dal: You and Asha would like this"]);
  });
  it("puts it first for whoever plans the shared week, and is met once it is planned", async () => {
    await run("cookbook.dish.add.v1", { name: "Apple pie" }); await dish("a1"); await dish("a2", { name: "Beans" }); await wish("a1", "Asha");
    await open(); await press("This week"); await press("Flat 4"); await press("Plan something for tomorrow");
    expect([...document.querySelectorAll("[role=option] .words")].map((e) => e.textContent)).toEqual(["Dal", "Beans", "Apple pie"]);
    await press("Dal");
    expect(text()).not.toContain("sees this dish as it is now");
    await press("Add to plan");
    expect(team.all("dinners").find((e) => e.id.startsWith("d:"))?.value).toMatchObject({ name: "Dal", from: "a1", serves: 4 });
    await press("Dishes");
    expect(rows()).toEqual(["Beans", "Dal: Planned for tomorrow"]);
    expect(has("I’d like Dal")).toBe(false);
  });
  it("says when it was last planned, in the list, on its page and where someone plans", async () => {
    await dish("a1"); await dish("a2", { name: "Beans" }); await wish("a2", "Asha");
    for (const [id, name] of [["a1", "Dal"], ["a2", "Beans"]]) await put("dinners", `d:${id}p`, { name, date: "2026-12-23", at: 1, serves: 4, from: id });
    await open("Shared");
    expect(document.querySelector("[data-dish=a1]")?.textContent).toMatch(/From Asha · ,? ?Last planned yesterday/);
    await press("Dal"); expect(text()).toContain("Shared by Asha. Last planned yesterday");
    await press("The shared dishes"); await press("This week"); await press("Flat 4"); await press("Plan something for tomorrow");
    const options = [...document.querySelectorAll("[role=option]")].map((e) => e.textContent ?? "");
    // Someone who would like it counts for more.
    expect(options.map((o) => o.includes("Last planned yesterday"))).toEqual([false, true]); expect(options[0]).toContain("Asha would like this");
  });
  it("is met too when whoever shared the dish plans their own", async () => {
    await run("cookbook.dish.add.v1", dal);
    await open("Yours");
    await press("More for Dal"); await press("Share with the team"); await press("Share");
    const id = team.all("dishes")[0]?.id.slice(2) ?? "";
    await wish(id, "Asha");
    await press("Yours"); await press("More for Dal"); await press("Plan for a day"); await press("Shared week"); await press("Add to plan");
    await press("Flat 4");
    expect(rows()).toEqual(["Dal: Planned for today"]);
  });
});

describe("one of the team's dishes", () => {
  it("is cooked from, planned for the shared week only, and kept among one's own", async () => {
    await dish("a1");
    await open(); await press("Dal");
    expect(document.querySelector("ol")?.getAttribute("role")).toBe("list");
    const said = (): string[] => [...document.querySelectorAll('[role="status"]')].map((e) => e.textContent ?? "").filter(Boolean);
    expect(said()).toEqual([]);
    await act(async () => { const n = document.querySelector<HTMLInputElement>("input[type=number]"); if (n) { n.value = "9"; n.dispatchEvent(new Event("input", { bubbles: true })); } }); await settle();
    expect(said()).toEqual(["Ingredients are for 9 now"]);
    await press("Plan");
    expect(has("Your week")).toBe(false);
    await press("Add to plan");
    expect(team.all("dinners").some((e) => e.id.startsWith("d:"))).toBe(true);
    await press("More"); await press("Save to your dishes");
    expect(await own()).toEqual(["Dal"]);
    await press("Cook");
    expect(text()).toContain("Wash the lentils.");
    await press("Stop cooking");
    expect(text()).toContain("Shared by Asha");
  });
  it("comes off with a way back, and the wishes come back with it", async () => {
    await dish("a1"); await wish("a1", "Asha");
    await open("Shared"); await press("Dal"); await press("More"); await press("Take off the shared dishes");
    expect(text()).toContain("Took Dal off the shared dishes."); expect(rows()).toEqual([]);
    await press("Undo");
    expect(rows()).toEqual(["Dal: Asha would like this"]);
  });
});

describe("when the dishes cannot be changed or reached", () => {
  it("lets a viewer read, cook and keep them, and offers nothing else", async () => {
    team.say(team.scope({ role: "viewer" }));
    const who = vi.fn(); Object.assign(team.collab, { who });
    await run("cookbook.dish.add.v1", { name: "Soup" }); await dish("a1");
    await open("Shared");
    expect(text()).toContain("You can look at these dishes but not change them.");
    await press("Ask for access…");
    expect(who).toHaveBeenCalledWith({ ask: true });
    expect(has("Share your dishes")).toBe(false); expect(has("I’d like Dal")).toBe(false);
    await press("More for Dal");
    expect(["Save to your dishes", "Plan for a day", "Take off the shared dishes"].map(has)).toEqual([true, false, false]);
  });
  it("says so when they are offline or cannot be reached, and keeps a dish that could not be shared", async () => {
    await run("cookbook.dish.add.v1", dal);
    await open("Shared"); await press("Share your dishes"); await press("Dal");
    await act(async () => { team.setStatus("offline"); }); await settle();
    expect(text()).toContain("You are offline. Share it when you are back online.");
    expect((find("Share 1 dish") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { team.setStatus("live"); }); await settle();
    team.state.refuse = Object.assign(new Error("entry refused"), { code: "x", collabCode: "collab_forbidden" });
    await press("Share 1 dish");
    expect(text()).toContain("You can look at this cookbook but not change it.");
    expect(await own()).toEqual(["Dal"]);
  });
  it("shows the way to one's own when the team cannot be reached", async () => {
    team.state.unreachable = true;
    await open("Shared");
    expect(text()).toContain("The shared dishes show here once it can. Your own are under Yours.");
  });
  it("refuses more dishes than the team can keep", async () => {
    await run("cookbook.dish.add.v1", { name: "Soup" });
    await act(async () => { for (let i = 0; i < 200; i++) team.put("dishes", "asha", teamDishKey(`a${i}`), { ...dal, name: `Dish ${i}`, who: { id: "asha", name: "Asha" }, own: `d${i}` }); });
    await open("Shared"); await press("Share your dishes"); await press("Soup"); await press("Share 1 dish");
    expect(text()).toContain("The team can keep up to 200 dishes together. Take some off first.");
    expect(team.all("dishes")).toHaveLength(200);
  });
});

it("the shared dishes are one stop for Tab, with the arrows, Home and End between them, wish and menu as well", async () => {
  const boxes = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  for (const name of ["Aloo", "Baingan", "Chole", "Dal"]) await dish(name.toLowerCase(), { name });
  await open("Shared");
  const stops = () => [...document.querySelectorAll<HTMLElement>(".rows button")].filter((b) => b.tabIndex === 0);
  const key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
  const at = () => nameOf(document.activeElement ?? document.body);
  expect(new Set(stops().map((b) => b.closest("li"))).size).toBe(1);
  find("I’d like Aloo").focus();
  await key("ArrowDown");
  expect(at()).toBe("I’d like Baingan");
  await key("End");
  expect(at()).toBe("I’d like Dal");
  expect(new Set(stops().map((b) => b.closest("li"))).size).toBe(1);
  expect(stops()).toContain(document.activeElement);
  await key("Home");
  expect(at()).toBe("I’d like Aloo");
  boxes.mockRestore();
});

describe("two people at the shared dishes in the same moment", () => {
  const off = async (): Promise<void> => { await press("Dal"); await press("More"); await press("Take off the shared dishes"); };
  const newer = { name: "Dal", serves: 9, ingredients: ["900 g lentils"], steps: [], who: { id: "asha", name: "Asha" }, own: "x1" };
  const now = () => team.all("dishes").find((e) => e.id === teamDishKey("a1"))?.value;
  it("does not take off a dish that its owner shares anew just then", async () => {
    await dish("a1"); await open("Shared"); team.state.first = () => team.put("dishes", "asha", teamDishKey("a1"), newer);
    await off(); expect(text()).toContain("Someone else just changed this."); expect(now()).toEqual(newer);
  });
  it("leaves the newer version alone when taking it off is taken back", async () => {
    await dish("a1"); await open("Shared"); await off(); await act(async () => team.put("dishes", "asha", teamDishKey("a1"), newer)); await settle();
    await press("Undo"); expect(text()).toContain("It was changed again since, so it was left as it is."); expect(now()).toEqual(newer);
  });
  it("brings the wishes back too when another dish was shared before Undo", async () => {
    await dish("a1"); await wish("a1", "Asha"); await run("cookbook.dish.add.v1", { name: "Soup" }); await open("Shared"); await off();
    await press("Share your dishes"); await press("Soup"); await press("Share 1 dish");
    expect(team.all("dishes").map((e) => e.id)).toContain(wishKey("a1", "asha"));
  });
  it("does not take the place of a note that is being written", async () => {
    const { dish: { id } } = await run<{ dish: { id: string } }>("cookbook.dish.add.v1", { ...dal, steps: ["Cook it."] }); await dish("a1");
    await open("Yours"); await press("Dal"); await press("Cook"); await press("Finish"); await press("Add a note");
    const note = document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea');
    if (!note) throw new Error("no note to write in");
    await act(async () => { note.value = "Less salt"; note.dispatchEvent(new Event("input", { bubbles: true })); });
    for (const from of [() => h.open?.("dish:a1"), () => h.open?.(`mine:${id}`), () => h.params?.({ tab: "shopping" })]) {
      h.toast.mockClear();
      await act(async () => { from(); }); await settle();
      expect(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')?.value).toBe("Less salt");
      expect(h.toast).toHaveBeenCalledWith("Finish or close what is open in Cookbook first.");
    }
  });
});
