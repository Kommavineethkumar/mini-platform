// @vitest-environment happy-dom
// "Your team" on the paired phone, the shell's part (state/phoneMates.ts): who is listed, and a message to one of them.
import { signal } from "@preact/signals";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MATES_MAX } from "../../../../apps/remote/src/mates";
import { api } from "../api/client";
import { must } from "../testSupport";
import { __resetPhoneMatesForTests, phoneMatesDigest, takeMatesFromPhone } from "./phoneMates";

const h = vi.hoisted(() => ({ go: vi.fn(() => true), led: { value: null as unknown }, locked: { value: false }, scope: { value: null as unknown }, here: { value: [] as unknown[] }, away: { value: [] as unknown[] }, status: new Map<string, unknown>(), all: { people: [] as unknown[], whole: true }, join: null as unknown as Record<string, { value: unknown }> & { ask: ReturnType<typeof vi.fn> } }));
vi.mock("./audience", async (real) => { h.locked = signal(false); return { ...(await real<typeof import("./audience")>()), lockedNow: h.locked }; });
vi.mock("./itemDiscussions", () => { h.scope = signal<unknown>(null); return { activeTeamScope: h.scope }; });
vi.mock("./peopleHere", () => { h.here = signal<unknown[]>([]); h.led = signal<unknown>(null); return { peopleHere: h.here, goToPerson: h.go, following: h.led, follow: (p: { id: string; name: string }) => { h.led.value = { id: p.id, name: p.name }; }, stopFollowing: () => { h.led.value = null; } }; });
vi.mock("./teamStatus", () => { h.away = signal<unknown[]>([]); return { awayWithStatus: h.away, statusClock: signal(1), statusOf: (id: string) => h.status.get(id) }; });
vi.mock("./joinMe", () => {
  h.join = { joinItem: signal<unknown>(null), canAsk: signal<unknown[]>([]), askedPeople: signal<unknown>(new Map()), askShowsMore: signal(false), joinClock: signal(1), ask: vi.fn() } as unknown as typeof h.join;
  return { ...h.join, askToJoin: h.join.ask };
});
vi.mock("./whoToAskStore", () => ({ askable: vi.fn(async () => h.all) }));

const scope = (key = "w:a/o/ws", workspace = "Design") => ({ kind: "workspace", key, account: "acct", orgId: "org_1", workspaceId: "a/ws", label: { workspace }, self: { id: "u_me", name: "Asha" }, capabilities: { canWrite: true } });
const status = (text: string) => ({ who: "x", text, at: 1 });
let calls: { path: string; body: unknown }[], down: boolean, n = 0;
const now = () => must(phoneMatesDigest.peek());
const press = (over: Record<string, unknown>, cmd = `c${++n}`) => takeMatesFromPhone({ mates: 1, place: now().place, cmd, ...over });
const idOf = (name: string) => must(now().people.find((p) => p.name === name)).id;

beforeEach(() => {
  calls = []; down = false;
  h.scope.value = scope();
  h.here.value = [{ id: "u_ben", name: "Ben", app: { id: "c", name: "Canvas" }, item: { key: "plan", title: "Launch plan" } }];
  h.away.value = [{ id: "u_pri", name: "Priya", status: status("Back on Monday") }];
  h.all = { whole: true, people: [{ userId: "u_me", name: "Asha" }, { userId: "u_ben", name: "Ben" }, { userId: "u_cy", name: "Cy" }] };
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, _m: string, path: string, body?: unknown) => { calls.push({ path, body }); if (down) throw new Error("offline"); return { conversation: { id: "cv_9" }, message: {} }; }) as typeof api.portal);
});
afterEach(() => { __resetPhoneMatesForTests(); h.status.clear(); h.locked.value = false; h.led.value = null; h.join.joinItem.value = null; h.join.canAsk.value = []; h.join.askedPeople.value = new Map(); h.join.askShowsMore.value = false; vi.restoreAllMocks(); });

