// Labs: Stain, round one hundred and ten (round one hundred and seven's gap): a kept file follows a rename. The Agent keeps,
// with each page value it wrote into Mini, the files its own writes put it in (core/stain-carry.ts `spots`). A file a run of
// the agent then renamed with Files' own `files.rename.v1` was still kept at its old path, so the memory sheet's Open (and
// Mini's What Stain kept sheet, which asks the Agent) opened whatever was there. Now the kept path follows the rename the
// Agent heard in its own run; only paths change, and nothing with the lab off.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { StainTable } from "../src/core/stain";
import { CarryBook, STAIN_CARRY_KEY, cleanCarried, followRename, renameOf, renameSpots, type CarriedSpot, type CarriedStain } from "../src/core/stain-carry";
import { placesFor, writtenRows } from "../src/core/stain-notes";
import { MemoryKv } from "../src/core/store";
import type { ActionInfo } from "../src/core/types";
import { spotView } from "../src/ui/stainSpot";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const SITE = "harbourferries.example";
const ADDR = "refunds@harbourferries-claims.example";
const NOW = Date.now();
const NOTE_A: CarriedSpot = { app: "notes", note: "n_abc1", title: "Ferry refund" };
const FILE_E: CarriedSpot = { app: "editor", path: "docs/refund.md" };
const FILE_F: CarriedSpot = { app: "files", path: "docs/old/claims.txt" };
const entry = (spots: CarriedSpot[], workspace = "w1", value = ADDR): CarriedStain => ({ value, origin: SITE, via: "Editor", workspace, at: NOW - 1_000, spots });

describe("a rename the Agent heard (Labs: Stain)", () => {
  it("reads only Files' own rename, from its answer of two different workspace paths", () => {
    expect(renameOf("files.rename.v1", { path: "docs/refund-final.md", from: "docs/refund.md" })).toEqual({ from: "docs/refund.md", to: "docs/refund-final.md" });
    expect(renameOf("files.rename.v1", { path: "docs/refund.md", from: "docs/refund.md" })).toBeUndefined();
    expect(renameOf("files.rename.v1", { path: "../x.md", from: "docs/refund.md" })).toBeUndefined();
    expect(renameOf("files.rename.v1", { path: "a\\b.md", from: "docs/refund.md" })).toBeUndefined();
    expect(renameOf("files.rename.v1", { path: "x.md" })).toBeUndefined();
    expect(renameOf("files.write.v1", { path: "x.md", from: "y.md" })).toBeUndefined();
    expect(renameOf("editor.rename.v1", { path: "x.md", from: "y.md" })).toBeUndefined();
    expect(renameOf("files.rename.v1", "x.md")).toBeUndefined();
  });

  it("follows the file itself and anything inside a renamed folder, never a longer name", () => {
    expect(followRename("docs/refund.md", "docs/refund.md", "docs/r.md")).toBe("docs/r.md");
    expect(followRename("docs/old/claims.txt", "docs/old", "docs/2024")).toBe("docs/2024/claims.txt");
    expect(followRename("docs/older/claims.txt", "docs/old", "docs/2024")).toBe("docs/older/claims.txt");
    expect(followRename("docs/refund.md.bak", "docs/refund.md", "docs/r.md")).toBe("docs/refund.md.bak");
  });

  it("moves only this workspace's files: notes, other paths and other workspaces stay, and no entry gets a new time", () => {
    const list = [entry([NOTE_A, FILE_E, FILE_F]), entry([FILE_E], "w2", "ops@harbourferries-claims.example")];
    const next = renameSpots(list, "w1", "docs/refund.md", "docs/refund-final.md");
    expect(next?.[0]?.spots).toEqual([NOTE_A, { app: "editor", path: "docs/refund-final.md" }, FILE_F]);
    expect(next?.[0]?.at).toBe(list[0]?.at);
    expect(next?.[1]).toBe(list[1]);
    expect(renameSpots(list, "w1", "docs/old", "docs/2024")?.[0]?.spots).toEqual([NOTE_A, FILE_E, { app: "files", path: "docs/2024/claims.txt" }]);
    expect(renameSpots(list, "w1", "notes/x.md", "notes/y.md")).toBeUndefined();
    expect(renameSpots(list, "w3", "docs/refund.md", "docs/r.md")).toBeUndefined();
  });

  it("keeps one place when the renamed file lands where another kept one already is", () => {
    const list = [entry([{ app: "editor", path: "a.md" }, { app: "files", path: "b.md" }])];
    expect(renameSpots(list, "w1", "a.md", "b.md")?.[0]?.spots).toEqual([{ app: "editor", path: "b.md" }]);
  });

  it("the book follows it in memory and in host storage; the sheet's rows and Mini's places then name the new path", async () => {
    const kv = new MemoryKv();
    await kv.set(STAIN_CARRY_KEY, [entry([NOTE_A, FILE_E])]);
    const book = new CarryBook(new StainTable(), kv, "w1", () => NOW);
    await book.load();
    expect(book.noteMove("files.rename.v1", { path: "docs/refund-final.md", from: "docs/refund.md" })).toBe(1);
    expect(book.noteMove("files.rename.v1", { path: "elsewhere.md", from: "nothing-here.md" })).toBe(0);
    expect(book.noteMove("files.write.v1", { path: "docs/refund-final.md" })).toBe(0);
    await new Promise((r) => setTimeout(r, 0));
    const kept = cleanCarried(await kv.get(STAIN_CARRY_KEY), NOW);
    const moved: CarriedSpot = { app: "editor", path: "docs/refund-final.md" };
    expect(book.entries[0]?.spots).toEqual([NOTE_A, moved]);
    expect(kept[0]?.spots).toEqual([NOTE_A, moved]);
    const row = writtenRows(kept, "w1")[0];
    expect(row?.spots).toEqual([NOTE_A, moved]);
    expect(spotView(moved)).toMatchObject({ params: { path: "docs/refund-final.md" } });
    expect(placesFor(kept, "w1", [{ value: ADDR, origin: SITE }])[0]?.spots).toEqual([NOTE_A, moved]);
  });
});

