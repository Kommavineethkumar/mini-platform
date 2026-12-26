// Notes on a video, what a person sees: the box and its keys, the list and its times, the quiet row, what is said when a video can't
// be reached, and the way to Notes. A page's words are only words.
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { VideoNote, VideoPage } from "../core/videoNotes";

const S = { videoViews: signal<Record<string, unknown>>({}), videoPages: signal<Record<string, VideoPage>>({}), videoDrafts: signal<Record<string, unknown>>({}), videoIndex: signal<Record<string, unknown>>({ pages: [], speeds: {} }), videoPictures: signal<Record<string, string>>({}), videoSending: signal(null) };
const F = Object.fromEntries(["addPicture", "addQuote", "changeNote", "chooseVideo", "copyNotes", "dropPicture", "dropQuote", "goTo", "keepDraft", "loadPicture", "playOrPause", "putInNotes", "removeNotes", "setPauseToWrite", "setSpeed", "skip", "stepLoop", "writeDraft"].map((n) => [n, vi.fn(async (..._a: unknown[]) => true)]));
vi.mock("../videoNotes", () => ({ ...S, ...F }));
vi.mock("../shell", () => ({ occlude: () => () => {} }));
const settings = signal({ labsVideoNotes: true }), tab = { id: "t", url: "https://school.example/lesson" };
vi.mock("../state", () => ({ settings, tabs: signal({ tabs: [tab] }) }));
vi.mock("./common", async () => { const { h: H } = await import("preact"); return { Popup: (p: { label: string; children: unknown }) => H("div", { role: "menu", "aria-label": p.label }, p.children as never) }; });
const { VideoNotes } = await import("./VideoNotes"), G = await import("../videoNotesGate");

const video = (x = {}) => ({ n: 0, src: "https://school.example/1.webm", at: 100, len: 420, on: true, rate: 1, ...x });
const view = (x = {}) => ({ tabId: "t", load: "w|1", k: "k", url: tab.url, title: "A lesson", private: false, list: [video()], now: video(), last: video(), said: false, at: 0, ...x });
const note = (id: string, at: number, x: Partial<VideoNote> = {}): VideoNote => ({ id, at, text: id, len: 420, ...x });
const keep = (notes: VideoNote[], x = {}) => { S.videoPages.value = { k: { v: 1, url: tab.url, title: "A lesson", notes, ...x } }; };
let root: HTMLDivElement;
const onLeave = vi.fn(), onOpen = vi.fn();
const show = () => act(async () => { render(h(VideoNotes, { tab: tab as never, onLeave, onOpen }), root); await new Promise((r) => setTimeout(r, 0)); });
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim() === name);
const press = (name: string) => act(async () => { const b = button(name); if (!b) throw new Error(`no ${name}`); b.click(); });
const box = () => root.querySelector('textarea[aria-label="Write a note"]') as HTMLTextAreaElement;
const key = (el: Element, k: string, x: KeyboardEventInit = {}) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...x })); });
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); for (const f of Object.values(F)) f.mockClear(); onOpen.mockClear(); S.videoViews.value = { t: view() }; keep([]); S.videoDrafts.value = {}; S.videoIndex.value = { pages: [], speeds: {} }; S.videoSending.value = null; G.videoPanels.value = new Set(["t"]); });
afterEach(() => { render(null, root); root.remove(); vi.useRealTimers(); });

