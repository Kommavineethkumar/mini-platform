// @vitest-environment happy-dom
// Talk and point in the frame (labs.talkpoint): with the switch off there is no layer even while Voice listens and nothing is told to
// Voice; on, the layer is up only while Voice listens, holds occlusion, shows its hint, drops numbered pins on a click, draws a loop into a
// region whose picture comes from the frame under it ("Captured", or a quiet "No picture"), tells Voice the marks each time, takes the last
// mark back on Esc, and goes, with its marks, when Voice stops listening.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TalkMarksMessage } from "@mini/types/talkPoint";
import { TalkPointOverlay, TALK_HINT } from "./TalkPointOverlay";
import { labTalkpoint } from "../state/labSignals";
import { installOcclusion, occlusionReasons } from "../state/occlusion";
import { BAND_H } from "../state/island";
import type { CaptureFrame } from "../state/lassoCapture";
import { escapeTalkMark, followVoiceSession, labWentOff, resetTalkPointForTests, setTalkDeps, talkMarks, voiceLive, type TalkDeps } from "../state/talkPointLive";
import { politeText } from "../state/announce";

const VOICE = "dev.mini.voice";
const listening = (n = 1) => act(() => { followVoiceSession("voice.session", VOICE, { phase: "listening", face: "listening", n }); });
const thinking = (n = 1) => act(() => { followVoiceSession("voice.session", VOICE, { phase: "thinking", face: "thinking", n }); });

const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const layer = () => q(".tp");
const marks = () => [...document.querySelectorAll<HTMLElement>(".tp-mark")];
const pointer = (type: string, x: number, y: number) => act(() => { layer()?.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, pointerId: 1, bubbles: true, cancelable: true })); });
const click = (x: number, y: number) => { pointer("pointerdown", x, y); pointer("pointerup", x, y); };
function loop(x0: number, y0: number, x1: number, y1: number) {
  pointer("pointerdown", x0, y0);
  pointer("pointermove", x1, y0);
  pointer("pointermove", x1, y1);
  pointer("pointermove", x0, y1);
  pointer("pointerup", x0 + 2, y0 + 2);
}
const settle = async () => { await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); }); };
const esc = () => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });

const NOTES: CaptureFrame = { id: "p1", app: "dev.mini.notes", appName: "Notes", box: { x: 300, y: 100, w: 600, h: 600 }, layout: { w: 600, h: 600 } };
const BROWSER: CaptureFrame = { id: "p2", app: "dev.mini.browser", appName: "Browser", box: { x: 0, y: 100, w: 300, h: 600 }, layout: { w: 300, h: 600 } };

let told: TalkMarksMessage[];
let ask: ReturnType<typeof vi.fn>;
let page: TalkDeps["page"];
let root: HTMLElement;
beforeEach(() => {
  installOcclusion();
  told = [];
  ask = vi.fn(async (_id: string, _r: unknown) => ({ output: { mediaType: "image/png", data: "AAAA" } }));
  page = (id) => (id === "p2" ? { url: "https://example.com/page?code=1", text: "example.com" } : undefined);
  setTalkDeps({
    now: () => Date.now(),
    capture: { frames: () => [NOTES, BROWSER], ask: (id, r) => ask(id, r) },
    page: (id) => page(id),
    part: (x) => (x < 300 ? "Sidebar" : undefined),
    tell: (args) => { told.push(args as TalkMarksMessage); },
  });
  root = document.createElement("div");
  document.body.appendChild(root);
  act(() => render(h(TalkPointOverlay, {}), root));
});
afterEach(() => {
  act(() => { resetTalkPointForTests(); labTalkpoint.value = false; });
  act(() => render(null, root));
  root.remove();
});

describe("switch", () => {
  it("off: no layer while Voice listens, and Voice is told nothing", async () => {
    labTalkpoint.value = false;
    listening();
    expect(voiceLive.value.listening).toBe(true);
    expect(layer()).toBeNull();
    expect(occlusionReasons.value).not.toContain("talk-point");
    expect(told).toEqual([]);
  });

  it("on: no layer until Voice listens, and none for a muted session or another app's session", () => {
    labTalkpoint.value = true;
    expect(layer()).toBeNull();
    act(() => { followVoiceSession("voice.session", VOICE, { phase: "listening", face: "muted", muted: true, n: 1 }); });
    expect(layer()).toBeNull();
    act(() => { followVoiceSession("voice.session", "dev.someone.else", { phase: "listening", face: "listening", n: 1 }); });
    expect(layer()).toBeNull();
    listening();
    expect(layer()).not.toBeNull();
  });
});

