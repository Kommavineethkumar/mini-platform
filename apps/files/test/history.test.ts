// History (Labs): what the worker notes, and taking it back, above all when something changed since.
import { describe, expect, it, vi } from "vitest";
import { historyOf, HISTORY_KEY, readRow, ROWS, said, sortRows, whereNow, type Row } from "../src/history/model";
import { SETTLE_MS } from "../src/rules/engine";
import { RULES_KEY } from "../src/rules/model";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const FILES = { "Plan.md": "# Plan\n", "Notes.md": "Notes\n", "Trips/hotel.md": "Hotel\n", "Trips/map.md": "Map\n", "Bills/May.pdf": "1", "Downloads/a.pdf": "a", "Downloads/b.png": "b", "Downloads/c.pdf": "c" };
function start(files: Record<string, string> = FILES, on = true) {
  const fake = fakeCtx(files);
  (fake.ctx as { settings: unknown }).settings = on ? { [HISTORY_KEY]: true } : {};
  // biome-ignore lint/suspicious/noExplicitAny: each call says what it expects.
  const call = (action: string, input?: unknown, as?: object): Promise<any> => (worker as any)[action](input, as ? { ...fake.ctx, ...as } : fake.ctx);
  const rows = () => sortRows([...fake.store].flatMap(([k, v]) => k.startsWith(ROWS) ? readRow(k, v) ?? [] : []));
  const back = (row: Row | undefined, more: object = {}) => call("files.history.back.v1", { id: row?.id, ...more });
  const has = (path: string) => fake.files.has(path);
  return { fake, call, rows, back, has, texts: () => rows().map(said) };
}
const later = async (ms: number, work: () => Promise<void>) => { const now = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => now + ms); try { await work(); } finally { vi.restoreAllMocks(); } };
const AGENT = { actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } };

