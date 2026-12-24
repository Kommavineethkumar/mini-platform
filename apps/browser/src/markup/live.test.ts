import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../mini", () => ({ mini: { intents: { send: vi.fn() }, cap: vi.fn(), ui: { toastError: vi.fn(), openView: vi.fn() }, kv: { get: vi.fn(), set: vi.fn() } }, standalone: false, viewInstance: () => "v1", viewParams: () => ({}), ready: async () => ({}) }));
const closed: ((id: string) => void)[] = [];
vi.mock("../pages", async () => {
  const { signal } = await import("@preact/signals");
  return { capturePageRect: vi.fn(), evalIn: vi.fn(), pageContainerRect: vi.fn(), pages: signal({}), onPageClosed: (f: (id: string) => void) => closed.push(f) };
});
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../shell", () => ({ occlude: () => () => {} }));

const S = await import("../state");
const { pages } = await import("../pages");
const L = await import("./live");
const { addMarks } = await import("./model");
type Deps = Parameters<typeof L.startMarkup>[2] & object;

const URL1 = "https://harbour.example/wholesale?account=marta%40sousa.example";
/** One 1000 by 600 screen of a page 2400 tall. The words are placed 10 px a letter. */
const word = (t: string, x: number, y: number, block: number, gap = 1) => [t, x, y, t.length * 10, 16, block, gap];
const WORDS = [word("Night", 100, 200, 1), word("boat", 160, 200, 1), word("€24.90", 500, 200, 2), word("marta@sousa.example", 100, 300, 3), word("Reply", 100, 2000, 4), word("marta@sousa.example", 160, 2000, 4)];
const answer = (sy = 0, words = WORDS) => JSON.stringify({ g: [0, sy, 1000, 600, 1000, 2400], w: words, f: [] });
const img = (w: number, h: number) => ({ naturalWidth: w, naturalHeight: h }) as HTMLImageElement;
const kept = { path: "Pictures/Harbour prices.png", name: "Harbour prices.png", bytes: 9 };

const deps = () => {
  const d = {
    onScreen: vi.fn(async () => true),
    capture: vi.fn(async (_: string, area: string): Promise<string | null> => (area === "fullPage" ? "whole" : "view")),
    load: vi.fn(async (src: string) => (src === "whole" || src === "joined" ? img(1000, 2400) : img(1000, 600))),
    run: vi.fn(async (_: string, script: string): Promise<unknown> => (script.includes("const ALL = false") ? answer(0, WORDS.slice(0, 4)) : answer())),
    join: vi.fn(async () => "joined"), pause: vi.fn(async () => {}),
    picture: vi.fn(async () => ({ picture: { mediaType: "image/png" as const, data: "UElD" }, shrunk: false }) as { picture: { mediaType: "image/png"; data: string }; shrunk: boolean } | null),
    png: vi.fn(async () => ({ mediaType: "image/png" as const, data: "UElD" })),
    ask: vi.fn(async (_: unknown) => ({ ok: true }) as { ok: boolean; status?: string; error?: { message?: string } }),
    task: vi.fn(async (_: unknown) => ({ ok: true }) as { ok: boolean; status?: string; error?: { message?: string } }),
    keep: vi.fn(async (_: unknown): Promise<unknown> => kept),
    notes: vi.fn(), copy: vi.fn(async () => true), note: vi.fn(), fail: vi.fn(), now: () => new Date(2026, 11, 24, 14, 5),
  };
  return d satisfies Deps;
};
let d: ReturnType<typeof deps>;
const setTab = (extra: Record<string, unknown> = {}) => { S.tabs.value = { tabs: [{ id: "t1", url: URL1, title: "Harbour prices", private: false, lastActive: 1, ...extra } as never], groups: [], activeId: "t1", rev: 0 }; };
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("It is not there"); return v; };
const m = () => L.markupOf("t1");
const box = (id: string, x: number, y: number, w: number, h: number, note = "") => ({ id, kind: "box" as const, rect: { x, y, w, h }, note });
const coverMail = { id: "c", kind: "cover" as const, rect: { x: 90, y: 296, w: 220, h: 24 } };
const start = async (...marks: Parameters<typeof addMarks>[1][]) => { await L.startMarkup("t1", undefined, d); if (marks.length) L.editDoc("t1", addMarks(must(m()).history.now, ...marks)); };
beforeEach(() => { L.closeMarkup("t1"); setTab(); pages.value = { t1: { wvId: "wv1", loadCompletion: 1 } } as never; d = deps(); });

