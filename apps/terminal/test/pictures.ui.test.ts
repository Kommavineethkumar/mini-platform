// @vitest-environment happy-dom
// Pictures in the terminal over a real xterm in a real `LiveSession`: the room they take, how they follow their lines, and that
// nothing of them gets into the text. What they look like is for a real browser.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LiveSession, type LiveHooks } from "../src/live";
import { DEFAULTS } from "../src/settings";
import type { PtyLink } from "../src/ptylink";

const ESC = "\u001b", BEL = "\u0007";
const flush = (ms = 60) => vi.advanceTimersByTimeAsync(ms);
const b32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const png = (w: number, h: number) => btoa(String.fromCharCode(0x89, ...[..."PNG\r\n\u001a\n"].map((c) => c.charCodeAt(0)), ...b32(13), ..."IHDR".split("").map((c) => c.charCodeAt(0)), ...b32(w), ...b32(h), 8, 6, 0, 0, 0, ...b32(0)));
const file = (args = "", data = png(64, 32)) => `${ESC}]1337;File=inline=1;name=${btoa("chart.png")}${args ? `;${args}` : ""}:${data}${BEL}`;
let session: LiveSession;
let sent: string[];
const onPicture = vi.fn();

async function setup(pictures = true) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const hooks: LiveHooks = { onSelection() {}, onContextMenu() {}, onAskAgent() {}, onCopied() {}, onExit() {}, onFind() {}, onFindStep() {}, onZoom() {}, onConfirmPaste: async () => true, onLink() {}, onPicture };
  session = new LiveSession(host, { dark: true, os: "mac", settings: { ...DEFAULTS, renderer: "dom", pictures }, hooks });
  sent = [];
  session.term.onData((d) => { sent.push(d); });
  session.show();
  await flush();
}
const write = async (s: string) => { session.term.write(s); await flush(); };
const shown = () => [...session.el.querySelectorAll<HTMLElement>(".xterm-screen .term-pics > *")];
const rowsOf = (e: HTMLElement) => [e.style.top, e.style.height].map((v) => Math.round((Number.parseFloat(v) / 100) * session.term.rows));
const cursor = () => { const b = session.term.buffer.active; return [b.cursorX, b.baseY + b.cursorY]; };

beforeEach(() => { vi.useFakeTimers(); onPicture.mockClear(); });
afterEach(() => { session.dispose(); vi.useRealTimers(); document.body.replaceChildren(); });

it("gives a picture its rows, leaves the cursor where the format says, and no trace in the text", async () => {
  await setup();
  await write(`one\r\n${file("width=10;height=4;preserveAspectRatio=0")}`);
  expect(cursor()).toEqual([10, 4]);
  await write("\r\ntwo");
  expect(shown()).toHaveLength(1);
  expect(rowsOf(shown()[0]!)).toEqual([1, 4]);
  expect(shown()[0]!.getAttribute("aria-label")).toBe("Picture, chart.png, 64 by 32. Press to see it larger");
  expect(shown()[0]!.tabIndex).toBe(-1);
  expect(session.fullText()).toBe("one\n\n\n\n\ntwo");
});

it("reads one sent in parts and split anywhere, and shows words for what it cannot draw", async () => {
  await setup();
  const data = png(64, 32), all = `${ESC}]1337;MultipartFile=inline=1;width=10;height=2${BEL}${ESC}]1337;FilePart=${data.slice(0, 20)}${BEL}${ESC}]1337;FilePart=${data.slice(20)}${BEL}${ESC}]1337;FileEnd${BEL}\r\nend`;
  for (const c of all) session.term.write(c);
  await flush();
  expect(shown()).toHaveLength(1);
  await write(`\r\n${file("", btoa("<svg/>"))}\r\n${file("", png(60_000, 60_000))}\r\n${file("", "%%%")}\r\n${ESC}]1337;File=name=x:AAAA${BEL}${ESC}]1337;File=inline=1${BEL}after`);
  expect(shown().slice(1).map((e) => e.textContent)).toEqual(["Picture could not be shown", "Picture too large to show", "Picture could not be shown"]);
  expect(session.fullText()).toMatch(/end\n+after$/);
});

