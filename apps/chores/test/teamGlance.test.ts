// The shared chores in the launcher, the widget and an agent's answer, from the copy on this device.
import { checkWidgetData } from "@mini/sdk";
import { type DatesList, parseDatesList } from "@mini/sdk/dates";
import { createTestHost } from "@mini/sdk/testing";
import type { WidgetData } from "@mini/types";
import { checkLauncherScreen, type LauncherAction, launcherActionAllowed, type LauncherItem } from "@mini/types/launcher";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { misfit, type Schema } from "./schema";

const SCOPE = "w:acc/org/ws", AT = `collab/v1/t/${SCOPE}/chores`, HERE = { context: { account: "acc", org: "org", workspace: "ws" } }, HOME = { context: { workspace: "ws" } };
let host: ReturnType<typeof createTestHost>, restore: () => void, kv: Map<string, unknown>;
const kept = (id: string, value: unknown, by = "u1") => kv.set(`${AT}/e/${id}`, { value, seq: 1, by, at: Date.parse("2026-12-23T09:00:00") });
const chore = (id: string, x: object) => kept(`c:${id}`, { v: 1, name: "Water the plants", every: 1, unit: "week", log: [], ...x });
const run = <T,>(action: string, caller: object = HERE, input = {}) => host.run<T>(worker, action, input, caller);
const screen = async (caller?: object) => { const s = await run<{ sections: { title: string; items: LauncherItem[] }[] }>("chores.launcher.done.v1", caller); expect(checkLauncherScreen(s)).toBeNull(); return s.sections; };
const ask = async (caller?: object) => { const s = await run<object>("chores.team.v1", caller); expect(misfit(s, (manifest.actions.find((a) => a.id === "chores.team.v1")?.output ?? {}) as Schema)).toBeNull(); return s; };
const widget = async (caller?: object) => { const w = await run<WidgetData>("chores.widget.due.v1", caller); expect(checkWidgetData(w)).toBeNull(); return w; };

beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); kv = host.kvFor("ws");
  kv.set(`me:${SCOPE}`, { v: 1, id: "u2", on: "2026-12-20", in: "Studio" }); kv.set(`${AT}/meta`, { head: 1 });
  chore("plants", { place: "Office", notes: "Not the cactus" }); kept("d:plants:2026-12-15:u1", { name: "Asha" });
  kept("t:plants:u1", { name: "Asha", since: 1 }); kept("t:plants:u2", { name: "Ben", since: 2 }, "u2");
  chore("bins", { name: "Take out the bins" }); kept("d:bins:2026-12-22:u2", { name: "Ben" }, "u2");
  kept("t:bins:u1", { name: "Asha", since: 1 }); kept("t:bins:u2", { name: "Ben", since: 2 }, "u2"); kept("t:bins:u3", { name: "Vic", since: 3 }, "u3");
  kept("a:u3", { name: "Vic", times: [{ from: "2026-12-20", until: "2027-01-04" }] }, "u3");
  chore("oldone", { name: "Feed the fish", gone: "2026-12-20" });
});
afterEach(() => restore());

