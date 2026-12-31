// What a newer QR codes put in a saved code and this one does not know is the person's all the same.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = <K extends keyof Actions>(action: K, input: Actions[K]["input"]) => host.run<Actions[K]["output"]>(worker, action, input);

it("a new name leaves its look, its place and its security as they were, and so do a delete and Undo", async () => {
  const { code } = await run("qrcodes.save.v1", { kind: "wifi", network: "Home", password: "correct horse", name: "Home" }), key = `code:${code.id}`;
  const was = host.kv.get(key) as { fields: object }, newer = { ...was, fields: { ...was.fields, security: "sae", hidden: true }, design: { shape: "stars", ink: "#1d4ed8" }, folder: "House" }; // style-ok: made-up data
  host.kv.set(key, structuredClone(newer));
  const { undo } = await run("qrcodes.change.v1", { id: code.id, name: "Home Wi-Fi" });
  expect(host.kv.get(key)).toEqual({ ...newer, name: "Home Wi-Fi" });
  await host.run(worker, undo.action, undo.input);
  expect(host.kv.get(key)).toEqual(newer);
  const gone = await run("qrcodes.delete.v1", { id: code.id });
  await host.run(worker, gone.undo.action, gone.undo.input);
  expect(host.kv.get(key)).toEqual(newer);
  // What is chosen here is what counts, and another kind takes nothing along but the folder.
  await run("qrcodes.change.v1", { id: code.id, design: { shape: "dots" } });
  expect(host.kv.get(key)).toMatchObject({ design: { shape: "dots" }, folder: "House" });
  await run("qrcodes.change.v1", { id: code.id, kind: "text", text: "https://example.com" });
  expect(host.kv.get(key)).toMatchObject({ kind: "text", fields: { text: "https://example.com" }, folder: "House" });
  expect((host.kv.get(key) as { fields: object }).fields).toEqual({ text: "https://example.com" });
});
