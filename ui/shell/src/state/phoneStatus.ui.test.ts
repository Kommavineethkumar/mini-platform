// @vitest-environment happy-dom
// "Your status" on the paired phone, the shell's part (state/phoneStatus.ts): what the phone gets, and what a press does.
import { signal } from "@preact/signals";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StatusPress } from "../../../../apps/remote/src/mystatus";
import { __resetPhoneStatusForTests, phoneStatusDigest, takeStatusFromPhone } from "./phoneStatus";
import { clearStatus, sayStatus } from "./teamStatus";
import { tomorrow } from "./teamStatusLogic";

const h = vi.hoisted(() => ({ locked: { value: false }, can: { value: true }, mine: { value: undefined as unknown }, scope: { value: null as unknown } }));
vi.mock("./audience", async (real) => { h.locked = signal(false); return { ...(await real<typeof import("./audience")>()), lockedNow: h.locked }; });
vi.mock("./teamStatus", () => {
  h.can = signal(true); h.mine = signal<unknown>(undefined); h.scope = signal<unknown>({ key: "acc/secret-ws" });
  return { canSay: h.can, myStatus: h.mine, statusScope: h.scope, statusClock: signal(0), toldWho: signal("Everyone in Design sees this."), sayStatus: vi.fn(async () => null), clearStatus: vi.fn(async () => null) };
});

let n = 0;
const press = (p: StatusPress, place = phoneStatusDigest.peek()?.place, cmd = `c${++n}`) => takeStatusFromPhone({ mystatus: 1, place, cmd, ...p });
afterEach(() => { __resetPhoneStatusForTests(); h.locked.value = false; h.can.value = true; h.mine.value = undefined; h.scope.value = { key: "acc/secret-ws" }; vi.clearAllMocks(); });

describe("what the phone gets", () => {
  it("is what the person says, the ready ones and who sees it, with nothing of the workspace's id", () => {
    h.mine.value = { text: "Heads down", at: 0 };
    expect(phoneStatusDigest.value).toMatchObject({ v: 1, words: "Heads down", who: "Everyone in Design sees this.", last: null });
    expect(phoneStatusDigest.value?.ready[0]).toEqual({ text: "In a meeting", ends: "for an hour" });
    expect(JSON.stringify(phoneStatusDigest.value)).not.toContain("secret-ws");
  });
  it("is nothing where the person may not say one, and nothing while Mini is locked", async () => {
    const place = phoneStatusDigest.value?.place;
    h.can.value = false;
    expect(phoneStatusDigest.value).toBeNull();
    h.can.value = true; h.locked.value = true;
    expect(phoneStatusDigest.value).toBeNull();
    await press({ press: "clear" }, place);
    expect(clearStatus).not.toHaveBeenCalled();
  });
});

describe("a press", () => {
  it("says a ready one with its own end, once", async () => {
    await Promise.all([press({ press: "ready", text: "Out today" }, undefined, "same"), press({ press: "ready", text: "Out today" }, undefined, "same")]);
    expect(vi.mocked(sayStatus).mock.calls).toEqual([["Out today", tomorrow(Date.now())]]);
    expect(phoneStatusDigest.value?.last).toEqual({ cmd: "same", ok: true, say: "Your team sees it." });
  });
  it("says the person's own words for as long as they chose", async () => {
    await press({ press: "say", text: "At lunch", until: "hour" });
    await press({ press: "say", text: "On a train", until: "clear" });
    const [lunch, train] = vi.mocked(sayStatus).mock.calls;
    expect(lunch[0]).toBe("At lunch");
    expect(lunch[1].until).toBeGreaterThan(Date.now() + 3_500_000);
    expect(train).toEqual(["On a train", {}]);
  });
  it("clears it, and says why when it could not", async () => {
    await press({ press: "clear" });
    expect(phoneStatusDigest.value?.last).toMatchObject({ ok: true, say: "Your status is cleared." });
    vi.mocked(clearStatus).mockResolvedValueOnce("Mini cannot reach your team right now.");
    await press({ press: "clear" });
    expect(phoneStatusDigest.value?.last).toMatchObject({ ok: false, say: "Not cleared. Mini cannot reach your team right now." });
  });
  it("is not said in another workspace than the phone was shown", async () => {
    const place = phoneStatusDigest.value?.place;
    h.scope.value = { key: "acc/other" };
    await press({ press: "say", text: "At lunch", until: "hour" }, place);
    expect(sayStatus).not.toHaveBeenCalled();
    expect(phoneStatusDigest.value?.last).toMatchObject({ ok: false });
  });
  it("is nothing when it is not one of ours", async () => {
    await press({ press: "ready", text: "Made up" });
    await takeStatusFromPhone({ mystatus: 1, press: "clear" });
    expect(sayStatus).not.toHaveBeenCalled();
    expect(clearStatus).not.toHaveBeenCalled();
  });
});
