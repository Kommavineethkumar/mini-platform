import { expect, it } from "vitest";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

it("rejects stale workspace writes before touching storage and forwards the guard", async () => {
  const { ctx, calls, store } = fakeCtx();
  const { id } = await worker["notes.create.v1"]({ text: "original", expectedWorkspace: "local:ws_1" }, ctx);
  expect(calls.find((c) => c.op === "setGuarded")?.args.expectedWorkspace).toBe("local:ws_1");
  calls.length = 0;
  await expect(worker["notes.create.v1"]({ text: "wrong", expectedWorkspace: "local:ws_2" }, ctx)).rejects.toThrow(/Workspace changed/);
  await expect(worker["notes.update.v1"]({ id, text: "wrong", expectedWorkspace: "local:ws_2" }, ctx)).rejects.toThrow(/Workspace changed/);
  await expect(worker["notes.delete.v1"]({ id, expectedWorkspace: "local:ws_2" }, ctx)).rejects.toThrow(/Workspace changed/);
  expect(calls).toEqual([]);
  expect((store.get(`note:${id}`) as { text: string }).text).toBe("original");
  await worker["notes.delete.v1"]({ id, expectedWorkspace: "local:ws_1" }, ctx);
  expect(calls.find((c) => c.op === "deleteGuarded")?.args.expectedWorkspace).toBe("local:ws_1");
});
