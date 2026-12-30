// Notes on a video, the live half (videoNotes.ts): when the chip shows and when no page is asked at all, a note from its first letter
// to storage and back, what a private tab leaves behind, and the way to Notes.
import { signal } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type T = { id: string; url: string; title?: string; private?: boolean; agent?: boolean; profile?: string };
type Vid = { n: number; src: string; at: number; len: number; on: boolean; rate: number };
const store = new Map<string, unknown>(), toasts: { text: string; action?: { label: string; run(): void } }[] = [], toastError = vi.fn(), openView = vi.fn(), activate = vi.fn(async (_id: string) => {});
const pages = signal<Record<string, Record<string, unknown>>>({}), visible = signal(true), cover = signal(false);
const tabs = signal<{ tabs: T[]; activeId: string }>({ tabs: [], activeId: "t" }), settings = signal<Record<string, unknown>>({});
const context = { workspace: "local:a" }, contextFns: (() => void)[] = [];
/** The made-up page: its videos, and every operation it was asked for. */
let page: { href: string; title: string; list: Vid[]; away: string; loop: boolean; did?: unknown; body?: string; tracks?: unknown[] }, ops: Record<string, unknown>[] = [];
const evalIn = vi.fn(async (_id: string, script: string): Promise<unknown> => {
  if (/__miniCaptions_/.test(script)) return /fetch\(/.test(script) ? true : { ok: true, body: page.body };
  const op = JSON.parse(/\)\((\{.*\})\)\}catch\(e\)\{return null\}\}\)\(\)$/s.exec(script)?.[1] ?? "{}") as Record<string, unknown>;
  ops.push(op);
  const plays = page.list.filter((v) => v.on), v = page.list.find((x) => x.n === op.n && Math.abs(x.len - (op.len as number)) < 2);
  const pick = plays.length === 1 && !op.stay ? plays[0] : v ?? plays[0] ?? page.list[0];
  let did: unknown = null;
  if (op.do === "unloop") { page.loop = false; did = true; }
  else if (op.do !== "read") {
    if (!v || pick !== v) did = false;
    else if (op.do === "seek") { v.at = op.to as number; did = true; } else if (op.do === "skip") { v.at += op.to as number; did = true; }
    else if (op.do === "rate") { v.rate = op.to as number; did = true; } else if (op.do === "pause") { did = v.on; v.on = false; } else if (op.do === "play") { v.on = true; did = true; }
    else if (op.do === "loop") { page.loop = true; did = true; } else if (op.do === "tracks") did = page.tracks ?? []; else if (op.do === "frame") did = page.did;
  }
  return { href: page.href, title: page.title, list: page.list.map((x) => ({ ...x })), pick: pick?.n ?? -1, away: page.away, loop: page.loop, did };
});
const invoke = vi.fn(async (action: string, _input: unknown): Promise<unknown> => (action === "notes.create.v1" ? { id: "n_1" } : { id: "n_1", created: false }));
const keep = vi.fn(async (i: { name: string }): Promise<unknown> => ({ path: `/w/Pictures/${i.name}` }));
vi.mock("./mini", () => ({ mini: {
  context, ui: { toast: vi.fn(), toastError, openView }, on: (e: string, f: () => void) => { if (e === "context") contextFns.push(f); return () => {}; },
  kv: {
    get: async (k: string) => structuredClone(store.get(k)), set: async (k: string, v: unknown) => { store.set(k, v); }, delete: async (k: string) => { store.delete(k); }, invalidate: () => {},
    compareExchange: async (k: string, was: unknown, next: unknown) => { if (JSON.stringify(store.get(k)) !== JSON.stringify(was)) return false; if (next === undefined) store.delete(k); else store.set(k, structuredClone(next)); return true; },
  },
} }));
vi.mock("./pages", () => ({ pages, visible, cover, evalIn, answersScripts: () => true }));
let ids = 0;
vi.mock("./state", () => ({ tabs, settings, uid: (p: string) => `${p}_${++ids}`, activeTab: { get value() { return tabs.value.tabs.find((t) => t.id === tabs.value.activeId) ?? null; }, peek: () => tabs.peek().tabs.find((t) => t.id === tabs.peek().activeId) ?? null } }));
vi.mock("./tabActions", () => ({ activate }));
vi.mock("./webview", () => ({ wv: { capture: vi.fn(async () => ({})) } }));
vi.mock("./live", () => ({ quietToast: (text: string, action?: { label: string; run(): void }) => { toasts.push({ text, action }); } }));
vi.mock("./markup/files", async (orig) => ({ ...(await orig<typeof import("./markup/files")>()), invokeWaiting: invoke, keepInFiles: keep }));
vi.mock("./clipboard", () => ({ copyText: async () => true }));

