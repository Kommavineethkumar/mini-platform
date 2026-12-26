import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLive, FADE_MS, SLEEP_AFTER_MS, WARM, type LiveHost } from "../src/pages/live";
import type { PageEvent, PageOps } from "../src/pages/ops";
import { addressWords, nearPage, onScreen, PAGE_CARD, pageCards, pageOf, rowOf, viewAt, viewOut, wholly, type BoardPage } from "../src/pages/page";
import { PAGE_STATE, readState } from "../src/pages/pageScript";
import { AT_ONCE, createPhotos } from "../src/pages/photos";
import { createShots, KEPT, MIDDLES, nameOf, NEARS, readRow, type Drawing, type Kv, type Picture } from "../src/pages/shots";
import { validShape, type BoxShape, type Rect, type ShapeId } from "../src/model";

const url = (n: number) => `https://site.example/p/${n}`;
const page = (n: number): BoardPage => ({ url: url(n), title: `Page ${n}`, site: "site.example", wide: 1280 });
const rect = (x: number, y: number, w = 640, h = 400): Rect => ({ x, y, w, h });
const stage = { w: 1000, h: 700 };

describe("what a page on a board is", () => {
  it("is a rectangle an older Mini can still draw and open", () => {
    const { doc, top } = pageCards([{ url: url(1), title: "Plans" }, { url: url(2) }]), s = doc.get(top[0] as ShapeId) as BoxShape;
    expect(s).toMatchObject({ kind: "rect", page: { v: 1 }, source: { kind: "page", url: url(1), title: "Plans" } });
    expect(s.text).toContain("Plans");
    expect(pageOf(s)).toEqual({ url: url(1), title: "Plans", site: "site.example", wide: 1280 });
    expect(validShape(top[0] as ShapeId, s)).toBeNull();
  });
  it("holds nothing about how the page looked, where it was scrolled to or who was signed in", () => {
    const { doc, top } = pageCards([{ url: `${url(1)}?token=abc#x`, title: "Plans" }]), s = JSON.stringify(doc.get(top[0] as ShapeId));
    expect(s).not.toMatch(/data:|token|scroll|"y":[1-9]/);
  });
  it("is none when the mark or the address does not read", () => {
    const { doc, top } = pageCards([{ url: url(1) }]), s = doc.get(top[0] as ShapeId) as BoxShape;
    for (const bad of [{ ...s, page: { v: 2 } }, { ...s, page: 1 }, { ...s, source: { kind: "page", url: "file:///etc/passwd" } }, { ...s, source: { kind: "note", id: "n" } }, { ...s, kind: "ellipse" as const }]) expect(pageOf(bad as BoxShape)).toBeNull();
  });
  it("lays many out in rows that keep room for their names", () => {
    const { doc, top } = pageCards(Array.from({ length: 300 }, (_, i) => ({ url: url(i) }))), boxes = top.map((id) => doc.get(id) as BoxShape);
    expect(boxes).toHaveLength(300);
    expect(new Set(boxes.map((b) => `${b.x},${b.y}`)).size).toBe(300);
    expect(Math.max(...boxes.map((b) => b.x))).toBeLessThan(30 * (PAGE_CARD.w + PAGE_CARD.apart));
    expect(boxes[0]?.y).toBe(boxes[1]?.y);
  });
});

