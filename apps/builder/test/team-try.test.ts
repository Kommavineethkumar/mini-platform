// @vitest-environment happy-dom
// Trying an app together (docs/design/builder-team-apps.md): what one person adds is there for the others, within bounds that the app
// itself has no say in, and the app's own page works over it as it will over shared records.
import { afterEach, describe, expect, it, vi } from "vitest";
import { tablesOf } from "../src/core/app/records";
import { buildAppDoc } from "../src/core/preview";
import { bootTogether, dropTry, openTeamTry, serveTry, type TeamTry, TRY_LIMITS, type TryRecord } from "../src/core/teamTry";
import { togetherLine } from "../src/ui/TeamTogether";
import { fakeTeam } from "./fakeTeam";

const KEY = "app~habits~ua", now = async () => {};
const tables = [{ name: "tasks", fields: [{ name: "title" }] }] as unknown as Parameters<typeof serveTry>[1];
const tick = () => new Promise((r) => setTimeout(r, 0));
async function two() {
  const team = fakeTeam();
  return { team, asha: await openTeamTry(team.person("ua", "Asha"), KEY, now), ben: await openTeamTry(team.person("ub", "Ben"), KEY, now) };
}
afterEach(() => { vi.useRealTimers(); });

describe("trial records", () => {
  it("are there for everyone, with who added them, and only what is new is told", async () => {
    const { asha, ben } = await two(), heard = vi.fn(), own = vi.fn();
    ben.onChange(() => {}); // The screen listens too, and takes nothing away from the page.
    ben.onChange(heard); asha.onChange(own);
    await asha.put("tasks", { id: "1", title: "Water the plants", createdAt: 5, updatedAt: 6 });
    expect(heard).toHaveBeenLastCalledWith([{ table: "tasks", id: "1", record: expect.objectContaining({ id: "1", title: "Water the plants", createdAt: 5, addedBy: "Asha", mine: false }) }]);
    expect(own).toHaveBeenLastCalledWith([]);
    // Ben changes it: it stays Asha's, and she hears of it once.
    const got = ben.now("tasks", "1").record;
    await ben.put("tasks", { ...got, id: "1", title: "Water all plants" });
    expect(own).toHaveBeenLastCalledWith([{ table: "tasks", id: "1", record: expect.objectContaining({ title: "Water all plants", addedBy: "Asha", mine: true }) }]);
    await asha.drop("tasks", "1");
    expect(heard).toHaveBeenLastCalledWith([{ table: "tasks", id: "1", record: null }]);
    expect(ben.count()).toBe(0);
  });
  it("are bounded, however the app behaves", async () => {
    const { team, asha } = await two();
    await expect(asha.put("tasks", { id: "1", title: "x".repeat(TRY_LIMITS.bytes) })).rejects.toThrow("too long");
    await expect(asha.put("tasks", { id: "a~b" })).rejects.toThrow("can't be shared");
    for (let i = 0; i < TRY_LIMITS.writes; i++) await asha.put("tasks", { id: `r${i}`, title: "t" });
    // The same again is no change; another one is one too many, until some time has gone by.
    await asha.put("tasks", { id: "r1", title: "t" });
    await expect(asha.put("tasks", { id: "more" })).rejects.toThrow("too often");
    vi.useFakeTimers({ now: Date.now() + TRY_LIMITS.everyMs + 1 });
    await asha.put("tasks", { id: "more" });
    const [room] = [...team.rooms.keys()].filter((r) => r.startsWith("team-try-habits-"));
    expect(room.length).toBeLessThanOrEqual(64);
    for (let i = 0; i < TRY_LIMITS.records; i++) team.put(room, `try~tasks~n${i}`, "ub", { title: "t" });
    await expect(asha.put("tasks", { id: "last" })).rejects.toThrow("holds 300 records");
    await asha.clear();
    expect(team.of(room).size).toBe(0);
  });
  it("go with which part someone has selected, on the version they have, also from a viewer", async () => {
    const team = fakeTeam(), asha = await openTeamTry(team.person("ua", "Asha"), KEY, now), vic = await openTeamTry(team.person("ub", "Ben", {}, false), KEY, now), heard = vi.fn();
    expect(asha.others()).toEqual(["Ben"]);
    asha.onChange(heard);
    vic.point({ label: "Button: Add", path: "#add" }, "v2");
    expect(heard).toHaveBeenCalledTimes(1);
    vic.point({ label: "Button: Add", path: "#add" }, "v2");
    expect(heard).toHaveBeenCalledTimes(1);
    expect(asha.points("v2")).toEqual([{ by: "Ben", hue: expect.any(Number), label: "Button: Add", path: "#add" }]);
    expect(asha.points("v1")).toEqual([]); expect(vic.points("v2")).toEqual([]);
    expect(togetherLine(asha, asha.points("v2"))).toBe("Ben points at Button: Add.");
    expect(togetherLine(asha, [...asha.points("v2"), ...asha.points("v2")])).toBe("Ben and Ben each point at a part.");
    expect(togetherLine(asha, [], false)).toBe("Ben is here too. You see which part each other selects.");
    // What is no part, or says too much, is left out.
    for (const at of [{ version: "v2", label: "x", path: "p".repeat(601) }, { version: "v2", path: "#a" }, "v2", { version: "v2", label: "\n", path: "#a" }]) {
      const room = await team.person("uc", "Chen").room([...team.rooms.keys()][0], {} as never);
      room.setPresence({ live: { at } } as never);
      expect(asha.points("v2")).toHaveLength(1);
      room.close();
    }
    vic.point(undefined, "v2");
    expect(asha.points("v2")).toEqual([]);
    expect(togetherLine(asha, [], false)).toContain("Ben is here too");
    vic.close();
    expect(asha.others()).toEqual([]);
    expect(togetherLine(asha, [], false)).toContain("Nobody else is trying it now.");
  });
  it("can be looked at and not changed by a viewer, and go with the app", async () => {
    const team = fakeTeam(), asha = await openTeamTry(team.person("ua", "Asha"), KEY, now), vic = await openTeamTry(team.person("uv", "Vic", {}, false), KEY, now);
    await asha.put("tasks", { id: "1", title: "One" });
    expect(vic.all()).toHaveLength(1);
    await expect(vic.put("tasks", { id: "2" })).rejects.toThrow("not change it");
    await dropTry(team.person("ua", "Asha"), KEY, now);
    expect(vic.count()).toBe(0);
  });
  it("say why a change did not go: a teammate's was kept, or the person may only look", async () => {
    const { team, asha } = await two();
    team.state.refuse = "collab_conflict";
    await expect(asha.put("tasks", { id: "1", title: "One" })).rejects.toThrow("A teammate changed this at the same moment, so theirs was kept.");
    team.state.refuse = undefined;
    await asha.put("tasks", { id: "1", title: "One" });
    team.state.refuse = "collab_forbidden";
    await expect(asha.clear()).rejects.toThrow("You can look at what your team adds, but not change it.");
    team.state.refuse = undefined; team.state.status = "offline";
    expect(togetherLine(asha)).toBe("You are offline. What you add here reaches your team when you are back.");
  });
  it("says who is here", () => {
    const line = (others: string[], can = true) => togetherLine({ others: () => others, canWrite: () => can });
    expect(line([])).toBe("What you add here is there for your team too, when they try it together.");
    expect(line(["Ben"])).toBe("Ben is here too. You see what each other adds and selects.");
    expect(line(["Ben", "Chen", "Dee"])).toBe("Ben, Chen and 1 more are here too. You see what each other adds and selects.");
    expect(line(["Ben"], false)).toBe("You see what Ben adds, but can't change it.");
  });
});

