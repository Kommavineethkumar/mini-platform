import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../mini", () => ({ mini: { intents: { send: vi.fn() }, cap: vi.fn(), ui: { toastError: vi.fn(), openView: vi.fn() }, kv: { get: vi.fn(), set: vi.fn() } }, standalone: false, viewInstance: () => "v1", viewParams: () => ({}), ready: async () => ({}) }));
const closed: ((id: string) => void)[] = [];
vi.mock("../pages", async () => {
  const { signal } = await import("@preact/signals");
  return { capturePageRect: vi.fn(), evalIn: vi.fn(), pageContainerRect: vi.fn(), pages: signal({}), cover: signal(false), visible: signal(true), onPageClosed: (f: (id: string) => void) => closed.push(f) };
});
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../tabActions", () => ({ activate: vi.fn() }));
vi.mock("../shell", () => ({ occlude: () => () => {}, occlusionHolders: () => [] }));

const S = await import("../state");
const L = await import("./live");
const { covers } = await import("../markup/model");
type Deps = NonNullable<Parameters<typeof L.startGuide>[1]>;
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("It is not there"); return v; };

/** A page that answers for itself: 1000 by 600, words 10 px a letter. */
const page = { doc: "d1", url: "https://hall.example/?s=1", born: 1000, n: 1, quiet: 900, sy: 0, words: [["Book", 105, 205], ["rosa@marsh.example", 700, 20], ["Rosa", 100, 500], ["Marsh", 150, 500]] as [string, number, number][], always: [] as number[][], q: [] as object[], v: null as object | null, gone: false };
let clock = 10_000, no = 0;
const press = (by: Record<string, unknown> = {}) => { page.q.push({ i: `${page.doc}:${++no}`, k: "press", t: clock, n: "Book", r: "button", f: "", c: "", p: "", b: [100, 200, 80, 30], x: false, sx: 0, sy: page.sy, vw: 1000, vh: 600, m: page.n, h: "", w: false, o: null, v: true, d: page.doc, u: page.url, ...by }); };
const scripts: string[] = [];
const deps = () => ({
  run: vi.fn(async (_: string, s: string): Promise<unknown> => {
    scripts.push(s);
    if (page.gone) return undefined;
    if (s.includes("removeItem(\"")) return true;
    if (s.startsWith("JSON.stringify([")) return JSON.stringify([
      JSON.stringify({ g: [0, page.sy, 1000, 600, 1000, 2400], w: page.words.map(([t, x, y], i) => [t, x, y, t.length * 10, 16, Math.floor(i / 2), 1]), f: [] }),
      JSON.stringify({ always: page.always, filled: [], frames: [], doc: page.doc, n: page.n })]);
    const got = JSON.parse(/poll\((\[.*?\])\)/.exec(s)?.[1] ?? "[]") as string[];
    page.q = page.q.filter((e) => !got.includes((e as { i: string }).i));
    return JSON.stringify({ d: page.doc, u: page.url, l: "Hall", h: "", t: clock, o: page.born, n: page.n, a: page.quiet, k: true, z: false, g: [0, page.sy, 1000, 600], q: page.q, v: page.v });
  }),
  capture: vi.fn(async () => "data:image/png;base64,UElD"), load: vi.fn(async () => ({ naturalWidth: 1000, naturalHeight: 600 }) as HTMLImageElement),
  burn: vi.fn(async (img: HTMLImageElement, src: string) => ({ img, src })), front: vi.fn(() => true), clear: vi.fn(() => true), now: () => clock,
  picture: vi.fn(async () => ({ mediaType: "image/png" as const, data: "UElD", w: 600, h: 360 })), keep: vi.fn(async (i: { name: string }): Promise<unknown> => ({ path: `Pictures/${i.name}`, name: i.name, bytes: 3 })),
  note: vi.fn(async (_: unknown): Promise<unknown> => ({ id: "n_1" })), file: vi.fn(() => true), copy: vi.fn(async () => true), say: vi.fn(),
}) satisfies Deps;
let d: ReturnType<typeof deps>;
const setTab = (extra: Record<string, unknown> = {}) => { S.tabs.value = { tabs: [{ id: "t1", url: page.url, title: "Elmfield Hall", private: false, lastActive: 1, ...extra } as never], groups: [], activeId: "t1", rev: 0 }; };
const go = async (times = 1) => { for (let i = 0; i < times; i++) { clock += 300; await L.tick(); await new Promise((r) => setTimeout(r, 0)); } };
const texts = () => must(L.guide.peek()).did.map((x) => x.text);
beforeEach(() => {
  L.drop(); scripts.length = 0; clock = 10_000;
  Object.assign(page, { doc: "d1", url: "https://hall.example/?s=1", born: 1000, n: 1, quiet: 900, sy: 0, always: [], q: [], v: null, gone: false });
  setTab(); d = deps();
});

