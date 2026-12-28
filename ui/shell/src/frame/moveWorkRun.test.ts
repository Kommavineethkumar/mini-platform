// @vitest-environment happy-dom
// Moving a thing with pictures (docs/design/move-work.md): which come along, and what is true after a step that failed. The apps' own
// steps and Files are stood in for.
import { beforeEach, expect, it, vi } from "vitest";
import type { MoveParcel } from "@mini/types/moveWork";
import { forPlace, goingAs, movedFrom } from "../state/moveWork";
import { carry, giveOf, undoCarry } from "./moveWorkRun";

const h = vi.hoisted(() => ({ asked: [] as { action: string; input: any; context: { workspace: string } }[], fails: new Set<string>(), pictures: new Map<string, number>(), parcel: null as unknown }));
vi.mock("../api/client", async (o) => {
  const m = await o<{ api: object }>();
  const answer = (action: string, input: any) => {
    if (action === "files.picture.read.v1") return h.pictures.has(input.path) ? { mediaType: "image/png", data: "AA==", bytes: h.pictures.get(input.path) } : null;
    if (action === "files.picture.keep.v1") return { path: `Pictures/${input.name} 2.png` };
    const step = action.split(".")[2];
    return step === "give" ? h.parcel : step === "take" ? { key: "n2", title: "Plan", mark: "m2" } : { done: true };
  };
  return { ...m, api: { ...m.api, invoke: async (a: { action: string; input: any; context: { workspace: string } }) => {
    h.asked.push(a);
    const output = h.fails.has(a.action) ? null : answer(a.action, a.input);
    return output ? { status: "ok", output } : { status: "error", error: { code: "failed", message: "It could not be done." } };
  } } };
});

const APP = "dev.mini.notes", HOME = { workspace: "local:home" }, WORK = { workspace: "local:work" };
const what = () => h.asked.map((a) => `${a.context.workspace.slice(6)} ${a.action.replace(/^notes\.move\.|\.v1$/g, "")}`);
const parcel = { key: "n1", title: "Plan", kind: "note", shared: false, mark: "m1", goes: ["Its words"], stays: ["Comments"], linksHere: 0, body: {}, pictures: ["a.png", "big.png", "gone.png"] };
beforeEach(() => { localStorage.clear(); h.asked = []; h.fails.clear(); h.pictures = new Map([["a.png", 10], ["big.png", 9_000_000]]); h.parcel = parcel; });

it("says before the move which pictures can't come along", async () => {
  const p = await giveOf(APP, HOME, "n1");
  expect(p.pictures).toEqual(["a.png"]);
  expect(p.mine).toEqual(["1 picture"]);
  expect(p.stays).toEqual(["2 pictures missing here or over 5 MB", "Comments"]);
});

it("leaves the pictures where the other workspace has no folder to keep them in, and says so", async () => {
  const p = forPlace(await giveOf(APP, HOME, "n1"), { name: "Work", folder: false });
  expect([p.pictures, p.mine, p.stays[0]]).toEqual([undefined, [], "1 picture (Work has no folder on this computer)"]);
});

it("brings the pictures first, and Undo takes everything back in the order that loses nothing", async () => {
  const p = await giveOf(APP, HOME, "n1"); h.asked = [];
  const went = await carry(APP, p, HOME, WORK, { team: false, move: true });
  expect(what()).toEqual(["home files.picture.read", "work files.picture.keep", "work take", "home leave"]);
  expect(h.asked[2]?.input.pictures).toEqual({ "a.png": "Pictures/a 2.png" });
  expect(went.left).toBe(true);
  expect(movedFrom(APP, HOME, { key: "n1" })?.toKey).toBe("n2");
  h.asked = [];
  expect(await undoCarry(APP, p, HOME, WORK, went, false, "Work")).toBeNull();
  expect(what()).toEqual(["home back", "work untake", "work files.trash"]);
  expect(movedFrom(APP, HOME, { key: "n1" })).toBeFalsy();
});

it("leaves nothing over there when it can't be taken in", async () => {
  const p = await giveOf(APP, HOME, "n1"); h.asked = [];
  h.fails.add("notes.move.take.v1");
  await expect(carry(APP, p, HOME, WORK, { team: false, move: true })).rejects.toThrow("It could not be done.");
  expect(what().slice(2)).toEqual(["work take", "work untake", "work files.trash"]);
  expect(goingAs({ app: APP, key: "n1", mark: "m1", from: HOME, to: WORK, team: false } as never)).toBeFalsy();
});

it("finds what had arrived when that can't be taken away either, and makes no second one", async () => {
  const p = (await giveOf(APP, HOME, "n1")) as MoveParcel;
  h.fails.add("notes.move.take.v1"); h.fails.add("notes.move.untake.v1");
  await expect(carry(APP, p, HOME, WORK, { team: false, move: true })).rejects.toThrow();
  const first = h.asked.find((a) => a.action === "notes.move.take.v1")?.input.token;
  h.fails.clear(); h.asked = [];
  await carry(APP, p, HOME, WORK, { team: false, move: true });
  expect(what()).toEqual(["work take", "home leave"]); // The picture was there already.
  expect(h.asked[0]?.input.token).toBe(first);
});

it("is in both places, and says so, when it can't leave", async () => {
  const p = await giveOf(APP, HOME, "n1"); h.asked = [];
  h.fails.add("notes.move.leave.v1");
  const went = await carry(APP, p, HOME, WORK, { team: false, move: true });
  expect([went.left, went.why]).toEqual([false, "It could not be done."]);
  expect(what().at(-1)).toBe("home back");
  expect(movedFrom(APP, HOME, { key: "n1" })).toBeFalsy(); // A link to it opens it here.
});