describe("the page the person is at", () => {
  const cards = [{ id: "a:1" as ShapeId, box: rect(0, 0) }, { id: "a:2" as ShapeId, box: rect(680, 0) }];
  it("is none from far away, and the one nearest the middle up close", () => {
    expect(nearPage(cards, { x: 0, y: 0, zoom: 0.4 }, stage)).toBeNull();
    expect(nearPage(cards, { x: 600, y: -40, zoom: 1 }, stage)?.id).toBe("a:2");
    expect(nearPage(cards, { x: -100, y: -60, zoom: 1 }, stage)).toMatchObject({ id: "a:1", whole: true });
  });
  it("can't work while part of it is out of the view", () => {
    expect(nearPage(cards, { x: 100, y: -60, zoom: 1 }, stage)).toMatchObject({ id: "a:1", whole: false });
  });
  it("is all in view after a step in, whatever the shape of the window, and its neighbours are after a step out", () => {
    for (const s of [stage, { w: 1600, h: 500 }, { w: 520, h: 1100 }, { w: 1024, h: 669 }]) for (const at of [rect(300, 900), rect(4080, 5996), rect(-1360.3, 77.7)]) expect(wholly(onScreen(at, viewAt(at, 1280, s)), s)).toBe(true);
    const far = viewOut(rect(0, 0), stage), next = onScreen(rect(680, 0), far);
    expect(next.x + next.w).toBeLessThan(stage.w);
  });
  it("knows its row, in its frame only", () => {
    const at = new Map([["a:3", { box: rect(1360, 8), parent: "root" }], ["a:1", { box: rect(0, 0), parent: "root" }], ["a:9", { box: rect(680, 0), parent: "f" }], ["a:4", { box: rect(0, 456), parent: "root" }]] as [ShapeId, { box: Rect; parent: string }][]);
    expect(rowOf("a:1" as ShapeId, at)).toEqual(["a:1", "a:3"]);
  });
  it("shows an address without what nobody reads", () => { expect(addressWords("https://www.site.example/a%20b/")).toBe("site.example/a b"); });
});

describe("what a page may say to the board", () => {
  it("is read strictly", () => {
    const ok = { title: " A \n page ", url: url(1), y: 12, typed: false, secret: false };
    expect(readState(ok)).toMatchObject({ title: "A page", y: 12 });
    for (const bad of [null, 1, "x", {}, { ...ok, y: "1" }, { ...ok, y: Number.NaN }]) expect(readState(bad)).toBeNull();
    expect(readState({ ...ok, leave: { why: "run", cmd: "x" } })?.leave).toBeUndefined();
    expect(readState({ ...ok, leave: { why: "zoom", by: 1e9, x: 9, y: -3 } })?.leave).toEqual({ why: "zoom", by: 2000, x: 1, y: 0 });
  });
  it("never holds a word of the page or of what was typed", () => { expect(PAGE_STATE).not.toMatch(/innerText|textContent|innerHTML|\.value\b|cookie|localStorage/); });
});

// ------------------------------------------------------------------ pictures and pages that run

