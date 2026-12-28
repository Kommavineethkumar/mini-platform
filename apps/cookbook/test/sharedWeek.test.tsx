// @vitest-environment happy-dom
// The week in a team workspace: the real page over the real worker, with the team's rooms in memory.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { eaterKey } from "../src/notEaten";
import { bringKey, cookKey, dinnerKey, dishKey, eatKey, haveKey, leftKey, shoppedKey, thanksKey } from "../src/dinners";
import { getsKey } from "../src/shared";
import { teamDishKey, wishKey } from "../src/teamDishes";
import worker from "../src/worker";
import { fakeSchedule } from "./schedule";
import { createTeam } from "./teamRoom";

const team = createTeam();
const h = vi.hoisted(() => ({
  host: null as unknown as TestHost, title: "" as string | undefined, collab: undefined as unknown, open: undefined as ((key: string) => void) | undefined, show: vi.fn(), linkable: vi.fn(), did: vi.fn(), refuse: null as string | null, settings: {} as Record<string, unknown>,
  listeners: new Map<string, Set<(e: unknown) => void>>(),
}));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => {
    if (h.refuse && action.includes(h.refuse)) throw new Error("Mini is not answering. Try again in a moment.");
    return JSON.parse(JSON.stringify(await h.host.run(worker, action, input)));
  };
  const on = (name: string, fn: (e: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); h.listeners.set(name, set.add(fn)); return () => set.delete(fn); };
  return { mini: {
    call, typed: () => ({ call }), on, cap: (c: string, op: string, args: unknown) => h.host.ctx.cap(c, op, args), get settings() { return h.settings; }, updateSettings: async (patch: object) => { h.settings = { ...h.settings, ...patch }; }, context: { workspace: "acc/ws" }, onViewParams: () => () => {}, ui: { setTitle: (_n: string, s?: string) => { h.title = s; } },
    kv: { get: async (key: string) => h.host.kv.get(key) }, get collab() { return h.collab; },
    shared: { show: h.show, did: h.did, linkable: h.linkable, onOpen: (fn: (key: string) => void) => { h.open = fn; return () => {}; } },
  } };
});
import { App } from "../src/App";

let root: HTMLElement, mini: ReturnType<typeof fakeSchedule>, restore: () => void;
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
const write = async (name: string, value: string): Promise<void> => { const e = find(name) as HTMLInputElement; await act(async () => { e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); };
const text = (): string => document.body.textContent ?? "";
const meals = (): string[] => [...document.querySelectorAll(".day")].flatMap((d) => [...d.querySelectorAll(".meal-main")].map((m) => `${d.getAttribute("aria-label")?.split(" ")[0]}: ${[...m.children].map((c) => [...c.childNodes].filter((n) => !(n as Element).classList?.contains("faces")).map((n) => n.textContent).join("")).join(", ")}`));
const mine = async (): Promise<string[]> => (await run<{ days: { meals: { name: string }[] }[] }>("cookbook.week.get.v1", {})).days.flatMap((d) => d.meals.map((m) => m.name));
const TODAY = "2026-12-24", dal = { name: "Dal", serves: 4, ingredients: ["200 g lentils", "2 onions", "salt"], steps: ["Wash the lentils.", "Cook them."] };
const put = async (id: string, value: unknown, by = "asha"): Promise<void> => { await act(async () => { team.put("dinners", by, id, value); }); await settle(); };
const dinner = async (id: string, name: string, more = {}, dish?: object): Promise<void> => { await put(dinnerKey(id), { name, date: TODAY, at: 1, ...more }); if (dish) await put(dishKey(id), dish); };
const ids = (): string[] => team.all("dinners").map((e) => e.id).sort();
const key = async (k: string, more = {}): Promise<void> => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(); };
async function open(side: "Yours" | "Shared" = "Shared"): Promise<void> { await act(async () => { render(<App />, root); }); await settle(); await press("This week"); if (side === "Shared") await press("Flat 4"); }

beforeEach(() => {
  mini = fakeSchedule(); h.settings = {};
  h.host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), caps: mini.caps }); restore = h.host.clock.install();
  team.reset(); team.say(team.scope()); Object.assign(h, { collab: team.collab, title: "", refuse: null }); h.listeners.clear(); h.show.mockClear(); h.did.mockClear();
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); });

describe("whose week", () => {
  it("says nothing of sharing in a personal workspace, and opens no room", async () => {
    team.say({ ...team.scope(), kind: "personal" });
    await run("cookbook.week.plan.v1", { text: "Leftovers" });
    await open("Yours");
    expect(has("Flat 4")).toBe(false); expect(has("I’ll cook Leftovers")).toBe(false);
    expect(team.state.opened).toEqual([]);
  });
  it("plans one of your dishes on the shared week, says what the others see, and takes it back", async () => {
    await run("cookbook.dish.add.v1", { ...dal, notes: "Mum's way" });
    await open();
    expect(text()).toContain("Everyone in Flat 4 can plan a dinner here and say when they cook.");
    await press("Plan something for tomorrow");
    await press("Dal");
    expect(text()).toContain("Everyone in Flat 4 sees this dish as it is now, with its ingredients and steps. Your notes stay with you.");
    await press("Add to plan");
    expect(meals()).toEqual(["Friday: Dal, for 4"]);
    expect(JSON.stringify(team.all("dinners"))).not.toContain("Mum");
    expect(await mine()).toEqual([]);
    expect(h.show).toHaveBeenLastCalledWith({ key: "dinners", title: "Dinners" });
    await press("Undo");
    expect(ids()).toEqual([]);
  });
  it("lets a dish go on either week from its own page, on yours unless the shared one is chosen", async () => {
    await run("cookbook.dish.add.v1", dal);
    await act(async () => { render(<App />, root); }); await settle();
    await press("Dal"); await press("Plan"); await press("Add to plan");
    expect(await mine()).toEqual(["Dal"]); expect(ids()).toEqual([]);
    await press("Plan"); await press("Shared week"); await press("Add to plan");
    expect(await mine()).toEqual(["Dal"]); expect(ids()).toHaveLength(2);
  });
  it("tells Mini nothing about one's own week", async () => {
    await run("cookbook.week.plan.v1", { text: "Leftovers" });
    await open("Yours");
    expect(h.show.mock.calls.every(([what]) => what === null)).toBe(true);
  });
  it("opens the shared week, or one dinner of it, from a teammate's link", async () => {
    await dinner("a1", "Dal", { serves: 4 }, dal);
    await act(async () => { render(<App />, root); }); await settle();
    await act(async () => { h.open?.("dinners"); }); await settle();
    expect(meals()).toEqual(["Thursday: Dal, for 4"]);
    await act(async () => { h.open?.("dinner:a1"); }); await settle();
    expect(text()).toContain("Wash the lentils.");
    expect(h.show).toHaveBeenLastCalledWith({ key: "dinner:a1", title: "Dal" });
    await act(async () => { h.open?.("dinner:nope"); }); await settle();
    expect(text()).toContain("This is not on the shared week any more");
  });
});

describe("who cooks", () => {
  it("offers it while nobody does, shows who says so, and lets go of it", async () => {
    await dinner("a1", "Dal", { serves: 4 }, dal); await dinner("a2", "Eating out", { date: "2026-12-26" });
    await open();
    expect(has("I’ll cook Eating out")).toBe(false);
    await press("I’ll cook Dal");
    expect(meals()).toEqual(["Thursday: Dal, for 4, You cook", "Saturday: Eating out"]);
    expect(team.all("dinners").find((e) => e.id === cookKey("a1", "me1"))?.value).toEqual({ name: "Ben" });
    expect(has("I’ll cook Dal")).toBe(false);
    await press("More for Dal"); await press("Let someone else cook");
    expect(meals()[0]).toBe("Thursday: Dal, for 4");
    await press("Undo");
    expect(meals()[0]).toBe("Thursday: Dal, for 4, You cook");
  });
  it("lets two cook together", async () => {
    await dinner("a1", "Dal"); await put(cookKey("a1", "asha"), { name: "Asha" });
    await open();
    expect(meals()).toEqual(["Thursday: Dal, Asha cooks"]);
    await press("More for Dal"); await press("Cook together");
    expect(meals()).toEqual(["Thursday: Dal, You and Asha cook"]);
  });
  it("does not ask who cooked a day that is over", async () => {
    await dinner("a1", "Dal", { date: "2026-12-20" });
    await open(); await press("Seven days earlier");
    expect(meals()).toEqual(["Sunday: Dal"]);
    expect(has("I’ll cook Dal")).toBe(false);
  });
});

