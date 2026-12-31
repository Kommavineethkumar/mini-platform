import { describe, expect, it, vi } from "vitest";
import { earlierThan, makeDraft, post, snapshot, updates, type Client } from "../src/service";
import type { Context, Update } from "../src/core";
import { deleteOwn } from "../src/deleteOwn";
import { changeOwn } from "../src/ownEdit";
import { pastOwn } from "../src/pastOwn";
const context: Context = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/p_1" };
describe("portal requests", () => {
  it("drafts from the active board using the signed-in user's tasks", async () => {
    const request = vi.fn(async () => ({ board: { columns: [{ id: "open" }, { id: "shipped" }] }, tasks: [{ id: "1", title: "Shipped", column: "shipped", updatedAt: Date.now() }, { id: "2", title: "Shipped long ago", column: "shipped", updatedAt: 1 }] }));
    const client = { request, invoke: async () => { throw new Error("not installed"); } } as unknown as Client;
    expect(await makeDraft(client, context)).toMatchObject({ done: "- Shipped", suggestedHealth: "on_track" });
    expect(request).toHaveBeenCalledWith("GET", "projects/p_1/board?assignee=me");
  });
  it("drafts from the person's own last check-in in a large team, where the newest fifty are all by others", async () => {
    const now = Date.now(), HOUR = 3_600_000, by = (id: string, createdAt: number) => ({ id: `${id}${createdAt}`, health: "on_track", createdAt, body: "## Completed\n- Old news\n\n## Up next\nNone\n\n## Blockers\nNone", author: { id, name: id } });
    const all = [...Array.from({ length: 120 }, (_, i) => by(`u${i % 40}`, now - (i + 1) * HOUR / 4)), by("me", now - 40 * HOUR)];
    const request = vi.fn(async (_: string, path: string) => path === "me" ? { user: { id: "me" } } : path.includes("/updates") ? { updates: all.slice(0, Number(/limit=(\d+)/.exec(path)?.[1] ?? 50)) }
      : { board: { columns: [{ id: "open" }, { id: "shipped" }] }, tasks: [{ id: "1", title: "New", column: "shipped", updatedAt: now - HOUR }, { id: "2", title: "Told already", column: "shipped", updatedAt: now - 50 * HOUR }] });
    const client = { request, invoke: async () => { throw new Error("not installed"); } } as unknown as Client;
    expect(await makeDraft(client, context, now)).toMatchObject({ done: "- New", since: now - 40 * HOUR });
  });
  it("posts a formatted project update and shares a scoped snapshot", async () => {
    const request = vi.fn(async () => ({ update: { id: "u" } }));
    const client = { request } as unknown as Client;
    await post(client, context, { done: "Shipped", next: "Review", blockers: "", health: "at_risk" });
    expect(request).toHaveBeenCalledWith("POST", "projects/p_1/updates", { health: "at_risk", body: "## Completed\nShipped\n\n## Up next\nReview\n\n## Blockers\nNone", syncProjectHealth: false });
    await snapshot(client, context, "report", "Release · v1", "Ready for release");
    expect(request).toHaveBeenCalledWith("POST", "orgs/org_1/snapshots", { kind: "report", title: "Release · v1", content: "Ready for release", visibility: "org", workspaceId: "ws_1", projectId: "p_1" });
    await snapshot(client, context, "report", `${"a".repeat(119)}🚀 is out`, "Ready for release");
    expect(request).toHaveBeenLastCalledWith("POST", "orgs/org_1/snapshots", expect.objectContaining({ title: "a".repeat(119) }));
  });
  it("refuses to share without the reviewed workspace and project identifiers", async () => {
    const request = vi.fn();
    const client = { request } as unknown as Client;
    await expect(snapshot(client, { ...context, workspace: "acct/" }, "note", "Check-in", "Fixture")).rejects.toThrow("Choose a workspace or project");
    await expect(snapshot(client, { ...context, project: "acct/" }, "note", "Check-in", "Fixture")).rejects.toThrow("Choose a workspace or project");
    expect(request).not.toHaveBeenCalled();
  });
});

