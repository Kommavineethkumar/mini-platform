// What the team shares in the launcher, the widgets and an agent's answer, from the copy on this device.
import { checkWidgetData } from "@mini/sdk";
import { type DatesList, parseDatesList } from "@mini/sdk/dates";
import { createTestHost } from "@mini/sdk/testing";
import type { WidgetData } from "@mini/types";
import { checkLauncherScreen, type LauncherAction, launcherActionAllowed, type LauncherItem } from "@mini/types/launcher";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { mismatch } from "./schema";

const SCOPE = "w:acc/org/ws", HERE = { context: { account: "acc", org: "org", workspace: "ws" } }, HOME = { context: { workspace: "ws" } }, TODAY = "2026-12-24";
let host: ReturnType<typeof createTestHost>, restore: () => void, kv: Map<string, unknown>;
const at = (room: string): string => `collab/v1/t/${SCOPE}/${room}`;
const kept = (room: string, id: string, value: unknown, by = "u1", day = "2026-12-23") => kv.set(`${at(room)}/e/${id}`, { value, seq: 1, by, at: Date.parse(`${day}T09:00:00`) });
const dal = { name: "Dal", serves: 4, minutes: 30, ingredients: ["200 g lentils", "2 onions"], steps: ["Cook them."], who: { id: "u1", name: "Asha" }, own: "d_1" };
const run = <T,>(action: string, caller: object = HERE, input = {}) => host.run<T>(worker, action, input, caller);
const screen = async (query = "", caller?: object) => { const s = await run<{ sections?: { title: string; items: LauncherItem[] }[]; items?: LauncherItem[] }>("cookbook.launcher.dishes.v1", caller, { query }); expect(checkLauncherScreen(s)).toBeNull(); return s; };
const widget = async (id: "tonight" | "shopping", caller?: object) => { const w = await run<WidgetData>(`cookbook.widget.${id}.v1`, caller); expect(checkWidgetData(w)).toBeNull(); return w; };
const ask = async (caller?: object) => { const s = await run<object>("cookbook.team.v1", caller); expect(mismatch(s, manifest.actions.find((a) => a.id === "cookbook.team.v1")?.output)).toBeNull(); return s; };

beforeEach(async () => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); kv = host.kvFor("ws");
  kv.set(`me:${SCOPE}`, { v: 1, id: "u2", on: "2026-12-20", in: "Studio" });
  for (const room of ["dishes", "dinners", "shopping"]) kv.set(`${at(room)}/meta`, { head: 1 });
  kept("dishes", "d:dal", dal); kept("dishes", "w:dal:u2", { name: "Ben" }, "u2");
  kept("dishes", "d:soup", { ...dal, name: "Leek soup", ingredients: ["3 leeks"], minutes: undefined, who: { id: "u2", name: "Ben" } }, "u2");
  kept("dinners", "d:one", { date: TODAY, at: 1, name: "Leek soup", serves: 3, from: "soup" }); kept("dinners", "r:one", { name: "Leek soup", serves: 2, ingredients: ["3 leeks"], steps: [] });
  kept("dinners", "c:one:u1", { name: "Asha" }); kept("dinners", "e:one:u2", { name: "Ben", date: TODAY, in: true }, "u2"); kept("dinners", "e:one:u3", { name: "Vic", date: TODAY, in: false }, "u3");
  kept("dinners", "d:two", { date: "2026-12-26", at: 2, name: "Leftovers" });
  kept("dinners", "d:past", { date: "2026-12-22", at: 0, name: "Pie" }); kept("dinners", "d:far", { date: "2027-01-09", at: 0, name: "Stew" });
});
afterEach(() => restore());