describe("who may be recorded", () => {
  it.each([["a private tab", { private: true }], ["the agent's tab", { agent: true }], ["a page of Mini's own", { url: "mini://history" }]])("refuses %s before anything is asked of it", async (_, extra) => {
    setTab(extra);
    expect(L.startGuide("t1", d, false)).toBe(false);
    expect(d.run).not.toHaveBeenCalled(); expect(d.say).toHaveBeenCalledWith(L.REFUSED); expect(L.guide.peek()).toBeNull();
  });
  it("hears nothing while the bar does not show or it is paused, and takes the ear out", async () => {
    L.startGuide("t1", d, false); await go();
    d.front.mockReturnValue(false); await go();
    expect(scripts.at(-1)).toContain("g.off()");
    const n = scripts.length; await go(3);
    expect(scripts).toHaveLength(n);
    d.front.mockReturnValue(true); await go(); expect(scripts.length).toBeGreaterThan(n);
    L.pauseGuide(); press(); await go(); expect(scripts.at(-1)).toContain("g.off()");
    page.q = []; L.resumeGuide(); page.doc = "d1b"; await go();
    expect(texts()).toEqual(["Open hall.example"]);
  });
  it("stops with what it has when the tab becomes the agent's, or closes", async () => {
    L.startGuide("t1", d, false); await go(); press(); await go();
    setTab({ agent: true }); d.capture.mockClear(); await go(2);
    expect(L.guide.peek()).toMatchObject({ phase: "edit", why: L.TAKEN }); expect(d.capture).not.toHaveBeenCalled();
    L.drop(); setTab(); L.startGuide("t1", d, false); await go(); press(); await go();
    S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 1 } as never; await go();
    expect(L.guide.peek()).toMatchObject({ phase: "edit", why: L.CLOSED, tabId: null });
    L.drop(); setTab(); L.startGuide("t1", d, false); S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 1 } as never; await go();
    expect(L.guide.peek()).toBeNull();
  });
});

