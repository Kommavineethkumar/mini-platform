// @vitest-environment happy-dom
// "Check-in" on the paired phone, the shell's part (state/phoneCheckin.ts): a draft when asked, and one post to the project in front.
import { signal } from "@preact/signals";
import type { ContextsTree, InvokeRequest, InvokeResponse } from "@mini/types";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HostError, api } from "../api/client";
import { must } from "../testSupport";
import { __resetPhoneCheckinForTests, phoneCheckinDigest, takeCheckinFromPhone } from "./phoneCheckin";
import { apps, contexts } from "./store";

const h = vi.hoisted(() => ({ locked: { value: false }, scope: { value: null as unknown } }));
vi.mock("./audience", async (real) => { h.locked = signal(false); return { ...(await real<typeof import("./audience")>()), lockedNow: h.locked }; });
vi.mock("./itemDiscussions", () => { h.scope = signal<unknown>(null); return { activeTeamScope: h.scope }; });

const scope = (project = "Launch", over: Record<string, unknown> = {}) => ({ kind: "project", key: `p:${project}`, label: { workspace: "Design", project }, self: { id: "u_me", name: "Asha" }, capabilities: { canWrite: true }, ...over });
const at = (project: string) => { contexts.value = { local: [], accounts: [], active: { account: "acct", org: "org_1", workspace: "ws", project } } as unknown as ContextsTree; h.scope.value = scope(project); };
const DRAFT = { done: "- Welcome page", next: "- Tour", blockers: "", suggestedHealth: "at_risk", summary: "Since your last check-in: 1 finished", more: ["- Secret task"] };
const words = { press: "post", done: "- Welcome page", next: "", blockers: "", health: "at_risk" };
let asked: InvokeRequest[], answer: (r: InvokeRequest) => unknown, n = 0;
const now = () => must(phoneCheckinDigest.peek());
const press = (over: Record<string, unknown>, cmd = `c${++n}`) => takeCheckinFromPhone({ checkin: 1, place: now().place, cmd, ...over });
const conflict = (detail: unknown) => { throw new HostError(403, { code: "conflict", message: "Ran before.", detail } as never); };

beforeEach(() => {
  asked = []; answer = (r) => ({ status: "ok", output: r.action === "checkin.draft.v1" ? DRAFT : { update: {} }, invocation: "i" });
  apps.value = [{ id: "dev.mini.checkin", name: "Check-ins", enabled: true }] as unknown as typeof apps.value;
  at("Launch");
  vi.spyOn(api, "invoke").mockImplementation(async (r) => { asked.push(r); return answer(r) as InvokeResponse; });
});
afterEach(() => { __resetPhoneCheckinForTests(); h.locked.value = false; apps.value = []; contexts.value = null; vi.restoreAllMocks(); });

it("offers it only in a team's project the person may write to, with Check-ins there and Mini not locked", () => {
  expect(now()).toMatchObject({ where: "Launch", draft: null, last: null });
  for (const no of ["acct", "org_1", "u_me", "p:"]) expect(JSON.stringify(now())).not.toContain(no);
  for (const over of [{ kind: "workspace" }, { self: undefined }, { capabilities: { canWrite: false } }]) { h.scope.value = scope("Launch", over); expect(phoneCheckinDigest.value).toBeNull(); }
  at("Launch"); h.locked.value = true; expect(phoneCheckinDigest.value).toBeNull();
  h.locked.value = false; apps.value = [{ ...apps.value[0], enabled: false }]; expect(phoneCheckinDigest.value).toBeNull();
});
it("drafts from the person's tasks only once the phone asks, and sends the phone no other task", async () => {
  await press({ press: "draft" }, "d1");
  expect(asked).toEqual([{ action: "checkin.draft.v1", input: {}, context: { account: "acct", org: "org_1", workspace: "ws", project: "Launch" } }]);
  expect(now()).toMatchObject({ draft: { done: "- Welcome page", next: "- Tour", blockers: "", health: "at_risk", from: "Since your last check-in: 1 finished" }, last: { cmd: "d1", ok: true, say: "" } });
  expect(JSON.stringify(now())).not.toContain("Secret");
});
it("lets the phone write without a draft when the tasks cannot be read, or take too long", async () => {
  answer = () => { throw new Error("offline"); };
  await press({ press: "draft" });
  expect(now()).toMatchObject({ draft: null, last: { ok: false, say: "Your tasks could not be read. You can still write it yourself." } });
  vi.useFakeTimers();
  answer = () => new Promise(() => {});
  const slow = press({ press: "draft" }, "slow");
  await vi.advanceTimersByTimeAsync(15_000); await slow; vi.useRealTimers();
  expect(now().last).toMatchObject({ cmd: "slow", ok: false });
});
it("posts what the phone wrote to that project, once, and lets go of the draft", async () => {
  await press({ press: "draft" }); asked = [];
  await Promise.all([press(words, "same"), press(words, "same")]);
  expect(asked).toEqual([{ action: "checkin.post.v1", input: { done: "- Welcome page", next: "", blockers: "", health: "at_risk" }, context: { account: "acct", org: "org_1", workspace: "ws", project: "Launch" }, idempotencyKey: "phone-checkin-same" }]);
  expect(now()).toMatchObject({ draft: null, last: { cmd: "same", ok: true, say: "Posted to Launch." } });
});
it("keeps the key of a failed post for the same words, and takes a new one only once that failure is certain", async () => {
  const keys = () => asked.map((r) => r.idempotencyKey);
  answer = () => { throw new Error("offline"); };
  await press(words, "one");
  expect(now().last).toMatchObject({ ok: false, say: expect.stringContaining("Not posted.") });
  // It did arrive the first time: nothing is posted again.
  answer = () => conflict({ reason: "already_ran", outcome: "ok" });
  await press(words, "two");
  expect(now().last).toMatchObject({ ok: true, say: "Posted to Launch." });
  expect(keys()).toEqual(["phone-checkin-one", "phone-checkin-one"]);
  asked = [];
  answer = () => ({ status: "denied", error: { code: "failed", message: "No." }, invocation: "i" });
  await press(words, "three");
  answer = (r) => r.idempotencyKey === "phone-checkin-three" ? conflict({ reason: "already_ran", outcome: "error" }) : { status: "ok", output: {}, invocation: "i" };
  await press(words, "four");
  expect(keys()).toEqual(["phone-checkin-three", "phone-checkin-three", "phone-checkin-four"]);
  expect(now().last).toMatchObject({ ok: true });
  answer = () => conflict({ reason: "outcome_unknown", startedAt: 1 });
  await press(words, "five");
  expect(now().last).toMatchObject({ ok: false, say: expect.stringContaining("may have been posted") });
});
it("posts nothing meant for another project, nothing empty, and nothing while Mini is locked", async () => {
  const was = now().place;
  at("Sales");
  await press({ ...words, place: was });
  expect(now().last).toMatchObject({ ok: false, say: expect.stringContaining("Another project") });
  await press({ ...words, done: " \n" }); await press({ ...words, health: "great" });
  const { place } = now(); h.locked.value = true;
  await takeCheckinFromPhone({ checkin: 1, place, cmd: "locked", ...words });
  expect(asked).toEqual([]);
});
