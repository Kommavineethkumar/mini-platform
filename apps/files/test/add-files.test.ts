import { describe, expect, it } from "vitest";
import { addedWords, addFiles, folderOf, MAX_ADD_BYTES, MAX_ADD_FILES, notAddedWords, toBase64, type AddSteps, type Incoming } from "../src/add/addFiles";

const file = (name: string, text = name, over: Partial<Incoming> = {}): Incoming => ({ name, size: text.length, bytes: async () => new TextEncoder().encode(text).buffer as ArrayBuffer, ...over });
function disk(names: string[] = []) {
  const made = new Map<string, string>(), folders = new Set<string>();
  const steps: AddSteps = {
    names: async (folder) => [...names, ...[...made.keys()].filter((p) => (folder ? p.startsWith(`${folder}/`) : !p.includes("/"))).map((p) => p.split("/").at(-1) ?? "")],
    create: async (path, content) => { made.set(path, atob(content)); },
    folder: async (path) => { let at = path; for (let n = 2; folders.has(at) || names.includes(at); n++) at = `${path} ${n}`; folders.add(at); return at; },
    words: (error) => (error as Error).message,
  };
  return { made, folders, steps };
}
const dir = (name: string, ...inside: Incoming[]): Incoming => ({ name, size: 0, folder: true, bytes: async () => new ArrayBuffer(0), inside: async () => inside });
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
    expect(notAddedWords(out.failed)).toBe("6 files were not added. Photos: It is a folder. Bring it with “Add a folder…” in the More menu instead. film.mov: It is larger than 10 MB. gone.txt: It could not be read. And 3 more.");
    expect(notAddedWords(out.failed.slice(1, 2))).toBe("film.mov was not added. It is larger than 10 MB.");
  });
  it("tries the next name when something else takes the first, and gives up on any other failure", async () => {
    const { made, steps } = disk();
    let first = true;
    const racing: AddSteps = { ...steps, create: async (path, content) => { if (first) { first = false; made.set(path, "theirs"); throw new Error("exists"); } await steps.create(path, content); } };
    expect((await addFiles([file("a.txt", "mine")], "", racing, yes, quiet)).added[0]?.path).toBe("a 2.txt");
    expect(made.get("a.txt")).toBe("theirs");
    const full = await addFiles([file("b.txt")], "", { ...steps, create: async () => { throw new Error("The disk is full."); } }, yes, quiet);
    expect(full).toMatchObject({ added: [], failed: [{ name: "b.txt", why: "The disk is full." }] });
  });
  it("stops before the next file once the workspace is left", async () => {
    const { made, steps } = disk();
    await addFiles([file("a.txt"), file("b.txt")], "", steps, () => made.size === 0, quiet);
    expect([...made.keys()]).toEqual(["a.txt"]);
  });
  it("brings a folder with all that is in it, in a new folder of its name, and tells of each file it left out by its place", async () => {
    const { made, folders, steps } = disk(["Trip"]);
    const out = await addFiles([
      dir("Trip", file("a.txt"), file("A.txt", "other"), file(".DS_Store"), dir("Day 1", file("b.txt"), dir("Raw"), file("film.mov", "", { size: MAX_ADD_BYTES + 1 })), dir(".git", file("config")), file("id.key")),
      file("loose.txt"),
    ], "", steps, yes, quiet);
    expect([...folders]).toEqual(["Trip 2", "Trip 2/Day 1", "Trip 2/Day 1/Raw"]);
    expect([...made.keys()]).toEqual(["Trip 2/a.txt", "Trip 2/A 2.txt", "Trip 2/Day 1/b.txt", "loose.txt"]);
    expect(out.every).toEqual([...made.keys()]);
    expect(out.added).toEqual([{ path: "Trip 2", name: "Trip", files: 3 }, { path: "loose.txt", name: "loose.txt" }]);
    expect(out.failed.map((f) => f.name)).toEqual(["Trip/Day 1/film.mov", "Trip/.git", "Trip/id.key"]);
    expect([addedWords(out.added), addedWords(out.added.slice(0, 1)), addedWords([{ path: "Plans/New", name: "New", files: 0 }])]).toEqual(["Added 2 items", "Added Trip 2 with 3 files, because Trip is in use", "Added the empty folder New to Plans"]);
  });
  it("reads a chosen folder back from the paths of its files", async () => {
    const { made, steps } = disk();
    const at = ["Trip/a.txt", "Trip/Day 1/b.txt", "Trip/Day 1/Raw/c.txt", "Trip/d.txt"].map((path) => ({ at: path, file: file(path.split("/").at(-1) ?? "") }));
    const out = await addFiles(folderOf(at), "Plans", steps, yes, quiet);
    expect([...made.keys()].sort()).toEqual(["Plans/Trip/Day 1/Raw/c.txt", "Plans/Trip/Day 1/b.txt", "Plans/Trip/a.txt", "Plans/Trip/d.txt"]);
    expect(addedWords(out.added)).toBe("Added Trip with 4 files to Plans");
  });
  it("writes nothing when a folder holds far too much, and looks a folder's names up once, not for every file", async () => {
    const { made, folders, steps } = disk();
    const many = Array.from({ length: MAX_ADD_FILES + 1 }, (_, i) => file(`${i}.txt`, "x"));
    await expect(addFiles([dir("Lots", ...many)], "", steps, yes, quiet)).rejects.toThrow("That is more than 1,000 files, the most Files can add at a time. Nothing was added.");
    expect([made.size, folders.size]).toEqual([0, 0]);
    let looks = 0;
    const out = await addFiles(many.slice(1), "Plans", { ...steps, names: (at) => { looks++; return steps.names(at); } }, yes, quiet);
    expect([out.added.length, looks]).toEqual([MAX_ADD_FILES, 1]);
  });
  it("says when it was stopped, and knows of the folder that is only partly filled", async () => {
    const { made, steps } = disk();
    const out = await addFiles([dir("Trip", file("a.txt"), file("b.txt"), file("c.txt"))], "", steps, () => made.size < 2, quiet);
    expect(out).toMatchObject({ stopped: true, added: [{ path: "Trip", files: 2 }], every: ["Trip/a.txt", "Trip/b.txt"], failed: [] });
  });
  it("says what it did", () => {
    expect(addedWords([{ path: "Plans/a.txt", name: "a.txt" }])).toBe("Added a.txt to Plans");
    expect(addedWords([{ path: "a 2.txt", name: "a.txt" }])).toBe("Added a 2.txt, because a.txt is in use");
    expect(addedWords([{ path: "a.txt", name: "a.txt" }, { path: "b.txt", name: "b.txt" }])).toBe("Added 2 files");
    expect(addedWords([])).toBe("");
  });
});