describe("marking while Voice listens", () => {
  beforeEach(() => { labTalkpoint.value = true; listening(); });

  it("is up under the top band, holds occlusion and shows its hint", () => {
    expect(layer()?.style.top).toBe(`${BAND_H}px`);
    expect(occlusionReasons.value).toContain("talk-point");
    expect(q(".tp-hint")?.textContent).toBe(TALK_HINT);
    expect(layer()?.getAttribute("aria-label")).toMatch(/Click to pin, draw to capture/);
  });

  it("a click drops numbered pins on what is under them, and tells Voice each time", async () => {
    click(400, 300);
    click(100, 200);
    expect(marks().map((m) => m.textContent)).toEqual(["1", "2"]);
    expect(marks()[0]?.getAttribute("aria-label")).toBe("Mark 1, pin on Notes");
    expect(marks()[1]?.getAttribute("aria-label")).toBe("Mark 2, pin on Browser, example.com/page");
    expect(told).toHaveLength(2);
    expect(told[1]?.marks.map((m) => [m.n, m.kind, m.on, m.app])).toEqual([[1, "pin", "Notes", "dev.mini.notes"], [2, "pin", "Browser, example.com/page", "dev.mini.browser"]]);
    expect(told[1]?.marks[0]?.box).toEqual({ x: 400, y: 300, w: 0, h: 0 });
    await settle();
    expect(politeText.value).toMatch(/Mark 2/);
  });

  it("a pin on Mini's own window names the part", () => {
    setTalkDeps({ capture: { frames: () => [], ask: (id, r) => ask(id, r) }, part: () => "Sidebar", tell: (a) => { told.push(a as TalkMarksMessage); } });
    click(50, 400);
    expect(marks()[0]?.getAttribute("aria-label")).toBe("Mark 1, pin on Mini: Sidebar");
  });

  it("a loop becomes a region: red ink, a picture from the frame under it, and a Captured tag", async () => {
    loop(400, 200, 600, 400);
    expect(q(".tp-ink path")).not.toBeNull();
    expect(marks()[0]?.getAttribute("aria-label")).toBe("Mark 1, area on Notes, taking a picture");
    await settle();
    expect(ask).toHaveBeenCalledWith("p1", { x: 100, y: 100, w: 200, h: 200 });
    expect(q(".tp-tag")?.textContent).toBe("Captured");
    expect(marks()[0]?.getAttribute("aria-label")).toBe("Mark 1, area on Notes, captured");
    // Voice heard of it twice: first still being taken, then with its picture
    expect(told[0]?.marks[0]?.note).toMatch(/not ready/);
    expect(told.at(-1)?.marks[0]?.picture).toEqual({ mediaType: "image/png", data: "AAAA" });
  });

  it("no picture to be had keeps the region and says so quietly on the mark, with no toast", async () => {
    ask.mockResolvedValueOnce({ output: null });
    loop(400, 200, 600, 400);
    await settle();
    expect(q(".tp-tag")?.textContent).toBe("No picture");
    expect(q(".tp-tag")?.classList.contains("quiet")).toBe(true);
    expect(marks()[0]?.getAttribute("aria-label")).toBe("Mark 1, area on Notes, no picture (Notes can't share a picture of that area)");
    expect(told.at(-1)?.marks[0]).toMatchObject({ kind: "region", note: "Notes can't share a picture of that area" });
    expect(told.at(-1)?.marks[0]?.picture).toBeUndefined();
    expect(document.querySelector(".toast")).toBeNull();
  });

  it("a private Browser tab is never asked for a picture", async () => {
    page = () => ({ url: "https://bank.example/acct", private: true });
    loop(50, 200, 250, 400);
    await settle();
    expect(ask).not.toHaveBeenCalled();
    expect(marks()[0]?.getAttribute("aria-label")).toBe("Mark 1, area on Browser, a private tab, no picture (a private tab: no picture leaves it)");
  });

  it("a capture that fails or times out is a note, not an error", async () => {
    ask.mockResolvedValueOnce({ error: { code: "timeout" } });
    loop(400, 200, 600, 400);
    await settle();
    expect(talkMarks.value[0]?.note).toMatch(/took too long/);
  });

  it("Esc takes the last mark back, and Voice hears of it", async () => {
    click(400, 300);
    click(500, 300);
    esc();
    expect(marks().map((m) => m.textContent)).toEqual(["1"]);
    esc();
    expect(marks()).toEqual([]);
    expect(told.at(-1)?.marks).toEqual([]);
    await settle();
    expect(politeText.value).toMatch(/Mark 1 removed/);
  });

  it("Esc asked twice for one key press (the island and the layer both listen) takes back one mark", () => {
    click(400, 300);
    click(500, 300);
    const e = new KeyboardEvent("keydown", { key: "Escape" });
    expect(escapeTalkMark(e)).toBe(true);
    expect(escapeTalkMark(e)).toBe(true);
    expect(talkMarks.value.map((m) => m.n)).toEqual([1]);
    expect(escapeTalkMark(new KeyboardEvent("keydown", { key: "Escape", shiftKey: true }))).toBe(false);
  });

  it("Esc with no marks is left alone (it ends the session as always)", () => {
    expect(escapeTalkMark(new KeyboardEvent("keydown", { key: "Escape" }))).toBe(false);
  });

  it("goes, marks and all, when Voice stops listening, without telling Voice to forget them", () => {
    click(400, 300);
    const before = told.length;
    thinking();
    expect(layer()).toBeNull();
    expect(talkMarks.value).toEqual([]);
    expect(occlusionReasons.value).not.toContain("talk-point");
    expect(told.length).toBe(before); // Voice is sending the words with them right now
    // a new sentence starts with none
    listening(1);
    expect(marks()).toEqual([]);
  });

  it("goes when the session ends or Voice leaves", () => {
    click(400, 300);
    act(() => { followVoiceSession("voice.session", VOICE, undefined); });
    expect(layer()).toBeNull();
    expect(talkMarks.value).toEqual([]);
  });

  it("turning the lab off mid-sentence takes the marks back from Voice", () => {
    click(400, 300);
    act(() => { labTalkpoint.value = false; labWentOff(); });
    expect(layer()).toBeNull();
    expect(told.at(-1)?.marks).toEqual([]);
  });
});