it("puts the keyboard in the box, shows the time a note took, and saves on Enter but not while composing", async () => {
  await show(); expect(document.activeElement).toBe(box()); expect(button("Save")).toBeUndefined(); expect(button("Put in Notes")).toBeUndefined();
  await act(async () => { box().value = "a"; box().dispatchEvent(new Event("input", { bubbles: true })); }); expect(F.writeDraft).toHaveBeenCalledWith("t", "a");
  await act(async () => { S.videoDrafts.value = { t: { text: "a", at: 97 } }; }); expect(root.querySelector(".vn-stamp")?.textContent).toBe("1:37");
  await key(box(), "Enter", { shiftKey: true }); await key(box(), "Enter", { isComposing: true }); expect(F.keepDraft).not.toHaveBeenCalled();
  await key(box(), "Enter"); expect(F.keepDraft).toHaveBeenCalledWith("t");
  await key(box(), "Escape"); expect(G.videoPanels.value.has("t")).toBe(true);
  await act(async () => { S.videoDrafts.value = {}; }); await key(box(), "Escape"); expect(G.videoPanels.value.size).toBe(0); expect(onLeave).toHaveBeenCalled();
});
it("lists notes with their times, marks the one the video is at, and goes there on a press", async () => {
  keep([note("one", 5), note("two", 65, { quote: "<img src=x onerror=alert(1)>" }), note("three", 3605)]); S.videoViews.value = { t: view({ now: video({ at: 70 }) }) }; await show();
  expect([...root.querySelectorAll(".vn-time")].map((b) => b.textContent)).toEqual(["0:05", "1:05", "1:00:05"]);
  expect([...root.querySelectorAll("li[aria-current]")].map((l) => l.querySelector("p")?.textContent)).toEqual(["two"]);
  expect(root.querySelector("q")?.textContent).toBe("<img src=x onerror=alert(1)>"); expect(root.querySelector("img")).toBeNull();
  await press("Go to 1:05"); expect(F.goTo).toHaveBeenCalledWith("t", expect.objectContaining({ id: "two" }));
  await press("Delete the note at 0:05"); expect(F.removeNotes).toHaveBeenCalledWith("k", ["one"]);
  await press("Change the note at 0:05"); const field = root.querySelector('textarea[aria-label="Change the note at 0:05"]') as HTMLTextAreaElement;
  await act(async () => { field.value = "one more"; field.dispatchEvent(new Event("input", { bubbles: true })); }); await key(field, "Enter"); expect(F.changeNote).toHaveBeenCalledWith("k", "one", "one more");
});
it("has one quiet row for the video, and says in words what repeats", async () => {
  await show(); await press("Pause"); await press("Back 10 seconds"); await press("Repeat a part");
  expect(F.playOrPause).toHaveBeenCalled(); expect(F.skip).toHaveBeenCalledWith("t", -10); expect(F.stepLoop).toHaveBeenCalled();
  const speed = root.querySelector('select[aria-label="Speed"]') as HTMLSelectElement; expect([...speed.options].map((o) => o.textContent)).toEqual(["0.75×", "1×", "1.25×", "1.5×", "1.75×", "2×"]);
  await act(async () => { speed.value = "1.5"; speed.dispatchEvent(new Event("change", { bubbles: true })); }); expect(F.setSpeed).toHaveBeenCalledWith("t", 1.5);
  await act(async () => { S.videoViews.value = { t: view({ loop: { a: 60 } }) }; }); expect(button("End it here")).toBeDefined(); expect(root.textContent).toContain("From 1:00.");
  await act(async () => { S.videoViews.value = { t: view({ loop: { a: 60, b: 75 } }) }; }); expect(button("Stop repeating")).toBeDefined(); expect(root.textContent).toContain("Repeating 1:00 to 1:15");
});
it("offers what was said only where the video has captions, and what is new to Notes only", async () => {
  keep([note("one", 5)]); await show(); expect(button("What was said")).toBeUndefined(); expect(button("Put in Notes")).toBeDefined();
  await act(async () => { S.videoViews.value = { t: view({ said: true }) }; keep([note("one", 5, { sent: true }), note("two", 9)], { noteId: "n" }); }); expect(button("What was said")).toBeDefined();
  await press("Add 1 new to Notes"); expect(F.putInNotes).toHaveBeenCalledWith("k");
  await act(async () => { keep([note("one", 5, { sent: true })], { noteId: "n" }); }); expect(button("Open in Notes")).toBeDefined();
});
it("keeps a private tab's notes out of Notes and says they go", async () => {
  S.videoViews.value = { t: view({ private: true }) }; await show(); expect(root.textContent).toContain("Notes in a private tab go when you close it.");
  await act(async () => { keep([note("one", 5)]); }); expect(button("Put in Notes")).toBeUndefined();
});
it("lets the person choose between two videos, each with its own notes", async () => {
  const two = video({ n: 1, src: "https://school.example/2.webm", len: 240 }); S.videoViews.value = { t: view({ list: [video(), two] }) };
  keep([note("one", 5, { src: "https://school.example/1.webm" }), note("two", 9, { src: "https://school.example/2.webm", len: 240 })]); await show();
  expect([...root.querySelectorAll(".vn-list p")].map((p) => p.textContent)).toEqual(["one"]);
  await press("Video 2, 4:00"); expect(F.chooseVideo).toHaveBeenCalledWith("t", 1);
});
it("says plainly what stops it: something shorter in the video's place, another site's frame, or no video", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const go = () => act(async () => { render(h(VideoNotes, { tab: tab as never, onLeave, onOpen }), root); });
  S.videoViews.value = { t: view({ list: [], now: null }) }; await go(); expect(root.textContent).toContain("maybe an advert"); expect(button("Back 10 seconds")?.disabled).toBe(true); expect(box()).not.toBeNull();
  S.videoViews.value = { t: view({ list: [], now: null, last: null, frame: "https://www.youtube.com/embed/aqz-KE-bpKQ" }) }; await go();
  expect(root.textContent).toContain("belongs to youtube.com"); await press("Open it on youtube.com"); expect(onOpen).toHaveBeenCalledWith("https://www.youtube.com/watch?v=aqz-KE-bpKQ");
  S.videoViews.value = {}; await go(); expect(root.textContent).toContain("Looking for the video"); await act(async () => { vi.advanceTimersByTime(5000); }); expect(root.textContent).toContain("no video longer than three minutes");
});
it("keeps the rest in one menu: waiting while writing, a copy, other videos, deleting", async () => {
  keep([note("one", 5), note("two", 9)]); S.videoIndex.value = { pages: [{ k: "o", url: "https://b.example/v", title: "Another", n: 3, at: 1 }, { k: "k", url: tab.url, title: "A lesson", n: 2, at: 2 }], speeds: {} }; await show();
  await press("More for these notes"); await press("Pause the video while I write"); expect(F.setPauseToWrite).toHaveBeenCalledWith(true);
  await press("More for these notes"); await press("Delete these 2 notes"); expect(F.removeNotes).toHaveBeenCalledWith("k", ["one", "two"]);
  await press("More for these notes"); await press("Other videos with notes…"); expect(root.querySelectorAll(".vn-other")).toHaveLength(1);
  await act(async () => { (root.querySelector(".vn-other") as HTMLElement).click(); }); expect(onOpen).toHaveBeenCalledWith("https://b.example/v");
});