describe("what is noted", () => {
  it("each kind of change, in plain words, and by whom", async () => {
    const { call, rows, texts } = start();
    await call("files.rename.v1", { path: "Plan.md", name: "Plan B.md" });
    await call("files.move.v1", { path: "Notes.md", to: "Trips" }, AGENT);
    await call("files.copy.v1", { path: "Trips/map.md", to: "Bills" }, { actor: { kind: "app", appId: "dev.mini.browser" } });
    await call("files.create.v1", { path: "New.md", content: "x" });
    await call("files.folder.create.v1", { path: "Bills/2026" });
    await call("files.trash.v1", { path: "Trips/hotel.md" });
    await call("files.trash.empty.v1");
    expect(texts()).toEqual(["Emptied Trash: 1 item deleted for good", "Moved “hotel.md” to Trash", "Made the folder “2026”", "Made “New.md”", "Copied “map.md” to “Bills”", "Moved “Notes.md” to “Trips”", "Renamed “Plan.md” to “Plan B.md”"]);
    expect(rows().map((r) => r.by)).toEqual(["", "", "", "", "dev.mini.browser", "agent", ""]);
    expect(JSON.stringify(rows())).not.toContain("# Plan");
  });
  it("nothing while the switch is off, and nothing when nothing changed", async () => {
    const off = start(FILES, false);
    await off.call("files.rename.v1", { path: "Plan.md", name: "B.md" }); expect(off.rows()).toEqual([]);
    await expect(off.call("files.history.list.v1")).rejects.toThrow("History is off");
    const { call, rows } = start();
    await call("files.rename.v1", { path: "Plan.md", name: "Plan.md" }); await call("files.write.v1", { path: "Plan.md", content: "# Plan\n" });
    expect(rows()).toEqual([]);
  });
  it("many at once are one entry, and so is one who goes on writing", async () => {
    const { call, rows, back, fake, has } = start();
    fake.files.set("Downloads/stays.txt", { content: "s", kind: "file", mtime: 1 });
    await Promise.all(["Downloads/a.pdf", "Downloads/b.png", "Downloads/c.pdf"].map((path) => call("files.move.v1", { path, to: "Bills" })));
    expect(rows()).toHaveLength(1); expect(rows()[0]?.items).toHaveLength(3); expect(said(rows()[0] as Row)).toBe("Moved 3 files to “Bills”");
    await call("files.write.v1", { path: "Plan.md", content: "one" }); await call("files.write.v1", { path: "Plan.md", content: "two" });
    expect(rows()).toHaveLength(2);
    expect((await back(rows()[0])).back).toBe(1); expect(fake.files.get("Plan.md")?.content).toBe("# Plan\n");
    expect(await back(rows()[1], { items: [1] })).toMatchObject({ left: [], back: 1 }); expect(has("Downloads/b.png")).toBe(true); expect(has("Bills/a.pdf")).toBe(true);
    const rest = await back(rows()[1]); expect(rest.back).toBe(2); expect(has("Downloads/a.pdf") && has("Downloads/c.pdf")).toBe(true);
  });
  it("an undo from the bar takes its entry back and is not one more", async () => {
    const { call, rows } = start();
    const out = await call("files.rename.v1", { path: "Plan.md", name: "B.md" }); await call(out.undo.action, out.undo.input);
    const gone = await call("files.trash.v1", { path: "Notes.md" }); await call("files.trash.restore.v1", { id: gone.item.id });
    expect(rows()).toHaveLength(2); expect(rows().every((r) => r.items[0]?.back)).toBe(true);
    // Out of Trash much later is something that was done then, and the entry from before says so too.
    const old = await call("files.trash.v1", { path: "Notes.md" });
    await later(3_600_000, async () => { await call("files.trash.restore.v1", { id: old.item.id }); });
    expect(rows()[0]?.kind).toBe("back"); expect(rows()[1]?.items[0]?.back).toBeTruthy();
  });
  it("keeps the newest thousand and nothing older than ninety days", async () => {
    const { call, fake, rows } = start(), now = Date.now();
    const put = (at: number, n: number) => { const id = `${at.toString(36).padStart(9, "0")}-${n.toString(16).padStart(8, "0")}`; fake.store.set(ROWS + id, { id, at, kind: "made", by: "", items: [{ to: `x${n}.md`, kind: "file" }] }); };
    put(now - 100 * 86_400_000, 1); for (let n = 2; n < 1005; n++) put(now - 60_000_000 + n, n);
    await call("files.rename.v1", { path: "Plan.md", name: "B.md" });
    expect(rows()).toHaveLength(1000); expect(rows()[0]?.kind).toBe("renamed"); expect(rows().some((r) => r.items[0]?.to === "x1.md")).toBe(false);
  });
});