const V = await import("./videoNotes"), G = await import("./videoNotesGate");
const URL_ = "https://school.example/lesson", lesson = (x: Partial<Vid> = {}): Vid => ({ n: 0, src: "https://school.example/1.webm", at: 100, len: 420, on: true, rate: 1, ...x });
const at = (url: string, x: Partial<T> = {}, p: Record<string, unknown> = {}) => { page = { ...page, href: url }; tabs.value = { tabs: [{ id: "t", url, ...x }], activeId: "t" }; pages.value = { t: { wvId: "w", loadStart: 1, ...p } }; };
let clockNow = 1e6;
const look = async () => { clockNow += 60_000; await V.tick(clockNow); await settle(); };
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
const view = () => V.videoViews.value.t, notes = () => V.videoPages.value[view().k]?.notes ?? [];
const write = async (text: string) => { V.writeDraft("t", text); await settle(); return V.keepDraft("t"); };
const kept = () => [...store.keys()].filter((k) => k.startsWith("browser.videoNotes"));
beforeEach(() => {
  store.clear(); toasts.length = 0; ops = []; for (const f of [toastError, openView, activate, evalIn, invoke, keep]) f.mockClear();
  context.workspace = "local:a"; visible.value = true; cover.value = false; V.videoTuning.settleMs = 1;
  page = { href: URL_, title: "A lesson", list: [lesson()], away: "", loop: false };
  settings.value = { labsVideoNotes: true }; at(URL_); V.startVideoNotes();
});
afterEach(async () => { settings.value = {}; V.stopVideoNotes(); await settle(); });

describe("the chip", () => {
  it("shows for a long video and says how many notes there are", async () => {
    await look(); expect(G.videoHere.value).toEqual({ tabId: "t", n: 0 });
    await write("one"); expect(G.videoHere.value).toEqual({ tabId: "t", n: 1 });
    expect([G.videoChip(0), G.videoChip(3)]).toEqual(["Video notes", "Video notes \u00b7 3"]);
    at("https://music.youtube.com/watch?v=aqz-KE-bpKQ"); await look(); expect(G.videoHere.value).toBeNull(); expect(view()).toBeUndefined();
    page.list = []; at("https://school.example/about"); await look(); expect(G.videoHere.value).toBeNull();
  });
  it("asks nothing of an Agent's tab, a music player, a page of Mini's, or a page behind Mini's own", async () => {
    const cases: [string, Partial<T>][] = [[URL_, { agent: true }], ["https://music.youtube.com/watch?v=aqz-KE-bpKQ", {}], ["mini://newtab", {}]];
    for (const [url, x] of cases) { at(url, x); await look(); expect([url, evalIn.mock.calls.length, G.videoHere.value]).toEqual([url, 0, null]); }
    at(URL_); cover.value = true; await look(); cover.value = false; visible.value = false; await look(); visible.value = true;
    settings.value = {}; await look(); expect(evalIn).not.toHaveBeenCalled();
  });
  it("goes when the end keeps moving, as a live stream's does", async () => {
    await look();
    for (let i = 0; i < 3; i++) { page.list = [lesson({ len: page.list[0].len + 2 })]; await look(); }
    expect(view().now).toBeNull();
  });
  it("is only a menu row for a player in another site's frame, and nothing for any other frame", async () => {
    page.list = []; page.away = "https://www.youtube.com/embed/aqz-KE-bpKQ"; await look();
    expect(G.videoHere.value).toEqual({ tabId: "t", n: 0, framed: true });
    page.away = "https://maps.example/embed"; await look(); expect(G.videoHere.value).toBeNull();
  });
  it("drops an answer that comes after the page has loaded again", async () => {
    evalIn.mockImplementationOnce(async () => { pages.value = { t: { wvId: "w", loadStart: 2 } }; return { href: URL_, title: "", list: [lesson()], pick: 0 }; });
    await look(); expect(view()).toBeUndefined();
  });
});

