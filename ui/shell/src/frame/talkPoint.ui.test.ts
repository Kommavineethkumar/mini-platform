// @vitest-environment happy-dom
// Talk and point in the frame (labs.talkpoint): with the switch off there is no layer even while Voice listens and nothing is told to
// Voice; on, the layer is up only while Voice listens, holds occlusion, shows its hint, drops numbered pins on a click, draws a loop into a
// region whose picture comes from the frame under it ("Captured", or a quiet "No picture"), tells Voice the marks each time, takes the last
// mark back on Esc, and goes, with its marks, when Voice stops listening.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { contrastRatio } from "@mini/kit";
import { readCssTree } from "../../../kit/src/kitMotion.scan";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TalkMarksMessage } from "@mini/types/talkPoint";
import { TalkPointOverlay, TALK_HINT, TALK_TO_PANE } from "./TalkPointOverlay";
import { labTalkpoint } from "../state/labSignals";
import { installOcclusion, occlusionReasons } from "../state/occlusion";
import { BAND_H } from "../state/island";
import type { CaptureFrame } from "../state/lassoCapture";
import { escapeTalkMark, followVoiceSession, labWentOff, resetTalkPointForTests, setTalkDeps, talkMarks, voiceLive, wireTalkPoint, type TalkDeps } from "../state/talkPointLive";
import { politeText } from "../state/announce";
import { MADE_ROOM } from "../state/talkPoint";
import { focusedId, layout } from "../state/store";
import type { ShellLayout } from "../state/layout";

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
  act(() => { resetTalkPointForTests(); labTalkpoint.value = false; layout.value = { mode: 1, items: [] }; focusedId.value = null; });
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

describe("pins that show what they point at", () => {
  beforeEach(() => { labTalkpoint.value = true; listening(); });

  it("a pin on a page asks for the area around it and tells Voice where the pin is in the picture", async () => {
    click(100, 200);
    // The Browser frame is 300 px wide: the area is all of its width, 200 px tall, from the frame's top (the pin is 100 px down).
    expect(ask).toHaveBeenCalledWith("p2", { x: 0, y: 0, w: 300, h: 200 });
    expect(marks()[0]?.getAttribute("aria-label")).toBe("Mark 1, pin on Browser, example.com/page");
    await settle();
    expect(told.at(-1)?.marks[0]).toMatchObject({ kind: "pin", picture: { mediaType: "image/png", data: "AAAA" }, spot: { x: 0.333, y: 0.5 } });
    expect(marks()[0]?.classList.contains("pic")).toBe(true);
    expect(marks()[0]?.getAttribute("aria-label")).toBe("Mark 1, pin on Browser, example.com/page, captured");
    // A pin has no tag: its picture is a quiet second ring.
    expect(q(".tp-tag")).toBeNull();
  });

  it("a pin whose picture can't be had stays a plain pin, with nothing said about it", async () => {
    ask.mockResolvedValueOnce({ error: { code: "unsupported" } });
    click(400, 300);
    await settle();
    expect(marks()[0]?.getAttribute("aria-label")).toBe("Mark 1, pin on Notes");
    expect(marks()[0]?.classList.contains("pic")).toBe(false);
    expect(told.at(-1)?.marks[0]?.picture).toBeUndefined();
    expect(talkMarks.value[0]?.note).toBeUndefined();
  });

  it("a picture that comes back after its mark was undone never lands on the new mark with the same number", async () => {
    let late: (v: unknown) => void = () => {};
    ask.mockImplementationOnce(() => new Promise((r) => { late = r; }));
    ask.mockResolvedValueOnce({ error: { code: "unsupported" } });
    loop(400, 200, 600, 400); // mark 1, an area, its picture still being taken
    esc();
    click(450, 300); // the new mark 1, a pin
    await settle();
    late({ output: { mediaType: "image/png", data: "BBBB" } });
    await settle();
    expect(talkMarks.value).toHaveLength(1);
    expect(talkMarks.value[0]).toMatchObject({ n: 1, kind: "pin" });
    expect(talkMarks.value[0]?.picture).toBeUndefined();
    expect(told.at(-1)?.marks[0]?.picture).toBeUndefined();
  });

  it("a pin on a private tab or off any app asks nothing", async () => {
    page = () => ({ url: "https://bank.example/acct", private: true });
    click(100, 200);
    setTalkDeps({ capture: { frames: () => [], ask: (id, r) => ask(id, r) }, part: () => "Sidebar", tell: (a) => { told.push(a as TalkMarksMessage); } });
    click(50, 400);
    await settle();
    expect(ask).not.toHaveBeenCalled();
  });

  it("an area drawn when the pictures are full takes the newest pin's place, and that pin stays", async () => {
    for (const x of [320, 360, 400, 440]) click(x, 300);
    await settle();
    expect(talkMarks.value.filter((m) => m.picture)).toHaveLength(4);
    loop(400, 400, 600, 600);
    await settle();
    const now = talkMarks.value;
    expect(now.map((m) => !!m.picture)).toEqual([true, true, true, false, true]);
    expect(now[3]).toMatchObject({ kind: "pin", note: MADE_ROOM });
    expect(now[3]).not.toHaveProperty("spot");
    expect(told.at(-1)?.marks.map((m) => !!m.picture)).toEqual([true, true, true, false, true]);
    expect(q(".tp-tag")?.textContent).toBe("Captured");
  });
});