import { gather, guardedInvoke } from "../src/service";
describe("gather", () => {
  it("isolates a throwing source and a malformed one", async () => {
    const invoke = vi.fn(async (action: string) => {
      if (action === "teamboard.tasks.list.v1") return { board: { columns: [{ id: "done" }] }, tasks: [{ id: "1", title: "T", column: "done", updatedAt: Date.now() }] };
      if (action === "agent.runs.list.v1") throw new Error("not installed");
      if (action === "focus.digest.list.v1") return { digests: "oops" };
      if (action === "notes.list.v1") return { notes: [{ id: "n", text: "Note" }] };
      throw new Error("not here");
    });
    const g = await gather({ invoke } as unknown as Client, { workspace: "local:x" });
    expect(g.state).toEqual({ board: "ok", schedule: "unavailable", agent: "unavailable", focus: "unavailable", notes: "ok" });
    expect(g.items.map(i => i.source).sort()).toEqual(["board", "notes"]);
  });
  it("leaves out the samples a new board starts with", async () => {
    const task = (id: string, title: string, over = {}) => ({ id, title, column: "Doing", columnId: "doing", updatedAt: Date.now(), ...over });
    const invoke = vi.fn(async (action: string) => {
      if (action === "teamboard.tasks.list.v1") return { board: { columns: [{ id: "doing", name: "Doing" }, { id: "done", name: "Done" }] }, tasks: [task("s", "Write down one thing to finish this week", { starter: true }), task("p", "Buy paint")] };
      throw new Error("not here");
    });
    const g = await gather({ invoke } as unknown as Client, { workspace: "local:x" });
    expect(g.items.filter(i => i.source === "board").map(i => i.title)).toEqual(["Buy paint"]);
  });
  it("lists to-dos before the notes they are in, and Notes is here when any of its answers came", async () => {
    const asked: Record<string, unknown> = {}, now = new Date(2026, 11, 24, 10).getTime(), last = new Date(2026, 11, 23, 17).getTime();
    const invoke = vi.fn(async (action: string, input: unknown) => {
      asked[action] = input;
      if (action === "notes.todos.ticked.v1") return { todos: [{ noteId: "n", note: "Plan", text: "Book the room" }] };
      if (action === "notes.todos.dated.v1") throw new Error("late");
      if (action === "notes.list.v1") return { notes: [{ id: "n", text: "Plan" }] };
      throw new Error("not here");
    });
    const client = { invoke, get: async () => [{ id: "u", health: "on_track", createdAt: last, body: "## Completed\nNone\n\n## Up next\nNone\n\n## Blockers\nNone" }] } as unknown as Client;
    const g = await gather(client, { workspace: "local:x" }, now);
    expect(g.state.notes).toBe("ok");
    expect(g.items.map(i => [i.title, !!i.whole])).toEqual([["Book the room", false], ["Plan", true]]);
    expect(asked["notes.todos.ticked.v1"]).toEqual({ since: last });
    expect(asked["notes.todos.dated.v1"]).toMatchObject({ today: "2026-12-24", to: "2026-12-24" });
    expect(asked["schedule.events.list.v1"]).toEqual({ from: "2026-12-23", to: "2026-12-25", limit: 100 });
    expect(g.since).toBe("Since your check-in yesterday");
    // Nothing to go by: every source looks at the same last seven days.
    const first = await gather({ invoke, get: async () => null } as unknown as Client, { workspace: "local:x" }, now);
    expect(first.since).toBe("In the last 7 days");
    expect(asked["notes.todos.ticked.v1"]).toEqual({ since: new Date(2026, 11, 17).getTime() });
    expect(asked["schedule.events.list.v1"]).toMatchObject({ from: "2026-12-17" });
  });
  it("names Only me meetings in the person's own workspace, from the day Schedule gives Mini's own screens", async () => {
    const now = new Date(2026, 11, 24, 10).getTime(), seen: string[] = [];
    const day = { events: [
      { title: "Dentist", start: "2026-12-24T09:00", end: "2026-12-24T09:30", mine: true, private: true },
      { title: "Tax papers", start: "2026-12-24T15:00", end: "2026-12-24T16:00", mine: true, private: true },
    ], now: "", truncated: false };
    const invoke = vi.fn(async (action: string) => { seen.push(action); if (action === "schedule.day.v1") return day; throw new Error("not here"); });
    const g = await gather({ invoke } as unknown as Client, { workspace: "local:x" }, now);
    expect(g.items.map(i => [i.title.split(" at ")[0], i.bucket])).toEqual([["Met: Dentist", "done"], ["Tax papers", "today"]]);
    expect(invoke).toHaveBeenCalledWith("schedule.day.v1", { from: "2026-12-17", to: "2026-12-25", limit: 100 });
    expect(seen).not.toContain("schedule.events.list.v1");
  });
  it("in a project others read, never asks for the day with its titles, and leaves out private events without a trace", async () => {
    const invoke = vi.fn(async (action: string) => {
      if (action === "schedule.day.v1") return { events: [{ title: "Dentist", start: "2026-12-24T09:00", end: "2026-12-24T09:30", mine: true, private: true }], own: true };
      if (action === "schedule.events.list.v1") return { own: true, events: [
        { title: "Therapy", start: "2026-12-24T08:00", end: "2026-12-24T08:30", yours: true, private: true },
        { title: "A private event", start: "2026-12-24T09:00", end: "2026-12-24T09:30", busy: true },
        { title: "Design review", start: "2026-12-24T09:30", end: "2026-12-24T09:45", yours: true },
      ] };
      throw new Error("not here");
    });
    const client = { invoke, request: vi.fn(async (_m: string, path: string) => path === "me" ? { user: { id: "acct/u1" } } : {}) } as unknown as Client;
    const g = await gather(client, context, new Date(2026, 11, 24, 10).getTime());
    expect(g.items.map(i => i.title)).toEqual(["Met: Design review"]);
    expect(JSON.stringify(g)).not.toMatch(/Therapy|Dentist|private/i);
    expect(invoke).not.toHaveBeenCalledWith("schedule.day.v1", expect.anything());
  });
  it("asks Schedule only for this person's events in a team project, and for none when it is not known who that is", async () => {
    const invoke = vi.fn(async (action: string) => {
      if (action === "schedule.events.list.v1") return { events: [], own: true };
      throw new Error("not here");
    });
    const me = (user: unknown) => ({ invoke, request: vi.fn(async (_m: string, path: string) => path === "me" ? { user } : {}) }) as unknown as Client;
    expect((await gather(me({ id: "acct/u1" }), context)).state.schedule).toBe("ok");
    expect(invoke).toHaveBeenCalledWith("schedule.events.list.v1", expect.objectContaining({ person: "u1" }));
    invoke.mockClear();
    expect((await gather(me({}), context)).state.schedule).toBe("unavailable");
    expect(invoke).not.toHaveBeenCalledWith("schedule.events.list.v1", expect.anything());
  });
  it("says nothing of an app that is not installed", async () => {
    const invoke = guardedInvoke(async () => ({ actions: [{ id: "notes.list.v1" }] }), async <T,>() => ({ notes: [] }) as T);
    expect((await gather({ invoke } as unknown as Client, { workspace: "local:x" })).state).toEqual({ board: "off", schedule: "off", agent: "off", focus: "off", notes: "ok" });
  });
});