describe("a note", () => {
  it("takes the time at its first letter, three seconds back, and is there on the next visit", async () => {
    await look();
    V.writeDraft("t", "T"); await settle(); page.list[0].at = 130; V.writeDraft("t", "The drum turns");
    expect(V.videoDrafts.value.t.at).toBe(97);
    expect(await V.keepDraft("t")).toBe(true);
    expect(notes()).toMatchObject([{ at: 97, text: "The drum turns", src: "https://school.example/1.webm", len: 420 }]); expect(V.videoDrafts.value.t).toBeUndefined();
    expect(ops.some((o) => o.do === "pause")).toBe(false);
    settings.value = {}; V.stopVideoNotes(); settings.value = { labsVideoNotes: true }; V.startVideoNotes();
    at(`${URL_}?utm_source=mail#part-2`); await look();
    expect(notes().map((n) => n.text)).toEqual(["The drum turns"]); expect(V.videoIndex.value.pages).toMatchObject([{ url: URL_, title: "A lesson", n: 1 }]);
  });
  it("waits for the person when they want that, and goes on only if Mini paused it", async () => {
    await look(); await V.setPauseToWrite(true);
    V.writeDraft("t", "a"); await settle(); expect(page.list[0].on).toBe(false);
    await V.keepDraft("t"); await settle(); expect(page.list[0].on).toBe(true);
    page.list[0].on = false; await look(); await write("b"); await settle(); expect(page.list[0].on).toBe(false);
    page.list[0].on = true; await look(); V.writeDraft("t", "c"); await settle(); V.writeDraft("t", ""); await settle();
    expect(page.list[0].on).toBe(true); expect(V.videoDrafts.value.t).toBeUndefined(); expect(notes()).toHaveLength(2);
  });
  it("is saved with the video it was about when the page goes to the next one", async () => {
    await look(); V.writeDraft("t", "half a thought"); await settle(); const k = view().k;
    page.href = "https://school.example/lesson-2"; page.list = [lesson({ at: 1, len: 300 })]; await look();
    expect(view().k).not.toBe(k); expect(V.videoPages.value[k].notes.map((n) => n.text)).toEqual(["half a thought"]); expect(notes()).toEqual([]);
  });
  it("adds to what another Browser view kept, and says so when it can't be saved", async () => {
    await look(); await write("mine"); const key = `browser.videoNotes.page.${view().k}`, raw = store.get(key) as { notes: object[] };
    store.set(key, { ...raw, notes: [...raw.notes, { id: "x", at: 5, text: "theirs", len: 420 }] });
    await write("more"); expect(notes().map((n) => n.text)).toEqual(["theirs", "mine", "more"]);
    const { mini } = await import("./mini"), set = vi.spyOn(mini.kv, "compareExchange" as never).mockRejectedValue(new Error("full") as never);
    expect(await write("lost?")).toBe(false); set.mockRestore();
    expect(toastError).toHaveBeenCalledOnce(); expect(V.videoDrafts.value.t.text).toBe("lost?");
  });
  it("is deleted with a way back", async () => {
    await look(); await write("one"); await V.removeNotes(view().k, [notes()[0].id]);
    expect(notes()).toEqual([]); expect(V.videoIndex.value.pages).toEqual([]);
    toasts.at(-1)?.action?.run(); await settle(); expect(notes().map((n) => n.text)).toEqual(["one"]);
  });
  it("in a private tab is never stored, sent, or kept past the tab", async () => {
    at(URL_, { private: true }); page.did = { src: `data:image/jpeg;base64,${"A".repeat(60)}` }; await look();
    await V.addPicture("t"); await write("secret"); await V.setSpeed("t", 1.5);
    expect(notes()).toHaveLength(1); expect(kept()).toEqual([]);
    await V.putInNotes(view().k); expect(invoke).not.toHaveBeenCalled(); expect(keep).not.toHaveBeenCalled();
    tabs.value = { tabs: [], activeId: "" }; await settle(); expect(V.videoPages.value).toEqual({}); expect(V.videoViews.value).toEqual({});
  });
  it("holds a picture and the sentence that was said, and says why there is none", async () => {
    page.tracks = [{ lang: "en", src: "https://school.example/en.vtt" }]; page.body = "WEBVTT\n\n00:01:35.000 --> 00:01:38.000\nThe cherries ripen\n\n00:01:38.000 --> 00:01:41.000\nslowly there.\n";
    page.did = { no: "protected" }; await look(); await V.readSaid("t"); expect(view().said).toBe(true);
    await V.addPicture("t"); expect(toasts.at(-1)?.text).toBe("This video is protected, so Mini takes no picture of it."); expect(V.videoDrafts.value.t).toBeUndefined();
    page.did = { src: `data:image/jpeg;base64,${"A".repeat(60)}` }; await V.addPicture("t"); await V.addQuote("t"); await V.keepDraft("t");
    expect(notes()).toMatchObject([{ at: 100, text: "", quote: "The cherries ripen slowly there.", picture: true }]);
    expect(store.get(`browser.videoNotes.picture.${notes()[0].id}`)).toBe((page.did as { src: string }).src);
  });
});