it("lists who is here with what they say or show, then who left word, and nothing of an account", () => {
  expect(now()).toMatchObject({ where: "Design", read: "some", people: [{ name: "Ben", line: "Launch plan in Canvas", here: true }, { name: "Priya", line: "Back on Monday" }] });
  h.status.set("u_ben", status("In a meeting"));
  h.here.value = [...h.here.value];
  expect(now().people[0].line).toBe("In a meeting");
  for (const no of ["u_ben", "u_me", "acct", "org_1", "w:a", "\"plan\""]) expect(JSON.stringify(now())).not.toContain(no);
});
it("reads everybody only once the phone asks, without the person themselves", async () => {
  await press({ press: "look" });
  expect(now()).toMatchObject({ read: "all", people: [{ name: "Ben" }, { name: "Priya" }, { name: "Cy", line: "" }] });
  h.all = { whole: false, people: Array.from({ length: MATES_MAX + 5 }, (_, i) => ({ userId: `u${i}`, name: `P${i}` })) };
  await press({ press: "look" });
  expect([now().read, now().people.length]).toEqual(["part", MATES_MAX]);
});
it("sends a direct message to the one it names, once", async () => {
  const w = { press: "write", to: idOf("Ben"), text: "Free at 4?\nI am" };
  await Promise.all([press(w, "same"), press(w, "same")]);
  expect(calls).toEqual([
    { path: "orgs/org_1/conversations", body: { kind: "dm", members: ["user:u_ben"] } },
    { path: "orgs/org_1/conversations/cv_9/messages", body: { body: "Free at 4?\nI am", clientId: "phone-same" } },
  ]);
  expect(now().last).toEqual({ cmd: "same", ok: true, say: "Sent to Ben." });
});
it("sends the same words again as the same message after one that failed, and others as a new one", async () => {
  const w = { press: "write", to: idOf("Ben"), text: "Hi" };
  down = true; await press(w, "one");
  expect(now().last).toMatchObject({ ok: false, say: expect.stringContaining("Not sent.") });
  down = false; await press(w, "two"); await press(w, "three");
  expect(calls.filter((c) => c.path.endsWith("/messages")).map((c) => (c.body as { clientId: string }).clientId)).toEqual(["phone-one", "phone-three"]);
});
it("sends nothing meant for another place, or to somebody it never listed", async () => {
  const ben = idOf("Ben"), was = now().place;
  await press({ press: "write", to: "x-99", text: "Hi" });
  expect(now().last).toMatchObject({ ok: false, say: "Not sent. They are no longer in this list." });
  h.scope.value = scope("w:a/o/other", "Sales");
  expect(now().last).toBeNull();
  await press({ press: "write", to: ben, text: "Hi", place: was });
  expect(now().last).toMatchObject({ ok: false, say: expect.stringContaining("Another workspace") });
  expect(calls).toEqual([]);
});
it("is nothing while Mini is locked or without a team, and no press counts", async () => {
  const w = { press: "write", to: idOf("Ben"), text: "Hi", place: now().place };
  h.locked.value = true;
  expect(phoneMatesDigest.value).toBeNull();
  await takeMatesFromPhone({ mates: 1, cmd: "l1", ...w });
  h.locked.value = false; h.scope.value = null;
  expect(phoneMatesDigest.value).toBeNull();
  await takeMatesFromPhone({ mates: 1, cmd: "l2", ...w });
  expect(calls).toEqual([]);
});

