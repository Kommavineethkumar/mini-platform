// @vitest-environment happy-dom
// Who is told that a record of a made app is due, and how often. Several people, each at a Mini of their own, some at two, against a
// small stand-in for the Portal (recordPeople.fixture.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const said = vi.hoisted(() => ({ all: [] as { who: string; text: string; about: { app: string; params: Record<string, unknown>; workspace?: string } }[], who: "", taken: true, during: null as null | (() => void) }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>(), w = await import("./recordPeople.fixture");
  const invoke = async ({ action, input }: { action: string; input: { text: string; about: never } }) => {
    if (action !== "platform.reminder.set.v1" || !said.taken) return { status: "error" };
    said.all.push({ who: said.who, text: input.text, about: input.about });
    return { status: "ok", output: {} };
  };
  const req: typeof w.req = async (method, path, body) => {
    // The other device writes between what this one read and what it writes.
    if (method === "POST" && path.includes("/told/ops")) { const f = said.during; said.during = null; f?.(); }
    return w.req(method, path, body);
  };
  return { ...m, req, api: { ...m.api, portal: w.portal, actions: async () => w.world.apps, invoke } };
});

import { repeatRules } from "@mini/types/recordRepeat";
import { APP, KEY, newWorld, roomOf, TEAM, tree, world, write } from "./recordPeople.fixture";
import { appChoices } from "./inboxApps";
import { resetDiscussionsForTests, teamOfRow } from "./itemDiscussions";
import { dueHeard, forgetDue, remindersOf, setLead, tellDue } from "./recordDue";
import { readAnew } from "./sameRead";
import { contexts, eventTaps, status, toasts } from "./store";

const FIELDS = { name: "text", stage: "choice", owner: "text", due: "date", visit: "datetime" };
const app = (fields: object, moved?: Record<string, string[]>) => (world.apps as { output: { "x-record": object } }[]).map((a) => ({ ...a, output: { ...a.output, "x-record": { ...a.output["x-record"], fields, ...(moved ? { moved } : {}) } } }));
const put = (id: string, o: object, by = "sara") => write(by, APP, `${TEAM}.t-leads`, [{ op: "set", id, value: { name: "Acme", stage: "New", addedBy: "Sara Lind", addedById: "sara", ...o } }]);
/** That person sits down at a computer where nothing has been read yet, and Mini looks. */
const at = async (who: string) => {
  const all = tree() as unknown as { accounts: { id: string }[]; active: object };
  contexts.value = { ...all, active: { account: who, org: "org", workspace: `${who}/ws` }, accounts: all.accounts.filter((a) => a.id === who) } as never;
  said.who = who; forgetDue(); readAnew();
  return tellDue();
};
const everybody = async () => { for (const who of ["sara", "ben", "priya"]) await at(who); };
const heard = () => said.all.map((x) => `${x.who}: ${x.text}`);
const scopeOf = (who: string) => { const s = teamOfRow({ account: who, org: "org", note: { workspaceId: "ws", projectId: null } as never }); if (!s) throw new Error("no scope"); return s; };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 30, 10));
  newWorld(); world.apps = app(FIELDS); resetDiscussionsForTests(); localStorage.clear(); toasts.value = [];
  Object.assign(said, { all: [], who: "", taken: true, during: null }); status.value = "online" as never;
  vi.setSystemTime(new Date(2026, 11, 28, 10)); put("r1", { owner: "Ben Ode", due: "2026-12-30" }); vi.setSystemTime(new Date(2026, 11, 30, 10));
});
afterEach(() => { vi.useRealTimers(); });

