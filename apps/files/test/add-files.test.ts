import { describe, expect, it } from "vitest";
import { addedWords, addFiles, MAX_ADD_BYTES, notAddedWords, toBase64, type AddSteps, type Incoming } from "../src/add/addFiles";

const file = (name: string, text = name, over: Partial<Incoming> = {}): Incoming => ({ name, size: text.length, bytes: async () => new TextEncoder().encode(text).buffer as ArrayBuffer, ...over });
function disk(names: string[] = []) {
  const made = new Map<string, string>();
  const steps: AddSteps = {
    names: async (folder) => [...names, ...[...made.keys()].filter((p) => (folder ? p.startsWith(`${folder}/`) : !p.includes("/"))).map((p) => p.split("/").at(-1) ?? "")],
    create: async (path, content) => { made.set(path, atob(content)); },
    words: (error) => (error as Error).message,
  };
  return { made, steps };
}
const yes = () => true, quiet = () => {};

describe("adding files", () => {
  it("copies every byte, and never replaces: a taken name gets a number", async () => {
    const { made, steps } = disk(["photo.png"]);
    const out = await addFiles([file("photo.png", "one"), file("photo.png", "two")], "Plans", steps, yes, quiet);
    expect(out.added.map((f) => f.path)).toEqual(["Plans/photo 2.png", "Plans/photo 3.png"]);
    expect([...made.values()]).toEqual(["one", "two"]);
    const every = new Uint8Array(70_000).map((_, i) => i % 256);
    expect(Uint8Array.from(atob(toBase64(every.buffer)), (c) => c.charCodeAt(0))).toEqual(every);
  });
  it("leaves out a folder, a file that is too large or cannot be read, and a private key, and adds the rest", async () => {
    const { made, steps } = disk();
    let read = 0;
    const out = await addFiles([
      file("Photos", "", { folder: true }), file("film.mov", "", { size: MAX_ADD_BYTES + 1, bytes: async () => { read++; return new ArrayBuffer(0); } }),
      file("gone.txt", "x", { bytes: async () => { throw new Error("NotReadableError"); } }), file("server.pem"), file(".env"), file(".mini-trash"), file("ok.txt"),
    ], "", steps, yes, quiet);
    expect([...made.keys()]).toEqual(["ok.txt"]);
    expect(read).toBe(0);
    expect(out.failed.map((f) => f.name)).toEqual(["Photos", "film.mov", "gone.txt", "server.pem", ".env", ".mini-trash"]);
    expect(notAddedWords(out.failed)).toBe("6 files were not added. Photos: It is a folder. Add the files in it instead. film.mov: It is larger than 10 MB. gone.txt: It could not be read. And 3 more.");
    expect(notAddedWords(out.failed.slice(1, 2))).toBe("film.mov was not added. It is larger than 10 MB.");
  });
  it("tries the next name when something else takes the first, and gives up on any other failure", async () => {
    const { made, steps } = disk();
    let first = true;
    const racing: AddSteps = { ...steps, create: async (path, content) => { if (first) { first = false; made.set(path, "theirs"); throw new Error("exists"); } await steps.create(path, content); } };
    expect((await addFiles([file("a.txt", "mine")], "", racing, yes, quiet)).added[0]?.path).toBe("a 2.txt");
    expect(made.get("a.txt")).toBe("theirs");
    const full = await addFiles([file("b.txt")], "", { ...steps, create: async () => { throw new Error("The disk is full."); } }, yes, quiet);
    expect(full).toEqual({ added: [], failed: [{ name: "b.txt", why: "The disk is full." }] });
  });
  it("stops before the next file once the workspace is left", async () => {
    const { made, steps } = disk();
    await addFiles([file("a.txt"), file("b.txt")], "", steps, () => made.size === 0, quiet);
    expect([...made.keys()]).toEqual(["a.txt"]);
  });
  it("says what it did", () => {
    expect(addedWords([{ path: "Plans/a.txt", name: "a.txt" }])).toBe("Added a.txt to Plans");
    expect(addedWords([{ path: "a 2.txt", name: "a.txt" }])).toBe("Added a 2.txt, because a.txt is in use");
    expect(addedWords([{ path: "a.txt", name: "a.txt" }, { path: "b.txt", name: "b.txt" }])).toBe("Added 2 files");
    expect(addedWords([])).toBe("");
  });
});
