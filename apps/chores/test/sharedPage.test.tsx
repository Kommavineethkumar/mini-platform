// @vitest-environment happy-dom
// Chores in a team workspace: the real page over the real worker, with the team's room in memory.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { awayId, doneId, factsId, handId, noteId, onItId, partsId, thanksId, turnId } from "../src/shared";
import worker from "../src/worker";
import { fakeSchedule } from "./schedule";
import { createTeam } from "./teamRoom";

type Listener = (v: unknown) => void;
const team = createTeam();
const shell = vi.hoisted(() => ({
  call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(), collab: undefined as unknown,
  listeners: new Map<string, Set<Listener>>(), open: undefined as ((key: string) => void) | undefined, show: vi.fn(), linkable: vi.fn(), did: vi.fn(), setTitle: vi.fn(), toast: vi.fn(),
  settings: {} as Record<string, unknown>, view: { params: {} as Record<string, unknown> }, cap: (_c: string, _op: string, _args: unknown): Promise<unknown> => Promise.resolve(),
}));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.chores" }, context: { workspace: "acc/ws" }, view: shell.view, get settings() { return shell.settings; }, cap: (c: string, op: string, args: unknown) => shell.cap(c, op, args), ui: { setTitle: shell.setTitle, toast: shell.toast }, get collab() { return shell.collab; },
    shared: { show: shell.show, linkable: shell.linkable, did: shell.did, onOpen: (fn: (key: string) => void) => { shell.open = fn; return () => {}; } },
    typed: () => ({ call }), call, activeInterval: () => () => {},
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); },
  } };
});
import { App } from "../src/App";

const TODAY = "2026-12-24";
let host: ReturnType<typeof createTestHost>, plan: ReturnType<typeof fakeSchedule>, restore: () => void, root: HTMLElement;
const settle = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? (e as HTMLElement).textContent?.trim() ?? "";
const buttons = () => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")];
const has = (name: string) => buttons().some((b) => nameOf(b) === name);
async function press(name: string) {
  const hit = buttons().find((b) => nameOf(b) === name) ?? buttons().find((b) => nameOf(b).startsWith(name));
  if (!hit) throw new Error(`No “${name}” among ${buttons().map(nameOf).join(" | ")}`);
  await act(async () => { hit.focus(); hit.click(); });
  await settle();
}
async function tick(label: string) {
  const box = [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')].find((i) => i.closest("label")?.textContent?.startsWith(label) || [...(i.labels ?? [])].some((l) => l.textContent?.startsWith(label)));
  if (!box) throw new Error(`No box “${label}”`);
  await act(async () => { box.click(); });
}
async function type(label: string, value: string) {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,textarea")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent === label) || i.getAttribute("aria-label") === label);
  if (!el) throw new Error(`No field “${label}”`);
  await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
}
const send = async (name: string, v: unknown) => { await act(async () => { for (const fn of shell.listeners.get(name) ?? []) fn(v); }); await settle(); };
const text = () => root.textContent ?? "";
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')?.textContent ?? "";
const row = (id: string) => root.querySelector(`li[data-id="${id}"]`)?.textContent ?? "";
const run = (action: string, input: unknown) => host.run(worker, action, input);
const ids = () => team.all("chores").map((e) => e.id).sort();
const put = (by: string, id: string, value: unknown) => act(async () => { team.put("chores", by, id, value); });
const bins = (more = {}) => ({ v: 1, name: "Take out the bins", every: 1, unit: "week", log: ["2026-12-10"], ...more });
async function mount(side: "Yours" | "Shared" = "Shared") { await act(async () => { render(<App />, root); }); await settle(); if (side === "Shared") await press("Flat 4"); }

beforeEach(() => {
  plan = fakeSchedule();
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), caps: plan.caps });
  shell.settings = {}; shell.view.params = {}; shell.cap = (c, op, args) => host.ctx.cap(c, op, args);
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  team.reset(); team.say(team.scope()); shell.collab = team.collab;
  shell.listeners.clear(); shell.show.mockClear(); shell.linkable.mockClear(); shell.did.mockClear();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });

describe("sharing several of one's own", () => {
  const own = async () => {
    const a = await run("chores.add.v1", { name: "Descale the kettle", rhythm: "every 3 months", notes: "White vinegar" }) as { chore: { id: string } };
    await run("chores.done.v1", { id: a.chore.id, date: "2026-11-02", note: "Felt ill, did it anyway" });
    await run("chores.add.v1", { name: "Water the plants", rhythm: "every week" });
    await run("chores.add.v1", { name: "Take out the bins", rhythm: "every week" });
    const p = await run("chores.add.v1", { name: "Mow the lawn", rhythm: "every 2 weeks" }) as { chore: { id: string } };
    await run("chores.update.v1", { id: p.chore.id, paused: true });
  };
  const left = async () => (await run("chores.list.v1", {}) as { chores: { name: string }[] }).chores.map((c) => c.name).sort();
  it("moves the ones picked in one press, with their days, and brings them all back", async () => {
    await own();
    await put("asha", factsId("bins1"), bins());
    await mount();
    await press("More"); await press("Share some of yours");
    expect(dialog()).toContain("Share with Flat 4"); expect(dialog()).toContain("Everyone in Flat 4 sees their names, places and notes");
    expect(dialog()).toContain("One with this name is on the shared list"); expect(dialog()).not.toContain("Mow the lawn");
    await tick("Descale the kettle"); await tick("Water the plants");
    await press("Share 2 chores");
    expect(text()).toContain("Shared 2 chores with Flat 4");
    expect(await left()).toEqual(["Mow the lawn", "Take out the bins"]);
    const kettle = team.all("chores").find((e) => (e.value as { name?: string }).name === "Descale the kettle");
    expect(kettle?.value).toMatchObject({ notes: "White vinegar", log: ["2026-11-02"] });
    expect(JSON.stringify(team.all("chores"))).not.toContain("Felt ill");
    expect(shell.did.mock.calls.map(([w]) => w)).toEqual(["added 2 chores"]);
    await press("Undo");
    expect(await left()).toEqual(["Descale the kettle", "Mow the lawn", "Take out the bins", "Water the plants"]);
    expect(ids().filter((id) => id.startsWith("c:"))).toEqual([factsId("bins1")]);
  });
  it("leaves one that keeps a day and was never done on the day it was put off to", async () => {
    const { chore } = await run("chores.add.v1", { name: "Bins", rhythm: "every Monday" }) as { chore: { id: string } };
    await run("chores.putoff.v1", { id: chore.id, by: "few-days" });
    expect(await run("chores.last.v1", { id: chore.id })).toMatchObject({ chore: { due: "2026-12-31" } });
    await mount(); await press("Share some of yours"); await tick("Bins"); await press("Share 1 chore");
    expect(text()).toContain("Put off to 31 Dec");
  });
  it("picks all that can go and none again, from the empty shared list too", async () => {
    await own();
    await mount();
    expect(text()).toContain("Add one here, or share some of yours.");
    await press("Share some of yours");
    await press("Pick all"); await press("Pick none"); await press("Pick all");
    await press("Share 3 chores");
    expect(await left()).toEqual(["Mow the lawn"]);
    expect(team.all("chores").filter((e) => e.id.startsWith("c:"))).toHaveLength(3);
  });
  it("moves none of them when the team refuses, and says so in the dialog", async () => {
    await own();
    await mount();
    await press("Share some of yours"); await press("Pick all");
    team.state.refuse = Object.assign(new Error("no"), { code: "x", collabCode: "collab_forbidden" });
    await press("Share 3 chores");
    expect(dialog()).toContain("You can look at these chores but not change them.");
    expect(await left()).toHaveLength(4); expect(ids()).toEqual([]);
  });
  it("is not offered to someone who has none, or who can only look", async () => {
    await put("asha", factsId("bins1"), bins());
    await mount();
    await press("More");
    expect(has("Ideas")).toBe(true); expect(has("Share some of yours")).toBe(false);
  });
});