describe("taking the picture", () => {
  it.each([["a private tab", { private: true }], ["the agent's tab", { agent: true }], ["a page of Mini's own", { url: "mini://history" }]])("refuses %s before anything is pictured or read", async (_, extra) => {
    setTab(extra);
    expect(await L.startMarkup("t1", undefined, d)).toBe(false);
    expect(d.capture).not.toHaveBeenCalled(); expect(d.run).not.toHaveBeenCalled();
    expect(d.note).toHaveBeenCalledWith(L.REFUSED);
  });

  it("pictures what shows, then the whole page behind the editor, with marks in the same place on both", async () => {
    d.run.mockImplementation(async (_, s) => (s.includes("const ALL = false") ? answer(150) : answer(150)));
    await start(box("a", 100, 400, 80, 30, "This"));
    expect(m()).toMatchObject({ scope: "view", longer: true, shots: { view: { area: { x: 0, y: 150, w: 1000, h: 600 } } } });
    await L.setScope("t1", "page", d);
    expect(d.capture).toHaveBeenLastCalledWith("t1", "fullPage");
    expect(d.onScreen).toHaveBeenCalledTimes(1); // only for what shows: the page did not have to come back
    expect(m()).toMatchObject({ scope: "page", taking: false, shots: { page: { area: { x: 0, y: 0, w: 1000, h: 2400 } } } });
    expect(m()?.history.now.marks).toMatchObject([{ rect: { x: 100, y: 400 } }]);
    await L.setScope("t1", "view", d); await L.setScope("t1", "page", d);
    expect(d.capture).toHaveBeenCalledTimes(2); // both pictures are kept
  });

  it("scrolls through the page where the engine pictures only what shows, and always puts it back", async () => {
    await start();
    d.capture.mockImplementation(async (_, area) => { if (area === "fullPage") throw new Error("viewport only"); return "view"; });
    d.run.mockImplementation(async (_, s) => { const y = /top: (\d+)/.exec(s); return y ? JSON.stringify({ y: Number(y[1]), vw: 1000, vh: 600, dw: 1000, dh: 2400 }) : answer(); });
    await L.setScope("t1", "page", d);
    expect((d.join.mock.calls as unknown[][])[0]?.[0]).toMatchObject([{ y: 0 }, { y: 600 }, { y: 1200 }, { y: 1800 }]);
    expect(m()).toMatchObject({ scope: "page", taking: false });
    // It fails half way: the page is still put back and what was there stays.
    L.closeMarkup("t1"); await start(box("a", 1, 1, 50, 50, "Keep me"));
    let n = 0;
    d.capture.mockImplementation(async (_, area) => (area === "fullPage" || ++n > 1 ? null : "view"));
    d.run.mockClear();
    await L.setScope("t1", "page", d);
    expect(d.run.mock.calls.some(([, s]) => s.includes("delete window[K]"))).toBe(true);
    expect(m()).toMatchObject({ scope: "view", taking: false, problem: { text: L.NO_WHOLE } });
    expect(m()?.history.now.marks).toMatchObject([{ note: "Keep me" }]);
  });

  it("starts from a selected part, and Undo gives the rest back", async () => {
    await L.startMarkup("t1", { rect: { x: 600, y: 380, w: 250, h: 150 }, bounds: { x: 100, y: 80, w: 1000, h: 600 } }, d);
    expect(m()?.history.now.cut).toEqual({ x: 500, y: 300, w: 250, h: 150 });
    L.undoMark("t1");
    expect(m()?.history.now.cut).toBeNull();
  });

  it("goes when the page moves on, and says so when remarks were lost", async () => {
    await start(box("a", 1, 1, 50, 50, "Mine"));
    pages.value = { t1: { wvId: "wv1", loadCompletion: 2 } } as never;
    L.dropStaleMarkup(d);
    expect(m()).toBeUndefined();
    expect(d.note).toHaveBeenCalledTimes(1);
    pages.value = { t1: { wvId: "wv1", loadCompletion: 1 } } as never;
    await start(); for (const f of closed) f("t1");
    expect(m()).toBeUndefined();
  });
});