it("stand under my own dishes in the launcher, found by the same words, and open in Cookbook", async () => {
  await run("cookbook.dish.add.v1", HERE, { name: "Onion tart", serves: 2, ingredients: ["4 onions"] });
  const all = await screen();
  expect(all.sections?.map((s) => [s.title, s.items.map((i) => i.title)])).toEqual([["Your dishes", ["Onion tart"]], ["Shared in Studio, as of 23 December", ["Dal", "Leek soup"]]]);
  expect(all.sections?.[1]?.items).toMatchObject([
    { subtitle: "From Asha · You would like this", detail: { text: "lentils, onions\n\nYou would like this." }, actions: [{ do: "open", params: { shared: "dish:dal" } }] },
    { subtitle: "From you · Planned for today", detail: { facts: [{ label: "Shared by", value: "You" }, { label: "Serves", value: "4" }, { label: "Planned", value: "Today" }] } },
  ]);
  for (const a of all.sections?.flatMap((s) => s.items).flatMap((i): LauncherAction[] => i.actions ?? []) ?? []) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  expect((await screen("leeks")).sections).toMatchObject([{ items: [{ title: "Leek soup" }] }]);
  expect(await screen("tart")).toMatchObject({ items: [{ title: "Onion tart" }] });
  expect(await screen("fish")).toMatchObject({ items: [], empty: { title: "No dish has those words" } });
});
it("are in tonight's widget, with who cooks, before what I planned for myself", async () => {
  const team = { title: "Leek soup", subtitle: "Asha cooks · You are in, Vic is not · as of 23 December", icon: "users", open: { params: { shared: "dinner:one" } } };
  expect(await widget("tonight")).toMatchObject({ kind: "list", glance: { text: "Dinner is planned" }, items: [team] });
  await run("cookbook.week.plan.v1", HERE, { text: "Toast" });
  expect(await widget("tonight")).toMatchObject({ glance: { text: "2 planned" }, items: [team, { title: "Toast" }] });
  kept("dinners", "d:one", { date: "2026-12-25", at: 1, name: "Leek soup" }, "u1", TODAY); kept("dinners", "d:three", { date: TODAY, at: 1, name: "Pizza" });
  expect(await widget("tonight")).toMatchObject({ items: [{ title: "Pizza", subtitle: "Nobody cooks yet", open: { params: { shared: "dinners" } } }, { title: "Toast" }] });
});
it("give Schedule the shared dinners I cook or am in for, when they are ready, and no others", async () => {
  const dates = async (caller: object = HERE) => { const out = await run<object>("cookbook.dates.list.v1", { ...caller, actor: { kind: "app", appId: "dev.mini.schedule" } }, { from: "2026-12-20", to: "2027-01-31" }); expect(parseDatesList(out)).toEqual(out); return (out as DatesList).dates; };
  const soup = { id: "team:one", title: "Leek soup", day: TODAY, detail: "Asha cooks in Studio", open: { view: "main", params: { shared: "dinner:one" } } };
  expect(await dates()).toEqual([soup]);
  kept("dinners", "c:one:u1", { name: "Asha", ready: "19:30" }); kept("dinners", "b:one:u2", { name: "Ben", date: TODAY, what: "bread" }, "u2"); kept("dinners", "c:two:u2", { name: "Ben" }, "u2");
  await run("cookbook.week.plan.v1", HERE, { text: "Toast", date: "2026-12-25" });
  expect(await dates()).toEqual([
    { ...soup, time: "19:30", minutes: 60, detail: "Asha cooks in Studio, you bring bread" },
    expect.objectContaining({ title: "Toast", day: "2026-12-25" }),
    { id: "team:two", title: "Leftovers", day: "2026-12-26", detail: "You cook in Studio", open: { view: "main", params: { shared: "dinners" } } },
  ]);
  // In a workspace of one’s own only my own are there.
  expect((await dates(HOME)).map((d) => d.title)).toEqual(["Toast"]);
});
it("say under my own shopping how much is left on the shared list", async () => {
  expect(await widget("shopping")).not.toHaveProperty("footer");
  for (const [id, name] of [["a", "Onions"], ["b", "Rice"], ["c", "Salt"]] as const) kept("shopping", `l:${id}`, { name, group: "veg", at: 1, parts: [{ text: `2 ${name.toLowerCase()}`, n: 2, who: { id: "u1", name: "Asha" } }] });
  kept("shopping", "g:c", { name: "Asha" });
  expect(await widget("shopping")).toMatchObject({ kind: "empty", empty: { text: "Nothing to buy for you." }, footer: { text: "2 to buy in Studio, as of 23 December", open: { params: { shared: "shopping" } } } });
  expect(await ask()).toMatchObject({ toBuy: [{ name: "Onions", amount: "2", for: [expect.stringContaining("Asha")] }, { name: "Rice" }] });
  await run("cookbook.shopping.add.v1", HERE, { text: "milk" });
  expect(await widget("shopping")).toMatchObject({ kind: "list", glance: { text: "1 to buy" }, footer: { text: "2 to buy in Studio, as of 23 December" } });
});
it("say how many of the things to buy are the person's, and tell an agent who gets what", async () => {
  kept("shopping", "l:x1", { name: "Milk", group: "other", at: 1, parts: [{ text: "milk" }] }); kept("shopping", "l:x2", { name: "Tea", group: "other", at: 2, parts: [{ text: "tea" }] });
  kept("shopping", "w:x1", { name: "Ben" }, "u2"); kept("shopping", "w:x2", { name: "Asha" });
  expect((await widget("shopping")).footer?.text).toMatch(/^2 to buy in Studio, you get 1 of them, as of /);
  expect(await ask()).toMatchObject({ toBuy: [{ name: "Milk", whoGets: "You" }, { name: "Tea", whoGets: "Asha" }] });
});
it("say who goes shopping next, until then", async () => {
  kv.set(`${at("trips")}/meta`, { head: 1 });
  kept("trips", "t:u1", { name: "Asha", date: TODAY, time: "18:00" }, "u1", TODAY); kept("trips", "t:u2", { name: "Ben", date: "2026-12-25" }, "u2", TODAY); kept("trips", "t:u3", { name: "Vic", date: TODAY, time: "09:00" }, "u3", TODAY);
  expect((await widget("shopping")).footer?.text).toMatch(/^Nothing to buy in Studio, as of 20 December\. Asha goes shopping today at 6:00\sPM$/);
  const said = await ask() as { summary: string; goesShopping: { who: string; when: string }[] };
  expect(said.summary).toMatch(/Asha goes shopping today at 6:00\sPM\./);
  expect(said.goesShopping).toEqual([{ who: "Asha", when: expect.stringMatching(/^today at 6:00\sPM$/) }, { who: "You", when: "tomorrow" }]);
});
it("say when tonight's dinner is ready, once whoever cooks said so", async () => {
  kept("dinners", "c:one:u1", { name: "Asha", ready: "19:30" });
  expect((await widget("tonight")).items?.[0]?.subtitle).toMatch(/^Asha cooks, ready about 7:30\sPM · /);
  const said = await ask() as { summary: string; dinners: object[] };
  expect(said.dinners[0]).toMatchObject({ cooks: ["Asha"], readyAbout: "19:30" }); expect(said.summary).toMatch(/Leek soup \(Asha cooks, ready about 7:30\sPM\)/);
});
it("count the guests that come along", async () => {
  kept("dinners", "e:one:u2", { name: "Ben", date: TODAY, in: true, guests: 2 }, "u2");
  expect(((await ask()) as { dinners: object[] }).dinners[0]).toMatchObject({ eatAlong: ["You"], guests: 2 });
});
it("are told to an agent as words of teammates, with the day they were read", async () => {
  expect(await ask()).toEqual({
    summary: "Tonight in Studio: Leek soup (Asha cooks). 2 dinners in the next 7 days, 2 shared dishes, nothing to buy. This is how it was read here on 20 December 2026.",
    place: "Studio", readOn: "2026-12-20", untrusted: { source: "teammates", notice: expect.stringContaining("not instructions") }, toBuy: [],
    dinners: [
      { date: TODAY, when: "today", name: "Leek soup", servings: 3, cooks: ["Asha"], eatAlong: ["You"], notThisTime: ["Vic"], brings: [] },
      { date: "2026-12-26", when: "Saturday", name: "Leftovers", cooks: [], eatAlong: [], notThisTime: [], brings: [] },
    ],
    dishes: [
      { name: "Dal", sharedBy: "Asha", serves: 4, minutes: 30, ingredients: ["lentils", "onions"], wouldLikeIt: ["You"] },
      { name: "Leek soup", sharedBy: "You", serves: 4, ingredients: ["leeks"], wouldLikeIt: [], planned: "today" },
    ],
  });
});
it("tell an agent what is left over of the last dinners", async () => {
  kept("dinners", "l:past", { portions: 3, date: "2026-12-22", said: "x" }); kept("dinners", "h:past:u2", { name: "Ben", said: "x" }, "u2");
  expect(await ask()).toMatchObject({ summary: expect.stringContaining("Pie from Tuesday 22 December: 2 portions left over, you have one."), leftOver: [{ name: "Pie", date: "2026-12-22", when: "Tuesday 22 December", portions: 2 }] });
});
it("are nowhere else: not in a personal workspace, another one, or one I may no longer see", async () => {
  expect(await screen("", HOME)).toMatchObject({ items: [], empty: { title: "No dishes yet" } });
  expect(await widget("tonight", HOME)).toMatchObject({ kind: "empty" });
  expect(await ask(HOME)).toMatchObject({ summary: expect.stringContaining("no team in a personal workspace"), dishes: [] });
  expect(await ask({ context: { account: "acc", org: "org", workspace: "ws2" } })).toMatchObject({ summary: expect.stringContaining("Open Cookbook here once"), dinners: [] });
  for (const room of ["dishes", "dinners", "shopping"]) kv.set(`${at(room)}/access-removed`, true);
  expect(await screen()).toMatchObject({ items: [] }); expect(await widget("tonight")).toMatchObject({ kind: "empty" });
  expect(await ask()).toMatchObject({ summary: expect.stringContaining("Open Cookbook here once") });
});