describe("who eats along", () => {
  const word = (name: string, yes: boolean) => ({ name, date: TODAY, in: yes }), pressed = (name: string) => find(name).getAttribute("aria-pressed");
  it("asks once someone cooks, and takes the word back with the same button", async () => {
    await dinner("a1", "Dal", { serves: 2 }, dal);
    await open();
    expect(has("I’m in for Dal")).toBe(false);
    await put(cookKey("a1", "asha"), { name: "Asha" }); await put(eatKey("a1", "kim"), word("Kim", false), "kim");
    expect(meals()).toEqual(["Thursday: Dal, for 2, Asha cooks, Kim is not in"]);
    expect(pressed("I’m in for Dal")).toBe("false");
    await press("I’m in for Dal");
    expect(meals()).toEqual(["Thursday: Dal, for 2, Asha cooks, You are in, Kim is not"]);
    expect(team.all("dinners").find((e) => e.id === eatKey("a1", "me1"))?.value).toEqual({ name: "Ben", date: TODAY, in: true });
    expect(pressed("I’m in for Dal")).toBe("true"); expect(nameOf(document.activeElement as Element)).toBe("I’m in for Dal");
    expect(text()).toContain("You are in for Dal, today.");
    await press("I’m in for Dal");
    expect(meals()).toEqual(["Thursday: Dal, for 2, Asha cooks, Kim is not in"]); expect(ids()).not.toContain(eatKey("a1", "me1"));
    await press("Undo");
    expect(pressed("I’m in for Dal")).toBe("true");
  });
  it("takes a no from the menu, with Undo", async () => {
    await dinner("a1", "Dal"); await put(cookKey("a1", "asha"), { name: "Asha" });
    await open(); await press("More for Dal"); await press("Not this time");
    expect(meals()).toEqual(["Thursday: Dal, Asha cooks, You are not in"]);
    await press("More for Dal"); expect(has("Not this time")).toBe(false); await key("Escape");
    await press("Undo");
    expect(meals()).toEqual(["Thursday: Dal, Asha cooks"]);
  });
  it("can be said before anyone cooks, and whoever cooks is not asked", async () => {
    await dinner("a1", "Dal");
    await open(); await press("More for Dal"); await press("I’m in");
    expect(meals()).toEqual(["Thursday: Dal, You are in"]);
    await press("I’ll cook Dal");
    expect(meals()).toEqual(["Thursday: Dal, You cook"]); expect(has("I’m in for Dal")).toBe(false);
    await press("More for Dal"); expect(has("Not this time")).toBe(false);
  });
  it("asks for a day out, where nobody cooks", async () => {
    await dinner("a1", "Eating out");
    await open(); await press("I’m in for Eating out");
    expect(meals()).toEqual(["Thursday: Eating out, You are in"]);
  });
  it("asks again when the dinner moves to another day, and remembers when it comes back", async () => {
    await dinner("a1", "Dal"); await put(cookKey("a1", "asha"), { name: "Asha" }); await put(eatKey("a1", "kim"), word("Kim", true), "kim");
    await open();
    await act(async () => { document.querySelector<HTMLElement>(".meal-main")?.focus(); });
    await key("ArrowDown", { altKey: true });
    expect(meals()).toEqual(["Friday: Dal, Asha cooks"]);
    await press("Undo");
    expect(meals()).toEqual(["Thursday: Dal, Asha cooks, Kim is in"]);
  });
  it("tells whoever sets the servings how many are in", async () => {
    await dinner("a1", "Dal", { serves: 1 }, dal); await put(cookKey("a1", "asha"), { name: "Asha" }); await put(eatKey("a1", "kim"), word("Kim", true), "kim");
    await open(); await press("More for Dal"); await press("Change servings");
    expect(text()).toContain("2 people are in so far.");
  });
  it("does not ask about a day that is over", async () => {
    await dinner("a1", "Dal", { date: "2026-12-20" }); await put(cookKey("a1", "asha"), { name: "Asha" });
    await open(); await press("Seven days earlier");
    expect(has("I’m in for Dal")).toBe(false);
    await press("More for Dal"); expect(has("Not this time")).toBe(false);
  });
  it("says so when it did not work", async () => {
    await dinner("a1", "Dal"); await put(cookKey("a1", "asha"), { name: "Asha" });
    await open(); const button = find("I’m in for Dal"); await act(async () => { team.drop("dinners", dinnerKey("a1")); button.click(); }); await settle();
    expect(text()).toContain("That is not on the shared week any more."); expect(ids()).not.toContain(eatKey("a1", "me1"));
  });
});

describe("when it is ready", () => {
  it("is said by whoever cooks, read by everyone, changed when it gets later, and taken back", async () => {
    await dinner("a1", "Dal"); await put(cookKey("a1", "me1"), { name: "Ben" }, "me1"); await open(); const row = (): string => meals()[0] ?? "";
    await press("More for Dal"); await press("Say when it is ready");
    expect(text()).toContain("Everyone in Flat 4 sees this."); expect(has("Give no time")).toBe(false);
    expect((find("About") as HTMLInputElement).value).toBe("19:00"); await write("About", ""); await press("Save"); expect(text()).toContain("Give a time, like 19:30.");
    expect([find("About").getAttribute("aria-invalid"), find("About").getAttribute("aria-describedby")]).toEqual(["true", expect.stringContaining("ready-says")]);
    await press("7:30"); await press("Save");
    expect(row()).toMatch(/^Thursday: Dal, You cook, ready about 7:30\sPM$/); expect(text()).toMatch(/Dal, today: ready about 7:30\sPM\./);
    expect(team.all("dinners").find((e) => e.id === cookKey("a1", "me1"))?.value).toEqual({ name: "Ben", ready: "19:30" });
    await press("More for Dal"); await press("Change when it is ready"); await write("About", "19:45"); await press("Save");
    expect(row()).toMatch(/ready about 7:45\sPM$/); await press("Undo"); expect(row()).toMatch(/ready about 7:30\sPM$/);
    await press("More for Dal"); await press("Change when it is ready"); await press("Give no time"); expect(row()).toBe("Thursday: Dal, You cook");
  });
  it("comes back with the cook when letting someone else cook is undone", async () => {
    await dinner("a1", "Dal"); await put(cookKey("a1", "me1"), { name: "Ben", ready: "19:30" }, "me1"); await open();
    await press("More for Dal"); await press("Let someone else cook"); expect(meals()).toEqual(["Thursday: Dal"]);
    await press("Undo"); expect(meals()[0]).toMatch(/You cook, ready about 7:30\sPM$/);
  });
  it("is not asked of someone who does not cook it, and a time that cannot be saved stays in the field", async () => {
    await dinner("a1", "Dal"); await put(cookKey("a1", "asha"), { name: "Asha", ready: "19:00" }); await open();
    expect(meals()[0]).toMatch(/Asha cooks, ready about 7:00\sPM/); await press("More for Dal"); expect(has("Say when it is ready") || has("Change when it is ready")).toBe(false);
    await press("Cook together"); await press("More for Dal"); await press("Change when it is ready"); await write("About", "20:00");
    team.state.refuse = Object.assign(new Error("No."), { code: "collab_unavailable" }); await press("Save");
    expect((find("About") as HTMLInputElement).value).toBe("20:00"); expect(meals()[0]).toMatch(/7:00\sPM/);
    team.state.refuse = undefined; h.did.mockClear(); await press("Save"); expect(h.did.mock.calls).toEqual([["said when a dinner is ready"]]);
  });
});