describe("what travels", () => {
  /** Everything handed over, but the title and the picture itself. */
  const textOfCall = (v: unknown) => JSON.stringify(v, (k, x) => (k === "title" || k === "name" ? undefined : x)).toLowerCase();

  it("never holds a covered word, in any field, for any place it can go", async () => {
    await start(box("a", 90, 190, 480, 40, "Too high"), box("b", 90, 290, 300, 40, "Not ours"), coverMail);
    await L.setScope("t1", "page", d);
    await L.saveToNotes("t1", true, d); await L.addTask("t1", true, d); await L.saveToFiles("t1", d); await L.sendToAgent("t1", d);
    const sent = [d.notes, d.task, d.keep, d.ask].map((f) => f.mock.calls);
    for (const calls of sent) { expect(calls.length).toBeGreaterThan(0); expect(textOfCall(calls)).not.toMatch(/marta|sousa/); }
    // The rest is there, and the address without what named the person.
    expect(d.ask.mock.calls[0]?.[0]).toMatchObject({
      prompt: "1. Too high\n2. Not ours",
      attachments: [{ kind: "image", title: "Picture 1 of 2 · harbour.example · marks 1, 2" }, { kind: "image" }, { kind: "text", url: "https://harbour.example/wholesale", text: expect.stringContaining("1. Too high (at “Night boat €24.90”)\n2. Not ours\n") }, { kind: "text", text: "Night boat\n€24.90\nReply" }],
    });
    expect(d.notes.mock.calls[0]?.[0]).toMatchObject({ capture: { url: "https://harbour.example/wholesale", selection: "1. Too high (at “Night boat €24.90”)\n2. Not ours", quoted: true, prefer: "clip", text: "Night boat\n€24.90\nReply", picture: { path: kept.path, title: "Harbour prices" } }, kinFrom: "t1" });
    expect(d.notes.mock.calls[0]?.[0]).not.toHaveProperty("kinPage");
  });

  it("keeps the page's words out of a task, and says where the picture is", async () => {
    await start(box("a", 90, 190, 480, 40, "Too high"));
    await L.addTask("t1", true, d);
    expect(d.task).toHaveBeenCalledWith({ title: "Too high", notes: `1. Too high\n\nPage: Harbour prices\n${URL1}\n\nPicture: Pictures/Harbour prices.png in Files` });
    expect(m()).toMatchObject({ done: "Task added", busy: undefined });
    expect(L.hasUnsent(must(m()))).toBe(false);
  });

  it("keeps the same picture in Files once, and again after a change", async () => {
    await start(box("a", 90, 190, 480, 40, "Too high"));
    await L.saveToFiles("t1", d); await L.saveToNotes("t1", true, d);
    expect(d.keep).toHaveBeenCalledTimes(1);
    expect(d.keep).toHaveBeenCalledWith({ name: "Harbour prices, marked up 2026-12-24 14.05.png", mediaType: "image/png", data: "UElD", source: { url: URL1, title: "Harbour prices" } });
    L.editDoc("t1", addMarks(must(m()).history.now, coverMail));
    await L.saveToNotes("t1", true, d);
    expect(d.keep).toHaveBeenCalledTimes(2);
  });

  it("asks something even with no remarks, because the hand-off needs words", async () => {
    await start();
    await L.sendToAgent("t1", d);
    expect((must(d.ask.mock.calls[0])[0] as { prompt: string }).prompt.trim()).not.toBe("");
    expect(m()).toBeUndefined();
  });
});

