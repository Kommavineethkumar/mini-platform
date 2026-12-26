import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

describe("files.folder.create.v1", () => {
  const make = (f: ReturnType<typeof fakeCtx>, path: string) => worker["files.folder.create.v1"]({ path }, f.ctx);
  it("makes one empty folder where it was asked for", async () => {
    const f = fakeCtx({ "docs/a.md": "a" });
    await expect(make(f, "docs/Plans")).resolves.toMatchObject({ path: "docs/Plans", undo: { action: "files.trash.v1", input: { path: "docs/Plans" }, title: "Move “Plans” to Trash" } });
    expect([...f.dirs]).toEqual(["docs/Plans"]);
    expect(f.calls.find((c) => c.op === "mkdir")?.args).toMatchObject({ recursive: false });
  });
  it("refuses a name in use, a missing folder, a bad name, a blocked name and Trash, and makes nothing", async () => {
    const f = fakeCtx({ "docs/a.md": "a" });
    await expect(make(f, "docs")).rejects.toThrow('"docs" already exists in this folder.');
    await expect(make(f, "docs/a.md")).rejects.toThrow('"a.md" already exists in this folder.');
    await expect(make(f, "gone/Plans")).rejects.toThrow("The folder gone does not exist.");
    await expect(make(f, "docs/a.md/Plans")).rejects.toThrow("The folder docs/a.md does not exist.");
    await expect(make(f, "")).rejects.toThrow("Enter a name.");
    await expect(make(f, "../out")).rejects.toThrow("leaves the active workspace");
    await expect(make(f, ".ssh")).rejects.toThrow("blocked");
    await expect(make(f, ".mini-trash/x")).rejects.toThrow("Trash is managed by Files.");
    expect(f.dirs.size).toBe(0);
  });
  it("numbers a taken name when it is asked to, and its undo takes the folder away only while it is empty", async () => {
    const f = fakeCtx({ "Copies/a.md": "a" });
    const made = await worker["files.folder.create.v1"]({ path: "Copies", ifTaken: "number" }, f.ctx);
    expect(made.path).toBe("Copies 2");
    await expect(worker["files.folder.create.v1"]({ path: "Copies", ifTaken: "skip" as never }, f.ctx)).rejects.toMatchObject({ code: "invalid_input" });
    f.files.set("Copies 2/b.md", { content: "b", kind: "file", mtime: 1 });
    const undo = () => worker["files.trash.v1"](made.undo?.input as { path: string }, f.ctx);
    await expect(undo()).rejects.toMatchObject({ code: "conflict" });
    f.files.delete("Copies 2/b.md");
    await expect(undo()).resolves.toMatchObject({ item: { name: "Copies 2" } });
  });
  it("does not claim a folder that someone else made at the same moment", async () => {
    const f = fakeCtx();
    const base = f.ctx.cap.bind(f.ctx);
    f.ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
      if (op === "mkdir") await base(capability, op, args);
      return base<T>(capability, op, args);
    };
    await expect(make(f, "Plans")).rejects.toThrow('"Plans" already exists in this folder.');
  });
});