describe("a record that is due", () => {
  it("is told to the person it is for, once, on whichever of their devices looks first", async () => {
    await everybody();
    expect(heard()).toEqual(["ben: Acme, due today (Leads)"]);
    expect(said.all[0]?.about).toEqual({ app: APP, params: { sharedItem: KEY }, workspace: "ben/ws" });
    // His other computer, the same one after a restart, and everybody again later that day.
    await at("ben"); await everybody();
    vi.setSystemTime(new Date(2026, 11, 31, 10)); await everybody();
    expect(heard()).toHaveLength(1);
  });

  it("is told once when two devices of one person look in the same moment", async () => {
    await at("ben");
    const entry = structuredClone(roomOf("core", "told")["due-ben"]?.value);
    // The same again, with the other device's entry landing first.
    said.all = []; delete roomOf("core", "told")["due-ben"];
    said.during = () => { write("ben", "core", "told", [{ op: "set", id: "due-ben", value: entry }]); };
    await at("ben");
    expect(heard()).toEqual([]);
  });

  it("goes to whoever added it when it names nobody, and to both when it names two", async () => {
    vi.setSystemTime(new Date(2026, 11, 28, 11)); put("r1", { due: "2026-12-30" }); vi.setSystemTime(new Date(2026, 11, 31, 10)); await everybody();
    expect(heard()).toEqual(["sara: Acme, was due yesterday (Leads)"]);
    said.all = []; put("r2", { name: "Bolt", owner: "Ben and Priya", due: "2027-01-01" }); vi.setSystemTime(new Date(2027, 0, 1, 10)); await everybody();
    expect(heard()).toEqual(["ben: Bolt, due today (Leads)", "priya: Bolt, due today (Leads)"]);
  });

  it("says when to look again, and says nothing before nine, after the work is done, or to the one who just wrote it", async () => {
    put("r1", { owner: "Ben Ode", due: "2026-12-31" });
    expect(await at("ben")).toBe(new Date(2026, 11, 31, 9).getTime());
    vi.setSystemTime(new Date(2026, 11, 31, 8, 59)); await at("ben");
    put("r1", { owner: "Ben Ode", due: "2026-12-31", stage: "Done" }); vi.setSystemTime(new Date(2026, 11, 31, 10)); await everybody();
    put("r3", { name: "Mine", owner: "Ben Ode", due: "2026-12-31" }, "ben"); await everybody();
    expect(heard()).toEqual([]);
  });

  it("is told again for a new day, and to the next person when it is handed on", async () => {
    await everybody();
    put("r1", { owner: "Ben Ode", due: "2027-01-02" }); vi.setSystemTime(new Date(2027, 0, 2, 10)); await everybody();
    put("r1", { owner: "Priya Shah", due: "2027-01-02" }, "ben"); await everybody();
    expect(heard()).toEqual(["ben: Acme, due today (Leads)", "ben: Acme, due today (Leads)", "priya: Acme, due today (Leads)"]);
  });

  it("is told once each time when it comes back every week", async () => {
    const rules = repeatRules(), names = [...Object.keys(FIELDS), "again"];
    const plan = { field: "again", date: "due", status: "stage", done: ["Done"], open: "New", clear: {} };
    type Row = { id: string; [k: string]: unknown };
    let now: Row = { id: "r1", name: "Acme", stage: "New", owner: "Ben Ode", due: "2026-12-30", again: "Every week" };
    world.apps = app({ ...FIELDS, again: "choice" }); vi.setSystemTime(new Date(2026, 11, 28, 11)); put("r1", now, "ben");
    for (const day of [30, 37, 44]) {
      vi.setSystemTime(new Date(2026, 11, day, 11)); await everybody(); await at("ben");
      // He finishes it, and the next one is there at once: not a word about that one before its day.
      const { to, next } = rules.roll<Row>(plan, names, now, { ...now, stage: "Done" }, () => undefined);
      if (!next) throw new Error("nothing comes after it");
      put(to.id, to, "ben"); put(next.id, next, "ben"); await everybody(); now = next;
    }
    expect(now).toMatchObject({ id: "r1_r4", due: "2027-01-20" });
    expect(heard()).toEqual(Array(3).fill("ben: Acme, due today (Leads)"));
  });

  it("is not told again after an update of the app that calls the date something else", async () => {
    const { due: _, ...rest } = FIELDS, later = app({ ...rest, deadline: "date" }, { deadline: ["dueOn", "due"] });
    const installed = (apps: typeof later) => { world.apps = apps; for (const tap of eventTaps) tap({ type: "apps.changed" } as never); };
    await everybody();
    installed(later); await everybody();
    expect(heard()).toHaveLength(1);
    // What was written with the older version is read by its name now.
    put("r2", { name: "Bolt", owner: "Ben Ode", due: "2026-12-31" }); vi.setSystemTime(new Date(2026, 11, 31, 10)); await everybody();
    expect(heard().slice(1)).toEqual(["ben: Bolt, deadline today (Leads)"]);
    installed(app(FIELDS)); await everybody();
    expect(heard()).toHaveLength(2);
  });

  it("is one notice for many of one app", async () => {
    for (const n of [2, 3, 4, 5]) { vi.setSystemTime(new Date(2026, 11, 28, 10, n)); put(`r${n}`, { name: `Deal ${n}`, owner: "Ben Ode", due: "2026-12-30" }); }
    vi.setSystemTime(new Date(2026, 11, 30, 10)); await everybody();
    expect(heard()).toEqual(["ben: 5 things in Leads: Acme, due today; Deal 2, due today; Deal 3, due today, and 2 more"]);
  });

  it("is a message in the window when Mini's reminders are not there", async () => {
    said.taken = false; await at("ben"); await at("ben");
    expect(toasts.value.map((t) => t.text)).toEqual(["Acme, due today (Leads)"]);
  });

  it("is told to someone who may only look, once on their computer, without a write anybody would refuse", async () => {
    world.viewers.add("ben"); await everybody(); await at("ben");
    expect(heard()).toEqual(["ben: Acme, due today (Leads)"]);
    expect(roomOf("core", "told")).toEqual({});
  });

  it("is told later when the workspace cannot be reached now", async () => {
    world.away = true; await everybody(); await everybody(); expect(heard()).toEqual([]);
    world.away = false; await everybody(); await everybody();
    expect(heard()).toHaveLength(1);
  });
});

