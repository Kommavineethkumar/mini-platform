// What it can touch: what Builder makes of the shell's word that the person took its workspace folder back on Mini's map, or put
// it back (src/core/accessTaken.ts), and how a write under way stops (src/core/exportFolder.ts).
import { describe, expect, it } from "vitest";
import {
  FOLDER_CAP, cameBack, folderTakenBanner, libraryTarget, nextTaken, refusedAccess, stoppedLine,
} from "../src/core/accessTaken";
import { writeAppFolder, type FolderFs } from "../src/core/exportFolder";

describe("what Builder follows", () => {
  it("follows only the workspace folder", () => {
    expect(nextTaken([], { lost: ["host.fs", "portal.api", "storage.kv"], back: [] })).toEqual([FOLDER_CAP]);
    expect(nextTaken([], { lost: ["actions.invoke"], back: [] })).toEqual([]);
  });

  it("forgets the folder once it is put back, and only then says it came back", () => {
    const taken = nextTaken([], { lost: ["host.fs"], back: [] });
    expect(cameBack(taken, { lost: [], back: ["host.fs"] }, FOLDER_CAP)).toBe(true);
    expect(nextTaken(taken, { lost: [], back: ["host.fs"] })).toEqual([]);
    expect(cameBack([], { lost: [], back: ["host.fs"] }, FOLDER_CAP)).toBe(false);
    expect(cameBack(taken, { lost: ["host.fs"], back: ["host.fs"] }, FOLDER_CAP)).toBe(false);
  });

  it("reads a refusal for want of access, and nothing else, as the folder taken", () => {
    expect(refusedAccess({ code: "capability_not_granted" })).toBe(true);
    expect(refusedAccess({ code: "capability_not_declared" })).toBe(true);
    expect(refusedAccess({ code: "invalid_input" })).toBe(false);
    expect(refusedAccess(new Error("disk full"))).toBe(false);
    expect(refusedAccess(null)).toBe(false);
  });
});

describe("what Builder says", () => {
  it("keeps the app, offers the download and names where to allow it again", () => {
    const b = folderTakenBanner();
    expect(b.title).toBe("Builder can no longer write to your workspace folder");
    expect(b.body).toBe("Your app stays here. Download it as a .zip now, or write it to the folder again once you allow it on Builder's page in the Library.");
    expect(b.stopped).toBeUndefined();
  });

  it("says what a stopped write left in the folder", () => {
    expect(stoppedLine({ n: 3, total: 10, folder: "exports/focus" }))
      .toBe("Access was taken back while writing, so exports/focus/ has only 3 of the app's 10 files. Nothing more was written there.");
    expect(stoppedLine({ n: 0, total: 10, folder: "exports/focus" }))
      .toBe("Nothing was written to exports/focus/, because access was taken back first.");
    expect(folderTakenBanner({ n: 3, total: 10, folder: "exports/focus" }).stopped).toContain("only 3 of the app's 10 files");
  });

  it("opens Builder's own page in the Library, at what it can reach", () => {
    expect(libraryTarget(5)).toEqual({ app: "core", view: "library", params: { appId: "dev.mini.builder", section: "granted", n: 5 } });
  });
});

describe("a write under way", () => {
  const files = { "a.txt": "a", "b.txt": "b", "c.txt": "c", "d.txt": "d" };
  const fakeFs = (refuseAfter = Infinity) => {
    const written: string[] = [];
    const fs: FolderFs = {
      stat: async () => ({ exists: false }),
      mkdir: async () => {},
      write: async (p) => {
        if (written.length >= refuseAfter) throw Object.assign(new Error("Not granted: host.fs"), { code: "capability_not_granted" });
        written.push(p);
      },
    };
    return { fs, written };
  };

  it("writes every file while the folder is there", async () => {
    const { fs, written } = fakeFs();
    expect(await writeAppFolder(fs, "exports/x", files, false)).toEqual({ status: "written", n: 4, folder: "exports/x" });
    expect(written).toHaveLength(4);
  });

  it("stops at the next file once the folder is taken back, and writes nothing more", async () => {
    const { fs, written } = fakeFs();
    let asks = 0;
    // Taken back after the second file is written.
    const r = await writeAppFolder(fs, "exports/x", files, false, () => { asks += 1; return written.length >= 2; });
    expect(r).toEqual({ status: "stopped", n: 2, total: 4, folder: "exports/x" });
    expect(written).toEqual(["exports/x/a.txt", "exports/x/b.txt"]);
    expect(asks).toBeGreaterThan(2);
  });

  it("writes nothing when the folder is already taken", async () => {
    const { fs, written } = fakeFs();
    expect(await writeAppFolder(fs, "exports/x", files, false, () => true)).toEqual({ status: "stopped", n: 0, total: 4, folder: "exports/x" });
    expect(written).toEqual([]);
  });

  it("stops, without a raw error, when the host refuses a write for want of access", async () => {
    const { fs, written } = fakeFs(1);
    expect(await writeAppFolder(fs, "exports/x", files, false)).toEqual({ status: "stopped", n: 1, total: 4, folder: "exports/x" });
    expect(written).toEqual(["exports/x/a.txt"]);
  });

  it("still throws any other failure", async () => {
    const fs: FolderFs = { stat: async () => ({ exists: false }), mkdir: async () => {}, write: async () => { throw new Error("disk full"); } };
    await expect(writeAppFolder(fs, "exports/x", files, false)).rejects.toThrow("disk full");
  });
});