describe("taking back", () => {
  it("one that was not the last", async () => {
    const { call, rows, back, has } = start();
    await call("files.rename.v1", { path: "Plan.md", name: "B.md" }); await call("files.trash.v1", { path: "Notes.md" }); await call("files.create.v1", { path: "New.md", content: "x" });
    const [made, trashed, renamed] = rows();
    expect((await back(renamed)).text).toBe("Took back: renamed “Plan.md” to “B.md”."); expect(has("Plan.md") && !has("B.md")).toBe(true);
    await back(trashed); expect(has("Notes.md")).toBe(true);
    await back(made); expect(has("New.md")).toBe(false); expect((await call("files.trash.list.v1")).items).toHaveLength(1);
    expect(rows()).toHaveLength(3); await expect(back(rows()[0])).rejects.toThrow("already");
  });
  it("changes nothing when the file changed, went away, or its old name is in use", async () => {
    const { call, rows, back, fake, has } = start();
    const edit = (path: string, content: string) => { const f = fake.files.get(path); if (f) fake.files.set(path, { ...f, content, mtime: f.mtime + 5 }); };
    await call("files.create.v1", { path: "New.md", content: "x" }); edit("New.md", "written since");
    let out = await back(rows()[0]); expect(out).toMatchObject({ back: 0, left: [{ path: "New.md" }] }); expect(out.text).toContain("changed since"); expect(has("New.md")).toBe(true);
    await call("files.write.v1", { path: "Plan.md", content: "two" }); edit("Plan.md", "three");
    out = await back(rows()[0]); expect(out.text).toContain("changed since"); expect(fake.files.get("Plan.md")?.content).toBe("three");
    await call("files.move.v1", { path: "Notes.md", to: "Trips" }); fake.files.set("Notes.md", { content: "another", kind: "file", mtime: 9 });
    out = await back(rows()[0]); expect(out.text).toContain("There is another “Notes.md”"); expect(fake.files.get("Notes.md")?.content).toBe("another"); expect(has("Trips/Notes.md")).toBe(true);
    fake.files.delete("Notes.md"); edit("Trips/Notes.md", "a different one");
    expect((await back(rows()[0])).text).toContain("changed since"); expect(has("Trips/Notes.md")).toBe(true);
    fake.files.delete("Trips/Notes.md"); expect((await back(rows()[0])).text).toContain("no longer in “Trips”");
    expect(rows().some((r) => r.items.some((i) => i.back))).toBe(false);
  });
  it("says what stands on it, and goes back step by step", async () => {
    const { call, rows, back, has } = start();
    await call("files.rename.v1", { path: "Plan.md", name: "B.md" }); await call("files.move.v1", { path: "B.md", to: "Trips" }); await call("files.rename.v1", { path: "Trips", name: "Travel" });
    const [folder, moved, renamed] = rows();
    expect((await back(renamed)).text).toBe("It was moved to “Trips” since. Take that back first.");
    expect((await back(moved)).text).toBe("The folder “Trips” it is in was renamed to “Travel” since. Take that back first.");
    expect(has("Travel/B.md")).toBe(true);
    for (const row of [folder, moved, renamed]) expect((await back(row)).back).toBe(1);
    expect(has("Plan.md") && has("Trips/hotel.md")).toBe(true);
  });
  it("a file written in Files since keeps its new text and gets its name back, one written elsewhere does not", async () => {
    const { call, rows, back, fake, has } = start();
    await call("files.rename.v1", { path: "Plan.md", name: "B.md" }); await call("files.write.v1", { path: "B.md", content: "new text" });
    const renamed = rows()[1]; expect((await back(renamed)).back).toBe(1); expect(fake.files.get("Plan.md")?.content).toBe("new text"); expect(has("B.md")).toBe(false);
    // The change itself was made under the other name: what took it away since says so.
    expect((await back(rows()[0])).back).toBe(0); expect(fake.files.get("Plan.md")?.content).toBe("new text");
  });
  it("a folder that things were put in since still goes back, another folder with its name does not", async () => {
    const { call, rows, back, fake, has } = start();
    await call("files.rename.v1", { path: "Trips", name: "Travel" }); fake.files.set("Travel/new.md", { content: "n", kind: "file", mtime: 5 });
    expect((await back(rows()[0])).back).toBe(1); expect(has("Trips/new.md")).toBe(true);
    await call("files.rename.v1", { path: "Trips", name: "Travel" });
    for (const path of [...fake.files.keys()]) if (path.startsWith("Travel/")) fake.files.delete(path);
    fake.files.set("Travel/other.md", { content: "o", kind: "file", mtime: 5 });
    expect((await back(rows()[0])).text).toContain("Another folder"); expect(has("Travel/other.md")).toBe(true);
  });
  it("out of Trash beside a newer file of that name, and says so", async () => {
    const { call, rows, back, fake } = start();
    await call("files.trash.v1", { path: "Plan.md" }); fake.files.set("Plan.md", { content: "newer", kind: "file", mtime: 9 });
    const out = await back(rows()[0]); expect(out.back).toBe(1); expect(out.text).toContain("It is “Plan 2.md” now, because its old name is in use.");
    expect(fake.files.get("Plan.md")?.content).toBe("newer"); expect(fake.files.get("Plan 2.md")?.content).toBe("# Plan\n");
  });
  it("part of many: what can go back does, and the rest says why", async () => {
    const { call, rows, back, fake, has } = start();
    for (const path of ["Downloads/a.pdf", "Downloads/b.png", "Downloads/c.pdf"]) await call("files.trash.v1", { path });
    expect(rows()).toHaveLength(1);
    const lost = rows()[0]?.items[1]?.trash; fake.store.delete(`files:trash:${lost}`);
    const out = await back(rows()[0]); expect(out).toMatchObject({ back: 2, left: [{ path: "Downloads/b.png", why: "It is no longer in Trash." }] }); expect(has("Downloads/a.pdf") && has("Downloads/c.pdf")).toBe(true);
    expect(rows()[0]?.items.map((i) => !!i.back)).toEqual([true, false, true]);
  });
  it("a tidy as one, also when a file of it was moved on", async () => {
    const { call, rows, back, has } = start();
    await call("files.tidy.apply.v1", { path: "Downloads", by: "kind" });
    expect(said(rows()[0] as Row)).toBe("Tidied “Downloads”: 3 files moved");
    const png = rows()[0]?.items.find((i) => i.from === "Downloads/b.png")?.to ?? ""; expect(has(png)).toBe(true);
    await call("files.move.v1", { path: png, to: "" });
    const out = await back(rows()[1]); expect(out.back).toBe(2); expect(has("Downloads/a.pdf") && has("Downloads/c.pdf") && has("b.png")).toBe(true);
    const again = start(); await again.call("files.tidy.apply.v1", { path: "Downloads", by: "kind" });
    for (const key of [...again.fake.store.keys()]) if (key.startsWith("files:tidy:")) again.fake.store.delete(key);
    expect((await again.back(again.rows()[0])).text).toContain("too long ago");
  });
  it("looks without touching when only asked whether", async () => {
    const { call, rows, back, has } = start();
    await call("files.rename.v1", { path: "Plan.md", name: "B.md" });
    expect(await back(rows()[0], { check: true })).toMatchObject({ back: 1, left: [], text: "It can be taken back." }); expect(has("B.md")).toBe(true); expect(rows()[0]?.items[0]?.back).toBeUndefined();
    await expect(call("files.history.back.v1", { id: "nope" })).rejects.toThrow("must be one that");
  });
});

