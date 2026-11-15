import { afterEach, describe, expect, it } from "vitest";
import { ARM_MS, edgeFor, magnet, magneticAttach, nearest, opposite, otherRole, parseMagnet, pull, REACH, receiveMagnet, RELEASE, setPeerTitles } from "./magnet";

afterEach(() => { magnet.value = null; magneticAttach.value = true; setPeerTitles(() => undefined); });

describe("magnet messages", () => {
  it("null ends the offer and junk is refused", () => {
    expect(parseMagnet(null)).toBeNull();
    for (const bad of [undefined, 1, [], {}, { role: "x", peer: "main", side: "left", gap: 1 }, { role: "target", peer: "a b", side: "left", gap: 1 }, { role: "target", peer: "main", side: "top", gap: 1 }, { role: "target", peer: "main", side: "left", gap: NaN }])
      expect(parseMagnet(bad)).toBeUndefined();
  });
  it("names the peer from the message, the bus, or a plain fallback", () => {
    expect(parseMagnet({ role: "target", peer: "win_2", peerTitle: "Agent", side: "right", gap: 4 })?.peerTitle).toBe("Agent");
    expect(parseMagnet({ role: "target", peer: "main", side: "right", gap: 4 })?.peerTitle).toBe("Main");
    expect(parseMagnet({ role: "target", peer: "win_2", side: "right", gap: 4 })?.peerTitle).toBe("the other window");
    setPeerTitles((id) => (id === "win_2" ? "Notes" : undefined));
    expect(parseMagnet({ role: "target", peer: "win_2", side: "right", gap: 4 })?.peerTitle).toBe("Notes");
  });
  it("only the dragged window can be armed, and a gap is never negative", () => {
    expect(parseMagnet({ role: "source", peer: "main", side: "left", gap: -3, armed: true })).toEqual({ role: "source", peer: "main", peerTitle: "Main", side: "left", gap: 0, armed: true });
    expect(parseMagnet({ role: "target", peer: "win_2", side: "bottom", gap: 2, armed: true })).not.toHaveProperty("armed");
  });
  it("receiveMagnet sets and clears the signal", () => {
    expect(receiveMagnet({ role: "target", peer: "win_2", side: "right", gap: 6 })).toBe(true);
    expect(magnet.value).toMatchObject({ peer: "win_2", side: "right", gap: 6 });
    expect(receiveMagnet({ nope: 1 })).toBe(false);
    expect(magnet.value).not.toBeNull();
    expect(receiveMagnet(null)).toBe(true);
    expect(magnet.value).toBeNull();
  });
  it("shows nothing when magnetic attach is off", () => {
    magneticAttach.value = false;
    expect(receiveMagnet({ role: "target", peer: "win_2", side: "right", gap: 6 })).toBe(true);
    expect(magnet.value).toBeNull();
  });
  it("an armed offer is only a fact about the window: it is kept as sent and nothing here acts on it", () => {
    expect(receiveMagnet({ role: "source", peer: "win_2", side: "right", gap: 3, armed: true })).toBe(true);
    expect(magnet.value).toMatchObject({ role: "source", peer: "win_2", armed: true });
    expect(receiveMagnet({ role: "source", peer: "win_2", side: "right", gap: 3 })).toBe(true);
    expect(magnet.value).not.toHaveProperty("armed");
  });
  it("otherRole is the other end of the offer", () => {
    expect(otherRole("source")).toBe("target");
    expect(otherRole("target")).toBe("source");
    expect(otherRole(otherRole("source"))).toBe("source");
  });
  it("pull grows as the gap closes", () => {
    expect(pull(0)).toBe(1);
    expect(pull(REACH / 2)).toBe(0.5);
    expect(pull(REACH)).toBe(0);
    expect(pull(999)).toBe(0);
    expect(edgeFor("bottom")).toBe("dock");
    expect(edgeFor("left")).toBe("left");
    expect(ARM_MS).toBe(1200);
  });
});

describe("nearest", () => {
  const me = { id: "win_2", rect: { x: 0, y: 0, w: 100, h: 100 } };
  const at = (id: string, x: number, y: number, w = 100, h = 100) => ({ id, rect: { x, y, w, h } });
  it("offers the facing side within reach", () => {
    expect(nearest(me, [at("main", 110, 0)])).toEqual({ peer: "main", side: "right", gap: 10 });
    expect(nearest({ id: "win_2", rect: { x: 200, y: 0, w: 100, h: 100 } }, [at("main", 80, 0)])).toEqual({ peer: "main", side: "left", gap: 20 });
    expect(nearest(me, [at("main", 0, 105)])).toEqual({ peer: "main", side: "bottom", gap: 5 });
  });
  it("has hysteresis between reach and release", () => {
    const peer = [at("main", 100 + REACH + 10, 0)];
    expect(nearest(me, peer)).toBeNull();
    expect(nearest(me, peer, { peer: "main", side: "right", gap: 5 })).toMatchObject({ side: "right", gap: REACH + 10 });
    expect(nearest(me, [at("main", 100 + RELEASE + 1, 0)], { peer: "main", side: "right", gap: 5 })).toBeNull();
    expect(nearest(me, peer, { peer: "other", side: "right", gap: 5 })).toBeNull();
  });
  it("ignores overlapping windows, diagonal neighbours, itself and anything above", () => {
    expect(nearest(me, [at("main", 50, 0)])).toBeNull();
    expect(nearest(me, [at("main", 105, 80)])).toBeNull();
    expect(nearest(me, [at("win_2", 105, 0)])).toBeNull();
    expect(nearest({ id: "win_2", rect: { x: 0, y: 200, w: 100, h: 100 } }, [at("main", 0, 95)])).toBeNull();
  });
  it("picks the closest of several", () => {
    expect(nearest(me, [at("a", 120, 0), at("b", 104, 0)])?.peer).toBe("b");
  });
  it("opposite flips a side", () => {
    expect(["left", "right", "top", "bottom"].map((s) => opposite(s as never))).toEqual(["right", "left", "bottom", "top"]);
  });
});
