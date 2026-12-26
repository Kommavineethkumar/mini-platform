import { describe, expect, it } from "vitest";
import { againItems, batchLine, countOf, runBatch, type BatchItem, type Landed, type Started } from "./fileBatch";
import type { PageFile } from "./pageFiles";

const file = (id: number, name = `f${id}.pdf`): PageFile => ({ id, url: `https://x.example/${id}/${name}`, name, words: "", kind: "documents", type: "PDF", own: true });
const items = (...f: PageFile[]): BatchItem[] => f.map((x) => ({ file: x, state: "waiting" }));
const tick = () => new Promise((r) => setTimeout(r, 0));

/** Downloads that land when the test says so. */
function site(o: { atOnce?: number; refuse?: number[] } = {}) {
  const open = new Map<number, (r: Landed) => void>(), started: number[] = [], seen: BatchItem[][] = [];
  let busy = 0, starting = 0, mostStarting = 0;
  return {
    open, started, seen,
    get mostStarting() { return mostStarting; },
    get busy() { return busy; },
    land: async (id: number, r?: Landed) => { busy--; const f = open.get(id); open.delete(id); f?.(r ?? { ok: true, name: `f${id}.pdf` }); await tick(); await tick(); },
    deps: {
      atOnce: o.atOnce ?? 3, pause: async () => {}, changed: (l: BatchItem[]) => { seen.push(l); },
      start: async (f: PageFile): Promise<Started> => {
        starting++; mostStarting = Math.max(mostStarting, starting); await tick(); starting--;
        started.push(f.id);
        if (o.refuse?.includes(f.id)) return { ok: false, why: "page" };
        busy++;
        return { ok: true, row: `r${f.id}`, name: f.name, landed: new Promise((r) => open.set(f.id, r)) };
      },
    },
  };
}
const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };

describe("runBatch", () => {
  it("starts one at a time, keeps three under way, and one failure stops nothing", async () => {
    const s = site({ refuse: [1] });
    const end = runBatch(items(file(0), file(1), file(2), file(3), file(4)), s.deps, new AbortController().signal);
    await settle();
    expect(s.started).toEqual([0, 1, 2, 3]);
    expect(s.busy).toBe(3);
    await s.land(2, { ok: false, why: "failed" });
    await settle();
    expect(s.started).toEqual([0, 1, 2, 3, 4]);
    await s.land(0); await s.land(3); await s.land(4);
    const got = await end;
    expect(got.map((i) => [i.state, i.why, i.savedAs])).toEqual([["saved", undefined, "f0.pdf"], ["failed", "page", undefined], ["failed", "failed", undefined], ["saved", undefined, "f3.pdf"], ["saved", undefined, "f4.pdf"]]);
    expect(s.mostStarting).toBe(1);
  });

  it("does not have two files of one name under way together", async () => {
    const s = site();
    const end = runBatch(items(file(0, "notes.pdf"), file(1, "Notes.PDF"), file(2, "other.pdf")), s.deps, new AbortController().signal);
    await settle();
    expect(s.started).toEqual([0, 2]);
    await s.land(0); await settle();
    expect(s.started).toEqual([0, 2, 1]);
    await s.land(1); await s.land(2);
    expect(countOf(await end).saved).toBe(3);
  });

  it("tries a file whose name was taken meanwhile once more, and only once", async () => {
    const s = site();
    const end = runBatch(items(file(0)), s.deps, new AbortController().signal);
    await settle(); await s.land(0, { ok: false, why: "clash" }); await settle();
    expect(s.started).toEqual([0, 0]);
    await s.land(0, { ok: false, why: "clash" });
    expect((await end)[0]).toMatchObject({ state: "failed", why: "failed" });
  });

  it("starts nothing after a stop, and waits for what had started", async () => {
    const s = site({ atOnce: 2 }), stop = new AbortController();
    const end = runBatch(items(file(0), file(1), file(2), file(3)), s.deps, stop.signal);
    await settle();
    stop.abort();
    let over = false; void end.then(() => { over = true; });
    await s.land(0);
    expect(over).toBe(false);
    await s.land(1, { ok: false, why: "stopped" });
    expect((await end).map((i) => i.state)).toEqual(["saved", "stopped", "stopped", "stopped"]);
    expect(s.started).toEqual([0, 1]);
  });

  it("takes a start that throws as one failure", async () => {
    const s = site();
    const got = await runBatch(items(file(0)), { ...s.deps, start: async () => { throw new Error("x"); } }, new AbortController().signal);
    expect(got[0]).toMatchObject({ state: "failed", why: "failed" });
  });
});

it("says how it goes in one line", () => {
  const all = (...s: BatchItem["state"][]): BatchItem[] => s.map((state, i) => ({ file: file(i), state }));
  expect(batchLine(all("saved", "failed", "saving", "waiting"), "saving")).toBe("Saving 4 files, 2 done");
  expect(batchLine(all("saving"), "saving")).toBe("Saving 1 file");
  expect(batchLine(all("saved", "saving", "waiting"), "stopping")).toBe("Stopping. 1 file that had started is finishing");
  expect(batchLine(all("saved", "saved"), "done")).toBe("2 files saved to Downloads");
  expect(batchLine(all("saved", "failed", "failed"), "done")).toBe("1 of 3 files saved to Downloads. 2 didn't download");
  expect(batchLine(all("failed"), "done")).toBe("Nothing was saved. 1 didn't download");
  expect(batchLine(all("saved", "stopped"), "done")).toBe("Stopped. 1 of 2 files saved to Downloads");
});

it("tries again only what failed, or only what a stop left out", () => {
  const l: BatchItem[] = [{ file: file(0), state: "saved", savedAs: "a" }, { file: file(1), state: "failed", why: "page", row: "r" }, { file: file(2), state: "stopped" }];
  expect(againItems(l, "failed").map((i) => i.state)).toEqual(["saved", "waiting", "stopped"]);
  expect(againItems(l, "failed")[1]).toEqual({ file: file(1), state: "waiting" });
  expect(againItems(l, "stopped").map((i) => i.state)).toEqual(["saved", "failed", "waiting"]);
});