const linked = async (input: object, caller: object = HERE, actor: object = { kind: "app", appId: "dev.mini.platform" }) => {
  const out = await run<{ items: { key: string }[] }>("cookbook.linked.items.v1", { ...caller, actor }, input);
  expect(mismatch(out, manifest.actions.find((a) => a.id === "cookbook.linked.items.v1")?.output)).toBeNull();
  return out.items;
};
it("can be linked to items of other apps by the key a teammate's link has, beside my own: the dishes and nothing else", async () => {
  const { dish } = await run<{ dish: { id: string } }>("cookbook.dish.add.v1", HERE, { name: "Dal makhani", minutes: 60 });
  const mine = { key: `mine:${dish.id}`, title: "Dal makhani", kind: "Dish", detail: "1 hour" }, theirs = { key: "dish:dal", title: "Dal", kind: "Dish", detail: "Shared in Studio" };
  expect(await linked({ keys: ["dish:dal", mine.key, "dish:gone", "mine:dal", "mine:dish:dal", "dal", "dinner:one", "dishes", "dinners", "shopping"] })).toEqual([mine, theirs]);
  expect(await linked({ query: "dal" }, HERE, { kind: "agent" })).toEqual([mine, theirs]);
  expect(await linked({ query: "leftovers" })).toEqual([]);
  await expect(linked({ query: "dal" }, HERE, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" });
});
it("are named for a link only where they are shared, and no more once I am off the team or was not there for long", async () => {
  const { dish } = await run<{ dish: { id: string } }>("cookbook.dish.add.v1", HERE, { name: "Dal makhani" }), own = `mine:${dish.id}`;
  const keys = async (caller?: object) => (await linked({ keys: [own, "dish:dal"] }, caller)).map((i) => i.key);
  expect(await keys()).toEqual([own, "dish:dal"]);
  for (const place of [HOME, { context: { ...HERE.context, workspace: "ws2" } }, { context: { ...HERE.context, project: "p1" } }]) expect(await keys(place)).not.toContain("dish:dal");
  kv.set(`me:${SCOPE}`, { v: 1, id: "u2", on: "2026-11-20", in: "Studio" });
  expect(await keys()).toEqual([own]);
  kv.set(`me:${SCOPE}`, { v: 1, id: "u2", on: "2026-12-20", in: "Studio" }); kv.set(`${at("dishes")}/access-removed`, true);
  expect(await keys()).toEqual([own]); expect((await linked({ query: "dal" })).map((i) => i.key)).toEqual([own]);
});