const picture = (w = 1280, h = 800): Picture => ({ width: w, height: h, close: () => {} }) as unknown as Picture;
const draw: Drawing = { decode: async () => picture(), sized: (_, s) => picture(s.w, s.h), write: (p) => `data:image/jpeg;base64,${"A".repeat(p.width)}` };
const store = () => {
  const rows = new Map<string, unknown>();
  const kv: Kv = { get: async (k) => rows.get(k) ?? null, set: async (k, v) => void rows.set(k, structuredClone(v)), delete: async (k) => void rows.delete(k) };
  return { rows, kv };
};
interface Fake extends PageOps { say: (e: PageEvent) => void; calls: string[]; state: Record<string, unknown>; open: Set<string>; made: Record<string, unknown>[] }
const fake = (): Fake => {
  const heard = new Set<(e: PageEvent) => void>(), calls: string[] = [], open = new Set<string>(), made: Record<string, unknown>[] = [];
  let n = 0;
  const f: Fake = {
    calls, open, made, state: { title: "Page", url: url(1), y: 0, typed: false, secret: false },
    say: (e) => { for (const h of heard) h(e); },
    create: async (a) => { const id = `w${++n}`; open.add(id); made.push(a as never); calls.push(`create ${id}`); setTimeout(() => f.say({ id, event: "loaded" }), 10); return { id }; },
    call: async (op, a) => { calls.push(op === "setBounds" ? `${op} ${a.id} ${(a.bounds as Rect).x < 0 ? "away" : "over"}` : `${op} ${a.id}`); if (op === "close") open.delete(a.id as string); return {}; },
    eval: async (_, script) => (script === PAGE_STATE ? { ...f.state } : true),
    capture: async () => "data:image/jpeg;base64,AAAA",
    on: (h) => { heard.add(h); return () => heard.delete(h); },
  };
  return f;
};
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const run = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("a page that works on a board", () => {
  const setup = () => {
    const ops = fake(), { rows, kv } = store(), shots = createShots({ kv, tell: () => {}, draw }), told = { left: [] as unknown[], links: [] as string[], refused: [] as string[] };
    const host: LiveHost = { ops, shots, draw, tell: () => {}, there: () => {}, still: () => false, leave: (_, l) => told.left.push(l), link: (_, u) => told.links.push(u), refused: (_, w) => told.refused.push(w) };
    return { ops, rows, shots, told, live: createLive(host) };
  };
  const aim = (n: number, w = 900) => ({ id: `a:${n}` as ShapeId, page: page(n), on: rect(50, 60, w, (w * 400) / 640) });

  it("is opened beside the window, pictured there, and only then put over its card", async () => {
    const { ops, live, shots } = setup();
    live.aim(aim(1));
    await run(1000);
    expect((ops.made[0] as unknown as { bounds: Rect }).bounds.x).toBeLessThan(-900);
    const over = ops.calls.indexOf("setBounds w1 over");
    expect(over).toBeGreaterThan(-1);
    expect(shots.get(url(1), "near")?.width).toBe(1280);
    expect(live.state("a:1" as ShapeId)).toBe("here");
    live.close();
  });
  it("goes the moment the board moves, stays open, and is back at the next rest without loading again", async () => {
    const { ops, live } = setup();
    live.aim(aim(1)); await run(1000);
    live.aim(null);
    expect(ops.calls).toContain("hide w1");
    expect(live.state("a:1" as ShapeId)).toBe("aside");
    live.aim(aim(1, 700)); await run(400 + FADE_MS);
    expect(live.state("a:1" as ShapeId)).toBe("here");
    expect(ops.made).toHaveLength(1);
    live.close();
  });
  it("is one at a time, with a few kept, and one with something typed in it is kept longest", async () => {
    const { ops, live } = setup();
    ops.state.typed = true;
    live.aim(aim(1)); await run(1000);
    ops.state.typed = false;
    for (let n = 2; n <= 8; n++) { live.aim(aim(n)); await run(1000); expect([...ops.open].length).toBeLessThanOrEqual(WARM); }
    expect(ops.open.has("w1")).toBe(true);
    expect(live.state("a:8" as ShapeId)).toBe("here");
    live.close();
    expect(ops.open.size).toBe(0);
  });
  it("is let go after a long rest, and where it was scrolled to stays on the device", async () => {
    const { ops, live, rows } = setup();
    live.aim(aim(1)); await run(1000);
    ops.state.y = 480; await run(400);
    live.aim(null); await run(50);
    expect(Object.values(Object.fromEntries(rows))).toContainEqual(expect.objectContaining({ y: 480, own: true }));
    await run(SLEEP_AFTER_MS + 61_000);
    expect(ops.open.size).toBe(0);
    live.close();
  });
  it("leaves no picture of a page that asks for a password on the device", async () => {
    const { ops, live, rows } = setup();
    ops.state.secret = true;
    live.aim(aim(1)); await run(1000);
    live.aim(null); await run(50);
    expect(JSON.stringify([...rows])).not.toContain("data:image");
    expect(JSON.stringify([...rows])).toContain('"door":true');
    live.close();
  });
  it("says no to what it can't ask about, and hands on links and the way out", async () => {
    const { ops, live, told } = setup();
    live.aim(aim(1)); await run(1000);
    ops.say({ id: "w1", event: "permission", requestId: "r" });
    ops.say({ id: "w1", event: "newWindow", url: url(9) });
    ops.say({ id: "w1", event: "newWindow", url: "javascript:alert(1)" });
    ops.state.leave = { why: "escape" }; await run(200);
    expect(ops.calls).toContain("answerPermission w1");
    expect(told).toMatchObject({ refused: ["permission"], links: [url(9)] });
    expect(told.left[0]).toEqual({ why: "escape" });
    live.close();
  });
  it("says why when a page can't be opened, and tries again when asked", async () => {
    const { ops, live, shots } = setup();
    ops.create = async () => { ops.calls.push("create"); setTimeout(() => ops.say({ id: "x", event: "loadError", error: "Could not resolve host" }), 5); return { id: "x" }; };
    live.aim(aim(1)); await run(1000);
    expect(live.state("a:1" as ShapeId)).toBe("gone");
    expect(live.why("a:1" as ShapeId)).toBe("This address can't be found.");
    expect(shots.known(url(1))?.gone).toBeTruthy();
    live.again("a:1" as ShapeId); await run(500);
    expect(ops.calls.filter((c) => c === "create")).toHaveLength(2);
    live.close();
  });
  it("is nowhere to be seen when the board moved on while it opened", async () => {
    const { ops, live } = setup();
    live.aim(aim(1)); await run(20); live.aim(null); await run(2000);
    expect(ops.calls).not.toContain("setBounds w1 over");
    expect(live.state("a:1" as ShapeId)).not.toBe("here");
    live.close();
  });
});

