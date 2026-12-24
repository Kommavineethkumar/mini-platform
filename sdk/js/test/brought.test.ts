// Files the person brings (`mini.files`, CONTRACT § 5 "Files the person brings").
import { describe, expect, it, vi } from "vitest";
import { BROUGHT_BYTES, BROUGHT_MAX, FILES_BROUGHT, makeFiles, parseBrought } from "../src/brought";
import { readyMini, tick } from "./harness";

const file = (name = "a.csv", text = "x"): File => new File([text], name);

describe("the check (shared with the shell)", () => {
  it("takes real files with a plain path, and nothing else that came along", () => {
    const f = file();
    expect(parseBrought({ files: [{ file: f, path: "Trip/a.csv", app: "x" }], more: 1 })).toEqual([{ file: f, path: "Trip/a.csv" }]);
  });
  it("puts the file's name in place of a path that climbs out or is not plain", () => {
    for (const path of ["../a", "x/../../a", "/etc/passwd", "a\\b", "a\u0000", "a\u202eb", "", "p".repeat(1001), 7, undefined]) expect(parseBrought({ files: [{ file: file("ok.csv"), path }] })?.[0]?.path).toBe("ok.csv");
  });
  it("refuses anything that is not files, too many of them, or too much", () => {
    for (const bad of [null, 1, {}, { files: [] }, { files: "x" }, { files: [null] }, { files: [{ path: "a" }] }, { files: [{ file: { name: "a", size: 1 }, path: "a" }] }, { files: [{ file: new Blob(["x"]), path: "a" }] }, { files: Array(BROUGHT_MAX + 1).fill({ file: file(), path: "a" }) }]) expect(parseBrought(bad)).toBeNull();
    const big = file();
    Object.defineProperty(big, "size", { value: BROUGHT_BYTES });
    expect(parseBrought({ files: [{ file: big, path: "a" }] })).toHaveLength(1);
    expect(parseBrought({ files: [{ file: big, path: "a" }, { file: file(), path: "b" }] })).toBeNull();
  });
});

describe("handing them to the app", () => {
  it("waits for a view that is still opening, and gives up when it never listens", async () => {
    const slow = makeFiles(200), got: string[] = [];
    const answer = slow.heard({ files: [{ file: file(), path: "a.csv" }] });
    await tick(5);
    slow.api.onBrought((files) => { got.push(...files.map((f) => f.path)); });
    expect(await answer).toEqual({ ok: true });
    expect(got).toEqual(["a.csv"]);
    expect(await makeFiles(5).heard({ files: [{ file: file(), path: "a" }] })).toEqual({ ok: false, reason: "" });
  });
  it("only the newest listener has them, and a stopped one does not", async () => {
    const f = makeFiles(5), a = vi.fn(), b = vi.fn();
    f.api.onBrought(a);
    const stop = f.api.onBrought(b);
    await f.heard({ files: [{ file: file(), path: "a" }] });
    expect([a.mock.calls.length, b.mock.calls.length]).toEqual([0, 1]);
    stop();
    expect(await f.heard({ files: [{ file: file(), path: "a" }] })).toMatchObject({ ok: false });
  });
  it("passes on the app's own no, and says no by itself when the app fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const f = makeFiles(5), files = { files: [{ file: file(), path: "a" }] };
    f.api.onBrought(() => ({ ok: false, reason: "This board is view\nonly." }));
    expect(await f.heard(files)).toEqual({ ok: false, reason: "This board is view only." });
    f.api.onBrought(() => { throw new Error("no"); });
    expect(await f.heard(files)).toEqual({ ok: false, reason: "" });
    vi.restoreAllMocks();
  });
});

it("over the bridge: from the shell alone, never from a run", async () => {
  // A browser hands a File over as a File. Node's port makes a Blob of it, so here a Blob counts as one.
  vi.stubGlobal("File", { [Symbol.hasInstance]: (v: unknown) => v instanceof Blob });
  const { mini, shell } = await readyMini();
  const got: string[] = [];
  mini.files.onBrought((files) => { got.push(...files.map((f) => f.path)); });
  const args = { files: [{ file: new Blob(["x"]), path: "a.csv" }] };
  shell.send({ type: "command", name: FILES_BROUGHT, id: "b1", args });
  shell.send({ type: "command", name: FILES_BROUGHT, id: "b2", args, invocation: "inv_1" });
  shell.send({ type: "command", name: FILES_BROUGHT, id: "b3", args, actor: { kind: "agent" } });
  shell.send({ type: "command", name: FILES_BROUGHT, id: "b4", args: { files: ["a.csv"] } });
  await tick(150);
  const answer = (id: string) => shell.fromApp.find((m) => m.type === "commandResult" && m.re === id)?.output;
  expect(got).toEqual(["a.csv"]);
  expect(answer("b1")).toEqual({ ok: true });
  for (const id of ["b2", "b3", "b4"]) expect(answer(id)).toEqual({ ok: false, reason: "" });
  vi.unstubAllGlobals();
});