it("scrolls and goes with its lines, and gives way to what is printed or erased over it", async () => {
  await setup();
  await write(`${file("width=10;height=4;preserveAspectRatio=0")}\r\n`);
  await write(`${ESC}[2;3Hover${ESC}[3;1H${ESC}[K${ESC}[10;1H`);
  expect(shown()[0]!.style.clipPath).toBe("polygon(0% 0%, 100% 0%, 100% 25%, 0% 25%, 0% 75%, 100% 75%, 100% 100%, 0% 100%)"); // the first row and the last
  await write("\r\n".repeat(session.term.rows));
  expect(shown()).toHaveLength(0);
  expect(session.pictures!.list()).toHaveLength(1);
  await write(`${ESC}[3J`);
  expect(session.pictures!.list()).toHaveLength(0);
  await write(`${ESC}[2J${ESC}[H${file("width=5")}`);
  expect(shown()).toHaveLength(1);
  await write(`${ESC}[2J`);
  expect(shown()).toHaveLength(0);
});

it("puts a new picture in the place of the one it covers", async () => {
  await setup();
  for (let i = 0; i < 5; i++) await write(`${ESC}[H${file("width=10;height=4")}`);
  await flush(500); // it is read first
  expect(session.pictures!.list()).toHaveLength(1);
  expect(shown()).toHaveLength(1);
});

it("does not scroll a full-screen program for one, and lets it go with its screen", async () => {
  await setup();
  await write(`${file("width=4;height=2")}\r\n${ESC}[?1049h${ESC}[${session.term.rows - 1};1H${file("width=10;height=6;preserveAspectRatio=0")}`);
  expect(shown()).toHaveLength(1);
  expect(session.term.buffer.active.baseY).toBe(0);
  await write(`${ESC}[?1049l`);
  expect(session.pictures!.list()).toHaveLength(1);
});

it("opens on a press, and not at the end of a drag", async () => {
  await setup();
  await write(file("width=10;height=4"));
  const el = shown()[0]!, press = (type: string, clientX: number) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX, clientY: 5, detail: 1 }));
  press("mousedown", 10); press("click", 60);
  expect(onPicture).not.toHaveBeenCalled();
  press("mousedown", 10); press("click", 11);
  expect(onPicture).toHaveBeenLastCalledWith("", session.pictures!.list()[0]!.id);
  el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 7, clientY: 8 }));
  expect(onPicture).toHaveBeenLastCalledWith("", session.pictures!.list()[0]!.id, { x: 7, y: 8 });
});

it("says that it can show them only while the setting is on, and takes the shown ones away with it", async () => {
  await setup();
  await write(`${ESC}[c`);
  await write(`a\r\n${file("width=10;height=3;preserveAspectRatio=0")}\r\nb`);
  expect(sent).toEqual([`${ESC}[?62;4;22c`]);
  session.apply({ ...DEFAULTS, renderer: "dom", pictures: false });
  await write(`${file()}${ESC}Pq#1~~~${ESC}\\${ESC}[c${ESC}[14t!`);
  expect(sent.slice(1)).toEqual([`${ESC}[?1;2c`]);
  expect([shown().length, session.pictures]).toEqual([0, null]);
  expect(session.fullText()).toBe("a\n\n\n\nb!");
});

it("leaves the rest of a cut picture out of a replay, on or off", async () => {
  for (const on of [true, false]) {
    if (session && !on) session.dispose();
    await setup(on);
    const data: ((b: Uint8Array, i: { fresh: boolean; end: number | null }) => void)[] = [], bytes = new TextEncoder().encode(`${"iVBORw0K".repeat(200)}==${BEL}\r\n$ ls`);
    const link = { ready: Promise.resolve(), received: bytes.length, messages: 1, onData: (f: (typeof data)[number]) => { data.push(f); return () => {}; }, onExit: () => () => {}, onClose: () => () => {}, processed: vi.fn(), resize() {}, send: () => true, close() {} };
    session.bind("s", link as unknown as PtyLink);
    data[0]!(bytes, { fresh: true, end: 5_000_000 });
    await flush();
    expect(session.fullText()).toBe("\n$ ls");
    expect(link.processed).toHaveBeenCalledWith(bytes.length);
  }
});