describe("someone who left the household", () => {
  const turns = (by: string, name: string, since: number) => put(by, turnId("bins1", by), { name, since });
  it("can be taken out of the turns by anyone, so the turn goes on, and can join again", async () => {
    await put("asha", factsId("bins1"), bins()); await turns("asha", "Asha", 1); await turns("me1", "Ben", 2); await put("me1", doneId("bins1", "2026-12-15", "me1"), { name: "Ben" });
    await mount(); await press("Take out the bins"); expect(text()).toContain("Asha's turn");
    await press("Take someone out"); await press("Asha");
    expect(text()).toContain("Asha no longer takes turns: Take out the bins"); expect(text()).not.toContain("Asha's turn"); expect(has("Take someone out")).toBe(false);
    // Said to the team without a name, and nothing of what Asha did is gone.
    expect(shell.did.mock.calls.at(-1)?.[0]).toBe("changed who takes turns"); expect(ids()).toContain(turnId("bins1", "asha"));
    await press("Undo"); expect(text()).toContain("Asha's turn");
    await press("Take someone out"); await press("Asha"); expect(text()).not.toContain("Asha's turn");
    await turns("asha", "Asha", 9); expect(text()).toContain("Asha's turn");
  });
  it("stays out when the chore is changed or put off after", async () => {
    await put("asha", factsId("bins1"), bins({ out: [{ id: "asha", since: 1 }] })); await turns("asha", "Asha", 1); await turns("cleo", "Cleo", 3); await turns("me1", "Ben", 2);
    await mount(); await press("More for Take out the bins"); await press("Edit…"); await type("What needs doing", "Bins out"); await press("Save changes");
    await press("Bins out"); expect(text()).not.toContain("Asha"); expect(team.all("chores").find((e) => e.id === factsId("bins1"))?.value).toMatchObject({ name: "Bins out", out: [{ id: "asha", since: 1 }] });
  });
});

describe("whose chores", () => {
  it("says nothing of sharing in a personal workspace, and opens no room", async () => {
    team.say({ ...team.scope(), kind: "personal" });
    await run("chores.add.v1", { name: "Descale the kettle", rhythm: "every 3 months" });
    await mount("Yours");
    expect(has("Flat 4")).toBe(false);
    await press("More for Descale the kettle");
    expect(buttons().map(nameOf).filter((n) => /share/i.test(n))).toEqual([]);
    expect(team.state.opened).toEqual([]);
  });
  it("puts a new shared chore in the room and nowhere else", async () => {
    await mount();
    expect(text()).toContain("Chores you do together");
    await press("Add shared chore");
    expect(dialog()).toContain("Everyone in Flat 4 sees it and can mark it done.");
    await type("What needs doing", "Water the plants");
    await press("Add chore");
    expect(text()).toContain("Water the plants");
    expect((await run("chores.list.v1", {}) as { chores: unknown[] }).chores).toEqual([]);
    expect(team.all("chores")[0]?.value).toMatchObject({ name: "Water the plants", every: 1, unit: "month" });
    await press("Undo");
    expect(ids()).toEqual([]);
  });
  it("does not say that everyone sees a chore that was added offline", async () => {
    await mount();
    await act(async () => { team.setStatus("offline"); }); await settle();
    await press("Add shared chore");
    await type("What needs doing", "Water the plants");
    await press("Add chore");
    expect(document.body.textContent).toContain("It is sent once you are back online.");
  });
  it("starts the shared list from ideas in one go, and takes them all back", async () => {
    await put("asha", factsId("bins1"), { ...bins(), name: "Wash the car" });
    await mount();
    await press("More"); await press("Ideas");
    expect(dialog()).toContain("Pick what you do together. Everyone in");
    expect(dialog()).toContain("On the shared list");
    await tick("Wipe the whiteboards"); await tick("Order coffee and tea");
    await press("Add 2 chores");
    expect(text()).toContain("Wipe the whiteboards"); expect(text()).toContain("Added 2 chores");
    expect(shell.did.mock.calls.map(([w]) => w)).toEqual(["added 2 chores"]);
    expect(await run("chores.list.v1", {})).toMatchObject({ chores: [] });
    await press("Undo");
    expect(text()).not.toContain("Wipe the whiteboards"); expect(row("bins1")).toContain("Wash the car");
  });
  it("adds none of the ideas when there is no room for all of them, and says so", async () => {
    for (let i = 0; i < 59; i++) await put("asha", factsId(`more${i}`), { ...bins(), name: `Chore ${i}` });
    await mount();
    await press("More"); await press("Ideas");
    await tick("Wipe the whiteboards"); await tick("Order coffee and tea");
    await press("Add 2 chores");
    expect(dialog()).toContain("At most 60 chores can be shared in one place.");
    expect(team.all("chores").filter((e) => e.id.startsWith("c:"))).toHaveLength(59);
  });
  it("refuses a second shared chore of the same name, in the dialog", async () => {
    await put("asha", factsId("bins1"), bins());
    await mount();
    await press("Add chore");
    await type("What needs doing", "take out the BINS");
    await act(async () => { document.querySelector<HTMLElement>('[role="dialog"] .btn.primary')?.click(); });
    await settle();
    expect(dialog()).toContain("There already is a shared chore called “take out the BINS”.");
  });
});