describe("guests at a shared dinner", () => {
  const row = (): string => document.querySelector('[data-meal="a1"]')?.textContent ?? "";
  it("are counted for everyone, with who brings them in too, and say when it is for fewer", async () => {
    await dinner("a1", "Dal", { serves: 3 }, dal); await put(cookKey("a1", "asha"), { name: "Asha" }); await open();
    await press("More for Dal"); await press("Bring guests");
    expect(text()).toContain("Everyone here sees how many come, not who."); expect(text()).toContain("You are in too, then."); expect(has("No guests")).toBe(false);
    await write("Guests", "0"); await press("Save"); expect(text()).toContain("Choose a whole number from 1 to 500."); expect(team.all("dinners").some((e) => e.id.startsWith("e:"))).toBe(false);
    await write("Guests", "2"); await press("Save");
    expect(text()).toContain("You bring 2 guests to Dal, today."); expect(row()).toContain("You are in, 2 guests come too"); expect(row()).toContain("4 people are in, and it is for 3");
    expect(document.activeElement?.closest("[data-meal]")?.getAttribute("data-meal")).toBe("a1");
    await press("More for Dal"); await press("Change servings"); expect(text()).toContain("4 people are in so far."); await write("For how many", "4"); await press("Save"); expect(row()).not.toContain("and it is for");
    await press("More for Dal"); await press("Change your guests"); expect((find("Guests") as HTMLInputElement).value).toBe("2"); await press("No guests");
    expect(row()).toContain("You are in"); expect(row()).not.toContain("guest");
    await press("Undo"); expect(row()).toContain("You are in, 2 guests come too");
  });
  it("make it one press for whoever cooks to make enough, and its shopping says for how many that was", async () => {
    await dinner("a1", "Dal", { serves: 2 }, dal); await put(cookKey("a1", "me1"), { name: "Ben" }, "me1"); await open();
    expect(has("Make Dal for 3")).toBe(false); await press("Add this week to shopping"); await press("Add 1 dish"); expect(row()).toContain("Added to shopping"); expect(row()).not.toContain("shopping for");
    await put(eatKey("a1", "kim"), { name: "Kim", date: TODAY, in: true, guests: 1 }, "kim"); expect(row()).toContain("3 people are in, and it is for 2");
    // It is in the row already, so the menu does not say it again.
    await press("More for Dal"); expect(text()).toContain("Change servings"); expect(has("Make it for 3")).toBe(false); await press("More for Dal");
    await press("Make Dal for 3"); expect(row()).toContain("for 3"); expect(row()).not.toContain("and it is for"); expect(row()).toContain("Added to shopping for 2"); expect(has("Make Dal for 3")).toBe(false);
    expect(document.activeElement?.closest("[data-meal]")?.getAttribute("data-meal")).toBe("a1");
    await press("Undo"); expect(row()).toContain("3 people are in, and it is for 2");
  });
  it("let anyone else make it enough from the menu, and say what went wrong", async () => {
    await dinner("a1", "Dal", { serves: 1 }, dal); await put(cookKey("a1", "asha"), { name: "Asha" }); await put(eatKey("a1", "kim"), { name: "Kim", date: TODAY, in: true }, "kim"); await open();
    expect(has("Make Dal for 2")).toBe(false); await press("More for Dal");
    // The menu stays short enough to read.
    expect(has("Say thanks")).toBe(false); expect(document.querySelectorAll("[role=menuitem]").length).toBeLessThanOrEqual(10);
    team.state.refuse = Object.assign(new Error("No."), { code: "collab_unavailable" }); await press("Make it for 2"); expect(row()).toContain("2 people are in, and it is for 1");
    team.state.refuse = undefined; await press("More for Dal"); await press("Make it for 2"); expect(row()).not.toContain("and it is for");
    await press("More for Dal"); expect(text()).toContain("Change servings"); expect(has("Make it for 2")).toBe(false);
  });
  it("of whoever cooks come without a word that they are in", async () => {
    await dinner("a1", "Dal"); await put(cookKey("a1", "me1"), { name: "Ben" }, "me1"); await open();
    await press("More for Dal"); await press("Bring guests"); expect(text()).not.toContain("You are in too, then."); await press("Save");
    expect(row()).toContain("You cook"); expect(row()).toContain("1 guest comes too"); expect(row()).not.toContain("You are in");
    await press("More for Dal"); await press("Change your guests"); await press("No guests"); expect(team.all("dinners").some((e) => e.id.startsWith("e:"))).toBe(false);
  });
  it("are not asked for on a day that is over, nor by someone who can only look", async () => {
    await dinner("a1", "Dal"); await put(eatKey("a1", "kim"), { name: "Kim", date: TODAY, in: true, guests: 2 }, "kim"); team.say(team.scope({ role: "viewer" })); await open();
    expect(row()).toContain("Kim is in, 2 guests come too"); expect(has("More for Dal")).toBe(false);
  });
});

describe("what is left over", () => {
  const lines = (): string[] => [...document.querySelectorAll(".lines-up .line-text")].map((e) => e.textContent ?? "");
  it("is said from today's dinner, changed, and gone when nothing is left", async () => {
    await dinner("a1", "Dal"); await open(); expect(lines()).toEqual([]);
    await press("More for Dal"); await press("Say what is left over");
    expect(text()).toContain("Everyone in Flat 4 sees it above the week until 3 days after the dinner"); expect(has("Nothing left")).toBe(false);
    await write("Portions", "0"); await press("Save"); expect(text()).toContain("Choose a whole number from 1 to 1000.");
    await write("Portions", "3"); await press("Save");
    expect(lines()).toEqual(["Dal from today: 3 portions left over"]); expect(text()).toContain("Dal, today: 3 portions left over.");
    await press("Change what is left of Dal"); expect((find("Portions") as HTMLInputElement).value).toBe("3"); await write("Portions", "2"); await press("Save"); expect(lines()).toEqual(["Dal from today: 2 portions left over"]);
    await press("Undo"); expect(lines()).toEqual(["Dal from today: 3 portions left over"]);
    await press("More for Dal"); await press("Change what is left over"); await press("Nothing left"); expect(lines()).toEqual([]);
    expect(document.activeElement?.tagName).toBe("BUTTON"); await press("Undo"); expect(lines()).toEqual(["Dal from today: 3 portions left over"]);
  });
  it("of yesterday's dinner is still offered, and says who has some; the last portion goes to one person", async () => {
    await dinner("a1", "Dal", { date: "2026-12-23" }); await put(leftKey("a1"), { portions: 2, date: "2026-12-23", said: "x" }); await put(haveKey("a1", "kim"), { name: "Kim", said: "x" }, "kim"); await open();
    expect(lines()).toEqual(["Dal from yesterday: 1 portion left over, Kim has one"]); h.did.mockClear();
    await press("I’ll have some Dal"); expect(lines()).toEqual(["Dal from yesterday: you and Kim have what was left"]);
    expect(team.all("dinners").find((e) => e.id === haveKey("a1", "me1"))?.value).toEqual({ name: "Ben", said: "x" }); expect(h.did.mock.calls).toEqual([["has some of what was left over"]]);
    expect(nameOf(document.activeElement as Element)).toBe("Leave Dal for someone else"); await press("Leave Dal for someone else"); expect(lines()).toEqual(["Dal from yesterday: 1 portion left over, Kim has one"]);
    const button = find("I’ll have some Dal"); await act(async () => { team.put("dinners", "asha", haveKey("a1", "asha"), { name: "Asha", said: "x" }); button.click(); }); await settle();
    expect(text()).toContain("Someone else has the last of it."); expect(ids()).not.toContain(haveKey("a1", "me1")); expect(lines()).toEqual([]);
  });
  it("stays with whoever took it since, when leaving it to others is taken back", async () => {
    await dinner("a1", "Dal", { date: "2026-12-23" }); await put(leftKey("a1"), { portions: 1, date: "2026-12-23", said: "x" }); await put(haveKey("a1", "me1"), { name: "Ben", said: "x" }, "me1"); await open();
    await press("Leave Dal for someone else"); await put(haveKey("a1", "kim"), { name: "Kim", said: "x" }, "kim"); await press("Undo");
    expect(text()).toContain("Someone else has the last of it."); expect(ids()).not.toContain(haveKey("a1", "me1"));
  });
  it("says who was first when two take the last of it, or say what is left, in the same moment", async () => {
    await dinner("a1", "Dal"); await put(leftKey("a1"), { portions: 1, date: TODAY, said: "x" }); await open(); const left = () => team.all("dinners").find((e) => e.id === leftKey("a1"))?.value.portions;
    team.state.first = () => team.put("dinners", "kim", haveKey("a1", "kim"), { name: "Kim", said: "x" }); await press("I’ll have some Dal");
    expect(text()).toContain("Someone else has the last of it."); expect(ids()).not.toContain(haveKey("a1", "me1"));
    team.state.first = () => team.put("dinners", "kim", leftKey("a1"), { portions: 4, date: TODAY, said: "x" });
    await press("More for Dal"); await press("Change what is left over"); await write("Portions", "2"); await press("Save"); expect(left()).toBe(4);
    await press("Save"); expect(left()).toBe(2); team.put("dinners", "kim", leftKey("a1"), { portions: 5, date: TODAY, said: "x" }); await settle(); await press("Undo"); expect(left()).toBe(5);
  });
  it("of a dinner for many is taken by the portion, for oneself or for somewhere else", async () => {
    await dinner("a1", "Dal"); await put(leftKey("a1"), { portions: 35, date: TODAY, said: "x" }); await open(); const mine = () => team.all("dinners").find((e) => e.id === haveKey("a1", "me1"))?.value;
    expect(has("I’ll have some Dal")).toBe(false); await press("Take some Dal"); expect(text()).toContain("35 portions left over. Everyone in Flat 4 sees who takes some."); expect(has("Take none")).toBe(false);
    await press("Save"); expect(text()).toContain("Choose a whole number from 1 to 35."); await write("Portions", "36"); await press("Save"); expect(mine()).toBeUndefined();
    await write("Portions", "20"); await write("Where they go", " Night  shelter "); await press("Save");
    expect(mine()).toEqual({ name: "Ben", said: "x", n: 20, to: "Night shelter" }); expect(lines()).toEqual(["Dal from today: 15 portions left over, you have 20 for Night shelter"]); expect(text()).toContain("You have 20 portions of Dal for Night shelter.");
    await press("Undo"); expect(mine()).toBeUndefined(); await press("Take some Dal"); await write("Portions", "20"); await press("Save");
    // Kim takes ten in the same moment, and was first: what is asked for is not there any more.
    await press("Change what you take of Dal"); expect(text()).toContain("35 portions with yours."); await write("Portions", "30"); team.state.first = () => team.put("dinners", "kim", haveKey("a1", "kim"), { name: "Kim", said: "x", n: 10 }); await press("Save");
    expect(text()).toContain("Only 25 portions are left."); expect(mine()).toMatchObject({ n: 20 });
    await press("Take none"); expect(mine()).toBeUndefined(); expect(text()).toContain("Your 20 portions of Dal are for someone else.");
  });
  it("counts nobody from the time before when it is said again", async () => {
    await dinner("a1", "Dal"); await put(haveKey("a1", "kim"), { name: "Kim", said: "x" }, "kim"); await open();
    await press("More for Dal"); await press("Say what is left over"); await press("Save"); expect(lines()).toEqual(["Dal from today: 1 portion left over"]);
  });
  it("is not asked about a day to come or a day out, and stays with this week", async () => {
    await dinner("a1", "Dal", { date: "2026-12-25" }); await dinner("a2", "Eating out"); await open();
    await press("More for Dal"); expect(has("Say what is left over")).toBe(false); await key("Escape"); await press("More for Eating out"); expect(has("Say what is left over")).toBe(false); await key("Escape");
    await dinner("a3", "Pie", { date: "2026-12-23" }); await put(leftKey("a3"), { portions: 1, date: "2026-12-23", said: "x" }); expect(has("I’ll have some Pie")).toBe(true);
    await press("Seven days later"); expect(lines()).toEqual([]); await press("Today");
  });
  it("is only read by a viewer", async () => {
    await dinner("a1", "Dal"); await put(leftKey("a1"), { portions: 1, date: TODAY, said: "x" }); team.say(team.scope({ role: "viewer" })); await open();
    expect(lines()).toEqual(["Dal from today: 1 portion left over"]); expect(has("I’ll have some Dal") || has("Change what is left of Dal")).toBe(false);
  });
});