describe("the app's page, tried together", () => {
  /** One person's frame: the script in the page, and Builder's side of it, with messages that take a turn each way as in a browser. */
  async function frame(live: TeamTry) {
    const listeners: ((e: unknown) => void)[] = [], told = vi.fn();
    const parent = { postMessage: (m: { payload: string }) => { const e = JSON.parse(m.payload); setTimeout(() => side.hear(e), 0); } };
    const win = { parent, setTimeout, addEventListener: (_: string, f: (e: unknown) => void) => { listeners.push(f); } } as unknown as Window;
    const side = serveTry(live, tables, (type, body) => { const data = structuredClone({ mini_preview_cmd: 1, channel: "c", type, ...body }); setTimeout(() => { for (const f of listeners) f({ source: parent, data }); }, 0); }, told);
    // As in the page: from its own source text, so nothing of this file is there for it.
    const boot = new Function(`return ${bootTogether.toString()}`)() as typeof bootTogether;
    const store = await boot(win, { channel: "c", me: live.me, waitMs: 200 })({ flush: async () => {} });
    const seen = vi.fn(); store.watch(seen);
    return { store, seen, told, titles: async () => (await store.load("tasks")).map((r) => r.title) };
  }
  it("gives each page what the other adds, changes and takes away", async () => {
    const { asha, ben } = await two();
    await asha.put("tasks", { id: "0", title: "Before" });
    const a = await frame(asha), b = await frame(ben);
    expect(await b.titles()).toEqual(["Before"]);
    a.store.put("tasks", { id: "1", title: "One" });
    await tick();
    expect(a.seen).toHaveBeenCalledWith("tasks", "1", expect.objectContaining({ addedBy: "Asha", mine: true }));
    await vi.waitFor(async () => expect(await b.titles()).toEqual(["Before", "One"]));
    expect(b.seen).toHaveBeenLastCalledWith("tasks", "1", expect.objectContaining({ addedBy: "Asha", mine: false }));
    b.store.drop("tasks", "1");
    await vi.waitFor(async () => expect(await a.titles()).toEqual(["Before"]));
    expect(b.store.people()).toEqual([{ name: "Ben", me: true }, { name: "Asha", me: false }]);
  });
  it("keeps what a teammate changed while the page had not heard of it yet", async () => {
    const { asha, ben } = await two();
    await asha.put("tasks", { id: "1", title: "Water", who: "nobody" });
    const b = await frame(ben), [had] = await b.store.load("tasks") as TryRecord[];
    // Asha's change is on its way to Ben's page when he presses.
    await asha.put("tasks", { ...asha.now("tasks", "1").record, id: "1", who: "Asha" });
    b.store.put("tasks", { ...had, title: "Water all" }, had);
    await vi.waitFor(() => expect(asha.now("tasks", "1").record).toMatchObject({ title: "Water all" }));
    expect(asha.now("tasks", "1").record).toMatchObject({ title: "Water all", who: "Asha", addedBy: "Asha" });
    await vi.waitFor(async () => expect((await b.store.load("tasks"))[0]).toMatchObject({ title: "Water all", who: "Asha" }));
  });
  it("puts back what the team did not get, and says why", async () => {
    const { ben } = await two(), b = await frame(ben);
    b.store.put("tasks", { id: "1", title: "x".repeat(TRY_LIMITS.bytes) });
    await vi.waitFor(async () => expect(await b.titles()).toEqual([]));
    expect(b.told).toHaveBeenCalledWith(expect.stringContaining("too long"));
    b.store.put("secrets", { id: "1" });
    await tick(); await tick();
    expect(ben.count()).toBe(0);
  });
  it("works under the app's own mini.table, and only when asked for", async () => {
    const html = `<!doctype html><html><head><title>T</title></head><body><script type="application/json" data-mini-tables>{"tasks":{"one":"task","title":"title","fields":{"title":"text!"}}}</script><script>mini.table("tasks").all()</script></body></html>`;
    expect(tablesOf(html).map((t) => t.name)).toEqual(["tasks"]);
    expect(buildAppDoc(html, { theme: "light" }, "c")).not.toContain("try-open");
    const doc = buildAppDoc(html, { theme: "light", together: { id: "ub", name: "Ben</script>" } }, "c");
    expect(doc).toContain("try-open");
    expect(doc).not.toContain("Ben</script>");
  });
});
