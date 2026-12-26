// @vitest-environment happy-dom
// "From your team" on the paired phone, the shell's part (state/phoneTeam.ts): what the phone gets, and what a press does.
import { signal } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TeamPress } from "../../../../apps/remote/src/teamcard";
import { must } from "../testSupport";
import { openWithDiscussion } from "./handed";
import { answerThread } from "./itemThread";
import { __resetPhoneTeamForTests, phoneTeamDigest, takeTeamFromPhone } from "./phoneTeam";
import { answerInbox } from "./phoneInbox";
import { apps } from "./store";
import { seen as finishedSeen } from "./theyFinished";

const h = vi.hoisted(() => ({ locked: { value: false }, waits: { value: [] as unknown[] }, asks: { value: new Map<string, unknown>() }, scope: { value: null as unknown }, said: { value: [] as unknown[] }, done: { value: [] as unknown[] } }));
vi.mock("./audience", async (real) => { h.locked = signal(false); return { ...(await real<typeof import("./audience")>()), lockedNow: h.locked }; });
vi.mock("./handed", () => {
  h.waits = signal<unknown[]>([]);
  const gone = (x: unknown) => { h.waits.value = h.waits.value.filter((w) => w !== x); };
  return { handedToMe: h.waits, openHanded: vi.fn(gone), openWithDiscussion: vi.fn(), putAway: vi.fn(gone) };
});
vi.mock("./theyFinished", () => {
  h.done = signal<unknown[]>([]);
  return { finishedForMe: h.done, seen: vi.fn(() => { h.done.value = []; }) };
});
vi.mock("./joinMe", () => {
  h.asks = signal(new Map<string, unknown>());
  const gone = () => { h.asks.value = new Map(); return true; };
  return { asksToMe: h.asks, acceptAsk: vi.fn(gone), declineAsk: vi.fn(gone) };
});
vi.mock("./itemDiscussions", () => { h.scope = signal<unknown>(null); return { activeTeamScope: h.scope }; });
vi.mock("./phoneInbox", () => {
  h.said = signal<unknown[]>([]);
  return { inboxWaiting: h.said, saidBefore: () => undefined, saidEntry: (s: { who: string }) => ({ kind: "said", who: s.who, title: "general", app: "Acme", at: 5, reply: true }), answerInbox: vi.fn(async () => ({ ok: true, say: "Cy has your reply." })) };
});
vi.mock("./itemThread", () => ({ answerThread: vi.fn(async () => null) }));

const CANVAS = "dev.mini.canvas", priya = { id: "u_priya", name: "Priya" };
const plan = { id: "e1", app: CANVAS, view: "main", key: "plan", title: "The plan", with: { to: { id: "u_me", name: "Ana" }, by: priya, at: 1000 } };
const ask = { id: "ask_1", from: "u_ben", name: "Ben", item: { appId: CANVAS, key: "map", title: "The map" }, appName: "Canvas", until: 9e15 };
const scope = (canWrite = true) => ({ key: "ws", self: { id: "u_me", name: "Ana" }, capabilities: { canWrite } });
let n = 0;
const press = (what: TeamPress, item = must(phoneTeamDigest.peek()).items[0]?.id, cmd = `c${++n}`) => takeTeamFromPhone({ team: 1, item, press: what, cmd });

beforeEach(() => {
  apps.value = [{ id: CANVAS, enabled: true, scope: { kind: "local" }, manifest: { id: CANVAS, name: "Canvas", capabilities: [], views: [] } }] as never;
  h.scope.value = scope();
});
afterEach(() => { __resetPhoneTeamForTests(); h.waits.value = []; h.said.value = []; h.done.value = []; h.asks.value = new Map(); h.locked.value = false; vi.clearAllMocks(); });

describe("what the phone gets", () => {
  it("is nothing while nothing waits", () => { expect(phoneTeamDigest.value).toBeNull(); });
  it("is who, what and where, an ask first, and no id of the item or the person", () => {
    h.waits.value = [plan]; h.asks.value = new Map([["u_ben", ask]]);
    expect(phoneTeamDigest.value).toMatchObject({
      count: 2, last: null,
      items: [{ kind: "join", who: "Ben", title: "The map", app: "Canvas" }, { kind: "handed", who: "Priya", title: "The plan", app: "Canvas", at: 1000, reply: true }],
    });
    const wire = JSON.stringify(phoneTeamDigest.value);
    for (const no of ["u_priya", "u_ben", "u_me", "ask_1", "\"plan\"", CANVAS]) expect(wire).not.toContain(no);
  });
  it("is the first five, with how many there are", () => {
    h.waits.value = Array.from({ length: 7 }, (_, i) => ({ ...plan, id: `e${i}` }));
    expect(phoneTeamDigest.value).toMatchObject({ count: 7 });
    expect(phoneTeamDigest.value?.items).toHaveLength(5);
  });
  it("offers no answer where the person may only read", () => {
    h.scope.value = scope(false); h.waits.value = [plan];
    expect(phoneTeamDigest.value?.items[0]).not.toHaveProperty("reply");
  });
  it("is only how many while Mini is locked", async () => {
    h.waits.value = [plan];
    const id = phoneTeamDigest.value?.items[0].id;
    h.locked.value = true;
    expect(phoneTeamDigest.value).toEqual({ v: 1, items: [], count: 1, locked: true, last: null });
    for (const what of ["open", "reply", "later"] as const) await press(what, id);
    h.locked.value = false;
    expect(phoneTeamDigest.value).toMatchObject({ count: 1, last: null });
  });
});