describe("thanks to whoever cooked", () => {
  const lines = (): string[] => [...document.querySelectorAll('[aria-label="Thanks"] .line-text')].map((e) => e.textContent ?? "");
  const cooked = async (date: string, by: "asha" | "me1", eats = "me1"): Promise<void> => { await dinner("a1", "Dal", { date }); await put(cookKey("a1", by), { name: by === "asha" ? "Asha" : "Ben" }, by); await put(eatKey("a1", eats), { name: eats === "me1" ? "Ben" : "Kim", date, in: true }, eats); };
  it("is asked the day after of whoever was in, said once, and taken back with Undo", async () => {
    await cooked("2026-12-23", "asha"); await open(); expect(lines()).toEqual(["Asha cooked Dal yesterday"]); h.did.mockClear();
    team.state.refuse = Object.assign(new Error("No."), { code: "collab_unavailable" }); await press("Say thanks for Dal"); expect(lines()).toEqual(["Asha cooked Dal yesterday"]); expect(h.did).not.toHaveBeenCalled(); team.state.refuse = undefined;
    await press("Say thanks for Dal"); expect(lines()).toEqual([]); expect(text()).toContain("You thanked Asha for Dal.");
    expect(team.all("dinners").find((e) => e.id === thanksKey("a1", "me1"))?.value).toEqual({ name: "Ben", date: "2026-12-23" }); expect(h.did.mock.calls).toEqual([["said thanks for a dinner"]]);
    expect(document.activeElement?.tagName).toBe("BUTTON"); await press("Undo"); expect(lines()).toEqual(["Asha cooked Dal yesterday"]);
  });
  it("is not asked of someone who was not in, and never says that nobody thanked", async () => {
    await cooked("2026-12-23", "asha", "kim"); await dinner("a2", "Pie", { date: "2026-12-23" }); await put(cookKey("a2", "me1"), { name: "Ben" }, "me1"); await open();
    expect(lines()).toEqual([]); await put(thanksKey("a2", "kim"), { name: "Kim", date: "2026-12-23" }, "kim"); expect(lines()).toEqual(["Kim thanks you for Pie from yesterday"]); expect(has("Say thanks for Pie")).toBe(false);
    await press("Seven days later"); expect(lines()).toEqual([]); await press("Today");
  });
  it("is also said and taken back from today's dinner, not from one to come or one's own", async () => {
    await cooked(TODAY, "asha"); await dinner("a2", "Pie", { date: "2026-12-25" }); await put(cookKey("a2", "asha"), { name: "Asha" }); await dinner("a3", "Soup"); await put(cookKey("a3", "me1"), { name: "Ben" }, "me1"); await open();
    for (const name of ["Pie", "Soup"]) { await press(`More for ${name}`); expect(has("Say thanks")).toBe(false); await key("Escape"); }
    await press("More for Dal"); await press("Say thanks"); expect(meals()[0]).toBe("Thursday: Dal, Asha cooks, You are in · You say thanks");
    await press("More for Dal"); await press("Take back your thanks"); expect(meals()[0]).toBe("Thursday: Dal, Asha cooks, You are in"); expect(ids()).not.toContain(thanksKey("a1", "me1"));
  });
  it("is read by a viewer and not said", async () => {
    await cooked(TODAY, "asha"); await put(thanksKey("a1", "kim"), { name: "Kim", date: TODAY }, "kim"); await dinner("a2", "Pie", { date: "2026-12-23" }); await put(cookKey("a2", "asha"), { name: "Asha" }); await put(eatKey("a2", "me1"), { name: "Ben", date: "2026-12-23", in: true }, "me1"); team.say(team.scope({ role: "viewer" })); await open();
    expect(meals()[0]).toContain("Kim says thanks"); expect(lines()).toEqual([]);
  });
});

describe("bringing something", () => {
  it("says what you bring beside what others do, makes you one who eats along, and takes it back", async () => {
    await dinner("a1", "Dal"); await put(cookKey("a1", "asha"), { name: "Asha" }); await put(bringKey("a1", "kim"), { name: "Kim", date: TODAY, what: "bread" }, "kim");
    await open(); expect(meals()).toEqual(["Thursday: Dal, Asha cooks, Kim brings bread"]);
    await press("More for Dal"); await press("Bring something");
    expect(text()).toContain("Everyone in Flat 4 sees this."); expect([...document.querySelectorAll(".eaters li")].map((e) => e.textContent)).toEqual(["Kim brings bread"]);
    expect(has("Bread")).toBe(false); expect(has("Bring nothing")).toBe(false);
    await press("Save"); expect(text()).toContain("Say what you bring, like “salad”.");
    await press("Salad"); expect(nameOf(document.activeElement as Element)).toBe("You bring"); await press("Save");
    expect(text()).toContain("You bring salad to Dal, today."); expect(meals()).toEqual(["Thursday: Dal, Asha cooks, You are in · You bring salad, Kim brings bread"]);
    expect(team.all("dinners").find((e) => e.id === bringKey("a1", "me1"))?.value).toEqual({ name: "Ben", date: TODAY, what: "salad" });
    await press("Undo"); expect(meals()).toEqual(["Thursday: Dal, Asha cooks, Kim brings bread"]); expect(ids()).not.toContain(eatKey("a1", "me1"));
  });
  it("is changed or taken back from the same place, and goes when you are not in after all", async () => {
    await dinner("a1", "Dal"); await put(cookKey("a1", "me1"), { name: "Ben" }, "me1"); await put(bringKey("a1", "me1"), { name: "Ben", date: TODAY, what: "salad" }, "me1");
    await open(); await press("More for Dal"); await press("Change what you bring");
    await write("You bring", "  green   salad "); await press("Save");
    expect(meals()).toEqual(["Thursday: Dal, You cook, You bring green salad"]); expect(ids()).not.toContain(eatKey("a1", "me1"));
    await press("More for Dal"); await press("Change what you bring"); await press("Bring nothing");
    expect(text()).toContain("You bring nothing to Dal, today."); expect(meals()).toEqual(["Thursday: Dal, You cook"]);
    await put(cookKey("a1", "asha"), { name: "Asha" }); await press("Undo"); await press("More for Dal"); await press("Let someone else cook");
    await press("More for Dal"); await press("Not this time");
    expect(meals()).toEqual(["Thursday: Dal, Asha cooks, You are not in"]);
    await press("Undo"); expect(meals()).toEqual(["Thursday: Dal, Asha cooks, You bring green salad"]);
  });
  it("keeps what you typed when it cannot be saved, and tells teammates only that something is brought", async () => {
    await dinner("a1", "Dal"); await open(); await press("More for Dal"); await press("Bring something");
    await write("You bring", "x".repeat(81)); await press("Save"); expect(text()).toContain("Keep it to 80 characters.");
    team.state.refuse = Object.assign(new Error("No."), { code: "collab_unavailable" });
    await write("You bring", "bread"); await press("Save");
    expect((find("You bring") as HTMLInputElement).value).toBe("bread"); expect(ids()).toEqual([dinnerKey("a1")]);
    team.state.refuse = undefined; h.did.mockClear(); await press("Save");
    expect(h.did.mock.calls).toEqual([["brings something to a dinner"]]);
  });
  it("is not asked of a viewer, for a day out, or for a day that is over", async () => {
    await dinner("a1", "Eating out"); await dinner("a2", "Dal", { date: "2026-12-20" });
    await open(); await press("More for Eating out"); expect(has("Bring something")).toBe(false); await key("Escape");
    await press("Seven days earlier"); await press("More for Dal"); expect(has("Bring something")).toBe(false);
  });
});