describe("words to the Agent pane on screen", () => {
  beforeEach(() => { labTalkpoint.value = true; listening(); });

  it("names the Agent pane beside the page to Voice, and the hint says where the words go", () => {
    act(() => {
      layout.value = { mode: 2, items: [{ id: "br1", appId: "dev.mini.browser", viewId: "main", slot: "pane" }, { id: "ag1", appId: "dev.mini.agent", viewId: "panel", slot: "pane" }] } as ShellLayout;
      focusedId.value = "br1";
    });
    expect(q(".tp-hint")?.textContent).toBe(`${TALK_HINT} · ${TALK_TO_PANE}`);
    click(100, 200);
    expect(told.at(-1)?.to).toEqual({ instance: "ag1", view: "panel" });
  });

  it("with no Agent pane on screen the hint and the message are as before", () => {
    click(400, 300);
    expect(q(".tp-hint")?.textContent).toBe(TALK_HINT);
    expect(told.at(-1)).not.toHaveProperty("to");
  });
});

describe("teardown", () => {
  beforeEach(() => { labTalkpoint.value = true; listening(); });

  it("the real switch wiring takes the marks back from Voice when the lab goes off mid-sentence (no manual labWentOff)", () => {
    wireTalkPoint({ onState: () => {} });
    click(400, 300);
    expect(told.at(-1)?.marks).toHaveLength(1);
    act(() => { labTalkpoint.value = false; });
    expect(layer()).toBeNull();
    expect(occlusionReasons.value).not.toContain("talk-point");
    expect(talkMarks.value).toEqual([]);
    expect(told.at(-1)?.marks).toEqual([]);
  });

  it("while the activity card is open the layer lets the pointer through, so End (and the Labs switch) can be clicked", async () => {
    const { islandOpen } = await import("../state/store");
    expect(layer()?.hasAttribute("data-yield")).toBe(false);
    act(() => { islandOpen.value = true; });
    expect(layer()?.hasAttribute("data-yield")).toBe(true);
    act(() => { islandOpen.value = false; });
    expect(layer()?.hasAttribute("data-yield")).toBe(false);
  });

  it("with the lab off mid-session its Esc listener is gone: Escape is left to the island", () => {
    click(400, 300);
    act(() => { labTalkpoint.value = false; });
    const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => { window.dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(false);
  });

  it("unmounting the overlay removes its window listeners and occlusion hold", () => {
    const add = vi.spyOn(window, "removeEventListener");
    act(() => render(null, root));
    expect(add.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(["keydown", "blur"]));
    add.mockRestore();
    expect(layer()).toBeNull();
    expect(occlusionReasons.value).not.toContain("talk-point");
  });

  it("a loop in progress when Voice stops listening leaves no mark behind", () => {
    pointer("pointerdown", 400, 300);
    pointer("pointermove", 500, 300);
    thinking();
    expect(layer()).toBeNull();
    expect(talkMarks.value).toEqual([]);
  });
});

describe("the pin numbers and tags in CSS", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const css = readFileSync(join(here, "talkPoint.css"), "utf8");
  const rule = (sel: string) => new RegExp(`(?:^|\\})\\s*${sel.replace(/[.]/g, "\\.")}\\s*\\{([^}]*)\\}`, "m").exec(css)?.[1] ?? "";

  it("sit on the kit's red-with-text pair, not white on --danger", () => {
    for (const sel of [".tp-n", ".tp-tag"]) {
      expect(rule(sel)).toMatch(/background:\s*var\(--badge-red\)/);
      expect(rule(sel)).toMatch(/color:\s*var\(--on-badge\)/);
    }
  });

  it("the pair holds 4.5:1 wherever the kit defines it, light and dark", () => {
    const tokens = readFileSync(join(here, "../../../kit/src/tokens.css"), "utf8");
    const pairs = tokens.split(/[{}]/).flatMap((block) => {
      const bg = /--badge-red:\s*(#[0-9a-f]{3,8})\b/i.exec(block)?.[1], fg = /--on-badge:\s*(#[0-9a-f]{3,8})\b/i.exec(block)?.[1];
      return bg && fg ? [{ bg, fg }] : [];
    });
    expect(pairs.length).toBeGreaterThanOrEqual(2);
    for (const { bg, fg } of pairs) expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("shell focus rings in CSS", () => {
  // `outline: var(--focus-ring)` is a colour alone: the shorthand resets the style to none, and the rule beats the kit's global
  // `:focus-visible` ring, so keyboard focus vanishes. Every outline that reads the token also names a style (and a width).
  const files = readCssTree(join(dirname(fileURLToPath(import.meta.url)), ".."));
  const colourOnly = (records: { f: string; text: string }[]) => records.flatMap(({ f, text }) =>
    [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((m) => (m[2] ?? "").split(";").flatMap((decl) => {
      const at = decl.indexOf(":");
      if (at < 0 || decl.slice(0, at).trim() !== "outline") return [];
      const value = decl.slice(at + 1).replace(/!important/, "").trim();
      return /^var\(\s*--focus-ring\b[^)]*\)$/.test(value) ? [`${f}: ${(m[1] ?? "").replace(/\s+/g, " ").trim()}`] : [];
    })));

  it("reads the shell's CSS", () => {
    expect(files.some((x) => x.f.endsWith("recallClue.css"))).toBe(true);
  });

  it("no outline is only var(--focus-ring)", () => {
    expect(colourOnly(files)).toEqual([]);
  });

  it("flags the colour-only shorthand and passes a full ring", () => {
    const one = (text: string) => colourOnly([{ f: "x.css", text }]);
    expect(one(".a:focus-visible { outline: var(--focus-ring); outline-offset: 1px; }")).toEqual(["x.css: .a:focus-visible"]);
    expect(one(".a:focus-visible { outline: var(--focus-ring) !important }")).toEqual(["x.css: .a:focus-visible"]);
    expect(one(".a:focus-visible { outline: var(--bw-strong) solid var(--focus-ring); }")).toEqual([]);
    expect(one(".a:focus-visible { outline-color: var(--focus-ring); }")).toEqual([]);
  });
});