describe("recording", () => {
  it("shows the page as it was before the press, with a ring, the details covered and only the part that matters", async () => {
    L.startGuide("t1", d, false); await go();
    press(); page.n = 7; page.words = page.words.map((w) => (w[0] === "Book" ? ["Booked", 105, 205] : w)); await go(2);
    page.words = page.words.map((w) => (w[0] === "Booked" ? ["Book", 105, 205] : w));
    await L.finishGuide();
    const g = must(L.guide.peek()), s = must(g.history.now.steps[1]), shot = must(g.shots[must(s.shot)]);
    expect(texts()).toEqual(["Open hall.example", "Press “Book”"]);
    expect(shot.words.map((w) => w.t)).toContain("Book"); expect(shot.n).toBe(1);
    expect(s.doc.marks.find((m) => m.kind === "box")).toMatchObject({ rect: { x: 95, y: 195, w: 90, h: 40 } });
    expect(covers(s.doc)).toHaveLength(1); expect(covers(s.doc)[0]).toMatchObject({ found: expect.stringContaining("email") });
    expect(s.late).toBeUndefined(); expect(s.doc.cut).toEqual(s.part);
    expect(Object.keys(g.shots)).toHaveLength(1);
  });
  it("paints over secret fields in the picture itself, where they were before and after it was taken", async () => {
    page.always = [[100, 300, 200, 30]];
    L.startGuide("t1", d, false); await go();
    expect(d.burn.mock.calls[0]?.slice(2)).toEqual([{ x: 0, y: 0, w: 1000, h: 600 }, [{ x: 99, y: 299, w: 202, h: 32 }, { x: 99, y: 299, w: 202, h: 32 }]]);
  });
  it("keeps a press that left the page, and does not call the next page a step of its own", async () => {
    L.startGuide("t1", d, false); await go();
    press(); const left = page.q; clock += 80;
    Object.assign(page, { doc: "d2", url: "https://hall.example/book", born: clock, q: left }); await go();
    expect(texts()).toEqual(["Open hall.example", "Press “Book”"]);
    expect(must(L.guide.peek()).did[1]?.shot).toBeDefined();
    Object.assign(page, { doc: "d3", url: "https://hall.example/prices?x=1", born: clock + 60_000 }); clock += 60_000; await go();
    expect(texts()).toEqual(["Open hall.example", "Press “Book”", "Open hall.example/prices"]);
  });
  it("makes out a press that went with the page to another site, by what the pointer was on", async () => {
    const link = { i: "d1:over", k: "press", t: clock, n: "Book", r: "link", f: "", c: "", p: "", b: [100, 200, 80, 30], x: false, sx: 0, sy: 0, vw: 1000, vh: 600, m: 1, h: "maps.example", w: false, o: null, v: true, d: "d1", u: page.url };
    page.v = link; L.startGuide("t1", d, false); await go(2);
    clock += 100; Object.assign(page, { doc: "d2", url: "https://www.maps.example/x", born: clock, v: null }); await go();
    expect(texts()).toEqual(["Open hall.example", "Press “Book”, which opens maps.example"]);
    const g = must(L.guide.peek()); expect(g.did[1]?.shot).toBeDefined();
    // Back there later, the press itself turns up: it is known.
    clock += 60_000; Object.assign(page, { doc: "d3", url: "https://hall.example/", born: clock, q: [{ ...link, i: "d1:9", t: must(g.did[1]).at - 40 }] }); await go();
    expect(texts()).toEqual(["Open hall.example", "Press “Book”, which opens maps.example", "Open hall.example"]);
    // The pointer rests on a link while an address is typed: that is no press.
    page.v = { ...link, i: "d3:over", d: "d3" }; await go(); clock += 60_000; Object.assign(page, { doc: "d4", url: "https://news.example/", born: clock, v: null }); await go();
    expect(texts().at(-1)).toBe("Open news.example");
  });
  it("puts a press that comes in late where it belongs", async () => {
    L.startGuide("t1", d, false); await go(); const then = clock; await go(10); press({ n: "Next", v: false }); await go();
    press({ t: then, n: "Prices", v: false, b: [500, 20, 60, 20] }); await go();
    expect(texts()).toEqual(["Open hall.example", "Press “Prices”", "Press “Next”"]);
  });
  it("takes each press once, however often the page tells it", async () => {
    L.startGuide("t1", d, false); await go(); press();
    d.run.mockImplementationOnce(async () => JSON.stringify({ d: page.doc, u: page.url, l: "", h: "", t: clock, o: 1000, n: 1, a: 900, k: true, z: false, g: [0, 0, 1000, 600], q: page.q }));
    await go(3);
    expect(texts()).toHaveLength(2);
  });
  it("says so when the page had moved since the last picture, and takes a better one while it can", async () => {
    L.startGuide("t1", d, false); await go();
    page.sy = 900; page.n = 2; page.quiet = 20; page.words = [["Send", 105, 1005]];
    press({ n: "Send", b: [100, 1000, 80, 30], sy: 900, m: 2 }); await go();
    const id = must(must(L.guide.peek()).did[1]?.shot);
    expect(must(L.guide.peek()).shots[id]?.area.y).toBe(0);
    page.quiet = 400; await go(2);
    const now = must(L.guide.peek()); expect(now.shots[must(now.did[1]?.shot)]?.area.y).toBe(900);
    await L.finishGuide(); expect(must(L.guide.peek()).history.now.steps[1]?.late).toBeUndefined();
    page.words = [["Book", 105, 205], ["rosa@marsh.example", 700, 20], ["Rosa", 100, 500], ["Marsh", 150, 500]];
  });
  it("a step with no picture in time keeps its words", async () => {
    d.capture.mockResolvedValue(null as never); L.startGuide("t1", d, false); await go(); press(); await go(); await L.finishGuide();
    expect(must(L.guide.peek()).history.now.steps[1]).toMatchObject({ text: "Press “Book”", late: "none" });
  });
  it("a page that does not answer is asked again, and nothing is lost", async () => {
    L.startGuide("t1", d, false); await go(); press(); page.gone = true; await go(2); page.gone = false; await go();
    expect(texts()).toHaveLength(2);
  });
});

