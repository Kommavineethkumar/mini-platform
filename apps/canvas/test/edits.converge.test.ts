// Three people on one board, each losing the connection now and then and hearing the others late: whatever they do to the same
// things, everyone ends with the same board, and nothing of it is out of reach. Seeded, so a run that fails repeats.
import { describe, expect, it } from "vitest";
import { frameAroundOps, unframeOps } from "../src/framing";
import { attached, isBox, isConnector, moveOps, removeOps, reorder, topLevel, type DocOp, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { boardNet, settle, type BoardPerson } from "./boardNet";
import { connector, rect } from "./fixtures/boards";

function dice(seed: number) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T,>(l: readonly T[]): T | undefined => l[Math.floor(next() * l.length)] };
}

function act(p: BoardPerson, d: ReturnType<typeof dice>, nextId: () => ShapeId): string {
  const layout = new Layout(p.doc()), { doc, tree } = layout, ids = [...doc.keys()], some = d.pick(ids), other = d.pick(ids);
  const top = topLevel(tree, [...new Set([some, other].filter((x): x is ShapeId => !!x))]);
  const go = (what: string, ops: DocOp[] | null) => { if (ops?.length) p.edits.commit(ops); return `${p.name} ${what} ${ops?.map((o) => o.id).join() ?? ""}`; };
  const roll = d.int(12);
  if (roll < 2 || !some) return go("adds", [{ op: "create", id: nextId(), shape: rect({ x: d.int(900), y: d.int(900), kind: d.int(3) ? "rect" : "frame", w: 200, h: 200 }) }]);
  if (roll < 5) return go("moves", moveOps(layout, top, d.int(400) - 200, d.int(400) - 200, true));
  if (roll === 5) return go("deletes", removeOps(doc, tree, top));
  if (roll === 6) return go("writes", isBox(doc.get(some)) ? [{ op: "update", id: some, patch: { text: `${p.name} ${d.int(99)}` } }] : []);
  if (roll === 7) return go("colours", [{ op: "update", id: some, patch: { stroke: d.pick(["ok", "danger", "accent"] as const) ?? "ok" } }]);
  if (roll === 8) return go("frames", frameAroundOps(layout, top, nextId()));
  if (roll === 9) return doc.get(some)?.kind === "frame" ? go("unframes", unframeOps(layout, some).ops) : go("raises", reorder(doc, tree, top, "front"));
  if (roll === 10 && other && other !== some && isBox(doc.get(some)) && isBox(doc.get(other))) return go("connects", [{ op: "create", id: nextId(), shape: connector({ from: { shape: some, side: "auto" }, to: { shape: other, side: "auto" } }) }]);
  const dir = d.int(3) ? "undo" : "redo";
  p.edits.travel(dir);
  return `${p.name} ${dir}`;
}

async function run(seed: number, turns: number) {
  const d = dice(seed), net = boardNet(), people = [await net.join("asha"), await net.join("ben"), await net.join("cho")], story: string[] = [];
  const counts = new Map<BoardPerson, number>(), away = new Set<BoardPerson>();
  for (let i = 0; i < turns; i++) {
    const p = d.pick(people);
    if (!p) continue;
    const next = () => { const n = (counts.get(p) ?? 0) + 1; counts.set(p, n); return `${p.name}:${n}` as ShapeId; };
    const roll = d.int(20);
    if (roll === 0 && !away.has(p)) { await p.offline(); away.add(p); story.push(`${p.name} leaves`); }
    else if (roll < 3 && away.has(p)) { await p.back(); away.delete(p); story.push(`${p.name} is back`); }
    else if (roll === 3 && !away.has(p)) p.hold();
    else if (roll === 4) p.release();
    else story.push(act(p, d, next));
    if (d.int(3)) await settle(0);
  }
  await settle(5);
  for (const p of people) await p.back();
  await settle(60);
  return { net, people, story };
}

const plain = (doc: ReadonlyMap<ShapeId, unknown>) => Object.fromEntries([...doc].sort(([a], [b]) => (a < b ? -1 : 1)));

describe("three people changing the same things", () => {
  it.each(Array.from({ length: Number(process.env.SEEDS ?? 12) }, (_, i) => i + 1))("ends with one board for everyone (%i)", async (seed) => {
    const { net, people, story } = await run(seed, 120);
    const kept = net.doc();
    for (const p of people) expect(plain(p.doc()), `${p.name}\n${story.join("\n")}`).toEqual(plain(kept));
    // Nothing sits in a frame that is not there: it would stand somewhere else than where it was put.
    expect([...kept].filter(([, s]) => s.parent.id !== "root" && !kept.has(s.parent.id)).map(([id]) => id), story.join("\n")).toEqual([]);
    // No frame sits in itself, by way of others: none of them would be on the board.
    const inItself = (id: ShapeId) => { let p = kept.get(id)?.parent.id; for (let n = 0; p && p !== "root" && n < kept.size; n++) { if (p === id) return true; p = kept.get(p)?.parent.id; } return false; };
    expect([...kept.keys()].filter(inItself), story.join("\n")).toEqual([]);
    // And no line is left that joins nothing: it would be there and never be seen.
    expect([...kept].filter(([, s]) => isConnector(s) && [s.from, s.to].some((e) => attached(e) && !kept.has(e.shape))).map(([id]) => id), story.join("\n")).toEqual([]);
  });
});
