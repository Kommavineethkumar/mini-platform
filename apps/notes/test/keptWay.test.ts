// A note another app makes keeps the way back to what it was made of (capture/keptWay.ts), read as wayBack.ts keeps it: only for the app
// the host vouched for, never in the note's text, and gone with the note.
import { describe, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", async (actual) => ({ ...(await actual<object>()), mini: {} }));
import { parseCapture } from "../src/capture/capture";
import { parseIntentBack } from "@mini/sdk";
import { wayOfCreate } from "../src/capture/keptWay";
import { waysOf } from "../src/wayBack";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const CANVAS = { kind: "app", appId: "dev.mini.canvas" };
const BACK = { view: "main", params: { go: "ab12:3" } };
const input = { text: "Harbours\n\n- quay", app: "Canvas", sourceTitle: "My space", back: BACK };

describe("the way back of a note an app made", () => {
  it("is kept beside the note as the sheet keeps one, and the text says it in words alone", async () => {
    const { ctx, store } = fakeCtx();
    ctx.actor = CANVAS as never;
    const { id, note } = await worker["notes.create.v1"](input, ctx);
    expect(note.text).toBe("Harbours\n\n- quay\n\n> — Source: My space · via Canvas");
    expect(waysOf(store.get(`way:${id}`))).toEqual([{ app: "dev.mini.canvas", name: "Canvas", title: "My space", ...BACK }]);
  });
  it("is not kept for a person, an agent's run, Notes itself, or when it does not read", async () => {
    for (const actor of [{ kind: "user" }, { kind: "agent", appId: "dev.mini.agent" }, { kind: "app", appId: "dev.mini.notes" }, { kind: "app" }, null]) expect(wayOfCreate(input, actor)).toBeNull();
    for (const back of [undefined, "x", { view: "", params: {} }, { view: "main" }, { view: "main", params: [] }, { view: "m".repeat(65), params: {} }, { view: "main", params: { x: "y".repeat(5000) } }]) expect(wayOfCreate({ ...input, back }, CANVAS)).toBeNull();
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"](input, ctx);
    expect(store.has(`way:${id}`)).toBe(false);
  });
  it("never keeps the note from being made", async () => {
    const { ctx } = fakeCtx(), cap = ctx.cap;
    ctx.actor = CANVAS as never;
    ctx.cap = (async (c: string, op: string, args: { key?: string }) => { if (args.key?.startsWith("way:")) throw new Error("full"); return cap(c, op, args as never); }) as typeof ctx.cap;
    expect((await worker["notes.create.v1"](input, ctx)).note.title).toBe("Harbours");
  });
});

it("a hand-off can open the sheet on the choice of a note, as the Browser's own does", () => {
  const sent = (into?: unknown) => parseCapture({ intent: "share.text", from: "dev.mini.canvas", data: { title: "Harbours", text: "- quay", back: BACK, into } }, parseIntentBack);
  expect(sent("existing")).toMatchObject({ into: "existing", back: BACK, fromApp: "dev.mini.canvas" });
  expect(sent()?.into).toBeUndefined();
  expect(sent("team")?.into).toBeUndefined();
});