describe("nothing is lost", () => {
  beforeEach(() => start(box("a", 90, 190, 480, 40, "Too high")));
  const here = () => expect(m()?.history.now.marks).toMatchObject([{ note: "Too high" }]);

  it.each([["Files is not there", async () => { throw new Error("not_found"); }], ["the answer makes no sense", async () => ({ ok: 1 })]])("when %s: nothing is saved, and it can go without the picture", async (_, answer) => {
    d.keep.mockImplementation(answer);
    await L.saveToNotes("t1", true, d); await L.addTask("t1", true, d);
    expect(d.notes).not.toHaveBeenCalled(); expect(d.task).not.toHaveBeenCalled();
    expect(m()?.problem).toMatchObject({ without: "task" }); here();
    expect(L.hasUnsent(must(m()))).toBe(true);
    await L.addTask("t1", false, d);
    expect((must(d.task.mock.calls[0])[0] as { notes: string }).notes).not.toContain("Picture:");
  });

  it("when the Agent says no, is cancelled or never answers", async () => {
    d.ask.mockResolvedValueOnce({ ok: false, status: "cancelled" }).mockResolvedValueOnce({ ok: false, status: "error", error: { message: "The Agent is turned off." } }).mockRejectedValueOnce(new Error("gone"));
    await L.sendToAgent("t1", d); here(); expect(m()?.problem).toBeUndefined();
    await L.sendToAgent("t1", d); here(); expect(m()?.problem?.text).toContain("The Agent is turned off.");
    await L.sendToAgent("t1", d); here(); expect(m()?.problem?.text).toContain("Look in Agent before trying again");
  });

  it("holds still while it goes: one hand-off at a time, no changes under it", async () => {
    let ok!: (v: { ok: boolean }) => void;
    d.ask.mockImplementationOnce(() => new Promise((r) => { ok = r; }));
    const going = L.sendToAgent("t1", d);
    await vi.waitFor(() => expect(d.ask).toHaveBeenCalled());
    L.editDoc("t1", addMarks(must(m()).history.now, coverMail)); L.closeMarkup("t1"); await L.addTask("t1", true, d);
    here(); expect(d.task).not.toHaveBeenCalled();
    ok({ ok: false }); await going; here();
  });
});

describe("keeping a picture in Files", () => {
  it("waits for the person's OK when their rules ask, then asks once more; a no is said in words", async () => {
    const { mini } = await import("../mini"), { keepInFiles, keepProblem } = await import("./files");
    const cap = vi.mocked(mini.cap as unknown as (...a: unknown[]) => Promise<unknown>);
    const input = { name: "a.png", mediaType: "image/png", data: "UElD" };
    cap.mockResolvedValueOnce({ status: "pending", request: "r1" }).mockResolvedValueOnce({ status: "pending" }).mockResolvedValueOnce({ status: "allowed" }).mockResolvedValueOnce({ status: "ok", output: kept });
    expect(await keepInFiles(input)).toEqual(kept);
    expect(cap.mock.calls.map((c) => c[1])).toEqual(["invoke", "wait", "wait", "invoke"]);
    expect(cap).toHaveBeenLastCalledWith("actions.invoke", "invoke", { action: "files.picture.keep.v1", input, waitMs: 0 });
    cap.mockResolvedValueOnce({ status: "pending", request: "r2" }).mockResolvedValueOnce({ status: "denied" });
    expect(keepProblem(await keepInFiles(input).catch((e: unknown) => e))).toBe("You said no to it.");
    expect(keepProblem({ code: "internal", message: "worker_error: x is not a function" })).toBe("Check that the Files app is on and up to date.");
  });
});