it("one file's own history follows its names, and knows where it is now", async () => {
  const { call, rows, back } = start();
  await call("files.rename.v1", { path: "Notes.md", name: "N.md" }); await call("files.rename.v1", { path: "Plan.md", name: "B.md" });
  await call("files.move.v1", { path: "B.md", to: "Trips" }); await call("files.rename.v1", { path: "Trips", name: "Travel" });
  await call("files.create.v1", { path: "Plan.md", content: "another" });
  const all = rows();
  expect(historyOf(all, "Travel/B.md").map(said)).toEqual(["Renamed “Trips” to “Travel”", "Moved “B.md” to “Trips”", "Renamed “Plan.md” to “B.md”"]);
  expect(historyOf(all, "Plan.md").map(said)).toEqual(["Made “Plan.md”"]);
  const first = all[3] as Row; expect(whereNow(all, first, first.items[1] as Row["items"][0])).toBe("Travel/B.md");
  const list = await call("files.history.list.v1", { path: "Travel/B.md", words: "trips" }); expect(list.total).toBe(2);
  await back(all[0]); const made = rows()[0] as Row; expect(whereNow(rows(), made, made.items[0] as Row["items"][0])).toBe("trash");
  expect((await call("files.history.list.v1", { by: "agent" })).total).toBe(0);
});

it("what a folder rule did is noted as its doing, and taken back without the rule doing it again", async () => {
  const { call, rows, back, fake, has } = start({ "In/old.png": "old", "Pics/a.png": "a" });
  (fake.ctx as { settings: unknown }).settings = { [HISTORY_KEY]: true, labsRules: true };
  fake.store.set(RULES_KEY, { v: 1, rules: [{ id: "r1", folder: "In", on: true, at: 1, when: {}, act: { do: "move", to: "Pics" } }] });
  await call("files.rules.run.v1", {}); fake.files.set("In/new.png", { content: "new", kind: "file", mtime: Date.now() - 60_000 });
  const settle = () => call("files.rules.run.v1", {}).then(() => later(SETTLE_MS * 2, async () => { await call("files.rules.run.v1", {}); }));
  await settle(); expect(has("Pics/new.png")).toBe(true);
  expect((await call("files.history.list.v1", { by: "others" })).entries[0]).toMatchObject({ by: "A folder rule", what: "Moved “new.png” to “Pics”" });
  expect((await back(rows()[0])).back).toBe(1); await settle(); expect(has("In/new.png") && !has("Pics/new.png")).toBe(true);
});