describe("the video", () => {
  it("goes to a note's time, and not while something else plays in its place", async () => {
    await look(); await write("one"); page.list[0].at = 300; await V.goTo("t", notes()[0]); expect(page.list[0].at).toBe(97);
    page.list = []; await look(); await V.goTo("t", notes()[0]); expect(toasts.at(-1)?.text).toContain("maybe an advert"); expect(view().last?.len).toBe(420);
  });
  it("goes to the right one of two, also while the other plays", async () => {
    page.list = [lesson({ on: false, at: 0 }), lesson({ n: 1, len: 240, src: "https://school.example/2.webm", at: 50 })]; await look();
    await V.goTo("t", { at: 30, len: 420, src: "https://school.example/1.webm" });
    expect(page.list.map((v) => v.at)).toEqual([30, 50]); expect(view().now?.n).toBe(0);
  });
  it("keeps the speed for the site, sets it once on the next visit, and gives way to a page that sets its own", async () => {
    await look(); await V.setSpeed("t", 1.5); expect(V.videoIndex.value.speeds).toEqual({ "school.example": 1.5 });
    page.list = [lesson()]; at("https://school.example/other", {}, { loadStart: 2 }); await look(); expect(page.list[0].rate).toBe(1.5);
    page.list[0].rate = 1; await look(); expect(page.list[0].rate).toBe(1);
    evalIn.mockClear(); page.list = [lesson({ rate: 1.25 })]; at("https://school.example/third", {}, { loadStart: 3 }); await look(); expect(page.list[0].rate).toBe(1.25);
  });
  it("repeats between two presses, and a third ends it", async () => {
    await look(); await V.stepLoop("t"); expect(view().loop).toEqual({ a: 100 });
    await V.stepLoop("t"); expect(toasts.at(-1)?.text).toContain("Let it play on"); page.list[0].at = 112; await V.stepLoop("t");
    expect(view().loop).toEqual({ a: 100, b: 112 }); expect(page.loop).toBe(true); await look(); expect(view().loop?.b).toBe(112);
    await V.stepLoop("t"); expect(page.loop).toBe(false); expect(view().loop).toBeUndefined();
  });
  it("ends the repeating when the switch goes off", async () => {
    await look(); await V.stepLoop("t"); page.list[0].at = 112; await V.stepLoop("t");
    settings.value = {}; V.stopVideoNotes(); await settle(); expect(page.loop).toBe(false); expect(G.videoHere.value).toBeNull();
  });
});

