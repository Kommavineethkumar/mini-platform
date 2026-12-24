// `canvas.linked.items.v1` (src/linkedBoards.ts): what a board is called, for links between items of different apps. The real worker
// over stored boards: which are named, in which place, and to whom.
import { expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { parseLinkedAnswer } from "@mini/sdk/linked";
import manifest from "../manifest.json";
import { chatBoard } from "../src/chatBoard";
import { ownBoardsKey } from "../src/widgets";
import worker from "../src/worker";

const MINI = { kind: "app", appId: "dev.mini.platform" };
const own = (workspace: string) => ({ [ownBoardsKey(workspace)]: { v: 1, boards: [{ id: "canvas.copy.b1", title: "Harbour plan", at: 50 }, { id: "canvas.copy.b2", title: "Garden", at: 60 }], gone: [{ id: "canvas.copy.old", title: "Old harbour", at: 1 }] } });
const HARBOUR = { key: "mine:canvas.copy.b1", title: "Harbour plan", kind: "Drawing board", detail: "On this device" };
const PERSONAL = { key: "mine:canvas", title: "Personal canvas", kind: "Drawing board", detail: "On this device" };

function ctxOf(kv: Record<string, unknown>, o: Record<string, unknown> = {}): WorkerCtx & { reads: number } {
  const store = new Map(Object.entries(kv));
  const ctx = {
    actor: MINI, context: { workspace: "local:ws_1" }, settings: {}, log() {}, reads: 0,
    async invoke() { throw new Error("calls no other action"); },
    async cap(cap: string, op: string, args: { keys?: string[]; prefix?: string; limit?: number }) {
      ctx.reads++;
      if (cap !== "storage.kv") throw new Error(`capability ${cap}`);
      if (op === "getMany") return { values: Object.fromEntries((args.keys ?? []).flatMap((k) => (store.has(k) ? [[k, store.get(k)]] : []))) };
      if (op === "getPrefix") return { entries: [...store.keys()].filter((k) => k.startsWith(args.prefix ?? "")).sort().slice(0, args.limit).map((key) => ({ key, value: store.get(key) })) };
      throw new Error(`may not ${op}`);
    },
    ...o,
  };
  return ctx as never;
}
const ask = async (input: { keys?: string[]; query?: string; limit?: number }, ctx: WorkerCtx) => {
  const out = await worker["canvas.linked.items.v1"](input, ctx);
  expect(parseLinkedAnswer(JSON.parse(JSON.stringify(out)))).toEqual(out.items);
  return out.items;
};

it("names the person's own boards by their keys and by a word, and leaves out a deleted one, a chat's and one that never was", async () => {
  const ctx = ctxOf(own("local:ws_1")), chat = chatBoard("conv_abcdef12");
  expect(await ask({ keys: ["mine:canvas.copy.b1", "mine:canvas", "mine:canvas.copy.old", "mine:canvas.copy.none", `mine:${chat}`] }, ctx)).toEqual([HARBOUR, PERSONAL]);
  expect(await ask({ query: "harbour" }, ctx)).toEqual([HARBOUR]);
  // Without `mine:` a key is a team's, and there is no team here.
  expect(await ask({ keys: ["canvas", "canvas.copy.b1"] }, ctx)).toEqual([]);
});

const context = { workspace: "ws_1", account: "acct", org: "org" }, at = "collab/v1/t/w:acct/org/ws_1", LAUNCH = "canvas.team.launch1", RETRO = "canvas.team.retro22";
const entry = (title: string, when: number, gone: unknown = null) => ({ value: { title, by: { id: "u1", name: "Asha" }, at: when, gone }, seq: 1, by: "u1", at: when });
const team = {
  ...own("ws_1"),
  [`${at}/canvas/meta`]: { v: 1, head: 3 },
  [`${at}/canvas.boards/e/${LAUNCH}`]: entry("Launch", 5), [`${at}/canvas.boards/e/${RETRO}`]: entry("Retro", 6),
  [`${at}/canvas.boards/e/canvas.team.removed`]: entry("Launch, old", 7, { id: "u1", name: "Asha", at: 8 }),
  ...Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`${at}/canvas.boards/e/canvas.team.other${n}0`, entry(`Other ${n}`, 100 + n)])),
  "collab/v1/t/w:acct/org/ws_2/canvas/meta": { v: 1 }, "collab/v1/t/w:acct/org/ws_2/canvas.boards/e/canvas.team.far0001": entry("Launch far away", 9),
};
const shared = (key: string, title: string) => ({ key, title, kind: "Drawing board", detail: "Team board" });

it("names the team's boards in the workspace they are in and in no other place, and never one taken off the list", async () => {
  const keys = ["canvas", LAUNCH, RETRO, "canvas.team.removed", "canvas.team.far0001", "mine:canvas", `mine:${LAUNCH}`, "mine:canvas.copy.b1"];
  expect(await ask({ keys }, ctxOf(team, { context }))).toEqual([HARBOUR, shared("canvas", "Team canvas"), shared(RETRO, "Retro"), shared(LAUNCH, "Launch")]);
  expect(await ask({ query: "launch" }, ctxOf(team, { context }))).toEqual([shared(LAUNCH, "Launch")]);
  expect(await ask({ keys }, ctxOf(team, { context: { ...context, project: "p1" } }))).toEqual([HARBOUR]);
  expect(await ask({ keys }, ctxOf(team, { context: { ...context, workspace: "ws_3" } }))).toEqual([]);
});

it("names nothing of a team this person was taken off, and their own boards still", async () => {
  const keys = ["canvas", LAUNCH, RETRO, "mine:canvas.copy.b1"];
  for (const room of ["canvas", "canvas.boards"]) expect(await ask({ keys }, ctxOf({ ...team, [`${at}/${room}/access-removed`]: true }, { context })), room).toEqual([HARBOUR]);
  expect((await ask({ keys }, ctxOf({ ...team, [`${at}/${LAUNCH}/access-removed`]: true }, { context }))).map((i) => i.key)).toEqual(["mine:canvas.copy.b1", "canvas", RETRO]);
});

it("tells an assistant no board's name, refuses another app, and reads nothing for either", async () => {
  for (const o of [{ actor: { kind: "agent" } }, { actor: { kind: "external", name: "x" } }, { actor: { kind: "user" }, task: "run_1" }]) {
    const ctx = ctxOf(own("local:ws_1"), o);
    expect(await ask({ query: "harbour" }, ctx)).toEqual([]);
    expect(ctx.reads).toBe(0);
  }
  const other = ctxOf(own("local:ws_1"), { actor: { kind: "app", appId: "dev.mini.notes" } });
  await expect(ask({ query: "harbour" }, other)).rejects.toMatchObject({ code: "forbidden" });
  expect(other.reads).toBe(0);
  expect(manifest.provides).toContainEqual({ id: "linked.items", version: "1.0.0" });
  expect(manifest.actions.find((a) => a.id === "canvas.linked.items.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
});