describe("editing and saving", () => {
  const made = async () => { L.startGuide("t1", d, false); await go(); press(); await go(); press({ n: "Next", b: [500, 400, 60, 30], v: false }); await go(); await L.finishGuide(); return must(L.guide.peek()); };
  it("covers a name in every picture once the person covers it in one, as one change", async () => {
    await made();
    const step = must(L.editing()?.steps[1]), more = { ...step.doc, marks: [{ id: "c1", kind: "cover" as const, rect: { x: 95, y: 495, w: 110, h: 26 } }, ...step.doc.marks] };
    expect(L.setPicture(1, more)).toBe(1);
    expect(covers(must(L.editing()?.steps[2]).doc).some((c) => c.rect.x <= 100 && c.rect.y <= 500 && c.rect.x + c.rect.w >= 200)).toBe(true);
    L.undoGuide(); expect(covers(must(L.editing()?.steps[2]).doc)).toHaveLength(1);
  });
  it("keeps the pictures in Files, then writes the note; a second try keeps none twice", async () => {
    await made();
    d.keep.mockImplementationOnce(async (i) => ({ path: `Pictures/${i.name}`, name: i.name, bytes: 3 })).mockRejectedValueOnce({ code: "forbidden", detail: { detail: { reason: "no_workspace_folder" } } });
    await L.saveToNotes(true, d);
    expect(L.guide.peek()?.problem).toMatchObject({ text: expect.stringContaining("no folder on this computer"), bare: true }); expect(d.note).not.toHaveBeenCalled(); expect(L.hasUnsaved(must(L.guide.peek()))).toBe(true);
    await L.saveToNotes(true, d);
    expect(d.keep).toHaveBeenCalledTimes(3);
    expect(d.note.mock.calls[0]?.[0]).toMatchObject({ kind: "note", url: "https://hall.example/", text: expect.stringMatching(/^# How to use Elmfield Hall\n\n1\. Open \[hall\.example\]\(https:\/\/hall\.example\/\)\n\n2\. Press “Book”\n\n!\[Step 2\]\(Pictures\//) });
    expect(L.guide.peek()).toMatchObject({ done: { text: "Saved in Notes" }, note: { id: "n_1" } }); expect(L.hasUnsaved(must(L.guide.peek()))).toBe(false);
  });
  it("says when Notes is not there, and can go on without pictures", async () => {
    await made(); d.note.mockRejectedValueOnce({ code: "not_found", message: "No installed app provides notes.create.v1" });
    await L.saveToNotes(false, d);
    expect(d.keep).not.toHaveBeenCalled(); expect(L.guide.peek()?.problem?.text).toContain("The Notes app is not installed");
  });
  it("a page has every picture in it, and copying takes the words", async () => {
    await made(); await L.saveAsPage(d);
    expect(d.file).toHaveBeenCalledWith("How to use Elmfield Hall.html", expect.stringContaining("data:image/png;base64,UElD"));
    await L.copySteps(d); expect(d.copy).toHaveBeenCalledWith(expect.stringContaining("2. Press “Book”"));
  });
  it("nothing is left once it is dropped", async () => { await made(); L.drop(); expect(L.guide.peek()).toBeNull(); expect(d.keep).not.toHaveBeenCalled(); });
});