describe("changing the shared week", () => {
  it("moves by the keyboard, changes servings and takes off, each with Undo, and keeps who cooks", async () => {
    await dinner("a1", "Dal", { serves: 4 }, dal); await put(cookKey("a1", "asha"), { name: "Asha" });
    await open();
    await act(async () => { document.querySelector<HTMLElement>(".meal-main")?.focus(); });
    await key("ArrowDown", { altKey: true });
    expect(meals()).toEqual(["Friday: Dal, for 4, Asha cooks"]);
    expect(document.activeElement?.closest("[data-meal]")?.getAttribute("data-meal")).toBe("a1");
    await press("Undo");
    expect(meals()).toEqual(["Thursday: Dal, for 4, Asha cooks"]);
    await press("More for Dal"); await press("Change servings"); await write("For how many", "6"); await press("Save");
    expect(meals()).toEqual(["Thursday: Dal, for 6, Asha cooks"]);
    await press("More for Dal"); await press("Take off the plan");
    expect(meals()).toEqual([]);
    await press("Undo");
    expect(meals()).toEqual(["Thursday: Dal, for 6, Asha cooks"]);
  });
  it("tells teammates what was done to the shared week, never to which dinner", async () => {
    await dinner("a1", "Dal", { serves: 4 }, dal);
    await open();
    const said = () => h.did.mock.calls.map(([w]) => w);
    await press("I’ll cook Dal");
    await press("More for Dal"); await press("Change servings"); await write("For how many", "6"); await press("Save");
    await put(cookKey("a1", "asha"), { name: "Asha" });
    await press("More for Dal"); await press("Take off the plan"); await press("Undo");
    expect(said()).toEqual(["will cook a dinner", "changed how many a dinner is for", "took a dinner off"]);
    await press("Add this week to shopping"); await press("Add 1 dish");
    expect(said().at(-1)).toBe("put what 1 dinner needs on the shopping list");
    await press("More for Dal"); await press("Let someone else cook");
    expect(said().at(-1)).toBe("will not cook a dinner after all");
    expect(said().join(" ")).not.toMatch(/dal/i);
  });
  it("leaves alone what someone changed since when a change is taken back", async () => {
    await dinner("a1", "Dal", { serves: 4 }, dal);
    await open();
    await press("More for Dal"); await press("Change servings"); await write("For how many", "6"); await press("Save");
    await put(dinnerKey("a1"), { name: "Dal", date: "2026-12-25", at: 1, serves: 6 });
    await press("Undo");
    expect(text()).toContain("It was changed again since, so it was left as it is.");
    expect(meals()).toEqual(["Friday: Dal, for 6"]);
  });
  it("puts what the week needs on the shared list once, says for which dinner, and takes it back", async () => {
    await dinner("a1", "Dal", { serves: 2 }, dal); await dinner("a2", "Eating out", { at: 2 });
    await open();
    await press("Add this week to shopping");
    expect(text()).toContain("Left out, because you always have it: salt.");
    await press("Add 1 dish");
    const list = team.all("shopping").filter((e) => e.id.startsWith("l:")).map((e) => e.value);
    expect(list.map((l) => l.name).sort()).toEqual(["Lentils", "Onion"].map((n) => expect.stringContaining(n.slice(0, 5))));
    expect(list[0].parts[0]).toMatchObject({ n: 100, src: "meal:a1", dish: "Dal", day: TODAY, who: { name: "Ben" } });
    expect(meals()[0]).toBe("Thursday: Dal, for 2, Added to shopping");
    expect((await run<{ left: number }>("cookbook.shopping.list.v1", {})).left).toBe(0);
    await press("More"); await press("Add to shopping again");
    expect(text()).toContain("Everything planned here was added to the shared list already.");
    await press("Close");
    await press("Undo");
    expect(team.all("shopping")).toEqual([]); expect(ids()).not.toContain(shoppedKey("a1"));
  });
  it("replaces, not doubles, what the list has for a dinner whose servings changed", async () => {
    await dinner("a1", "Dal", { serves: 2 }, dal);
    await open();
    await press("Add this week to shopping"); await press("Add 1 dish");
    await press("More for Dal"); await press("Change servings"); await write("For how many", "4"); await press("Save");
    await press("Add this week to shopping");
    expect(text()).toContain("Added to the shared list already, for 2");
    // Who said that they get a thing still does.
    const lines = (): string[] => team.all("shopping").flatMap((e) => (e.id.startsWith("l:") ? [e.id.slice(2)] : [])).sort(), was = lines();
    await act(async () => { team.put("shopping", "asha", getsKey(was[0] ?? ""), { name: "Asha" }); });
    await press("Dal"); await press("Add 1 dish again");
    expect(lines()).toEqual(was); expect(team.all("shopping").map((e) => e.id)).toContain(getsKey(was[0] ?? ""));
    expect(team.all("shopping").filter((e) => e.id.startsWith("l:")).flatMap((e) => e.value.parts.map((p: { n: number }) => p.n)).sort()).toEqual([2, 200]);
  });
});

describe("a dish on the shared week", () => {
  it("is read for as many as are planned, cooked from, and kept among your own", async () => {
    await dinner("a1", "Dal", { serves: 2 }, dal);
    await open();
    await press("Dal");
    expect(text()).toContain("Planned for today"); expect(text()).toContain("100 g lentils");
    await press("Cook");
    expect(text()).toContain("Ingredients for 2"); expect(text()).toContain("Wash the lentils.");
    // A teammate takes it off while someone stands at the stove.
    await act(async () => { team.drop("dinners", dinnerKey("a1")); }); await settle();
    expect(text()).toContain("Wash the lentils.");
    await dinner("a1", "Dal", { serves: 2 }, dal);
    await press("Stop cooking"); await press("Save to your dishes");
    expect(text()).toContain("Dal is in your dishes now.");
    expect((await run<{ dishes: { name: string; serves: number }[] }>("cookbook.dishes.search.v1", {})).dishes).toMatchObject([{ name: "Dal", serves: 4 }]);
    await press("Save to your dishes");
    expect(text()).toContain("already");
  });
  it("says so when a teammate took it off while it was open", async () => {
    await dinner("a1", "Dal", { serves: 2 }, dal);
    await open(); await press("Dal");
    await act(async () => { team.drop("dinners", dinnerKey("a1")); }); await settle();
    expect(text()).toContain("This is not on the shared week any more");
    await press("Go to the shared week");
    expect(meals()).toEqual([]);
  });
});

describe("moving one's own week", () => {
  const plan = async (): Promise<void> => {
    await run("cookbook.dish.add.v1", { ...dal, notes: "Mum's way" });
    await run("cookbook.week.plan.v1", { dish: "Dal", servings: 3 }); await run("cookbook.week.plan.v1", { text: "Leftovers", date: "2026-12-25" });
  };
  it("says who will see what, moves it, and Undo puts it back", async () => {
    await plan();
    await open("Yours");
    await press("More"); await press("Move to the shared week");
    expect(text()).toContain("Everyone in Flat 4 sees it, and each dish with its ingredients and steps.");
    expect(ids()).toEqual([]);
    await press("Move 2 dinners");
    expect(meals()).toEqual(["Thursday: Dal, for 3", "Friday: Leftovers"]);
    expect(JSON.stringify(team.all("dinners"))).not.toContain("Mum"); expect(await mine()).toEqual([]);
    await press("Undo");
    expect(ids()).toEqual([]); expect(await mine()).toEqual(["Dal", "Leftovers"]);
  });
  it("leaves nothing on the shared week when one's own could not be cleared", async () => {
    await plan();
    await open(); await press("Move 2 dinners from your week");
    h.refuse = "week.remove";
    await press("Move 2 dinners");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Mini is not answering.");
    expect(ids()).toEqual([]); expect(await mine()).toEqual(["Dal", "Leftovers"]);
  });
});

describe("when the week cannot be changed or reached", () => {
  it("lets a viewer read it and cook from it, and offers nothing else", async () => {
    team.say(team.scope({ role: "viewer" }));
    const who = vi.fn(); Object.assign(team.collab, { who });
    await dinner("a1", "Dal", { serves: 4 }, dal); await run("cookbook.week.plan.v1", { text: "Leftovers" });
    await open();
    expect(text()).toContain("You can look at this week but not change it.");
    await press("Ask for access…");
    expect(who).toHaveBeenCalledWith({ ask: true });
    for (const name of ["Plan something for tomorrow", "I’ll cook Dal", "Add this week to shopping"]) expect(has(name)).toBe(false);
    await act(async () => { document.querySelector<HTMLElement>(".meal-main")?.focus(); });
    await key("Delete");
    expect(ids()).toEqual(["d:a1", "r:a1"]);
    await press("More for Dal");
    expect([...document.querySelectorAll("[role=menuitem]")].map((e) => e.textContent)).toEqual(["Cook"]);
  });
  it("says so when it is offline, cannot be reached, or a change is refused", async () => {
    await dinner("a1", "Dal");
    await open();
    team.state.refuse = Object.assign(new Error("conflict on d:a1"), { code: "x", collabCode: "collab_conflict" });
    await press("I’ll cook Dal");
    expect(text()).toContain("Someone else just changed this. Look at it again, then try once more.");
    await act(async () => { team.setStatus("offline"); }); await settle();
    expect(text()).toContain("You are offline. What you change is sent when you are back.");
    await act(async () => { render(null, root); });
    team.state.unreachable = true;
    await open();
    expect(text()).toContain("Mini cannot reach your team just now");
  });
});

