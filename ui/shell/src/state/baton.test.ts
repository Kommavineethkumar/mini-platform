// Baton, the shell's side: Notes frames hear the lab's switch, and nothing else is sent.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({ broadcast: [] as { msg: Record<string, unknown>; notes: boolean; other: boolean }[], posted: [] as { app: string; msg: Record<string, unknown> }[] }));
vi.mock("../frame/bridge", () => ({
  broadcast: (msg: Record<string, unknown>, only?: (c: { appId: string }) => boolean) => {
    sent.broadcast.push({ msg, notes: !only || only({ appId: "dev.mini.notes" }), other: !only || only({ appId: "dev.mini.agent" }) });
  },
  post: (ctx: { appId: string }, msg: Record<string, unknown>) => { sent.posted.push({ app: ctx.appId, msg }); },
}));

import { BATON_STATE, NOTES_APP, __resetBatonForTests, batonMessage, postBatonTo, wireBaton } from "./baton";
import { labBaton } from "./labSignals";

const frame = (appId: string) => ({ appId, itemId: "i1", ready: true }) as never;

describe("Baton: the shell tells Notes the switch", () => {
  beforeEach(() => { sent.broadcast.length = 0; sent.posted.length = 0; labBaton.value = false; __resetBatonForTests(); });
  afterEach(() => { __resetBatonForTests(); labBaton.value = false; });

  it("uses the command Notes follows", () => {
    expect(BATON_STATE).toBe("baton.state");
    expect(batonMessage(true)).toEqual({ type: "command", name: "baton.state", args: { on: true } });
  });

  it("a starting Notes frame hears it only while the lab is on, and no other app ever does", () => {
    postBatonTo(frame(NOTES_APP));
    expect(sent.posted).toEqual([]);
    labBaton.value = true;
    postBatonTo(frame("dev.mini.agent"));
    postBatonTo(frame(NOTES_APP));
    expect(sent.posted).toEqual([{ app: NOTES_APP, msg: batonMessage(true) }]);
  });

  it("tells every Notes frame when the switch changes, once per change", () => {
    wireBaton();
    wireBaton();
    expect(sent.broadcast).toEqual([]);
    labBaton.value = true;
    labBaton.value = true;
    labBaton.value = false;
    expect(sent.broadcast.map((b) => b.msg)).toEqual([batonMessage(true), batonMessage(false)]);
    expect(sent.broadcast.every((b) => b.notes && !b.other)).toBe(true);
  });

  it("says it is on when it was already on as the shell starts", () => {
    labBaton.value = true;
    wireBaton();
    expect(sent.broadcast.map((b) => b.msg)).toEqual([batonMessage(true)]);
  });
});