describe("while the shared list is in front", () => {
  it("keeps the reminder as it is set in Settings", async () => {
    shell.settings = { remind: true, remindAt: "09:00" };
    await mount();
    await send("settings", { remind: true, remindAt: "07:15" });
    expect(plan.entries.get("morning")?.spec.at).toBe("07:15");
    await send("settings", { remind: false, remindAt: "07:15" });
    expect(plan.entries.size).toBe(0);
  });
  it("opens a chore of one's own that the widget or the launcher asks for, once", async () => {
    const { chore } = await run("chores.add.v1", { name: "Descale the kettle", rhythm: "every 3 months" }) as { chore: { id: string } };
    await mount();
    shell.view.params = { chore: chore.id };
    await send("params", { chore: chore.id });
    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Descale the kettle");
    await press("Close");
    await press("Flat 4"); await press("Yours");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  it("sets the reminder from either list, and says that it tells me when it is my turn", async () => {
    await run("chores.add.v1", { name: "Descale the kettle", rhythm: "every 3 months" });
    await put("asha", factsId("bins1"), bins());
    await mount();
    await press("More"); await press("Remind me in the morning");
    expect(dialog()).toContain("when it is your turn on a shared one");
    await press("Cancel");
    await press("Yours"); await press("More"); await press("Remind me in the morning");
    expect(dialog()).toContain("when it is your turn on a shared one");
  });
  it("comes to the front when the reminder's notice is opened", async () => {
    await put("asha", factsId("bins1"), bins());
    await mount("Yours");
    expect(text()).not.toContain("Take out the bins");
    await send("params", { side: "shared" });
    expect(text()).toContain("Take out the bins");
  });
  it("opens the shared chore that the widget or the launcher names, in a new window too", async () => {
    await put("asha", factsId("bins1"), bins());
    shell.view.params = { shared: "bins1" };
    await mount("Yours");
    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Take out the bins");
    await press("Close"); await press("Yours");
    await send("params", { shared: "bins1" });
    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Take out the bins");
    await press("Close");
    await send("params", { shared: "gone1" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.textContent).toContain("That chore is not on the shared list any more.");
  });
  it("keeps who I am here, for the reminder that runs without the page", async () => {
    await mount();
    expect([...host.kv].filter(([k]) => k.startsWith("me:")).map(([, v]) => v)).toEqual([expect.objectContaining({ id: "me1", on: TODAY })]);
  });
});

describe("linked to something in another app", () => {
  const openKey = async (key: string) => { await act(async () => { shell.open?.(key); }); await settle(); };
  const sheet = () => document.querySelector('[role="dialog"]')?.getAttribute("aria-label");
  it("opens my own chore from its link, and tells Mini which one can be linked, a shared one by its own key", async () => {
    const { chore } = await host.run<{ chore: { id: string } }>(worker, "chores.add.v1", { name: "Descale the kettle", rhythm: "every 3 months" });
    await put("asha", factsId("bins1"), bins());
    await mount();
    await press("Take out the bins");
    expect(sheet()).toBe("Take out the bins");
    expect(shell.linkable).toHaveBeenLastCalledWith({ key: "bins1", title: "Take out the bins" });
    expect(shell.show).toHaveBeenLastCalledWith({ key: "bins1", title: "Take out the bins" });
    await openKey(`mine:${chore.id}`);
    expect(sheet()).toBe("Descale the kettle");
    expect(shell.linkable).toHaveBeenLastCalledWith({ key: `mine:${chore.id}`, title: "Descale the kettle" });
    expect(shell.show).toHaveBeenLastCalledWith(null);
    await press("Close");
    expect(shell.linkable).toHaveBeenLastCalledWith(null);
    await openKey(`mine:${chore.id}`);
    await openKey("bins1");
    expect(sheet()).toBe("Take out the bins");
    expect(shell.linkable).toHaveBeenLastCalledWith({ key: "bins1", title: "Take out the bins" });
    await press("Close");
    // The whole list has a discussion, and is no item to link.
    expect(shell.show).toHaveBeenLastCalledWith({ key: "chores", title: "Shared chores" });
    expect(shell.linkable).toHaveBeenLastCalledWith(null);
  });
  it("still opens my own from a link made before it went to the team, and mine again once it is brought back", async () => {
    const { chore } = await host.run<{ chore: { id: string } }>(worker, "chores.add.v1", { name: "Descale the kettle", rhythm: "every 3 months" });
    await mount();
    await press("Share some of yours"); await tick("Descale the kettle"); await press("Share 1 chore");
    const shared = ids().find((id) => id.startsWith("c:"))?.slice(2);
    expect(shared).not.toBe(chore.id);
    await press("Yours");
    await openKey(`mine:${chore.id}`);
    expect(sheet()).toBe("Descale the kettle");
    expect(shell.linkable).toHaveBeenLastCalledWith({ key: shared, title: "Descale the kettle" });
    await press("Close");
    await put("asha", factsId(shared ?? ""), bins({ name: "Descale the kettle", gone: "2026-12-24" }));
    await openKey(`mine:${chore.id}`);
    expect(sheet()).toBeUndefined(); expect(text()).toContain("That chore is not on the shared list any more.");
    await run("chores.restore.v1", { id: chore.id });
    await act(async () => { shell.listeners.get("visibility")?.forEach((fn) => { fn(true); }); }); await settle(200);
    await openKey(`mine:${chore.id}`);
    expect(shell.linkable).toHaveBeenLastCalledWith({ key: `mine:${chore.id}`, title: "Descale the kettle" });
  });
  it("says so when it is gone, and never looks for one kind of key among the other", async () => {
    const { chore } = await host.run<{ chore: { id: string } }>(worker, "chores.add.v1", { name: "Descale the kettle", rhythm: "every 3 months" });
    await put("asha", factsId("bins1"), bins());
    await mount();
    await openKey("mine:bins1");
    expect(sheet()).toBeUndefined();
    expect(document.body.textContent).toContain("That chore is not there any more.");
    await openKey(chore.id);
    expect(sheet()).toBeUndefined();
    expect(document.body.textContent).toContain("That chore is not on the shared list any more.");
  });
});

describe("changed by two at once", () => {
  it("puts both changes together, says so when both changed the same, and keeps what a newer version wrote", async () => {
    await put("asha", factsId("bins1"), bins({ color: "red" })); await mount();
    const now = () => team.all("chores").find((e) => e.id === factsId("bins1"))?.value;
    const save = async () => { await act(async () => { document.querySelector<HTMLElement>('[role="dialog"] .btn.primary')?.click(); }); await settle(); };
    await press("More for Take out the bins"); await press("Edit"); await type("Notes", "Blue bags");
    await put("asha", factsId("bins1"), bins({ color: "red", notes: "Black bags", place: "Yard" }));
    await save();
    expect(dialog()).toContain("Someone else just changed this. Look at it again, then try once more."); expect(now()).toMatchObject({ notes: "Black bags" });
    await save();
    expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(now()).toMatchObject({ notes: "Blue bags", place: "Yard", color: "red" });
  });
});
describe("a paused chore", () => {
  const value = () => team.all("chores").find((e) => e.id === factsId("bins1"))?.value;
  it("is due for nobody until someone turns it on again, and says who paused it", async () => {
    await put("asha", factsId("bins1"), bins({ parts: ["Paper"] })); await put("me1", turnId("bins1", "me1"), { name: "Ben", since: 1 }); await put("asha", turnId("bins1", "asha"), { name: "Asha", since: 2 });
    await mount();
    expect(row("bins1")).toContain("Your turn");
    await press("More for Take out the bins"); await press("Pause for everyone");
    expect(document.body.textContent).toContain("Paused for everyone: Take out the bins");
    expect(value()).toMatchObject({ paused: true, pausedBy: { id: "me1", name: "Ben", day: "2026-12-24" }, parts: ["Paper"] });
    expect(root.textContent).toContain("Paused (1)"); expect(root.textContent).not.toContain("your turn");
    await press("Undo"); expect(value()).toEqual(bins({ parts: ["Paper"] }));
  });
  it("offers on its page to turn it on again, and nothing that only a chore that is due needs", async () => {
    await put("asha", factsId("bins1"), bins({ paused: true, pausedBy: { id: "asha", name: "Asha", day: "2026-12-22" }, parts: ["Paper"] })); await put("me1", turnId("bins1", "me1"), { name: "Ben", since: 1 }); await put("asha", turnId("bins1", "asha"), { name: "Asha", since: 2 });
    await mount(); await press("Paused (1)"); await press("Take out the bins");
    expect(document.body.textContent).toContain("Paused by Asha, 2 days ago");
    expect(document.body.textContent).not.toContain("is away just now");
    for (const name of ["Not now", "I’m on it", "Ask for a hand", "Set aside time"]) expect(has(name), name).toBe(false);
    expect(document.querySelector<HTMLInputElement>(".ch-parts input")?.disabled).toBe(true);
    // Changing what it is leaves it paused.
    await press("More for Take out the bins"); await press("Edit"); await type("Notes", "Blue bags"); await press("Save changes");
    expect(value()).toMatchObject({ notes: "Blue bags", paused: true, pausedBy: { name: "Asha" } });
    await press("Turn on again");
    expect(value()).not.toHaveProperty("paused"); expect(value()).not.toHaveProperty("pausedBy");
    expect(document.body.textContent).toContain("I’m on it");
  });
});
describe("a chore with parts", () => {
  const kitchen = (more = {}) => bins({ name: "Clean the kitchen", parts: ["Counters", "Floor"], ...more });
  const box = (label: string) => { const b = [...document.querySelectorAll<HTMLInputElement>(".ch-parts input")].find((i) => i.closest("label")?.textContent?.startsWith(label)); if (!b) throw new Error(`No part “${label}”`); return b; };
  const flip = async (label: string) => { await act(async () => { box(label).click(); }); await settle(); };
  const asha = (...parts: string[]) => put("asha", partsId("bins1", "asha"), { name: "Asha", round: "2026-12-10", parts });
  const open = async (more = {}) => { await put("asha", factsId("bins1"), kitchen(more)); await mount(); await press("Clean the kitchen"); };
  it("asks before typed parts are lost", async () => {
    await mount(); await press("Add shared chore"); await press("More details"); await type("Parts, one on each line", "Counters");
    await press("Close"); expect(document.body.textContent).toContain("Leave without saving?");
  });
  it("gets them when it is added, one on each line, and changes them later without losing what else it is", async () => {
    await mount();
    await press("Add shared chore"); await type("What needs doing", "Clean the kitchen"); await press("More details");
    await type("Parts, one on each line", "Counters\n- Floor\n\nfloor");
    await press("Add chore");
    const id = ids()[0] ?? "", now = () => team.all("chores").find((e) => e.id === id)?.value;
    expect(now()).toMatchObject({ name: "Clean the kitchen", parts: ["Counters", "Floor"] });
    await press("More for Clean the kitchen"); await press("Edit");
    await type("Notes", "Mop is in the hall"); await press("Save changes");
    expect(now()).toMatchObject({ notes: "Mop is in the hall", parts: ["Counters", "Floor"] });
    await press("More for Clean the kitchen"); await press("Edit");
    await type("Parts, one on each line", ""); await press("Save changes");
    expect(now()).toMatchObject({ notes: "Mop is in the hall" }); expect(now().parts).toBeUndefined();
    await press("Undo");
    expect(now().parts).toEqual(["Counters", "Floor"]);
  });
  it("keeps the form with what to put right when a part is too long", async () => {
    await mount();
    await press("Add shared chore"); await type("What needs doing", "Clean the kitchen"); await press("More details");
    await type("Parts, one on each line", "x".repeat(61)); await press("Add chore");
    expect(dialog()).toContain("A part can be 60 letters long at most."); expect(ids()).toEqual([]);
  });
  it("shows everyone how far it is, and lets each person untick only what they did", async () => {
    await open(); await asha("Counters");
    expect(row("bins1")).toContain("1 of 2 parts done");
    expect([box("Counters").checked, box("Counters").disabled, box("Floor").checked, box("Floor").disabled]).toEqual([true, true, false, false]);
    expect(dialog()).toContain("CountersAsha");
    await put("asha", factsId("bins1"), kitchen({ parts: ["Counters", "Floor", "Bin"] }));
    await flip("Floor");
    expect(dialog()).toContain("FloorYou"); expect(row("bins1")).toContain("2 of 3 parts done");
    expect(shell.did.mock.calls.map(([w]) => w)).toEqual(["did a part of it"]);
    await flip("Floor");
    expect(ids()).not.toContain(partsId("bins1", "me1")); expect(row("bins1")).toContain("1 of 3 parts done");
  });
  it("is done with the last part, by everyone who did one, and Undo takes that back", async () => {
    await open(); await asha("Counters"); await put("asha", turnId("bins1", "asha"), { name: "Asha", since: 1 });
    await flip("Floor");
    expect(dialog()).toContain("Ashalast did it today");
    expect(text() + document.body.textContent).toContain("Marked done: Clean the kitchen");
    expect(team.all("chores").find((e) => e.id === doneId("bins1", TODAY, "me1"))?.value).toEqual({ name: "Ben", with: [{ id: "asha", name: "Asha" }] });
    expect(dialog()).toContain("You, with Asha"); expect(row("bins1")).toContain("last done today by Asha and you");
    expect([box("Floor").checked, box("Floor").disabled]).toEqual([true, true]);
    await press("Undo");
    expect(ids()).not.toContain(doneId("bins1", TODAY, "me1")); expect([box("Counters").checked, box("Floor").checked]).toEqual([true, false]);
    expect(row("bins1")).toContain("1 of 2 parts done");
  });
  it("is done by both when two people tick the last two parts at once", async () => {
    await open();
    team.state.first = () => { team.put("chores", "asha", partsId("bins1", "asha"), { name: "Asha", round: "2026-12-10", parts: ["Counters"] }); };
    await flip("Floor");
    expect(team.all("chores").find((e) => e.id === doneId("bins1", TODAY, "me1"))?.value).toEqual({ name: "Ben", with: [{ id: "asha", name: "Asha" }] });
    expect(document.body.textContent).toContain("Marked done: Clean the kitchen");
  });
  it("counts whoever did a part when Done is pressed with some left, and says so when it was not saved", async () => {
    await open(); await asha("Counters");
    team.state.refuse = Object.assign(new Error("room says no"), { collabCode: "collab_offline" });
    await flip("Floor");
    expect(document.body.textContent).toContain("Mini cannot reach your team just now."); expect(ids()).not.toContain(partsId("bins1", "me1"));
    team.state.refuse = undefined;
    await press("Mark Clean the kitchen done");
    expect(team.all("chores").find((e) => e.id === doneId("bins1", TODAY, "me1"))?.value.with).toEqual([{ id: "asha", name: "Asha" }]);
  });
  it("can only be looked at by a viewer", async () => {
    team.say(team.scope({ role: "viewer" }));
    await open(); await asha("Counters");
    expect([box("Counters").disabled, box("Floor").disabled]).toEqual([true, true]); expect(dialog()).toContain("CountersAsha");
  });
});

describe("sharing one's own", () => {
  const add = async () => {
    const r = await run("chores.add.v1", { name: "Descale the kettle", rhythm: "every 3 months", notes: "White vinegar" }) as { chore: { id: string } };
    await run("chores.done.v1", { id: r.chore.id, date: "2026-11-02", note: "Felt ill, did it anyway" });
  };
  it("says who will see what, moves it with its days, and keeps the notes on those days private", async () => {
    await add();
    await mount("Yours");
    await press("More for Descale the kettle");
    await press("Share with Flat 4");
    expect(dialog()).toContain("Everyone in Flat 4 sees its name, place and notes");
    await press("Share chore");
    expect(text()).toContain("Shared with Flat 4: Descale the kettle");
    const [entry] = team.all("chores");
    expect(entry?.value).toMatchObject({ name: "Descale the kettle", notes: "White vinegar", log: ["2026-11-02"] });
    expect(JSON.stringify(team.all("chores"))).not.toContain("Felt ill");
    expect((await run("chores.list.v1", {}) as { chores: unknown[] }).chores).toEqual([]);
    await press("Undo");
    expect(row((await run("chores.list.v1", {}) as { chores: { id: string }[] }).chores[0]?.id ?? "")).toContain("Descale the kettle");
    expect(ids()).toEqual([]);
  });
  it("waits while offline, and keeps it here when the team refuses it", async () => {
    await add();
    await mount("Yours");
    await act(async () => { team.setStatus("offline"); });
    await press("More for Descale the kettle");
    await press("Share with Flat 4");
    expect(dialog()).toContain("You are offline. Share it when you are back online.");
    await act(async () => { team.setStatus("live"); });
    team.state.refuse = Object.assign(new Error("no"), { code: "x", collabCode: "collab_forbidden" });
    await press("Share chore");
    expect(dialog()).toContain("You can look at these chores but not change them.");
    expect((await run("chores.list.v1", {}) as { chores: unknown[] }).chores).toHaveLength(1);
  });
});

describe("a shared chore", () => {
  it("shows who did it last, and Done writes only this person's own entry", async () => {
    await put("asha", factsId("bins1"), bins());
    await put("asha", doneId("bins1", "2026-12-16", "asha"), { name: "Asha" });
    await mount();
    expect(row("bins1")).toContain("last done 16 Dec by Asha");
    await press("Mark Take out the bins done");
    expect(row("bins1")).toContain("last done today by you");
    expect(ids()).toEqual([factsId("bins1"), doneId("bins1", "2026-12-16", "asha"), doneId("bins1", TODAY, "me1")]);
    await press("Undo");
    expect(row("bins1")).toContain("last done 16 Dec by Asha");
  });
  it("is put off until a day for everyone, and a Done of one's own is taken back from the menu", async () => {
    await put("asha", factsId("bins1"), bins());
    await mount();
    await press("More for Take out the bins"); await press("Put off until a day…");
    await type("Due again on", "2027-01-09");
    await press("Put off");
    expect(row("bins1")).toContain("Put off to 9 Jan");
    await press("Undo");
    await put("asha", doneId("bins1", TODAY, "asha"), { name: "Asha" });
    await press("More for Take out the bins");
    expect(has("Not done today")).toBe(false); // that one is Asha's
    await put("me1", doneId("bins1", TODAY, "me1"), { name: "Ben" });
    await press("Not done today");
    expect(row("bins1")).toContain("last done today by Asha");
    await press("Undo");
    expect(ids()).toContain(doneId("bins1", TODAY, "me1"));
  });
  it("hears a teammate's Done while it is open", async () => {
    await put("asha", factsId("bins1"), bins());
    await mount();
    await put("asha", doneId("bins1", TODAY, "asha"), { name: "Asha" });
    expect(row("bins1")).toContain("last done today by Asha");
    expect(has("Mark Take out the bins done")).toBe(false);
  });
  it("takes turns: join, pass it on, and take that back", async () => {
    await put("asha", factsId("bins1"), bins());
    await put("asha", turnId("bins1", "asha"), { name: "Asha", since: 1 });
    await put("asha", doneId("bins1", "2026-12-16", "asha"), { name: "Asha" });
    await mount();
    await press("Take out the bins");
    await press("Take turns");
    expect(dialog()).toContain("Your turn");
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Flat 41 waiting for you");
    await press("Pass it on");
    await press("Asha");
    expect(dialog()).toContain("Asha's turn, passed on by you");
    expect(row("bins1")).toContain("Asha's turn");
    await press("Undo");
    expect(dialog()).toContain("Your turn");
    await press("Leave the turns");
    expect(ids()).not.toContain(turnId("bins1", "me1"));
  });
  it("shows only your turns when asked to, and the one just done stays until its message goes", async () => {
    for (const [i, name] of ["Bins", "Fridge", "Oven", "Windows", "Plants", "Hob"].entries()) {
      const id = `chore${i}`; await put("asha", factsId(id), bins({ name }));
      await put("asha", turnId(id, "asha"), { name: "Asha", since: i < 4 ? 1 : 2 }); await put("me1", turnId(id, "me1"), { name: "Ben", since: i < 4 ? 2 : 1 });
    }
    const names = () => [...root.querySelectorAll("li[data-id] .li-title, li[data-id]")].map((e) => e.getAttribute("data-id")).filter(Boolean).sort();
    await mount(); expect(names()).toHaveLength(6); expect(text()).toContain("6 due, 2 are your turn");
    await press("Your turns"); expect(names()).toEqual(["chore4", "chore5"]);
    await press("Mark Plants done"); expect(names()).toEqual(["chore4", "chore5"]);
    await put("me1", onItId("chore0", "me1"), { name: "Ben", day: TODAY, round: "2026-12-10" }); await settle();
    expect(names()).toContain("chore0");
    await press("Your turns"); expect(names()).toHaveLength(6);
  });
  it("says so when none is your turn any more", async () => {
    for (let i = 0; i < 6; i++) await put("asha", factsId(`chore${i}`), bins({ name: `Chore ${i}` }));
    await put("me1", turnId("chore0", "me1"), { name: "Ben", since: 1 });
    await mount(); await press("Your turns"); await press("Chore 0"); await press("Leave the turns");
    expect(text()).toContain("Nothing is your turn just now");
    await press("Show all"); expect(root.querySelectorAll("li[data-id]")).toHaveLength(6); expect(has("Your turns")).toBe(false);
  });
  it("does not offer it in a short list, or in one's own", async () => {
    await put("asha", factsId("bins1"), bins()); await put("me1", turnId("bins1", "me1"), { name: "Ben", since: 1 }); await put("asha", factsId("oven1"), bins({ name: "Oven" }));
    await mount(); expect(has("Your turns")).toBe(false);
  });
  it("says who is on it, so that nobody else begins, until it is done", async () => {
    await put("asha", factsId("bins1"), bins()); await put("asha", turnId("bins1", "asha"), { name: "Asha", since: 1 }); await put("me1", turnId("bins1", "me1"), { name: "Ben", since: 2 });
    await mount(); expect(row("bins1")).toContain("Asha's turn");
    await press("More for Take out the bins"); await press("I’m on it");
    expect(row("bins1")).toContain("You are on it"); expect(row("bins1")).not.toContain("Asha's turn");
    expect(shell.did.mock.calls.at(-1)?.[0]).toBe("is on a chore");
    expect(document.body.textContent).toContain("You are on it: Take out the bins");
    await press("Undo"); expect(row("bins1")).toContain("Asha's turn"); expect(ids()).not.toContain(onItId("bins1", "me1"));
    // From the chore's own page, and back.
    await press("Take out the bins"); await press("I’m on it"); expect(document.querySelector(".ch-state")?.textContent).toContain("You are on it");
    await press("I’m not on it"); expect(document.querySelector(".ch-state")?.textContent).toContain("Asha's turn");
    await press("I’m on it"); await press("Done"); expect(row("bins1")).not.toContain("on it");
  });
  it("offers nothing while a teammate is on it, and says so to whoever presses a moment too late", async () => {
    await put("asha", factsId("bins1"), bins()); await mount();
    await press("More for Take out the bins");
    team.put("chores", "asha", onItId("bins1", "asha"), { name: "Asha", day: TODAY, round: "2026-12-10" });
    await press("I’m on it"); expect(document.body.textContent).toContain("Asha is on it already."); expect(ids()).not.toContain(onItId("bins1", "me1"));
    await settle(); expect(row("bins1")).toContain("Asha is on it");
    await press("More for Take out the bins"); expect(has("I’m on it")).toBe(false); expect(has("I’m not on it")).toBe(false);
  });
  it("leaves a note for next time once it is done, which the others read until someone does it again", async () => {
    await put("asha", factsId("bins1"), bins());
    await mount();
    await press("Take out the bins");
    expect(has("Leave a note")).toBe(false);
    await press("Done"); await press("Leave a note");
    expect(document.body.textContent).toContain("Whoever does “Take out the bins” next sees it.");
    await press("Leave note");
    expect(document.body.textContent).toContain("Write what the next person should know.");
    await type("What they should know", "x".repeat(400)); await press("Leave note");
    expect(document.body.textContent).toContain("The note can be"); // too long: it stays, with what was typed
    await type("What they should know", "The bags are nearly gone"); await press("Leave note");
    expect(team.all("chores").find((e) => e.id === noteId("bins1", "me1"))?.value).toEqual({ name: "Ben", day: TODAY, note: "The bags are nearly gone" });
    expect(shell.did.mock.calls.at(-1)?.[0]).toBe("left a note for next time");
    expect(dialog()).toContain("The bags are nearly gone"); expect(dialog()).toContain("You, today"); expect(row("bins1")).not.toContain("Note from");
    await press("Edit note"); await type("What they should know", "New bags are in the hall"); await press("Save changes");
    expect(dialog()).toContain("New bags are in the hall"); expect(dialog()).not.toContain("nearly gone");
    await press("Edit note"); await press("Take away");
    expect(ids()).not.toContain(noteId("bins1", "me1"));
    await press("Undo");
    expect(dialog()).toContain("New bags are in the hall");
  });
  it("names whoever left a note in the list, and shows no way to change theirs", async () => {
    await put("asha", factsId("bins1"), bins());
    await put("asha", noteId("bins1", "asha"), { name: "Asha", day: TODAY, note: "The lid is loose" });
    await mount();
    expect(row("bins1")).toContain("Note from Asha");
    await press("Take out the bins");
    expect(dialog()).toContain("The lid is loose"); expect(has("Change your note for next time")).toBe(false);
    await press("More for Take out the bins"); await press("Note for next time…"); await type("What they should know", "It is fixed"); await press("Leave note");
    expect(dialog()).toContain("It is fixed");
    team.state.refuse = new Error("No.");
    await press("Change your note for next time"); await type("What they should know", "Hm"); await press("Save changes");
    expect(document.body.textContent).toContain("No."); expect(has("Save changes")).toBe(true);
    team.state.refuse = undefined;
  });
  it("asks for a hand with a word, and hears who does it", async () => {
    await put("asha", factsId("bins1"), bins());
    await put("me1", turnId("bins1", "me1"), { name: "Ben", since: 1 });
    await mount();
    await press("More for Take out the bins"); await press("Ask for a hand…");
    expect(dialog()).toContain("Anyone in Flat 4 can do “Take out the bins” this time. Your place in the turns stays.");
    await type("A word with it (optional)", "x".repeat(400)); await press("Ask");
    expect(dialog()).toContain("The note"); // too long: it stays, with what was typed
    await type("A word with it (optional)", "I am back late on Thursday"); await press("Ask");
    expect(row("bins1")).toContain("You asked for a hand");
    expect(shell.did.mock.calls.at(-1)?.[0]).toBe("asks for a hand with a chore");
    await press("Take out the bins");
    expect(dialog()).toContain("I am back late on Thursday"); expect(has("Never mind")).toBe(true); expect(has("Ask for a hand")).toBe(false);
    await put("asha", handId("bins1", "asha"), { name: "Asha", for: "me1", round: "2026-12-10" });
    expect(row("bins1")).toContain("Asha does it for you"); expect(dialog()).toContain("Asha does it for you"); expect(has("Never mind")).toBe(false);
    await put("asha", doneId("bins1", TODAY, "asha"), { name: "Asha" });
    expect(row("bins1")).not.toContain("Asha does it for you"); expect(has("Say thanks to Asha")).toBe(true);
  });
  it("does it this time for whoever asked, without joining the turns, and can still say no", async () => {
    await put("asha", factsId("bins1"), bins());
    await put("asha", turnId("bins1", "asha"), { name: "Asha", since: 1, ask: { round: "2026-12-10" } });
    await mount();
    expect(row("bins1")).toContain("Asha asks for a hand");
    await press("More for Take out the bins"); await press("I’ll do it");
    expect(row("bins1")).toContain("You do it for Asha"); expect(ids()).not.toContain(turnId("bins1", "me1"));
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Flat 41 waiting for you");
    await press("Undo");
    expect(row("bins1")).toContain("Asha asks for a hand");
    await press("Take out the bins"); await press("I’ll do it, for Asha");
    await press("I can’t after all");
    expect(dialog()).toContain("Asha asks for a hand"); expect(ids()).not.toContain(handId("bins1", "me1"));
  });
  it("shows who does what in the weeks to come, copies it as text, and opens a chore from there", async () => {
    await put("asha", factsId("bins1"), bins());
    await put("asha", turnId("bins1", "asha"), { name: "Asha", since: 2 });
    await put("me1", turnId("bins1", "me1"), { name: "Ben", since: 1 });
    await mount();
    const copied = vi.fn(async (_text: string) => {});
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText: copied } as unknown as Clipboard);
    await press("More"); await press("Who does what");
    expect(dialog()).toContain("The next four weeks in Flat 4, if each chore is done on its day. 2 turns are yours.");
    expect(dialog()).toContain("Next 7 daysTake out the binsYou today"); expect(dialog()).toContain("31 December to 6 JanuaryTake out the binsAsha on Thursday");
    // It follows the list while it is open.
    await put("asha", awayId("asha"), { name: "Asha", times: [{ from: "2026-12-30", until: "2027-01-02" }] });
    expect(dialog()).toContain("31 December to 6 JanuaryTake out the binsYou on Thursday");
    await press("Copy as text");
    expect(copied.mock.calls[0]?.[0]).toContain("Who does what in Flat 4\n\n24 to 30 December\n- Take out the bins: Ben on Thursday");
    expect(dialog()).toContain("Copied.");
    copied.mockRejectedValue(new Error("not here"));
    await press("Copy as text"); expect(dialog()).toContain("Mini could not copy it here.");
    await press("Take out the bins: You today");
    expect(dialog()).toContain("Taking turns"); expect(dialog()).not.toContain("Next 7 days");
  });
  it("lets someone who may only look see the weeks to come, and change nothing from that menu", async () => {
    await put("asha", factsId("bins1"), bins());
    await put("asha", turnId("bins1", "asha"), { name: "Asha", since: 2 });
    team.say(team.scope({ role: "viewer" }));
    await mount();
    await press("More");
    expect(has("Who does what")).toBe(true); expect(has("Ideas")).toBe(false); expect(has("Say when you are away")).toBe(false);
  });
  it("does not take on what someone else took a moment before", async () => {
    await put("asha", factsId("bins1"), bins());
    await put("asha", turnId("bins1", "asha"), { name: "Asha", since: 1, ask: { round: "2026-12-10" } });
    await mount();
    await press("More for Take out the bins");
    await put("cara", handId("bins1", "cara"), { name: "Cara", for: "asha", round: "2026-12-10" });
    if (has("I’ll do it")) await press("I’ll do it");
    expect(row("bins1")).toContain("Cara does it for Asha"); expect(ids()).not.toContain(handId("bins1", "me1"));
  });
  it("gives the turns of someone who is away to the others, and takes them back", async () => {
    await put("asha", factsId("bins1"), bins());
    await put("asha", turnId("bins1", "asha"), { name: "Asha", since: 2 });
    await put("me1", turnId("bins1", "me1"), { name: "Ben", since: 1 });
    await mount();
    const region = root.querySelector('.ch-main [role="status"]');
    expect(row("bins1")).toContain("Your turn");
    await press("More"); await press("Say when you are away");
    expect(dialog()).toContain("Everyone in Flat 4 can see the day you return.");
    await type("Back on", "2026-12-24"); await press("Save");
    expect(dialog()).toContain("The day you are back comes after the day you leave.");
    await type("Back on", "2027-01-02"); await press("Save");
    expect(text()).toContain("You are away until 2 Jan. Your turns go to the others.");
    expect(root.querySelector('.ch-away > [role="status"]')).toBe(region); // it was there before the words, so they are spoken
    expect(row("bins1")).toContain("Asha's turn");
    await press("Take out the bins");
    expect(dialog()).toContain("Youaway, back on 2 Jan");
    await press("I’m back");
    expect(row("bins1")).toContain("Your turn"); expect(text()).not.toContain("You are away");
    expect(ids()).not.toContain(awayId("me1"));
    await press("Undo");
    expect(row("bins1")).toContain("Asha's turn");
  });
  it("offers days away only to someone who takes turns, and says so before they start", async () => {
    await put("asha", factsId("bins1"), bins());
    await mount();
    await press("More");
    expect(has("Remind me in the morning")).toBe(true); expect(has("Say when you are away")).toBe(false);
    await press("Remind me in the morning"); await press("Cancel");
    await put("asha", turnId("bins1", "asha"), { name: "Asha", since: 2 });
    await put("me1", turnId("bins1", "me1"), { name: "Ben", since: 1 });
    await settle();
    await press("More"); await press("Say when you are away");
    await type("Away from", "2026-12-27"); await type("Back on", "2027-01-02"); await press("Save");
    expect(text()).toContain("You are away from 27 Dec until 2 Jan.");
    expect(row("bins1")).toContain("Your turn");
    await press("Change"); await press("I’ll be here");
    expect(text()).not.toContain("You are away"); expect(ids()).not.toContain(awayId("me1"));
  });
  it("does not offer to pass a turn to someone who is away", async () => {
    await put("asha", factsId("bins1"), bins());
    await put("asha", turnId("bins1", "asha"), { name: "Asha", since: 2 });
    await put("asha", awayId("asha"), { name: "Asha", times: [{ from: TODAY, until: "2026-12-30" }] });
    await put("me1", turnId("bins1", "me1"), { name: "Ben", since: 1 });
    await mount();
    await press("Take out the bins");
    expect(dialog()).toContain("Ashaaway, back on 30 Dec");
    expect(has("Pass it on")).toBe(false);
  });
  it("says thanks once, and shows it to whoever did it", async () => {
    await put("asha", factsId("bins1"), bins());
    await put("asha", doneId("bins1", "2026-12-23", "asha"), { name: "Asha" });
    await put("asha", factsId("sink1"), { ...bins(), name: "Clear the sink" });
    await put("me1", doneId("sink1", "2026-12-22", "me1"), { name: "Ben" });
    await put("asha", thanksId("sink1", "2026-12-22", "asha"), { name: "Asha" });
    await mount();
    expect(row("sink1")).toContain("Asha said thank you");
    await press("Take out the bins");
    await press("Say thanks to Asha");
    expect(dialog()).toContain("Thanks from you");
    expect(has("Say thanks to Asha")).toBe(false);
    expect(ids()).toContain(thanksId("bins1", "2026-12-23", "me1"));
  });
  it("tells what got done lately, without sums, and lets a person say thanks there", async () => {
    await put("asha", factsId("bins1"), bins()); await put("asha", doneId("bins1", "2026-12-23", "asha"), { name: "Asha", note: "New bags" });
    await put("asha", factsId("sink1"), { ...bins(), name: "Clear the sink" }); await put("me1", doneId("sink1", TODAY, "me1"), { name: "Ben" }); await put("cara", thanksId("sink1", TODAY, "cara"), { name: "Cara" });
    await mount();
    await press("More"); await press("What got done");
    expect(dialog()).toContain("The last two weeks in Flat 4."); expect(dialog()).toContain("TodayClear the sinkYou · Thanks from Cara"); expect(dialog()).toContain("YesterdayTake out the binsAsha · New bags");
    team.state.refuse = Object.assign(new Error("No."), { code: "collab_unavailable" }); await press("Say thanks to Asha for Take out the bins");
    expect(dialog()).not.toContain("Thanks from you"); expect(has("Say thanks to Asha for Take out the bins")).toBe(true);
    team.state.refuse = undefined; await press("Say thanks to Asha for Take out the bins");
    expect(dialog()).toContain("Asha · New bags · Thanks from you"); expect(has("Say thanks to Asha for Take out the bins")).toBe(false); expect(ids()).toContain(thanksId("bins1", "2026-12-23", "me1"));
    expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull();
    await press("Take out the bins: Asha, New bags, Thanks from you"); expect(dialog()).toContain("Taking turns"); expect(dialog()).not.toContain("The last two weeks");
  });
  it("says so when nothing got done yet, and lets a viewer only read it", async () => {
    await put("asha", factsId("bins1"), bins()); team.say(team.scope({ role: "viewer" })); await mount();
    await press("More"); await press("What got done"); expect(dialog()).toContain("Nothing yet. What anyone marks done shows here.");
    await put("asha", doneId("bins1", TODAY, "asha"), { name: "Asha" }); expect(dialog()).toContain("TodayTake out the binsAsha"); expect(has("Say thanks to Asha for Take out the bins")).toBe(false);
  });
  it("lets a person change only the days they did it themselves", async () => {
    await put("asha", factsId("bins1"), bins());
    await put("asha", doneId("bins1", "2026-12-16", "asha"), { name: "Asha" });
    await put("me1", doneId("bins1", "2026-12-20", "me1"), { name: "Ben", note: "New bags" });
    const marked = team.all("chores").find((e) => e.id === doneId("bins1", "2026-12-20", "me1"))?.at;
    await mount();
    await press("Take out the bins");
    expect(buttons().map(nameOf).filter((n) => n.startsWith("Change "))).toHaveLength(1);
    await press("Change ");
    await press("Remove");
    expect(ids()).not.toContain(doneId("bins1", "2026-12-20", "me1"));
    await press("Undo");
    expect(team.all("chores").find((e) => e.id === doneId("bins1", "2026-12-20", "me1"))?.value).toEqual({ name: "Ben", note: "New bags", at: marked });
  });
  it("keeps what a teammate changed while the form was open, and Undo takes back only one's own change", async () => {
    await put("asha", factsId("bins1"), bins({ place: "Hall" }));
    await mount();
    await press("More for Take out the bins");
    await press("Edit");
    await put("asha", factsId("bins1"), bins({ place: "Hall", every: 2, notes: "Green on odd weeks" }));
    await type("What needs doing", "Bins and boxes");
    await press("Save changes");
    const facts = () => team.all("chores")[0]?.value;
    expect(facts()).toMatchObject({ name: "Bins and boxes", every: 2, notes: "Green on odd weeks", place: "Hall" });
    await put("asha", factsId("bins1"), { ...facts(), place: "Yard" });
    await press("Undo");
    expect(facts()).toMatchObject({ name: "Take out the bins", every: 2, notes: "Green on odd weeks", place: "Yard" });
  });
  it("says that someone else was first, in words for a person", async () => {
    await put("asha", factsId("bins1"), bins());
    await mount();
    team.state.refuse = Object.assign(new Error("conflict on c:bins1"), { code: "conflict", collabCode: "collab_conflict" });
    await press("More for Take out the bins");
    await press("Take off the shared list");
    expect(document.body.textContent).toContain("Someone else just changed this");
  });
  it("comes off the list for everyone, and back", async () => {
    await put("asha", factsId("bins1"), bins());
    await mount();
    await press("More for Take out the bins");
    expect(has("Pause")).toBe(false);
    await press("Take off the shared list");
    expect(text()).toContain("Chores you do together");
    await press("Taken off the list");
    await press("Bring back Take out the bins");
    await press("Close");
    expect(row("bins1")).toContain("Take out the bins");
  });
  it("tells Mini which chore is open, and only a shared one", async () => {
    await run("chores.add.v1", { name: "Private thing", rhythm: "every week" });
    await put("asha", factsId("bins1"), bins());
    await mount("Yours");
    await press("Private thing");
    expect(shell.show.mock.calls.every(([item]) => item === null)).toBe(true);
    await act(async () => { shell.open?.("bins1"); });
    await settle();
    expect(dialog()).toContain("Taking turns");
    expect(shell.show).toHaveBeenLastCalledWith({ key: "bins1", title: "Take out the bins" });
    await act(async () => { shell.open?.("lost1"); });
    await settle();
    expect(text()).toContain("That chore is not on the shared list any more.");
  });
  it("names the list when no chore is open, and opens it again from a teammate's link", async () => {
    await put("asha", factsId("bins1"), bins());
    await mount();
    expect(shell.show).toHaveBeenLastCalledWith({ key: "chores", title: "Shared chores" });
    await press("Yours");
    expect(shell.show).toHaveBeenLastCalledWith(null);
    await act(async () => { shell.open?.("chores"); });
    await settle();
    expect(row("bins1")).toContain("Take out the bins");
    expect(text()).not.toContain("any more");
    expect(shell.show).toHaveBeenLastCalledWith({ key: "chores", title: "Shared chores" });
  });
  it("tells teammates what was done by hand and never to which chore, and leaves out Undo and what others did", async () => {
    await put("asha", factsId("bins1"), bins());
    await mount();
    const said = () => shell.did.mock.calls.map(([words]) => words);
    await press("Mark Take out the bins done");
    expect(said()).toEqual(["did a chore"]);
    await press("Undo");
    await put("ben", doneId("bins1", "2026-12-24", "ben"), { name: "Ben" });
    expect(said()).toEqual(["did a chore"]);
    await press("Take out the bins");
    await press("Take turns");
    expect(said()).toEqual(["did a chore", "takes turns now"]);
    await press("More for Take out the bins");
    await press("Take off the shared list");
    // Said of the list: nothing is left of the chore for anybody to open.
    expect(shell.show).toHaveBeenLastCalledWith({ key: "chores", title: "Shared chores" });
    expect(said()).toEqual(["did a chore", "takes turns now", "took a chore off the list"]);
    expect(said().join(" ")).not.toMatch(/bins/i);
  });
  it("tells nobody of a change the team refused", async () => {
    await put("asha", factsId("bins1"), bins());
    await mount();
    team.state.refuse = Object.assign(new Error("conflict on c:bins1"), { code: "conflict", collabCode: "collab_conflict" });
    await press("Mark Take out the bins done");
    expect(document.body.textContent).toContain("Someone else just changed this");
    expect(shell.did).not.toHaveBeenCalled();
  });
});

describe("when it cannot be changed or reached", () => {
  it("shows a viewer the list without a single control that changes it", async () => {
    team.say(team.scope({ role: "viewer" }));
    const who = vi.fn(); Object.assign(team.collab, { who });
    await put("asha", factsId("bins1"), bins());
    await put("asha", doneId("bins1", "2026-12-23", "asha"), { name: "Asha" });
    await mount();
    expect(text()).toContain("You can look at these chores but not change them.");
    await press("Ask for access…");
    expect(who).toHaveBeenCalledWith({ ask: true });
    await press("Take out the bins");
    expect(buttons().map(nameOf).filter((n) => /^(mark|done|i did|not now|say|take turns|pass|leave|add|more for|change|ideas)/i.test(n))).toEqual([]);
  });
  it("says so when the team cannot be reached", async () => {
    team.state.unreachable = true;
    await mount();
    expect(text()).toContain("Mini cannot reach your team just now");
  });
  it("puts the row back when Done is refused, and says why", async () => {
    await put("asha", factsId("bins1"), bins());
    await mount();
    team.state.refuse = Object.assign(new Error("raw"), { code: "x", collabCode: "collab_offline" });
    await press("Mark Take out the bins done");
    expect(text()).toContain("Mini cannot reach your team just now. Try again when you are back online.");
    expect(has("Mark Take out the bins done")).toBe(true);
  });
  it("says that it went offline in a region that was already there", async () => {
    await put("asha", factsId("bins1"), bins());
    await mount();
    const region = root.querySelector('.ch-main [role="status"]');
    expect(region?.textContent).toBe("");
    await act(async () => { team.setStatus("offline"); }); await settle();
    expect(root.querySelector('.ch-notice > [role="status"]')).toBe(region);
    expect(region?.textContent).toMatch(/^You are offline/);
  });
});

describe("the days on a shared chore's page, with the keyboard alone", () => {
  it("are one stop for Tab, with the arrows and End between them, Say thanks as well", async () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    await put("asha", factsId("bins1"), bins({ log: [] }));
    for (const day of ["2026-12-20", "2026-12-21", "2026-12-22"]) await put("me1", doneId("bins1", day, "me1"), { name: "Ben" });
    await put("asha", doneId("bins1", "2026-12-23", "asha"), { name: "Asha" });
    await mount();
    await press("Take out the bins");
    const all = () => [...document.querySelectorAll<HTMLElement>(".ch-history button")];
    expect(all().map(nameOf)[0]).toBe("Say thanks to Asha");
    expect(all()).toHaveLength(4);
    expect(all().filter((b) => b.tabIndex === 0)).toHaveLength(1);
    all()[0]?.focus();
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(all().at(-1));
    expect(all().filter((b) => b.tabIndex === 0)).toEqual([document.activeElement]);
    vi.restoreAllMocks();
  });
});