describe("filling the empty days", () => {
  const shares = async (id: string, name: string, more = {}): Promise<void> => { await act(async () => { team.put("dishes", "asha", teamDishKey(id), { ...dal, name, who: { id: "asha", name: "Asha" }, own: id, ...more }); }); await settle(); };
  const rows = (): string[] => [...document.querySelectorAll(".fills li")].map((li) => `${li.querySelector(".words")?.textContent} | ${li.querySelector(".muted")?.textContent?.replaceAll(" · , ", " · ")}`);
  const ask = async (): Promise<void> => { await press("More"); await press("Fill the empty days"); };
  it("suggests a dish for each empty day, lets each be another one or stay empty, plans the rest in one go and takes them back", async () => {
    await shares("d1", "Soup"); await shares("d2", "Pasta"); await shares("d3", "Curry"); await shares("d4", "Pie");
    await act(async () => { team.put("dishes", "asha", wishKey("d3", "asha"), { name: "Asha" }); }); await settle();
    for (const n of [25, 26, 27, 28]) await dinner(`x${n}`, "Leftovers", { date: `2026-12-${n}` });
    await open(); await ask();
    expect(rows()).toEqual(["Curry | Today · Asha would like this", "Pasta | Tuesday · Not planned yet", "Pie | Wednesday · Not planned yet"]);
    await press("Another dish for Tuesday");
    expect(rows()[1]).toBe("Soup | Tuesday · Not planned yet"); expect(rows()[2]).toBe("Pie | Wednesday · Not planned yet");
    expect(document.querySelector("[role=dialog] [role=status]")?.textContent).toBe("Tuesday: Soup");
    await press("Pie"); await write("For how many", "3"); await press("Plan 2 dinners");
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(meals().filter((m) => !m.includes("Leftovers"))).toEqual(["Thursday: Curry, for 3", "Tuesday: Soup, for 3"]);
    expect(team.all("dinners").filter((e) => e.value.from).map((e) => e.value.from).sort()).toEqual(["d1", "d3"]);
    expect(h.did).toHaveBeenCalledWith("planned 2 dinners");
    expect(text()).toContain("Planned 2 dinners.");
    await press("Undo");
    expect(meals().every((m) => m.includes("Leftovers"))).toBe(true); expect(ids()).toHaveLength(4);
  });
  it("plans a day once when two people fill it at the same moment", async () => {
    await shares("d1", "Soup"); await shares("d2", "Pasta");
    await open(); await press("Fill the empty days");
    const curry = { ...dal, name: "Curry" };
    team.state.first = () => { team.put("dinners", "asha", dinnerKey("fill-2026-12-25"), { date: "2026-12-25", at: 1, name: "Curry", serves: 2 }); team.put("dinners", "asha", dishKey("fill-2026-12-25"), curry); };
    await press("Plan 2 dinners");
    expect(team.all("dinners").find((e) => e.id === dishKey("fill-2026-12-25"))?.value).toEqual(curry);
    // The other day is planned, and that is what it says, with an Undo for that one alone.
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(text()).toContain("Planned Pasta for 4, today. Someone else was first with one other, so theirs stays."); expect(h.did).toHaveBeenCalledWith("planned a dinner");
    expect(meals()).toEqual(["Thursday: Pasta, for 4", "Friday: Curry, for 2"]);
    await press("Undo");
    expect(meals()).toEqual(["Friday: Curry, for 2"]);
  });
  it("says that nothing was planned when a teammate was first with every day", async () => {
    await shares("d1", "Soup");
    await open(); await press("Fill the empty days");
    team.state.first = () => { team.put("dinners", "asha", dinnerKey("fill-2026-12-24"), { date: TODAY, at: 1, name: "Curry", serves: 2 }); team.put("dinners", "asha", dishKey("fill-2026-12-24"), { ...dal, name: "Curry" }); };
    await press("Plan 1 dinner");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Someone else just changed this. Look at it again, then try once more.");
    await press("Cancel");
    expect(meals()).toEqual(["Thursday: Curry, for 2"]);
  });
  it("keeps what a teammate changed, or will cook, when the others are taken back", async () => {
    await shares("d1", "Soup"); await shares("d2", "Pasta"); await shares("d3", "Curry");
    await open(); await press("Fill the empty days"); await press("Plan 3 dinners");
    const [one, two] = team.all("dinners").filter((e) => e.id.startsWith("d:"));
    if (!one || !two) throw new Error("not planned");
    await act(async () => { team.put("dinners", "asha", one.id, { ...one.value, serves: 9 }); team.put("dinners", "asha", cookKey(two.id.slice(2), "asha"), { name: "Asha" }); }); await settle();
    await press("Undo");
    expect(text()).toContain("2 of them were changed since, so they stay.");
    expect(meals()).toHaveLength(2);
  });
  it("offers it on an empty week, and starts from as many people as last time", async () => {
    await shares("d1", "Soup"); await dinner("old", "Dal", { date: "2026-12-10", serves: 5 }, dal);
    await open(); await press("Fill the empty days");
    expect((find("For how many") as HTMLInputElement).value).toBe("5"); expect(text()).toContain("6 days stay empty, because there are no more shared dishes to suggest.");
    expect(has("Another dish for today")).toBe(false);
    await press("Plan 1 dinner");
    expect(text()).toContain("Planned Soup for 5, today.");
  });
  it("does not suggest what someone does not eat, and says so", async () => {
    await shares("d1", "Satay", { ingredients: ["100 g peanuts"] });
    await act(async () => { team.put("eaters", "asha", eaterKey("asha"), { name: "Asha", words: ["nuts"] }); }); await settle();
    await open(); await ask();
    expect(rows()).toEqual([]); expect(text()).toContain("Every shared dish is planned already, or has something in it that someone here does not eat."); await press("Close");
    await shares("d2", "Soup"); await ask();
    expect(rows()).toEqual(["Soup | Today · Not planned yet"]); expect(text()).toContain("1 dish has something in it that someone here does not eat, so it is not suggested.");
  });
  it("follows what teammates do meanwhile, and keeps the dialog with what went wrong", async () => {
    await shares("d1", "Soup"); await shares("d2", "Pasta");
    await open(); await ask();
    await dinner("a1", "Eating out");
    expect(rows()).toEqual(["Pasta | Tomorrow · Not planned yet", "Soup | Saturday · Not planned yet"]);
    await write("For how many", "0"); await press("Plan 2 dinners");
    expect([find("For how many").getAttribute("aria-invalid"), find("For how many").getAttribute("aria-describedby")]).toEqual(["true", "fill-says"]);
    expect(text()).toContain("Choose for how many: a whole number from 1 to"); await write("For how many", "2");
    team.state.refuse = Object.assign(new Error("x"), { code: "collab_offline" });
    await press("Plan 2 dinners");
    expect(text()).toContain("Mini cannot reach your team just now."); expect(rows()).toHaveLength(2); expect(ids()).toEqual(["d:a1"]);
  });
  it("keeps what it shows until the save is answered", async () => {
    await shares("d1", "Soup"); await open(); await press("More"); await press("Fill the empty days");
    let answer = (): void => {};
    team.state.answer = new Promise((r) => { answer = r; });
    const before = rows();
    await press("Plan 1 dinner");
    expect(ids()).toHaveLength(2); expect(rows()).toEqual(before); expect(text()).toContain("6 days stay empty"); expect(document.querySelector("[role=dialog]")).not.toBeNull();
    answer(); await settle();
    expect(document.querySelector("[role=dialog]")).toBeNull(); expect(text()).toContain("Planned Soup for 4, today.");
  });
  it("is not offered on one's own week, without shared dishes, or when no day is empty", async () => {
    const offered = async (): Promise<boolean> => { await press("More"); const yes = has("Fill the empty days"); await press("More"); return yes; };
    await open(); expect(await offered()).toBe(false);
    await shares("d1", "Soup"); expect(await offered()).toBe(true);
    await press("Yours"); expect(await offered()).toBe(false); await press("Flat 4");
    for (const n of [24, 25, 26, 27, 28, 29, 30]) await dinner(`x${n}`, "Leftovers", { date: `2026-12-${n}` });
    expect(await offered()).toBe(false);
  });
  it("is not offered to a viewer", async () => {
    team.say(team.scope({ role: "viewer" })); await shares("d1", "Soup");
    await open(); expect(has("Fill the empty days")).toBe(false);
    await press("More"); expect(has("Fill the empty days")).toBe(false); expect(has("Remind me in the morning")).toBe(true);
  });
});

