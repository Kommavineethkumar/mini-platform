// @vitest-environment happy-dom
// "Your team" on the paired phone, the shell's part (state/phoneMates.ts): who is listed, and a message to one of them.
import { signal } from "@preact/signals";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MATES_MAX } from "../../../../apps/remote/src/mates";
import { api } from "../api/client";
import { must } from "../testSupport";
import { __resetPhoneMatesForTests, phoneMatesDigest, takeMatesFromPhone } from "./phoneMates";

const h = vi.hoisted(() => ({ locked: { value: false }, scope: { value: null as unknown }, here: { value: [] as unknown[] }, away: { value: [] as unknown[] }, status: new Map<string, unknown>(), all: { people: [] as unknown[], whole: true } }));
vi.mock("./audience", async (real) => { h.locked = signal(false); return { ...(await real<typeof import("./audience")>()), lockedNow: h.locked }; });
vi.mock("./itemDiscussions", () => { h.scope = signal<unknown>(null); return { activeTeamScope: h.scope }; });
vi.mock("./peopleHere", () => { h.here = signal<unknown[]>([]); return { peopleHere: h.here }; });
vi.mock("./teamStatus", () => { h.away = signal<unknown[]>([]); return { awayWithStatus: h.away, statusClock: signal(1), statusOf: (id: string) => h.status.get(id) }; });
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
afterEach(() => { __resetPhoneMatesForTests(); h.status.clear(); h.locked.value = false; vi.restoreAllMocks(); });

it("lists who is here with what they say or show, then who left word, and nothing of an account", () => {
  expect(now()).toMatchObject({ where: "Design", read: "some", people: [{ name: "Ben", line: "Launch plan in Canvas", here: true }, { name: "Priya", line: "Back on Monday" }] });
  h.status.set("u_ben", status("In a meeting"));
  h.here.value = [...h.here.value];
  expect(now().people[0].line).toBe("In a meeting");
  for (const no of ["u_ben", "u_me", "acct", "org_1", "w:a", "plan\""]) expect(JSON.stringify(now())).not.toContain(no);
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