describe("a press", () => {
  it("On it tells whoever handed it over, in the item's discussion, once, and puts the hand-over away", async () => {
    h.waits.value = [plan];
    const id = phoneTeamDigest.value?.items[0].id;
    await Promise.all([press("reply", id, "same"), press("reply", id, "same")]);
    expect(vi.mocked(answerThread).mock.calls).toEqual([[{ appId: CANVAS, viewId: "main", key: "plan", title: "The plan", scope: scope() }, "@{user:u_priya} I have this.", "phone-same"]]);
    expect(phoneTeamDigest.value).toEqual({ v: 1, items: [], count: 0, last: { cmd: "same", ok: true, say: "Priya is told that you have this." } });
  });
  it("lets go of what it last said when the person is somewhere else", async () => {
    h.waits.value = [plan];
    await press("open");
    expect(phoneTeamDigest.value?.last).toMatchObject({ say: "The plan is open on your computer." });
    h.scope.value = { ...scope(), key: "other" };
    expect(phoneTeamDigest.value).toBeNull();
    h.scope.value = null;
    expect(phoneTeamDigest.value).toBeNull();
  });
  it("keeps it, and says why, when the line did not go", async () => {
    vi.mocked(answerThread).mockResolvedValueOnce("Mini could not reach the Portal.");
    h.waits.value = [plan];
    await press("reply");
    expect(phoneTeamDigest.value).toMatchObject({ count: 1, last: { ok: false, say: "Mini could not reach the Portal." } });
  });
  it("opens it, or puts it away, as on the computer", async () => {
    const handed = await import("./handed");
    h.waits.value = [plan];
    await press("open");
    expect(handed.openHanded).toHaveBeenCalledWith(plan);
    h.waits.value = [plan];
    await press("later");
    expect(handed.putAway).toHaveBeenCalledWith(plan);
    expect(answerThread).not.toHaveBeenCalled();
  });
  it("answers a teammate who asks, and never writes for one", async () => {
    const join = await import("./joinMe");
    h.asks.value = new Map([["u_ben", ask]]);
    await press("reply");
    expect(answerThread).not.toHaveBeenCalled();
    await press("later");
    expect(join.declineAsk).toHaveBeenCalledWith(ask);
    h.asks.value = new Map([["u_ben", ask]]);
    vi.mocked(join.acceptAsk).mockReturnValueOnce(false);
    await press("open");
    expect(phoneTeamDigest.value?.last).toMatchObject({ ok: false, say: "The map does not open on your computer." });
  });
  it("counts only for what is on the phone now", async () => {
    h.waits.value = [plan];
    await press("open", "made-up", "c-x");
    await takeTeamFromPhone({ press: "open" });
    expect(phoneTeamDigest.value).toMatchObject({ count: 1, last: { cmd: "c-x", ok: false, say: "That is no longer waiting." } });
  });
  it("passes a reply to what was said on to the inbox, once, also when newer ones came first", async () => {
    const row = { who: "Cy", view: { item: { key: "k1" } } };
    h.said.value = [row];
    const id = phoneTeamDigest.value?.items[0].id;
    h.said.value = [...Array.from({ length: 6 }, (_, i) => ({ who: "Di", view: { item: { key: `n${i}` } } })), row];
    const wire = { team: 1, item: id, press: "answer", text: "Yes", cmd: "same" };
    await Promise.all([takeTeamFromPhone(wire), takeTeamFromPhone(wire)]);
    expect(vi.mocked(answerInbox).mock.calls).toEqual([[row, wire]]);
    expect(phoneTeamDigest.value?.last).toEqual({ cmd: "same", ok: true, say: "Cy has your reply." });
  });
  it("shows what was handed over once, not a second time from the inbox", () => {
    h.waits.value = [plan];
    h.said.value = [{ who: "Priya", item: `${CANVAS}|plan`, view: { item: { key: "k1" } } }];
    expect(phoneTeamDigest.value).toMatchObject({ count: 1, items: [{ kind: "handed" }] });
  });
});

describe("what a teammate is done with", () => {
  const f = { entry: { id: "e9", app: CANVAS, view: "main", key: "list", title: "Guest list" }, who: { id: "u_ben", name: "Ben" }, via: "Claude", at: 2000, resolved: false };
  it("stands last, by who did it, and goes once the person says OK", async () => {
    h.done.value = [f]; h.waits.value = [plan];
    expect(phoneTeamDigest.value?.items).toMatchObject([{ kind: "handed" }, { kind: "done", who: "Ben via Claude", title: "Guest list", app: "Canvas", at: 2000 }]);
    expect(JSON.stringify(phoneTeamDigest.value)).not.toContain("u_ben");
    await press("later", must(phoneTeamDigest.value).items[1].id);
    expect(vi.mocked(finishedSeen)).toHaveBeenCalledWith(f);
    expect(openWithDiscussion).not.toHaveBeenCalled();
    expect(phoneTeamDigest.value).toMatchObject({ count: 1, last: { ok: true, say: "Put away." } });
  });
  it("opens on the computer with its discussion, and takes no other press", async () => {
    h.done.value = [f];
    await press("reply"); await press("take");
    expect(finishedSeen).not.toHaveBeenCalled();
    await press("open");
    expect(openWithDiscussion).toHaveBeenCalledWith(f.entry);
    expect(phoneTeamDigest.value).toMatchObject({ last: { ok: true, say: "Guest list is open on your computer." } });
  });
});
