// The window's own microphone: opened when asked, let go when it is no longer asked or the window closes, and never open in a closed one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MicCapture } from "../../state/mic";
import type { MicSaid } from "../../state/micElsewhere";
import { createTalkMic, talkLevel } from "./talkMic";

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
function rig() {
  const said: [string, MicSaid][] = [], asking: boolean[] = [];
  const cap = { mime: "audio/webm", level: () => .1, finish: vi.fn(async () => ({ audio: "AAAA", mime: "audio/webm" })), abort: vi.fn() } satisfies MicCapture;
  let let_: (c: MicCapture) => void = () => {}, no: (e: Error) => void = () => {};
  const open = vi.fn(() => new Promise<MicCapture>((ok, bad) => { let_ = ok; no = bad; }));
  const mic = createTalkMic({ open, say: (id, s) => { said.push([id, s]); }, asking: (on) => { asking.push(on); } });
  mic.seen(true);
  return { mic, said, asking, cap, open, allow: async () => { let_(cap); await flush(); }, refuse: async (e: Error) => { no(e); await flush(); } };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); talkLevel.value = 0; });

describe("the microphone of the menu bar window", () => {
  it("holds the window open while the system may ask, then says how loud it is and hands over the clip", async () => {
    const r = rig();
    r.mic.want({ id: "a" });
    expect(r.asking).toEqual([true]);
    await r.allow();
    expect(r.asking).toEqual([true, false]);
    expect(r.said).toEqual([["a", { op: "open", mime: "audio/webm" }]]);
    vi.advanceTimersByTime(50);
    expect(r.said.at(-1)).toEqual(["a", { op: "level", v: .1 }]);
    expect(talkLevel.value).toBe(.1);
    r.mic.want({ id: "a", stop: true }); r.mic.want({ id: "a", stop: true });
    await flush();
    expect(r.cap.finish).toHaveBeenCalledOnce();
    expect(r.said.at(-1)).toEqual(["a", { op: "clip", audio: "AAAA", mime: "audio/webm" }]);
    r.mic.want({ id: "a", stop: true });
    expect(r.open).toHaveBeenCalledOnce();
    expect(talkLevel.value).toBe(0);
  });
  it("says why it was refused", async () => {
    const r = rig();
    r.mic.want({ id: "a" });
    await r.refuse(Object.assign(new Error("no"), { name: "NotAllowedError" }));
    expect(r.said).toEqual([["a", { op: "error", name: "NotAllowedError", message: "no" }]]);
    expect(r.asking).toEqual([true, false]);
  });
  it("lets go when it is no longer asked, also while it was still opening", async () => {
    const r = rig();
    r.mic.want({ id: "a" }); r.mic.want(undefined);
    await r.allow();
    expect(r.cap.abort).toHaveBeenCalledOnce();
    expect(r.said).toEqual([]);
    expect(r.asking.at(-1)).toBe(false);
  });
  it("hands over what it has when the window closes, and records nothing in a closed one", async () => {
    const r = rig();
    r.mic.want({ id: "a" });
    await r.allow();
    r.mic.seen(false);
    await flush();
    expect(r.said.at(-1)?.[1]).toMatchObject({ op: "clip" });
    r.mic.want({ id: "b" });
    expect(r.open).toHaveBeenCalledOnce();
    expect(r.said.at(-1)).toMatchObject(["b", { op: "error", name: "AbortError" }]);
  });
  it("does not send more than one message can carry", async () => {
    const r = rig();
    r.cap.finish.mockResolvedValueOnce({ audio: "A".repeat(1_900_004), mime: "audio/webm" });
    r.mic.want({ id: "a" });
    await r.allow();
    r.mic.want({ id: "a", stop: true });
    await flush();
    expect(r.said.at(-1)?.[1]).toMatchObject({ op: "error", name: "TooLong" });
  });
});