describe("the pictures of pages", () => {
  it("weigh little for three hundred pages, and come back from the device", async () => {
    const { kv, rows } = store(), pages = Array.from({ length: 300 }, (_, i) => page(i)), one = createShots({ kv, tell: () => {}, draw });
    for (const p of pages) one.keep(p.url, { own: true }, { picture: picture(), device: true });
    for (let i = 0; i < 10; i++) one.sharp(url(i), picture(2560, 1600));
    await run(1000);
    expect(one.weight()).toMatchObject({ tiny: 300, middle: MIDDLES, near: NEARS });
    expect(one.weight().bytes).toBeLessThan(130 * 1024 * 1024);
    expect(rows.size).toBe(601);
    one.close();
    const two = createShots({ kv, tell: () => {}, draw });
    await two.open(pages);
    expect(two.weight()).toMatchObject({ tiny: 300, middle: 0, near: 0 });
    expect(two.known(url(7))?.own).toBe(true);
    await two.near([url(7)]);
    expect(two.weight().middle).toBe(1);
    expect(await two.clear()).toBe(300);
    await run(10);
    expect(rows.size).toBe(0);
  });
  it("are kept for so many pages and no more", async () => {
    const { kv, rows } = store(), one = createShots({ kv, tell: () => {}, draw });
    for (let i = 0; i < KEPT + 5; i++) { vi.setSystemTime(1000 + i); one.keep(url(i), {}, { picture: picture(), device: true }); await run(1); }
    await run(50);
    expect(rows.has(`mini.canvas.pages.t.${nameOf(url(0))}`)).toBe(false);
    expect(rows.has(`mini.canvas.pages.t.${nameOf(url(KEPT + 4))}`)).toBe(true);
  });
  it("are read strictly", () => {
    expect(readRow({ v: 1, at: 1, middle: "https://track.example/x.png", to: "javascript:1", y: -4 })).toEqual({ v: 1, at: 1 });
    expect(readRow({ v: 2, at: 1 })).toBeNull();
  });
  it("are first taken with nobody signed in, a few at a time, and only of pages the person put there", async () => {
    const ops = fake(), { kv } = store(), shots = createShots({ kv, tell: () => {}, draw }), pages = Array.from({ length: 9 }, (_, i) => page(i));
    await shots.open([...pages, page(99)]);
    shots.own(pages.map((p) => p.url));
    const photos = createPhotos({ ops, shots, draw, may: () => true, want: () => [...pages, page(99)].filter((p) => shots.known(p.url)?.own) });
    photos.kick(); await run(5);
    expect(ops.open.size).toBe(AT_ONCE);
    await run(8000);
    expect(photos.done()).toBe(9);
    expect(ops.open.size).toBe(0);
    for (const m of ops.made) expect(m).toMatchObject({ private: true, stayOut: { ownNetwork: true } });
    expect(ops.made.map((m) => m.url)).not.toContain(url(99));
    photos.close();
  });
  it("are not taken while nobody can see the board", async () => {
    const ops = fake(), { kv } = store(), shots = createShots({ kv, tell: () => {}, draw });
    await shots.open([page(1)]);
    const photos = createPhotos({ ops, shots, draw, may: () => false, want: () => [page(1)] });
    photos.kick(); await run(100);
    expect(ops.made).toHaveLength(0);
    photos.close();
  });
});