describe("a person's own choice", () => {
  it("of nothing from the whole app keeps its dates quiet for them alone, but for a record they asked about", async () => {
    put("r2", { name: "Bolt", owner: "Ben and Priya", due: "2027-01-01" });
    try {
      appChoices.value = [{ account: "ben", org: "org", app: APP, name: "Leads", level: "none", at: 1 }];
      await at("ben");
      expect(await remindersOf(scopeOf("ben"), APP, KEY)).toMatchObject({ mine: false, lead: -1 });
      vi.setSystemTime(new Date(2027, 0, 1, 10)); await everybody();
      expect(heard()).toEqual(["priya: Bolt, due today (Leads)"]);
      vi.setSystemTime(new Date(2027, 0, 1, 11)); put("r1", { owner: "Ben Ode", due: "2027-01-04" });
      await at("ben"); await setLead(scopeOf("ben"), APP, KEY, 0);
      vi.setSystemTime(new Date(2027, 0, 4, 10)); await everybody();
      expect(heard().slice(1)).toEqual(["ben: Acme, due today (Leads)"]);
    } finally { appChoices.value = []; }
  });

  it("holds on every device of theirs and changes nobody else's", async () => {
    vi.setSystemTime(new Date(2026, 11, 28, 11));
    await at("priya");
    expect(await remindersOf(scopeOf("priya"), APP, KEY)).toMatchObject({ title: "Acme", dues: [expect.stringMatching(/^due on /)], hears: [{ id: "ben" }], mine: false, lead: -1, over: [7], here: false });
    await setLead(scopeOf("priya"), APP, KEY, 1);
    await at("ben");
    expect(await remindersOf(scopeOf("ben"), APP, KEY)).toMatchObject({ mine: true, lead: 0 });
    await setLead(scopeOf("ben"), APP, KEY, -1);
    vi.setSystemTime(new Date(2026, 11, 29, 9, 1)); await everybody(); await at("priya");
    vi.setSystemTime(new Date(2026, 11, 30, 9, 1)); await everybody();
    expect(heard()).toEqual(["priya: Acme, due tomorrow (Leads)"]);
  });

  it("is not said again at once when its time has come as they choose", async () => {
    vi.setSystemTime(new Date(2026, 11, 30, 11)); await at("priya");
    await setLead(scopeOf("priya"), APP, KEY, 0); await at("priya");
    expect(heard()).toEqual([]);
  });

  it("is what a plain date waits for", async () => {
    put("r1", { owner: "Ben Ode", visit: "2026-12-31T15:00" });
    vi.setSystemTime(new Date(2026, 11, 31, 14, 5)); await everybody(); expect(heard()).toEqual([]);
    vi.setSystemTime(new Date(2026, 11, 30, 11)); await at("ben"); await setLead(scopeOf("ben"), APP, KEY, 0);
    vi.setSystemTime(new Date(2026, 11, 31, 14, 5)); await everybody();
    expect(heard()).toEqual([expect.stringMatching(/^ben: Acme, visit today at .*(?:15|3).00.*\(Leads\)$/)]);
  });

  it("stays with a record that was joined into another, which is not told a second time either", async () => {
    // Priya asked about the first one, and Ben has heard of it.
    await at("priya"); await setLead(scopeOf("priya"), APP, KEY, 1); await at("ben");
    expect(heard()).toEqual(["ben: Acme, due today (Leads)"]);
    vi.setSystemTime(new Date(2026, 11, 28, 11)); put("r2", { name: "Acme Ltd", owner: "Ben Ode", due: "2026-12-30", "~:joined": ["r1"] }); write("sara", APP, `${TEAM}.t-leads`, [{ op: "del", id: "r1" }]);
    vi.setSystemTime(new Date(2026, 11, 30, 11)); await everybody();
    expect(heard()).toHaveLength(1);
    // Under the old link and the new one it is the same choice, and a new one is kept for the one that stayed.
    const now = KEY.replace("r1", "r2");
    for (const key of [KEY, now]) { await at("priya"); expect(await remindersOf(scopeOf("priya"), APP, key)).toMatchObject({ title: "Acme Ltd", lead: 1 }); }
    await setLead(scopeOf("priya"), APP, KEY, -1);
    expect(await remindersOf(scopeOf("priya"), APP, now)).toMatchObject({ lead: -1 });
    await at("ben"); await setLead(scopeOf("ben"), APP, now, -1);
    put("r2", { name: "Acme Ltd", owner: "Ben Ode", due: "2027-01-04", "~:joined": ["r1"] });
    vi.setSystemTime(new Date(2027, 0, 4, 10)); await everybody();
    expect(heard()).toHaveLength(1);
  });

  it("is gone with the record, and with its date", async () => {
    await at("ben");
    put("r1", { owner: "Ben Ode" }); expect(await remindersOf(scopeOf("ben"), APP, KEY)).toBeNull();
    write("sara", APP, `${TEAM}.t-leads`, [{ op: "del", id: "r1" }]); expect(await remindersOf(scopeOf("ben"), APP, KEY)).toBeNull();
    await expect(setLead(scopeOf("ben"), APP, KEY, 1)).rejects.toThrow("not there any more");
  });
});

it("reads a table again only when something was written in it", async () => {
  await at("ben");
  const ev = (o: object) => ({ type: "portal.collab.ops", account: "ben", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, ...o }) as never;
  vi.setSystemTime(new Date(2026, 11, 28, 12)); put("r2", { name: "Bolt", owner: "Ben Ode", due: "2026-12-30" }); vi.setSystemTime(new Date(2026, 11, 30, 11));
  await tellDue(); expect(heard()).toHaveLength(1);
  expect(dueHeard(ev({ target: { id: `${APP}/${TEAM}.t-leads` } }))).toBe(true);
  await tellDue(); expect(heard().at(-1)).toBe("ben: Bolt, due today (Leads)");
  expect(dueHeard(ev({ target: { id: "core/told" }, mine: true }))).toBe(false);
});
