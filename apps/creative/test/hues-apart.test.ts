// People in one session have colours of their own (huesApart.ts): two whose ids give the same colour are told apart, nobody
// is recoloured in front of you, and every reader of the room sees the same colours.
import type { CollabPeer } from "@mini/sdk";
import { describe, expect, it, vi } from "vitest";
import { huesApart, keepHuesApart } from "../src/huesApart";

const peer = (id: string, hue: number): CollabPeer => ({ id, name: id, role: "member", session: `s_${id}`, hue, at: 1 });

describe("colours apart", () => {
  it("keeps a colour that is free, and moves the second of two alike to one nobody has", () => {
    const held = new Map<string, number>();
    huesApart([peer("b", 3), peer("a", 3), peer("c", 4)], held);
    expect(held.get("a")).toBe(3);
    expect(new Set(held.values()).size).toBe(3);
  });
  it("gives eight people eight colours, and shares evenly after that", () => {
    const held = new Map<string, number>(), all = Array.from({ length: 16 }, (_, i) => peer(`p${String(i).padStart(2, "0")}`, 5));
    huesApart(all.slice(0, 8), held);
    expect(new Set(held.values()).size).toBe(8);
    huesApart(all, held);
    for (let h = 0; h < 8; h++) expect([...held.values()].filter((x) => x === h)).toHaveLength(2);
  });
  it("never recolours someone who is here, whoever comes after", () => {
    const held = new Map<string, number>();
    huesApart([peer("z", 2)], held);
    huesApart([peer("a", 2), peer("z", 2)], held);
    expect(held.get("z")).toBe(2);
    expect(held.get("a")).not.toBe(2);
  });
});

describe("a room", () => {
  it("tells the same colours to everyone who reads it, with the same objects while nothing changed", () => {
    let peers = [peer("a", 1)];
    let tell: (e: unknown) => void = () => {};
    const room = { presence: () => [...peers], freshPresence: () => [...peers], subscribe: vi.fn((_t: string, cb: (e: unknown) => void) => { tell = cb; return () => {}; }) };
    expect(keepHuesApart(room)).toBe(room);
    keepHuesApart(room);
    const heard: { peers: CollabPeer[]; joined: CollabPeer[] }[] = [];
    room.subscribe("presence", (e) => heard.push(e as never));
    peers = [...peers, peer("b", 1)];
    tell({ peers, joined: [peers[1]], left: [] });
    const [a, b] = room.presence();
    expect(a).toBe(peers[0]);
    expect(b?.hue).not.toBe(1);
    expect(heard[0]?.joined[0]?.hue).toBe(b?.hue);
    expect(heard[0]?.peers[1]).toBe(b);
    expect(room.freshPresence()[1]).toBe(b);
    expect(room.presence()[1]).toBe(b);
  });
  it("leaves a room without presence as it is", () => {
    const room = { entries: () => [] };
    expect(keepHuesApart(room)).toBe(room);
    expect(Object.keys(room)).toEqual(["entries"]);
  });
});