describe("local check-in history", () => {
  const ctx = { workspace: "local:one" };
  const key = "checkin:local:local%3Aone::updates";
  const submit = (history: Client["history"]) => post({ history } as Client, ctx, { done: "Shipped", next: "", blockers: "", health: "on_track" });

  it("rejects damaged local entries before the feed renders them", async () => {
    const client = { get: vi.fn().mockResolvedValue([null]) } as unknown as Client;
    await expect(updates(client, ctx)).rejects.toThrow("history is invalid");
  });

  it.each([0, 199])("compares a present history of %i posts and adds to it", async count => {
    const previous = Array.from({ length: count }, (_, i) => ({ id: String(i), body: "Earlier", createdAt: i, health: "on_track" }));
    const history = vi.fn().mockResolvedValueOnce({ values: { [key]: previous } }).mockResolvedValueOnce({ swapped: true });
    const update = await submit(history);
    expect(history).toHaveBeenCalledWith("getMany", { keys: [key], expectedWorkspace: ctx.workspace });
    expect(history).toHaveBeenCalledWith("compareExchange", {
      key, expectedWorkspace: ctx.workspace, expected: { present: true, value: previous },
      replacement: { present: true, value: [update, ...previous] },
    });
  });

  /** The app's storage, as the host keeps it. `fails`: keys that cannot be written. */
  const device = (list: unknown[], fails = /^$/) => {
    const store = new Map<string, unknown>([[key, list]]);
    const history = (async (op: string, a: any) => {
      if (op === "getMany") return { values: Object.fromEntries(a.keys.filter((k: string) => store.has(k)).map((k: string) => [k, structuredClone(store.get(k))])) };
      if (fails.test(a.key)) throw new Error("disk");
      if (Buffer.byteLength(JSON.stringify(a.replacement.value)) > 1024 * 1024) throw new Error("value is larger than 1 MB");
      const swapped = a.expected.present === store.has(a.key) && JSON.stringify(a.expected.value) === JSON.stringify(store.get(a.key));
      if (swapped) store.set(a.key, structuredClone(a.replacement.value));
      return { swapped };
    }) as Client["history"];
    return { store, history, client: { history } as Client, ids: () => (store.get(key) as Update[]).map(u => u.id) };
  };
  const old = (n: number, last = Date.UTC(2026, 11, 30)) => Array.from({ length: n }, (_, i): Update => ({ id: `u${String(n - i).padStart(3, "0")}`, health: "on_track", body: "## Completed\n- A\n\n## Up next\nNone\n\n## Blockers\nNone", createdAt: last - i * 86_400_000 }));

  it("loses nobody's oldest check-in when the list is full: it is put away, and read on from there", async () => {
    const all = old(400), d = device(all.slice(0, 200));
    d.store.set(`${key}-past:2026`, [...all.slice(200, 364), { id: "newer", kind: "something else" }]);
    d.store.set(`${key}-past:2025`, all.slice(364));
    const posted = [await submit(d.history), await submit(d.history)];
    expect(d.ids()).toEqual([posted[1]?.id, posted[0]?.id, ...all.slice(0, 198).map(u => u.id)]);
    const first = all[197] as Update, next = await earlierThan(d.client, ctx, first);
    expect(next?.map(u => u.id)).toEqual(all.slice(198, 398).map(u => u.id));
    expect((await earlierThan(d.client, ctx, next?.at(-1) as Update))?.map(u => u.id)).toEqual(all.slice(398).map(u => u.id));
    // What could not be read stays there.
    expect(d.store.get(`${key}-past:2026`)).toContainEqual({ id: "newer", kind: "something else" });
  });

  // The Mini of 26 December knows of the first value only: docs/dev/TESTING.md, "Old and new Minis together".
  it.skipIf(!process.env.MINI_E2E_OLDER)("goes on where an older Mini wrote and deleted a few long ones meanwhile, with none lost or there twice", async () => {
    const was = await import(/* @vite-ignore */ `${process.env.MINI_E2E_OLDER}/apps/checkin/src/service.ts`) as { post: typeof post; updates: typeof updates };
    const words = (n: number) => `${n} ${"आज का काम पूरा हुआ। ".repeat(130)}`, all = old(145).map((u, i): Update => ({ ...u, body: words(i) })), d = device(all.slice());
    const say = async (how: typeof post, n: number) => { all.unshift(await how(d.client, ctx, { done: words(n), next: "", blockers: "", health: "on_track" })); };
    await say(post, 1); // It puts away what no longer fits.
    const client = { ...d.client, get: async (k: string) => structuredClone(d.store.get(k)) } as unknown as Client, there = d.ids().length;
    expect(there).toBeLessThan(all.length);
    expect((await was.updates(client, ctx)).map(u => u.id)).toEqual(all.slice(0, there).map(u => u.id));
    for (let n = 2; n < 5; n++) await say(was.post, n);
    await say(post, 5);
    const kept = d.store.get(key) as Update[];
    expect([...kept, ...await pastOwn(d.client, ctx, kept.at(-1) as Update)].map(u => u.id)).toEqual(all.map(u => u.id));
  });

  it("fills a full list up again from there when one is deleted", async () => {
    const all = old(205), d = device(all.slice(0, 200));
    d.store.set(`${key}-past:2026`, all.slice(200));
    await deleteOwn(d.client, ctx, all[3] as Update);
    expect(d.ids()).toEqual(all.slice(0, 201).filter((_, i) => i !== 3).map(u => u.id));
    // The oldest of the list stands there too once it came back from there, and goes from both.
    await deleteOwn(d.client, ctx, all[200] as Update);
    expect(d.ids().slice(-2)).toEqual([all[199]?.id, all[201]?.id]);
    expect((await earlierThan(d.client, ctx, all[199] as Update))?.map(u => u.id)).toEqual(all.slice(201).map(u => u.id));
    const few = device(old(3));
    await deleteOwn(few.client, ctx, old(3)[2] as Update);
    expect(few.ids()).toHaveLength(2);
  });

  it("goes on taking long check-ins, however few of them one stored value holds", async () => {
    const words = (n: number) => `${n} ${"आज का काम पूरा हुआ। ".repeat(130)}`, all = old(300).map((u, i): Update => ({ ...u, body: words(i) }));
    // As an older Mini left it: as long as one value can be, and the earlier ones too.
    const d = device(all.slice(0, 145));
    d.store.set(`${key}-past:2026`, all.slice(145, 285)); d.store.set(`${key}-past:2026:2`, all.slice(285));
    for (let n = 0; n < 4; n++) all.unshift(await post(d.client, ctx, { done: words(n), next: "", blockers: "", health: "on_track" }));
    const kept = () => d.store.get(key) as Update[], ids = (list: readonly Update[]) => list.map(u => u.id).sort(), here = kept().length;
    const everything = async () => ids([...kept(), ...await pastOwn(d.client, ctx, kept().at(-1) as Update)]);
    expect(d.ids()).toEqual(all.slice(0, here).map(u => u.id));
    expect(await everything()).toEqual(ids(all));
    // One that gets longer makes room too, and one that is deleted gives it back. None is lost.
    await changeOwn(d.client, ctx, kept()[0] as Update, { done: words(0).repeat(12), next: "", blockers: "" }, "on_track");
    expect(kept().length).toBeLessThan(here);
    const last = kept().at(-1) as Update;
    await deleteOwn(d.client, ctx, last);
    expect(await everything()).toEqual(ids(all.filter(u => u.id !== last.id)));
    await expect(post(d.client, ctx, { done: words(0).repeat(90), next: "", blockers: "", health: "on_track" })).rejects.toThrow("too long");
  });

  it("keeps the list longer for a while when the oldest cannot be put away", async () => {
    const all = old(200), d = device(all, /-past/);
    await submit(d.history);
    expect(d.ids()).toHaveLength(201);
    expect(d.ids().at(-1)).toBe(all.at(-1)?.id);
  });

  it("leaves unreadable history alone, including present null and damaged entries", async () => {
    for (const response of [null, {}, { values: [] }, { values: { [key]: null } }, { values: { [key]: [{}] } }]) {
      const history = vi.fn().mockResolvedValue(response);
      await expect(submit(history)).rejects.toThrow("history");
      expect(history).toHaveBeenCalledTimes(1);
    }
  });

  it("stops after repeated conflicts, reading a new snapshot for every attempt", async () => {
    const history = vi.fn(async (op: string) => op === "getMany" ? { values: {} } : { swapped: false });
    await expect(submit(history)).rejects.toThrow("changed while posting");
    expect(history.mock.calls.map(([op]) => op)).toEqual(Array(5).fill(["getMany", "compareExchange"]).flat());
  });

  it("never repeats an uncertain write even when its confirmation is lost after applying it", async () => {
    const writes: unknown[] = [];
    const history = vi.fn(async (op: string, args: Record<string, unknown>) => {
      if (op === "getMany") return { values: {} };
      writes.push(args.replacement);
      throw Error("Disconnected");
    });
    await expect(submit(history)).rejects.toThrow("Could not confirm");
    expect(writes).toHaveLength(1);
    for (const reply of [null, {}, { swapped: 1 }]) {
      const malformed = vi.fn().mockResolvedValueOnce({ values: {} }).mockResolvedValueOnce(reply);
      await expect(submit(malformed)).rejects.toThrow("Could not confirm");
      expect(malformed).toHaveBeenCalledTimes(2);
    }
  });
});