describe("a link to a moment", () => {
  it("moves the video once after its page opened", async () => {
    at(`${URL_}#:~:mini-t=250`); page.href = URL_; page.list = [lesson({ at: 0 })]; await look(); expect(page.list[0].at).toBe(250);
    page.list[0].at = 10; await look(); expect(page.list[0].at).toBe(10);
  });
  it("goes there in the tab that has the video, but never in a private tab or a tab of another profile", async () => {
    await look(); expect(await G.goToMoment(`${URL_}#:~:mini-t=33`)).toBe(true); expect(page.list[0].at).toBe(33); expect(activate).toHaveBeenCalledWith("t");
    expect(await G.goToMoment(`${URL_}#:~:mini-t=`)).toBe(true); expect(page.list[0].at).toBe(33); expect(await G.goToMoment(URL_)).toBe(false); expect(await G.goToMoment("https://school.example/else#:~:mini-t=33")).toBe(false);
    for (const x of [{ private: true }, { profile: "project-1" }, { agent: true }]) { at(URL_, x); await look(); expect(await G.goToMoment(`${URL_}#:~:mini-t=44`)).toBe(false); }
  });
});

describe("Put in Notes", () => {
  const picture = () => { page.did = { src: `data:image/jpeg;base64,${"A".repeat(60)}` }; };
  it("makes one note, then adds only what is new, and opens it when nothing is", async () => {
    await look(); picture(); await V.addPicture("t"); await write("one"); await V.putInNotes(view().k);
    expect(keep.mock.calls[0][0]).toMatchObject({ name: "A lesson 1.40.jpg", mediaType: "image/jpeg", data: "A".repeat(60) });
    const [action, input] = invoke.mock.calls[0] as [string, { text: string }];
    expect(action).toBe("notes.create.v1"); expect(input.text).toContain("# A lesson"); expect(input.text).toContain("[1:40](https://school.example/lesson#:~:mini-t=100) one"); expect(input.text).toContain("(/w/Pictures/A%20lesson%201.40.jpg)");
    page.list[0].at = 203; await write("two"); await V.putInNotes(view().k);
    expect(invoke.mock.calls[1]).toEqual(["notes.append.v1", { id: "n_1", text: "[3:20](https://school.example/lesson#:~:mini-t=200) two" }]); expect(keep).toHaveBeenCalledOnce();
    await V.putInNotes(view().k); expect(invoke).toHaveBeenCalledTimes(2); expect(openView).toHaveBeenCalledWith(expect.objectContaining({ params: { noteId: "n_1", mode: "preview" } }));
  });
  it("makes a new note of all of them when the old one was deleted", async () => {
    await look(); await write("one"); await V.putInNotes(view().k); await write("two");
    invoke.mockImplementationOnce(async () => { throw { code: "worker_error", message: "No note with id n_1" }; }); await V.putInNotes(view().k);
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(["notes.create.v1", "notes.append.v1", "notes.create.v1"]);
    expect((invoke.mock.calls[2][1] as { text: string }).text).toMatch(/one[\s\S]*two/);
  });
  it("puts the words in Notes when the pictures have no place, and says so", async () => {
    await look(); picture(); await V.addPicture("t"); await write("one");
    keep.mockImplementationOnce(async () => { throw { code: "worker_error", detail: { reason: "no_workspace_folder" } }; }); await V.putInNotes(view().k);
    expect((invoke.mock.calls[0][1] as { text: string }).text).toContain("one"); expect(toastError).not.toHaveBeenCalled();
    expect(toasts.at(-1)?.text).toMatch(/^In Notes now, without the pictures\. .*folder/); expect(notes()[0]).toMatchObject({ sent: true, picture: true });
  });
  it("says why it didn't work and keeps the notes as they were", async () => {
    await look(); await write("one"); invoke.mockImplementationOnce(async () => { throw { code: "request_denied" }; }); await V.putInNotes(view().k);
    expect(toastError.mock.calls[0][0]).toBe("Couldn't put this in Notes. You said no to it. Your notes are still here."); expect(notes()[0].sent).toBeUndefined();
  });
});
