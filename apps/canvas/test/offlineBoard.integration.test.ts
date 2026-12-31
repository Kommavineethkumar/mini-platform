// A board without a connection, with a real Portal and a real Mini for each person: what Ben did there arrives when he is back, and
// what Asha did meanwhile stands beside it. Runs only with MINI_E2E_BINARY (tools/e2e/two-people.ts).
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import { conversion, readRoom, type CanvasRoom } from "../src/collab";
import { boardEdits } from "../src/edits";
import { moveOps, removeOps, validShape, type BoxShape, type DocOp, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { heldOn, keepStrays } from "../src/strays";
import { rect } from "./fixtures/boards";

const CANVAS = "dev.mini.canvas";
const F = "seed1:1" as ShapeId, A = "seed1:2" as ShapeId, B = "seed1:3" as ShapeId, G = "seed1:4" as ShapeId, C = "seed1:5" as ShapeId;
const add = (id: ShapeId, shape = rect()): DocOp => ({ op: "create", id, shape });

/** The board as one person has it open: its room, its edits and what keeps a shape in place (App.tsx). */
async function board(m: Mini) {
  const room = (await m.collab.room("canvas", { validate: validShape })) as unknown as CanvasRoom;
  await room.batch(conversion(room));
  const doc = () => readRoom(room).doc, failed = vi.fn(), incomplete = vi.fn();
  const edits = boardEdits(room, { doc, roomFor: () => true, current: () => room.status !== "closed", changed: () => {}, failed, incomplete });
  let layout = new Layout(doc());
  const strays = keepStrays(room, { layout: () => layout, idle: () => true, settle: (ops) => edits.settle(ops), ...heldOn(m.kv, m.context?.workspace ?? "", room) });
  room.subscribe("change", (e) => { strays.leaving(e.removed, e.entries); layout = new Layout(doc()); strays.changed(); });
  return { room, doc, edits, failed, incomplete, close: () => { strays.stop(); room.close(); }, take: (id: ShapeId) => edits.commit(removeOps(doc(), new Layout(doc()).tree, [id])), waits: () => room.entries().some((e) => e.pending) || !!room.waiting?.().length };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("what was deleted, undone and put into a frame without a connection is the same for both once it is back", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [CANVAS], project: "Launch" });
  try {
    const asha = await board(await t.of("Asha").mini(CANVAS)), ben = await board(await t.of("Ben").mini(CANVAS));
    const frame = (x: number) => rect({ kind: "frame", x, y: 200, w: 300, h: 300 }), inside = (id: ShapeId, o: Partial<BoxShape> = {}) => rect({ parent: { id, pos: "V" }, x: 20, y: 20, ...o });
    asha.edits.commit([add(F, frame(1000)), add(A, inside(F)), add(G, frame(2000)), add(B, rect({ x: 50, y: 50 }))]);
    await until("the board at Ben's", () => ben.doc().size === 4 && !ben.waits());

    await t.of("Ben").offline();
    await until("Ben offline", () => ben.room.status === "offline");
    // Ben takes one frame away with what it holds, moves a note and thinks better of it, and puts a new note in the other frame.
    expect(ben.take(F)).toBe(true);
    await until("the frame gone", () => ben.doc().size === 2);
    ben.edits.commit([{ op: "update", id: B, patch: { x: 400 } }]);
    await until("the note moved", () => (ben.doc().get(B) as BoxShape).x === 400);
    ben.edits.travel("undo");
    await until("the move undone", () => (ben.doc().get(B) as BoxShape).x === 50);
    ben.edits.commit([add(C, inside(G, { text: "Ben's" }))]);
    await until("the new note", () => ben.doc().has(C));
    // Asha takes that other frame away, and writes on the note.
    asha.take(G);
    asha.edits.commit([{ op: "update", id: B, patch: { text: "Asha's" } }]);
    await until("Asha's changes kept", () => !asha.waits() && !asha.doc().has(G));

    await t.of("Ben").online();
    await until("the same board for both", () => !ben.waits() && !asha.waits() && ben.doc().size === 2 && JSON.stringify([...asha.doc()].sort()) === JSON.stringify([...ben.doc()].sort()) && asha.doc().get(C)?.parent.id === "root", 30_000);
    expect(asha.doc().get(B)).toMatchObject({ x: 50, text: "Asha's" });
    expect(asha.doc().get(C)).toMatchObject({ x: 2020, y: 220, text: "Ben's" });
    for (const p of [asha, ben]) { expect(p.failed).not.toHaveBeenCalled(); expect(p.incomplete).not.toHaveBeenCalled(); }
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("two frames put into each other, one of them without a connection, stay where they were dropped", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [CANVAS], project: "Launch" });
  try {
    const asha = await board(await t.of("Asha").mini(CANVAS)), ben = await board(await t.of("Ben").mini(CANVAS));
    const frame = (x: number) => rect({ kind: "frame", x, y: 500, w: 400, h: 400 });
    const put = (p: typeof asha, id: ShapeId, dx: number) => p.edits.commit(moveOps(new Layout(p.doc()), [id], dx, 20, true));
    asha.edits.commit([add(F, frame(1000)), add(A, rect({ parent: { id: F, pos: "V" }, x: 5, y: 6 })), add(G, frame(2000))]);
    await until("the board at Ben's", () => ben.doc().size === 3 && !ben.waits());
    await t.of("Ben").offline();
    await until("Ben offline", () => ben.room.status === "offline");
    put(ben, G, -950);
    await until("Ben's frame put away", () => ben.doc().get(G)?.parent.id === F);
    put(asha, F, 1050);
    await until("Asha's frame put away", () => asha.doc().get(F)?.parent.id === G && !asha.waits());
    await t.of("Ben").online();
    await until("one frame on the board, for both", () => [asha, ben].every((p) => p.doc().get(G)?.parent.id === "root" && p.doc().get(F)?.parent.id === G && !p.waits()), 30_000);
    for (const p of [asha, ben]) expect(p.doc().get(G)).toMatchObject({ x: 1050, y: 520 });
  } finally { await t.end(); }
}, 120_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a note put into a frame without a connection is where it was put, though Canvas was closed and the frame deleted meanwhile", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [CANVAS], project: "Launch" });
  try {
    const asha = await board(await t.of("Asha").mini(CANVAS)), ben = await board(await t.of("Ben").mini(CANVAS));
    asha.edits.commit([add(F, rect({ kind: "frame", x: 1000, y: 500, w: 400, h: 400 }))]);
    await until("the board at Ben's", () => ben.doc().size === 1 && !ben.waits());
    await t.of("Ben").offline();
    await until("Ben offline", () => ben.room.status === "offline");
    ben.edits.commit([add(C, rect({ parent: { id: F, pos: "V" }, x: 20, y: 30, text: "Ben's" }))]);
    await until("Ben's note", () => ben.doc().has(C) && !!ben.room.waiting?.().length);
    await new Promise((r) => setTimeout(r, 300));
    ben.close();
    asha.take(F);
    await until("the frame gone", () => !asha.waits() && !asha.doc().size);
    asha.close();
    await t.of("Ben").online();
    const again = await board(await t.of("Ben").mini(CANVAS));
    await until("the note where it was put", () => again.doc().get(C)?.parent.id === "root" && !again.waits(), 30_000);
    expect(again.doc().get(C)).toMatchObject({ x: 1020, y: 530, text: "Ben's" });
  } finally { await t.end(); }
}, 120_000);