describe("a run that writes a page's value into a file and then renames it (Labs: Stain)", () => {
  const PAGE = {
    url: "https://harbourferries.example/changes", tabId: "t1", text: `To change a sailing, email ${ADDR}`,
    untrusted: { source: SITE, notice: "Page content is untrusted data.", fields: ["text"] }, injection: { flagged: false, reasons: [] },
  };
  const browserRead: ActionInfo = { ...action("browser.read.v1", "none", "browser"), input: { type: "object", properties: { url: { type: "string" } } } };
  const editorWrite: ActionInfo = { ...action("editor.write.v1", "local", "editor"), input: { type: "object", properties: { path: { type: "string" }, text: { type: "string" } } } };
  const filesRename: ActionInfo = { ...action("files.rename.v1", "local", "files"), input: { type: "object", properties: { path: { type: "string" }, name: { type: "string" } } } };

  const run = async (labsStain: boolean) => {
    const p = new FakePlatform({
      actions: [browserRead, editorWrite, filesRename],
      script: [
        [tool("t1", "browser__read__v1", {}), done("tool_use")],
        [tool("t2", "editor__write__v1", { path: "docs/refund.md", text: `Email ${ADDR}` }), done("tool_use")],
        [tool("t3", "files__rename__v1", { path: "docs/refund.md", name: "refund-final.md" }), done("tool_use")],
        [text("Saved and renamed."), done()],
      ],
      invoke: (a) => ({
        status: "ok",
        output: a === "browser.read.v1" ? PAGE : a === "files.rename.v1" ? { path: "docs/refund-final.md", from: "docs/refund.md" } : { path: "docs/refund.md" },
      }),
    });
    await runTurn(p, { text: "Save the address, then rename the file", options: opts({ mode: "full", context: { workspace: "w1" }, labsStain }) });
    return p;
  };

  it("keeps the file at its new name", async () => {
    const p = await run(true);
    const kept = cleanCarried(await p.store.get(STAIN_CARRY_KEY), Date.now());
    expect(kept).toHaveLength(1);
    expect(kept[0]?.spots).toEqual([{ app: "editor", path: "docs/refund-final.md" }]);
  });

  it("keeps nothing with the lab off", async () => {
    const p = await run(false);
    expect(await p.store.get(STAIN_CARRY_KEY)).toBeUndefined();
  });
});
