// From a folder of files to a table and a note: what the model is told, what counts as a source, and the walls around it.
import { describe, expect, it } from "vitest";
import { EDITOR_APP, FILES_APP, TABLES_APP, filesCallStop, isFilesAction, readFilesRooms, recordFileWrite, wallFilesOutput } from "../src/core/customs-files";
import { fileRecord } from "../src/core/files";
import { systemPrompt, toolGuides } from "../src/core/prompt";
import { extractSources, sourceMarkdown } from "../src/core/sources";
import { MemoryKv } from "../src/core/store";
import { realActions } from "./harness-eval/cost-eval";
import { opts } from "./fake";

const all = realActions(), without = (...ids: string[]) => all.filter((a) => !ids.some((id) => a.id.startsWith(id)));
const READ = "files.folder.read.v1";
const guide = (actions = all, mode: "read" | "ask" | "full" = "full") => toolGuides([READ], actions, mode).find((g) => g.startsWith("Facts from a folder")) ?? "";

describe("the how-to", () => {
  it("comes with the tool that reads a folder, and not before", () => {
    expect(guide()).toContain("tables__create__v1");
    expect(guide()).toContain("> — Source: march.pdf · Bills/march.pdf, page 2 · via Files");
    expect(toolGuides(["files.read.v1", "tables.create.v1"], all, "full").join()).not.toContain("Facts from a folder");
    expect(systemPrompt(opts(), all, 0, { later: true })).not.toContain("Facts from a folder");
    // An install so small that every tool is there from the start has it from the start.
    expect(systemPrompt(opts(), all.filter((a) => a.id === READ), 0)).toContain("Facts from a folder");
  });

  it("speaks of no table or note where none can be made", () => {
    for (const text of [guide(without("tables.", "notes.")), guide(all, "read")]) {
      expect(text).toContain("finished");
      expect(text).not.toMatch(/tables_|For a note/);
    }
    expect(guide(without("tables."))).toContain("For a note");
  });
});

describe("the sources of the answer", () => {
  it("are the files whose words were read, each opened by the app that shows it", () => {
    const got = extractSources(READ, { files: [{ path: "Bills/a.pdf", kind: "pdf", text: "x" }, { path: "Bills/b.docx", kind: "word", text: "y" }, { path: "Bills/c.txt", kind: "text", text: " " }], failed: [{ path: "Bills/d.pdf", why: "damaged" }] });
    expect(got).toEqual([{ ref: { kind: "document", path: "Bills/a.pdf" }, how: "read" }, { ref: { kind: "file", path: "Bills/b.docx" }, how: "read" }]);
    expect(got.map(sourceMarkdown)).toEqual(["Bills/a.pdf", "Bills/b.docx"]);
    for (const odd of [null, {}, { files: "x" }, { files: [null, 3, { text: "x" }] }]) expect(extractSources(READ, odd)).toEqual([]);
  });

  it("a table that was made is among the files of the chat", () => {
    const made = fileRecord({ id: "tables.create.v1", appId: TABLES_APP, title: "" }, { name: "Bills" }, { path: "Bills 2.csv", name: "Bills 2.csv", rows: 2 }, [], 9);
    expect(made).toEqual({ action: "tables.create.v1", app: TABLES_APP, path: "Bills 2.csv", title: "Bills 2.csv", existed: false, at: 9 });
    expect(fileRecord({ id: "tables.create.v1", appId: TABLES_APP, title: "" }, {}, {}, [], 9)).toBeUndefined();
  });
});

describe("rooms", () => {
  const ATLAS = { room: { id: "rm_atlas001", name: "Client Atlas" } }, BIRCH = { room: { id: "rm_birch001", name: "Client Birch" } };
  it("keeps a table in the room of the run that made it or added to it", async () => {
    const kv = new MemoryKv();
    expect([isFilesAction({ id: "tables.create.v1", appId: TABLES_APP }), isFilesAction({ id: "tables.create.v1", appId: "evil" }), isFilesAction({ id: "editor.read.v1", appId: EDITOR_APP })]).toEqual([true, false, true]);
    expect(await recordFileWrite(kv, "tables.create.v1", { name: "Prices" }, { path: "Prices.csv" }, ATLAS, 1)).toBe("Prices.csv");
    expect(await recordFileWrite(kv, "tables.rows.add.v1", { path: "Old.csv" }, { path: "Old.csv" }, ATLAS, 2)).toBe("Old.csv");
    const rooms = await readFilesRooms(kv);
    expect(filesCallStop(rooms, "tables.rows.add.v1", { path: "Prices.csv" }, BIRCH)).toMatchObject({ room: ATLAS.room.id });
    expect(filesCallStop(rooms, READ, { files: ["a.txt", "Prices.csv"] }, BIRCH)).toMatchObject({ room: ATLAS.room.id });
    expect(filesCallStop(rooms, READ, { files: ["a.txt"] }, BIRCH)).toBeUndefined();
    const got = wallFilesOutput(rooms, { folder: "Workspace", files: [{ path: "a.txt", text: "A" }, { path: "Prices.csv", text: "400 seats" }], finished: { notRead: [{ why: "damaged", files: ["Old.csv", "b.pdf"] }] } }, BIRCH);
    expect(JSON.stringify(got.output)).toBe('{"folder":"Workspace","files":[{"path":"a.txt","text":"A"}],"finished":{"notRead":[{"why":"damaged","files":["b.pdf"]}]}}');
    expect(isFilesAction({ id: READ, appId: FILES_APP })).toBe(true);
  });
});