it("stand under my own in the launcher, with whose turn each is, and open in Chores", async () => {
  await run("chores.add.v1", HERE, { name: "Wash the car", rhythm: "1 month", lastDone: "today" });
  const all = await screen();
  expect(all.map((s) => s.title)).toEqual(["Later", "Shared in Studio, as of 23 Dec"]);
  expect(all[1]?.items).toMatchObject([
    { title: "Water the plants", subtitle: "Due 2 days ago · Your turn", icon: "bell", tags: [{ text: "Office" }], detail: { text: "Not the cactus" }, actions: [{ do: "open", params: { shared: "plants" } }] },
    { title: "Take out the bins", icon: "users", subtitle: expect.stringContaining("Asha's turn") },
  ]);
  expect(all[1]?.items[1]?.detail?.facts).toEqual(expect.arrayContaining([{ label: "Whose turn", value: "Asha" }, { label: "Last done", value: "22 Dec by you" }, { label: "Away", value: "Vic, back 4 Jan" }]));
  for (const a of all.flatMap((s) => s.items).flatMap((i): LauncherAction[] => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
});
it("are found by the launcher's own search beside mine, and Return opens either", async () => {
  await run("chores.add.v1", HERE, { name: "Water the lawn", rhythm: "1 month" });
  const s = await run<{ sections: { title: string; items: LauncherItem[] }[] }>("chores.launcher.find.v1", HERE, { query: "water" });
  expect(checkLauncherScreen(s)).toBeNull();
  expect(s.sections.map((x) => [x.title, x.items.map((i) => [i.title, i.actions?.[0]?.do])])).toEqual([
    ["Your chores", [["Water the lawn", "open"]]], ["Shared in Studio, as of 23 Dec", [["Water the plants", "open"], ["Take out the bins", "open"]]],
  ]);
});
it("give Schedule the next day it is my turn, and never anybody else's", async () => {
  const dates = async (to = "2027-01-31") => { const out = await run<object>("chores.dates.list.v1", { ...HERE, actor: { kind: "app", appId: "dev.mini.schedule" } }, { from: "2026-12-01", to }); expect(parseDatesList(out)).toEqual(out); return (out as DatesList).dates; };
  chore("lamp", { name: "Dust the lamp" }); kept("t:lamp:u1", { name: "Asha", since: 1 });
  expect(await dates()).toEqual([
    { id: "team:plants", title: "Water the plants", day: "2026-12-24", detail: "Your turn in Studio, due 2 days ago", open: { view: "main", params: { shared: "plants" } } },
    { id: "team:bins", title: "Take out the bins", day: "2027-01-05", detail: "Your turn in Studio, every week", open: { view: "main", params: { shared: "bins" } } },
  ]);
  expect((await dates("2026-12-31")).map((d) => d.id)).toEqual(["team:plants"]);
  // Asha is on it now, so mine is the time after.
  kept("o:plants:u1", { name: "Asha", round: "2026-12-15", day: "2026-12-24" });
  expect((await dates()).find((d) => d.id === "team:plants")?.day).toBe("2026-12-31");
});
it("leave a paused one out of what is due, the four weeks ahead and Schedule", async () => {
  chore("plants", { name: "Water the plants", paused: true, pausedBy: { id: "u2", name: "Ben", day: "2026-12-20" } });
  const out = await run<{ chores: { key: string }[] }>("chores.team.v1"), plants = out.chores.find((x) => x.key === "plants");
  expect(plants).toMatchObject({ status: "paused", pausedBy: "You" }); for (const k of ["due", "turn", "next"]) expect(plants).not.toHaveProperty(k);
  const { dates } = await run<{ dates: { id: string }[] }>("chores.dates.list.v1", { ...HERE, actor: { kind: "app", appId: "dev.mini.schedule" } }, { from: "2026-12-01", to: "2027-01-31" });
  expect(dates.map((d) => d.id)).toEqual(["team:bins"]);
});
it("are told to an agent as words of teammates, with the day they were read", async () => {
  expect(await ask()).toMatchObject({
    summary: "1 due. 1 waits for the person, whose turn it is. This is the list as it was read here on 23 December 2026.", place: "Studio", readOn: "2026-12-23", count: 2, untrusted: { source: "teammates" },
    chores: [
      { key: "plants", name: "Water the plants", status: "due", when: "due 2 days ago", howOften: "every week", due: "2026-12-22", lastDone: "2026-12-15", lastDoneBy: ["Asha"], turn: "You", takeTurns: ["You", "Asha"], next: [{ day: "2026-12-24", who: "You" }, { day: "2026-12-31", who: "Asha" }, { day: "2027-01-07", who: "You" }, { day: "2027-01-14", who: "Asha" }], place: "Office", notes: "Not the cactus" },
      { name: "Take out the bins", lastDoneBy: ["You"], turn: "Asha", away: [{ name: "Vic", back: "2027-01-04" }] },
    ],
  });
});
it("are in the widget when they are due and it is my turn, before my own and in its count", async () => {
  expect(await widget()).toMatchObject({ kind: "list", subtitle: "due", glance: { text: "1 due" }, items: [{ title: "Water the plants", subtitle: "Your turn · overdue 2 days · as of 23 Dec", open: { params: { shared: "plants" } } }] });
  for (let n = 0; n < 14; n++) await run("chores.add.v1", HERE, { name: `Chore ${n}`, rhythm: "1 month" });
  const full = await widget();
  expect(full).toMatchObject({ glance: { text: "15 due" }, value: 15, footer: { text: "All chores" } });
  expect(full.items?.map((i) => i.title).slice(0, 2)).toEqual(["Water the plants", "Chore 0"]);
  kept("d:plants:2026-12-24:u1", { name: "Asha" });
  expect(await widget()).toMatchObject({ glance: { text: "14 due" } });
});
it("say who asks for a hand, with their words, and who does it for them", async () => {
  kept("t:bins:u1", { name: "Asha", since: 1, ask: { round: "2026-12-22", note: "Late on Thursday" } });
  expect(await ask()).toMatchObject({ summary: expect.stringContaining("Teammates ask for a hand with 1."), chores: [{ turn: "You" }, { turn: "Asha", asksForHand: { name: "Asha", note: "Late on Thursday" } }] });
  expect((await screen())[0]?.items[1]).toMatchObject({ subtitle: expect.stringContaining("Asha asks for a hand"), icon: "users", detail: { facts: expect.arrayContaining([{ label: "Asks for a hand", value: "Late on Thursday" }]) } });
  expect((await widget()).items).toHaveLength(1); // not due yet
  kept("d:bins:2026-12-22:u2", { name: "Ben" }, "u1"); kept("t:bins:u1", { name: "Asha", since: 1, ask: { round: "2026-12-14" } }); kept("d:bins:2026-12-14:u2", { name: "Ben" }, "u2");
  expect((await widget()).items).toMatchObject([{ title: "Water the plants" }, { title: "Take out the bins", subtitle: "Asha asks for a hand · overdue 3 days · as of 23 Dec" }]);
  kept("y:bins:u2", { name: "Ben", for: "u1", round: "2026-12-14" }, "u2");
  expect((await widget()).items).toMatchObject([{ title: "Take out the bins", subtitle: "You do it for Asha · overdue 3 days · as of 23 Dec" }, { title: "Water the plants" }]);
  expect(await ask()).toMatchObject({ summary: expect.stringContaining("2 wait for the person"), chores: [{ name: "Take out the bins", turn: "You", doneFor: "Asha" }, {}] });
});
it("say what someone left for next time", async () => {
  kept("n:bins:u1", { name: "Asha", day: "2026-12-23", note: "The lid is loose" });
  expect(await ask()).toMatchObject({ chores: [{}, { notesForNext: [{ name: "Asha", note: "The lid is loose" }] }] });
  expect((await screen())[0]?.items[1]).toMatchObject({ detail: { facts: expect.arrayContaining([{ label: "Note from Asha", value: "The lid is loose" }]) } });
});
it("say how far one is that people do together, and who did what", async () => {
  chore("plants", { parts: ["Water", "Dust the leaves"] }); kept("p:plants:u1", { name: "Asha", round: "2026-12-15", parts: ["Water"] });
  expect(await ask()).toMatchObject({ chores: [{ key: "plants", parts: [{ name: "Water", doneBy: ["Asha"] }, { name: "Dust the leaves" }] }, {}] });
  expect((await screen())[0]?.items[0]?.detail?.facts).toContainEqual({ label: "Parts", value: "1 of 2 done" });
  kept("d:plants:2026-12-23:u2", { name: "Ben", with: [{ id: "u1", name: "Asha" }] }, "u2");
  expect(await ask()).toMatchObject({ chores: expect.arrayContaining([expect.objectContaining({ key: "plants", lastDoneBy: ["You", "Asha"], turn: "Asha", parts: [{ name: "Water" }, { name: "Dust the leaves" }] })]) });
});
it("are nowhere else: not in a personal workspace, another one, or one I may no longer see", async () => {
  expect(await screen(HOME)).toEqual([]);
  expect(await widget(HOME)).toMatchObject({ kind: "empty" });
  expect(await ask(HOME)).toMatchObject({ summary: expect.stringContaining("no team in a personal workspace"), count: 0 });
  expect(await ask({ context: { account: "acc", org: "org", workspace: "ws2" } })).toMatchObject({ summary: expect.stringContaining("Open Chores here once"), count: 0 });
  kv.set(`${AT}/access-removed`, true);
  expect(await screen()).toEqual([]); expect(await widget()).toMatchObject({ kind: "empty" });
});
it("say so when the team has shared none yet", async () => {
  for (const key of [...kv.keys()]) if (key.startsWith(`${AT}/e/`)) kv.delete(key);
  expect(await ask()).toMatchObject({ summary: "No chores are shared in Studio yet. This is the list as it was read here on 20 December 2026.", count: 0 });
  expect(await screen()).toEqual([]);
});

it("leave out what a teammate is on already, and say who", async () => {
  expect(JSON.stringify(await widget())).toContain("Water the plants");
  kept("o:plants:u1", { name: "Asha", day: "2026-12-24", round: "2026-12-15" });
  expect(JSON.stringify(await widget())).not.toContain("Water the plants");
  expect((await screen())[0]?.items[0]).toMatchObject({ title: "Water the plants", subtitle: "Due 2 days ago · Asha is on it", icon: "users" });
  expect(await ask()).toMatchObject({ chores: expect.arrayContaining([expect.objectContaining({ name: "Water the plants", turn: "You", onItNow: "Asha" })]) });
});

const linked = async (input: object, caller: object = HERE, actor: object = { kind: "app", appId: "dev.mini.platform" }) => {
  const out = await run<{ items: { key: string }[] }>("chores.linked.items.v1", { ...caller, actor }, input);
  expect(misfit(out, (manifest.actions.find((a) => a.id === "chores.linked.items.v1")?.output ?? {}) as Schema)).toBeNull();
  return out.items;
};
it("can be linked to items of other apps by the key a teammate's link has, beside my own", async () => {
  const { chore: lawn } = await run<{ chore: { id: string } }>("chores.add.v1", HERE, { name: "Water the lawn", rhythm: "1 month", lastDone: "today" });
  const mine = { key: `mine:${lawn.id}`, title: "Water the lawn", kind: "Chore", detail: "Due 24 Jan", state: { label: "Later" }, facts: [{ label: "How often", value: "Every month" }] }, theirs = { key: "plants", title: "Water the plants", kind: "Chore", detail: "Shared in Studio" };
  expect(await linked({ keys: ["plants", mine.key, "oldone", "mine:plants", lawn.id, "c:plants"] })).toEqual([mine, theirs]);
  expect(await linked({ query: "water" }, HERE, { kind: "agent" })).toEqual([mine, theirs]);
  await expect(linked({ query: "water" }, HERE, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" });
});
it("are named for a link only where they are shared, and no more once I am off the team or was not there for long", async () => {
  const { chore: lawn } = await run<{ chore: { id: string } }>("chores.add.v1", HERE, { name: "Water the lawn", rhythm: "1 month" }), own = `mine:${lawn.id}`;
  // One of my own that became the shared "bins".
  kv.set("moved:mybins", "bins");
  const keys = async (caller?: object) => (await linked({ keys: [own, "plants", "mine:mybins"] }, caller)).map((i) => i.key);
  expect(await keys()).toEqual([own, "plants", "mine:mybins"]);
  expect((await linked({ query: "bins" })).map((i) => i.key)).toEqual(["bins"]);
  for (const at of [HOME, { context: { ...HERE.context, workspace: "ws2" } }, { context: { ...HERE.context, project: "p1" } }]) expect((await keys(at)).filter((k) => k !== own)).toEqual([]);
  kv.set(`me:${SCOPE}`, { v: 1, id: "u2", on: "2026-11-20", in: "Studio" });
  expect(await keys()).toEqual([own]);
  kv.set(`me:${SCOPE}`, { v: 1, id: "u2", on: "2026-12-20", in: "Studio" }); kv.set(`${AT}/access-removed`, true);
  expect(await keys()).toEqual([own]); expect((await linked({ query: "water" })).map((i) => i.key)).toEqual([own]);
});
it("does not say there are no chores where the team has some that wait for somebody else", async () => {
  kv.set(`me:${SCOPE}`, { v: 1, id: "u9", on: "2026-12-20", in: "Studio" });
  expect(await widget()).toMatchObject({ kind: "empty", empty: { text: "None of the team's chores wait for you." }, glance: { text: "Nothing due" } });
  expect((await widget(HOME)).empty?.text).toContain("No chores yet");
});