describe("planning a week again", () => {
  const last = async (): Promise<void> => {
    await dinner("a1", "Dal", { date: "2026-12-17", serves: 4, from: "d1" }, dal); await dinner("a2", "Eating out", { date: "2026-12-19" }); await dinner("a3", "Soup", { date: "2026-12-20", serves: 2 }, { ...dal, name: "Soup" });
    await put(cookKey("a1", "asha"), { name: "Asha" });
  };
  const ask = async (): Promise<void> => { await press("Seven days earlier"); await press("More"); await press("Plan these again"); };
  const rows = (): string[] => [...document.querySelectorAll("[role=dialog] li")].map((li) => `${li.querySelector(".words")?.textContent} | ${li.querySelector(".muted")?.textContent}${li.querySelector("input")?.checked ?? li.querySelector("[aria-checked=true]") ? "" : " | off"}`);
  it("puts last week's dinners on the same days of this one with their dishes, leaves who cooks open, shows them and takes them back", async () => {
    await last(); await dinner("b1", "Soup", { date: "2026-12-27", serves: 2 });
    await open(); await ask();
    expect(rows()).toEqual(["Dal | Thursday 24 December", "Eating out | Saturday 26 December", "Soup | Sunday 27 December. Planned for that day already | off"]);
    await press("Plan 2 dinners");
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(meals()).toEqual(["Thursday: Dal, for 4", "Saturday: Eating out", "Sunday: Soup, for 2"]);
    expect(has("I’ll cook Dal")).toBe(true); expect(text()).toContain("Planned 2 dinners."); expect(h.did).toHaveBeenCalledWith("planned 2 dinners");
    const made = team.all("dinners").find((e) => e.value.name === "Dal" && e.value.date === TODAY);
    expect(made?.value).toMatchObject({ serves: 4, from: "d1" }); expect(team.all("dinners").find((e) => e.id === made?.id.replace("d:", "r:"))?.value).toEqual(dal);
    await press("Undo");
    expect(meals()).toEqual(["Sunday: Soup, for 2"]);
  });
  it("plans a week once when two people repeat it at the same moment", async () => {
    await dinner("a1", "Dal", { date: "2026-12-17", serves: 4 }, dal);
    await open(); await ask();
    team.state.first = () => { team.put("dinners", "asha", dinnerKey("again-a1-2026-12-24"), { date: TODAY, at: 1, name: "Dal", serves: 4 }); };
    await press("Plan 1 dinner");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Someone else just changed this.");
    expect(ids().filter((id) => id.startsWith("d:"))).toEqual(["d:a1", "d:again-a1-2026-12-24"]);
  });
  it("lets a dinner be left out or planned twice, and another week be chosen", async () => {
    await last(); await dinner("b1", "Soup", { date: "2026-12-27", serves: 2 });
    await open(); await ask();
    await press("Dal"); await press("Eating out"); await press("Soup"); expect(has("Plan 1 dinner")).toBe(true);
    await act(async () => { const e = find("For which week") as HTMLSelectElement; e.value = "2026-12-31"; e.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
    expect(rows()).toEqual(["Dal | Thursday 31 December", "Eating out | Saturday 2 January 2027", "Soup | Sunday 3 January 2027"]);
    await press("Dal"); await press("Eating out"); await press("Plan 1 dinner");
    expect(text()).toContain("Planned Soup for 2, Sunday 3 January 2027."); expect(meals()).toEqual(["Sunday: Soup, for 2"]); expect(has("Today")).toBe(true);
  });
  it("keeps the dialog as it was with what went wrong", async () => {
    await last(); await open(); await ask();
    team.state.refuse = Object.assign(new Error("x"), { code: "collab_offline" });
    const before = rows(); await press("Plan 3 dinners");
    expect(text()).toContain("Mini cannot reach your team just now."); expect(rows()).toEqual(before); expect(ids().filter((id) => id.startsWith("d:"))).toHaveLength(3);
  });
  it("follows what teammates do meanwhile", async () => {
    await last(); await open(); await ask();
    await act(async () => { team.drop("dinners", dinnerKey("a2")); }); await settle(); await dinner("b1", "Dal"); await dinner("b2", "Pie", { date: "2026-12-27" });
    expect(rows()).toEqual(["Dal | Thursday 24 December. Planned for that day already | off", "Soup | Sunday 27 December, next to Pie"]);
    expect(has("Plan 1 dinner")).toBe(true);
  });
  it("is not offered on an empty week, on one's own, or to a viewer", async () => {
    const offered = async (): Promise<boolean> => { await press("More"); const yes = has("Plan these again"); await press("More"); return yes; };
    await last(); await open(); expect(await offered()).toBe(false);
    await press("Seven days earlier"); expect(await offered()).toBe(true);
    await press("Yours"); expect(await offered()).toBe(false);
    team.say(team.scope({ role: "viewer" })); await open(); await press("Seven days earlier"); expect(await offered()).toBe(false);
  });
});

describe("the morning reminder", () => {
  const dialog = (): HTMLElement | null => document.querySelector("[role=dialog]"), toggle = () => act(async () => { dialog()?.querySelector<HTMLElement>("[role=switch]")?.click(); });
  const ask = async (): Promise<void> => { await press("More"); await press("Remind me in the morning"); };
  it("is off until it is turned on, says what it tells, and shows in both weeks that it is on", async () => {
    await open();
    expect(mini.entries.size).toBe(0);
    await ask();
    expect(dialog()?.textContent).toContain("when you cook a shared dinner or bring something to it, and when nobody cooks it yet");
    await write("Time", "07:30"); await press("Save");
    expect(dialog()).toBeNull(); expect(text()).toMatch(/Reminder on, at 0?7:30/);
    expect(h.settings).toEqual({ remind: true, remindAt: "07:30" }); expect(mini.entries.get("morning")).toMatchObject({ action: "cookbook.remind.v1", spec: { at: "07:30" } });
    await press("Yours"); await press("More");
    expect(find("Remind me in the morning").getAttribute("aria-current")).toBe("true");
    await press("Remind me in the morning"); await toggle(); await press("Save");
    expect(mini.entries.size).toBe(0); expect(text()).toContain("Reminder off.");
  });
  it("knows who may only look, so that it does not ask them to cook", async () => {
    const kept = (): unknown => h.host.kv.get(`me:${team.scope().key}`);
    await open(); expect(kept()).not.toHaveProperty("looks");
    await act(async () => { render(null, root); }); team.say(team.scope({ role: "viewer" })); await open();
    expect(kept()).toMatchObject({ looks: true });
    await ask(); expect(dialog()?.textContent).not.toContain("nobody cooks it yet");
  });
  it("stays off, and says why, when Mini does not allow it", async () => {
    h.host.revoke("schedule");
    await open(); await ask();
    const time = (): HTMLInputElement | null => document.querySelector('[role="dialog"] input[type="time"]'), had = time()?.value ?? "";
    await write("Time", ""); await press("Save");
    expect([time()?.getAttribute("aria-invalid"), time()?.getAttribute("aria-describedby")]).toEqual(["true", "remind-says"]);
    await write("Time", had); await press("Save");
    expect(dialog()?.textContent).toContain("is not allowed to use reminders and schedules"); expect(h.settings).toEqual({});
  });
  it("does not speak of a team in a personal workspace, and follows a change made in Settings", async () => {
    team.say({ ...team.scope(), kind: "personal" }); h.settings = { remind: true, remindAt: "09:00" };
    await open("Yours");
    expect(mini.entries.size).toBe(1);
    await ask(); expect(dialog()?.textContent).not.toContain("shared"); await press("Cancel");
    await act(async () => { for (const fn of h.listeners.get("settings") ?? []) fn({ remind: false }); }); await settle();
    expect(mini.entries.size).toBe(0);
  });
});

describe("what people do not eat", () => {
  const says = async (person: string, name: string, ...words: string[]): Promise<void> => { await act(async () => { team.put("eaters", person, eaterKey(person), { name, words }); }); await settle(); };
  const lines = (): string[] => [...document.querySelectorAll(".meal-not")].map((e) => e.textContent ?? "");
  it("writes down your own words, with the often used ones a press away, and takes them back", async () => {
    await open(); await press("More"); await press("What people do not eat");
    expect(text()).toContain("Nobody else has written anything down yet."); expect(text()).toContain("Everyone in Flat 4 sees this.");
    await write("You do not eat", "onions"); await press("Nuts");
    expect((find("You do not eat") as HTMLInputElement).value).toBe("onions, nuts"); expect(has("Nuts")).toBe(false);
    await press("Save");
    expect(team.all("eaters")).toMatchObject([{ id: "n:me1", value: { name: "Ben", words: ["onions", "nuts"] } }]);
    expect(text()).toContain("Everyone in Flat 4 sees that you do not eat onions and nuts.");
    await press("Undo");
    expect(team.all("eaters")).toEqual([]);
  });
  it("keeps the dialog with what to put right, and with what you typed when saving fails", async () => {
    await open(); await press("More"); await press("What people do not eat");
    await write("You do not eat", "vegan"); await press("Save");
    expect(text()).toContain("Mini looks for foods. In place of “vegan”, write what you do not eat, like meat, fish.");
    team.state.refuse = Object.assign(new Error("x"), { code: "collab_offline" });
    await write("You do not eat", "meat"); await press("Save");
    expect(text()).toContain("Mini cannot reach your team just now."); expect((find("You do not eat") as HTMLInputElement).value).toBe("meat");
    expect(team.all("eaters")).toEqual([]);
  });
  it("keeps what you typed when you may only look from now on, and saves it once you may write again", async () => {
    await open(); await press("More"); await press("What people do not eat"); await write("You do not eat", "meat");
    await act(async () => { team.become("viewer"); }); await settle();
    expect((find("You do not eat") as HTMLInputElement).value).toBe("meat"); expect(has("Save")).toBe(false);
    expect(text()).toContain("You can only look at this now, so it cannot be saved. Copy your words if you still need them.");
    await act(async () => { team.become("member"); }); await settle();
    await press("Save");
    expect(team.all("eaters")).toMatchObject([{ id: "n:me1", value: { words: ["meat"] } }]);
  });
  it("says it on the dinner and on its page, from today on, and not for someone who is not in", async () => {
    await says("asha", "Asha", "onions", "fish"); await says("me1", "Ben", "Lentils");
    await dinner("a1", "Dal", { serves: 4 }, dal); await dinner("b1", "Fish and chips", { date: "2026-12-25" }); await dinner("c1", "Eating out", { date: "2026-12-26" });
    await open();
    expect(lines()).toEqual(["You do not eat lentils, Asha does not eat onions", "Asha does not eat fish"]);
    await press("Dal");
    expect([...document.querySelectorAll(".not-for li")].map((e) => e.textContent)).toEqual(["Asha does not eat onions", "You do not eat lentils"]);
    await press("The shared week");
    await put(eatKey("a1", "asha"), { name: "Asha", date: TODAY, in: false });
    expect(lines()).toEqual(["You do not eat lentils", "Asha does not eat fish"]);
  });
  it("says it while a dinner is chosen for the shared week, and never for your own", async () => {
    await run("cookbook.dish.add.v1", dal); await says("asha", "Asha", "onions");
    await open(); await press("Plan something for tomorrow");
    expect(document.querySelector("[role=option]")?.textContent).toContain("Asha does not eat onions");
    await press("Dal");
    expect(text()).toContain("Asha does not eat onions."); await press("Cancel");
    await press("Yours"); await press("Plan something for tomorrow");
    expect(text()).not.toContain("does not eat"); await press("Cancel");
    await press("More"); expect(has("What people do not eat")).toBe(false);
  });
  it("says nothing for words written in someone else's name, and lets a viewer only read", async () => {
    await act(async () => { team.put("eaters", "ben2", eaterKey("asha"), { name: "Asha", words: ["onions"] }); });
    await says("cara", "Cara", "nuts"); await dinner("a1", "Dal", { serves: 4 }, dal);
    team.say(team.scope({ role: "viewer" })); await open();
    expect(lines()).toEqual([]);
    await press("More"); await press("What people do not eat");
    expect([...document.querySelectorAll(".eaters li")].map((e) => e.textContent)).toEqual(["Cara nuts"]);
    expect(has("Save")).toBe(false); expect(document.querySelector("[role=dialog] input")).toBeNull();
  });
  it("tells teammates nothing of it under What changed", async () => {
    await open(); await press("More"); await press("What people do not eat"); await write("You do not eat", "nuts"); await press("Save");
    expect(h.did).not.toHaveBeenCalled();
  });
});

it("copies the shared week with everyone by name, for a viewer too", async () => {
  const written: string[] = [], before = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { written.push(t); } } });
  try {
    const role = team.scope({ role: "viewer" }), me = role.self?.id ?? "";
    team.say(role);
    await dinner("a1", "Dal", { serves: 4 }, dal);
    await put(cookKey("a1", "asha"), { name: "Asha", ready: "19:30" });
    await put(bringKey("a1", me), { name: "Ben", date: TODAY, what: "salad" }, me);
    await open(); await press("More"); await press("Copy this week as text");
    expect(written).toHaveLength(1);
    expect(written[0]?.replace(/\s(?=PM)/, " ")).toBe("Dinners in Flat 4, 24 to 30 December\n\nThursday 24 December: Dal (for 4; Asha cooks, ready about 7:30 PM; Ben brings salad)");
  } finally { if (before) Object.defineProperty(navigator, "clipboard", before); else Reflect.deleteProperty(navigator, "clipboard"); }
});