const plan = { appId: "dev.mini.canvas", viewId: "main", key: "secret-key", title: "Launch plan" };
/** Launch plan is in front, and Ben can be asked to it. */
const inFront = () => { h.join.joinItem.value = plan; h.join.canAsk.value = [{ id: "u_ben" }]; };
it("offers to ask one who is here to the item in front, and says who is coming", () => {
  expect([now().item, now().heard]).toEqual([undefined, undefined]);
  inFront();
  expect(now()).toMatchObject({ item: { title: "Launch plan" }, people: [{ name: "Ben", ask: true }, { name: "Priya" }] });
  expect([now().people[1].ask, now().item?.shows, JSON.stringify(now()).includes("secret-key")]).toEqual([undefined, undefined, false]);
  h.join.askShowsMore.value = true;
  expect(now().item?.shows).toBe(true);
  h.join.canAsk.value = [];
  h.join.askedPeople.value = new Map([["u_ben", { id: "ask_1", name: "Ben", item: plan, at: 1 }]]);
  expect([now().item, now().heard]).toEqual([undefined, undefined]);
  h.join.askedPeople.value = new Map([["u_ben", { id: "ask_1", name: "Ben", item: plan, at: 1, say: "coming", saidAt: 1 }]]);
  expect(now().heard).toBe("Ben is coming.");
});
it("asks once, only to what the phone was shown, and says when it did not go", async () => {
  inFront();
  const to = idOf("Ben"), item = must(now().item).id;
  let sent = true;
  h.join.ask.mockImplementation((ids: string[], went: (ok: boolean) => void) => { went(sent); return ids; });
  await Promise.all([press({ press: "ask", to, item }, "a1"), press({ press: "ask", to, item }, "a1")]);
  expect([h.join.ask.mock.calls.map((c) => c[0]), now().last]).toEqual([[["u_ben"]], { cmd: "a1", ok: true, say: "Asked Ben to look at Launch plan." }]);
  sent = false; await press({ press: "ask", to, item });
  expect(now().last).toMatchObject({ ok: false, say: "Not asked. Mini could not reach your team just now." });
  h.join.ask.mockImplementation(() => []); await press({ press: "ask", to, item });
  expect(now().last).toMatchObject({ ok: false, say: "Not asked. Ben has just been asked, or has left." });
  h.join.ask.mockClear();
  h.join.joinItem.value = { ...plan, key: "other", title: "Budget" };
  await press({ press: "ask", to, item });
  expect([h.join.ask.mock.calls.length, now().last]).toMatchObject([0, { ok: false, say: "Not asked. Something else is open on your computer now." }]);
});
it("opens on the computer what one of them has open, if it is still that", async () => {
  const to = idOf("Ben"), at = must(now().people[0].at);
  expect([at.title, now().people[1].at]).toEqual(["Launch plan", undefined]);
  h.join.joinItem.value = { appId: "c", key: "plan", title: "Launch plan" };
  expect(now().people[0].at).toBeUndefined();
  h.join.joinItem.value = null;
  await press({ press: "go", to, item: at.id });
  expect([h.go.mock.calls, now().last]).toMatchObject([[[{ id: "u_ben" }]], { ok: true, say: "Launch plan is open on your computer." }]);
  h.go.mockReturnValueOnce(false); await press({ press: "go", to, item: at.id });
  expect(now().last).toMatchObject({ ok: false, say: "Launch plan could not be opened on your computer." });
  h.go.mockClear();
  h.here.value = [{ id: "u_ben", name: "Ben", app: { id: "c", name: "Canvas" }, item: { key: "other", title: "Budget" } }];
  await press({ press: "go", to, item: at.id });
  expect([h.go.mock.calls.length, now().last]).toMatchObject([0, { ok: false, say: "Not opened. Ben has something else open now." }]);
});
it("follows one who is here, says whom it follows, and stops", async () => {
  await press({ press: "follow", to: idOf("Ben") });
  expect(h.led.value).toEqual({ id: "u_ben", name: "Ben" });
  expect(now()).toMatchObject({ follows: idOf("Ben"), last: { ok: true, say: "Ben is in Launch plan in Canvas." } });
  await press({ press: "stop" });
  expect(h.led.value).toBeNull();
  expect(now().follows).toBeUndefined();
  expect(now().last).toMatchObject({ ok: true, say: "Your computer no longer follows Ben." });
  await press({ press: "stop" });
  expect(now().last).toMatchObject({ ok: true, say: "Your computer follows nobody now." });
});
it("follows nobody who is away, unlisted, or in another place, and nothing while Mini is locked", async () => {
  await press({ press: "follow", to: idOf("Priya") });
  expect(now().last).toMatchObject({ ok: false, say: "Not followed. Priya is not here now." });
  await press({ press: "follow", to: "x-99" });
  expect(now().last).toMatchObject({ ok: false, say: "Not followed. They are no longer in this list." });
  const ben = idOf("Ben"), was = now().place;
  h.scope.value = scope("w:a/o/other", "Sales");
  await press({ press: "follow", to: ben, place: was });
  h.locked.value = true;
  await takeMatesFromPhone({ mates: 1, place: was, cmd: "lk", press: "follow", to: ben });
  expect(h.led.value).toBeNull();
});