describe("two people at the shared chores in the same moment", () => {
  const CHANGED = "It was changed again since, so it was left as it is.", LID = { name: "Asha", day: TODAY, note: "The lid is loose" };
  const facts = (id = "bins1") => team.all("chores").find((e) => e.id === factsId(id))?.value;
  const at = (hour: number) => host.clock.set(new Date(2026, 11, 24, hour));
  const correct = async (words: string) => { await press("Change 24 December"); await type("Note (optional)", words); await press("Save changes"); };
  it("keeps a teammate's note for next time when an entry of the same day is corrected, taken off, or brought back", async () => {
    await put("asha", factsId("bins1"), bins()); await put("me1", doneId("bins1", TODAY, "me1"), { name: "Ben", note: "New bgs" });
    at(11); await put("asha", noteId("bins1", "asha"), LID); at(12); await mount(); await press("Take out the bins"); expect(dialog()).toContain("The lid is loose");
    await correct("New bags"); expect(dialog()).toContain("New bags"); expect(dialog()).toContain("The lid is loose"); expect(row("bins1")).toContain("Note from Asha");
    await press("Undo"); expect(dialog()).toContain("New bgs"); expect(dialog()).toContain("The lid is loose");
    await press("Change 24 December"); await press("Remove"); await press("Undo"); expect(dialog()).toContain("New bgs"); expect(dialog()).toContain("The lid is loose");
  });
  it("lets go of the note once it is really done again, and has it back when that is taken back", async () => {
    await put("asha", factsId("bins1"), bins()); await put("me1", doneId("bins1", TODAY, "me1"), { name: "Ben" }); at(11); await put("asha", noteId("bins1", "asha"), LID);
    at(12); await mount(); await press("Take out the bins"); await press("More for Take out the bins"); await press("Done on another day…"); await type("Day it was done", TODAY); await press("Mark done");
    expect(dialog()).not.toContain("The lid is loose"); await press("Undo"); expect(dialog()).toContain("The lid is loose");
  });
  it("keeps thanks, a turn passed on, a tick and a day put off when the day of an entry is corrected, and when that is taken back", async () => {
    await put("asha", factsId("bins1"), bins({ parts: ["Paper", "Glass"], putOff: { to: "2026-12-30", from: "2026-12-23" } }));
    await put("asha", turnId("bins1", "asha"), { name: "Asha", since: 1, to: { id: "cara", name: "Cara", round: "2026-12-23", at: 3 } }); await put("cara", turnId("bins1", "cara"), { name: "Cara", since: 2 }); await put("kim", turnId("bins1", "kim"), { name: "Kim", since: 0 });
    await put("asha", doneId("bins1", "2026-12-20", "asha"), { name: "Asha" }); await put("me1", doneId("bins1", "2026-12-23", "me1"), { name: "Ben" });
    await put("asha", thanksId("bins1", "2026-12-23", "asha"), { name: "Asha" }); await put("cara", partsId("bins1", "cara"), { name: "Cara", round: "2026-12-23", parts: ["Glass"] });
    await mount(); await press("Take out the bins");
    const all = () => { const said = dialog(); for (const words of ["Cara's turn", "Thanks from Asha", "Glass"]) expect(said).toContain(words); expect(row("bins1")).toContain("1 of 2 parts done"); expect(text()).toContain("30 Dec"); };
    all(); await press("Change 23 December"); await type("Day it was done", "2026-12-22"); await press("Save changes"); expect(ids()).toContain(doneId("bins1", "2026-12-22", "me1")); all();
    await put("kim", thanksId("bins1", "2026-12-22", "kim"), { name: "Kim" }); expect(dialog()).toContain("Asha and Kim");
    await press("Undo"); expect(ids()).toContain(doneId("bins1", "2026-12-23", "me1")); all(); expect(dialog()).toContain("Asha and Kim");
  });
  it("keeps a new chore that a teammate changed, joined or did when it is taken back, and says so", async () => {
    await mount(); const add = async (name: string) => { await press("Add"); await type("What needs doing", name); await act(async () => { buttons().filter((b) => nameOf(b) === "Add chore").at(-1)?.click(); }); await act(async () => {}); const id = team.all("chores").find((e) => e.value.name === name)?.id.slice(2); if (!id) throw new Error("not added"); return id; };
    const one = await add("Water the plants"); await put("asha", turnId(one, "asha"), { name: "Asha", since: 1 }); await press("Undo");
    expect(document.body.textContent).toContain("Someone else has used it since, so it stays on the list."); expect(facts(one)).toBeDefined();
    const two = await add("Clear the sink"); await put("asha", factsId(two), { ...facts(two), notes: "Hot water" }); await press("Undo"); expect(facts(two)).toMatchObject({ notes: "Hot water" });
    const three = await add("Sweep the hall"); team.state.first = () => team.put("chores", "asha", factsId(three), { ...facts(three), notes: "Both floors" }); await press("Undo"); expect(facts(three)).toMatchObject({ notes: "Both floors" });
  });
  it("says so when all or some of a change stays as a teammate has it", async () => {
    await put("asha", factsId("bins1"), bins()); await mount(); await press("More for Take out the bins"); await press("Edit"); await type("Notes", "Blue bags"); await press("Save changes");
    await put("asha", factsId("bins1"), { ...facts(), notes: "Black bags" }); await press("Undo"); expect(document.body.textContent).toContain(CHANGED); expect(facts()).toMatchObject({ notes: "Black bags" });
    await press("More for Take out the bins"); await press("Edit"); await type("Notes", "Red bags"); await type("Place or group", "Yard"); await press("Save changes");
    await put("asha", factsId("bins1"), { ...facts(), notes: "Green bags" }); await press("Undo");
    expect(document.body.textContent).toContain("Some of it was changed again since, and that stays."); expect(facts()).toMatchObject({ notes: "Green bags" }); expect(facts()).not.toHaveProperty("place");
  });
  it("does not clear a chore, or its days, that a teammate brings back just then", async () => {
    await put("asha", factsId("bins1"), bins({ gone: "2026-11-01" })); await put("asha", doneId("bins1", "2026-10-30", "asha"), { name: "Asha" });
    team.state.first = () => team.put("chores", "asha", factsId("bins1"), bins()); await mount();
    expect(ids()).toEqual([factsId("bins1"), doneId("bins1", "2026-10-30", "asha")].sort()); expect(row("bins1")).toContain("Take out the bins");
  });
  it("sends only what the person changed after a refusal, never what the form had read before", async () => {
    await put("asha", factsId("bins1"), bins({ place: "Hall", notes: "Old bags" })); await mount(); await press("More for Take out the bins"); await press("Edit"); await type("What needs doing", "Bins out");
    await put("asha", factsId("bins1"), bins({ name: "The bins", place: "Yard", notes: "Black bags", every: 2 })); await press("Save changes"); expect(dialog()).toContain("Someone else just changed this.");
    await put("asha", factsId("bins1"), bins({ name: "The bins", place: "Shed", notes: "Green bags", every: 3 })); await press("Save changes");
    expect(facts()).toMatchObject({ name: "Bins out", place: "Shed", notes: "Green bags", every: 3 });
  });
  it("stays half written when a link or a widget asks for another chore", async () => {
    await put("asha", factsId("bins1"), bins()); const own = await run("chores.add.v1", { name: "Descale the kettle", rhythm: "every 3 months" }) as { chore: { id: string } };
    for (const side of ["Shared", "Yours"] as const) {
      if (side === "Shared") await mount(); else await press("Yours");
      await press("Add"); await type("What needs doing", "Water the plants");
      for (const from of [() => shell.open?.("bins1"), () => shell.open?.(`mine:${own.chore.id}`), () => { for (const fn of shell.listeners.get("params") ?? []) fn({ side: side === "Shared" ? "yours" : "shared", chore: own.chore.id }); }]) {
        shell.toast.mockClear();
        await act(async () => { from(); }); await settle();
        expect([...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')].map((i) => i.value)).toContain("Water the plants");
        expect(shell.toast).toHaveBeenCalledWith("Finish or close what is open in Chores first.");
      }
      await press("Cancel"); if (has("Discard")) await press("Discard");
    }
  });
});