describe("two people at the shared week in the same moment", () => {
  const off = async (): Promise<void> => { await press("More for Dal"); await press("Take off the plan"); };
  const theirs = async (does: () => void): Promise<void> => { await act(async () => does()); await settle(); };
  const shares = async (id: string, name: string): Promise<void> => { await act(async () => { team.put("dishes", "asha", teamDishKey(id), { ...dal, name, who: { id: "asha", name: "Asha" }, own: id }); }); await settle(); };
  const later = "2026-12-25", CHANGED = "It was changed again since, so it was left as it is.";
  it("does not take off a dinner that a teammate moves just then, nor its dish", async () => {
    await dinner("a1", "Dal", { serves: 4 }, dal); await open();
    team.state.first = () => team.put("dinners", "asha", dinnerKey("a1"), { name: "Dal", date: later, at: 5, serves: 4 });
    await off();
    expect(text()).toContain("Someone else just changed this. Look at it again, then try once more.");
    expect(meals()).toEqual(["Friday: Dal, for 4"]); expect(ids()).toEqual([dinnerKey("a1"), dishKey("a1")]);
  });
  it("leaves the dinner as a teammate has it who put it back and moved it since", async () => {
    await dinner("a1", "Dal", { serves: 4 }, dal); await open(); await off();
    await theirs(() => { team.put("dinners", "asha", dinnerKey("a1"), { name: "Dal", date: later, at: 5, serves: 6 }); team.put("dinners", "asha", dishKey("a1"), dal); });
    await press("Undo");
    expect(text()).toContain(CHANGED); expect(meals()).toEqual(["Friday: Dal, for 6"]);
  });
  it("brings back who cooks, who is in and what they bring when something else was planned before Undo", async () => {
    await dinner("a1", "Dal", { serves: 4 }, dal); await put(cookKey("a1", "asha"), { name: "Asha" }); await put(eatKey("a1", "kim"), { name: "Kim", date: TODAY, in: true }, "kim"); await put(bringKey("a1", "kim"), { name: "Kim", date: TODAY, what: "salad" }, "kim");
    await open(); const said = meals(); await off();
    // Whatever is planned clears what is left of dinners that are gone (lostOps).
    await press("Plan something for tomorrow"); await press("Leftovers");
    await act(async () => { team.put("dinners", "asha", dinnerKey("a1"), { name: "Dal", date: TODAY, at: 1, serves: 4 }); }); await settle();
    expect(meals()[0]).toBe(said[0]);
  });
  it("keeps the dish of a new dinner that a teammate changes while it is taken back", async () => {
    await shares("d1", "Soup"); await open(); await press("Fill the empty days"); await press("Plan 1 dinner");
    const [made] = team.all("dinners").filter((e) => e.id.startsWith("d:")); if (!made) throw new Error("not planned");
    team.state.first = () => team.put("dinners", "asha", made.id, { ...made.value, serves: 9 });
    await press("Undo");
    expect(text()).toContain(CHANGED); expect(ids()).toEqual([made.id, `r:${made.id.slice(2)}`]);
  });
  it("keeps a new dinner that a teammate is in for, or brings something to", async () => {
    await shares("d1", "Soup"); await shares("d2", "Pasta"); await open(); await press("Fill the empty days"); await press("Plan 2 dinners");
    const [one, two] = team.all("dinners").filter((e) => e.id.startsWith("d:")).map((e) => e.id.slice(2)); if (!one || !two) throw new Error("not planned");
    const date = (id: string) => team.all("dinners").find((e) => e.id === dinnerKey(id))?.value.date;
    await put(eatKey(one, "asha"), { name: "Asha", date: date(one), in: true }); await put(bringKey(two, "kim"), { name: "Kim", date: date(two), what: "salad" }, "kim");
    await press("Undo");
    expect(text()).toContain("2 of them were changed since, so they stay."); expect(meals()).toHaveLength(2);
  });
  it("leaves the mark on a dinner that a teammate put on the list since, with what they put there", async () => {
    await dinner("a1", "Dal", { serves: 2 }, dal); await open();
    await press("Add this week to shopping"); await press("Add 1 dish");
    const list = team.all("shopping").filter((e) => e.id.startsWith("l:"));
    await theirs(() => { for (const l of list) team.put("shopping", "asha", l.id, { ...l.value, parts: l.value.parts.map((p: { n?: number }) => ({ ...p, n: (p.n ?? 1) * 3 })) }); team.put("dinners", "asha", shoppedKey("a1"), { serves: 6 }); });
    await press("Undo");
    expect(text()).toContain("2 of them were changed since, so they stay."); expect(team.all("dinners").find((e) => e.id === shoppedKey("a1"))?.value).toEqual({ serves: 6 });
    expect(team.all("shopping").filter((e) => e.id.startsWith("l:"))).toHaveLength(2);
  });
});
