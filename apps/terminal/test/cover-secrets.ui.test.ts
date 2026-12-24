// @vitest-environment happy-dom
// Labs, Cover secrets on screen, over a real xterm in a real `LiveSession`. The blocks are checked against the cells they lie on:
// the text under every block is read back from the buffer by the block's own place and size.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LiveSession } from "../src/live";
import { DEFAULTS, type TermSettings } from "../src/settings";

const ESC = "\u001b";
const flush = (ms = 60) => vi.advanceTimersByTimeAsync(ms);
let session: LiveSession;
let settings: TermSettings;

async function setup(on: Partial<TermSettings> = { labsCoverSecrets: true }) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  settings = { ...DEFAULTS, renderer: "dom", ...on };
  session = new LiveSession(host, {
    dark: true, os: "mac", settings,
    hooks: { onSelection() {}, onContextMenu() {}, onAskAgent() {}, onCopied() {}, onExit() {}, onFind() {}, onFindStep() {}, onZoom() {}, onConfirmPaste: async () => true, onLink() {} },
  });
  session.show();
  await flush();
  const rows = (session.term as unknown as { _core: { _bufferService: { scrollLines(n: number): void } } })._core._bufferService;
  vi.spyOn(session.term, "scrollToLine").mockImplementation((n) => { rows.scrollLines(n - session.term.buffer.active.viewportY); session.term.refresh(0, session.term.rows - 1); }); // as its viewport does
}
const write = async (s: string) => { session.term.write(s); await flush(); };
const blocks = () => [...session.el.querySelectorAll<HTMLButtonElement>(".xterm-screen .secret-cover")];
/** The text that lies under each block. */
const under = () => blocks().map((e) => {
  const { rows, cols } = session.term, n = (v: string, of: number) => Math.round((Number.parseFloat(v) / 100) * of);
  const x = n(e.style.left, cols), w = n(e.style.width, cols), y = n(e.style.top, rows);
  expect(n(e.style.height, rows)).toBe(1);
  const b = session.term.buffer.active;
  return b.getLine(b.viewportY + y)?.translateToString(false, x, x + w);
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => { session.dispose(); vi.useRealTimers(); document.body.replaceChildren(); });

it("lays a block over exactly the value, and does not touch the text or what is copied", async () => {
  await setup();
  await write("ready\r\nDB_PASSWORD=hunter two\r\n$ API_TOKEN=abc run\r\n");
  expect(under()).toEqual(["hunter two", "abc"]);
  expect(session.text()).toContain("DB_PASSWORD=hunter two");
  session.term.select(0, 1, 22);
  expect(session.term.getSelection()).toBe("DB_PASSWORD=hunter two");
  for (const b of blocks()) { expect(b.outerHTML).not.toMatch(/hunter|abc/); expect(b.tabIndex).toBe(-1); }
});

it("finds the right cells after wide, joined and coloured characters", async () => {
  await setup();
  await write(`日本語 😀 e\u0301 ${ESC}[31mAPI_TOKEN${ESC}[0m=${ESC}[1mabcd${ESC}[0m ok\r\nx TOKEN=日本 b\r\n`);
  expect(under()).toEqual(["abcd", "日本"]);
});

it("follows a value over wrapped rows, scrolling, and a resize", async () => {
  await setup();
  const { cols } = session.term;
  const value = "v".repeat(cols);
  await write(`TOKEN=${value}\r\n`);
  expect(under().join("")).toBe(value);
  expect(blocks()).toHaveLength(2);
  await write("line\r\n".repeat(100));
  expect(blocks()).toHaveLength(0);
  session.term.scrollToLine(0); await flush();
  expect(under().join("")).toBe(value);
  session.term.scrollToLine(1); await flush(); // the line's first row is above the screen
  expect(under().join("")).toBe(value.slice(cols - 6));
  session.term.resize(30, 24); await flush();
  session.term.scrollToLine(0); await flush();
  expect(under().join("")).toBe(value);
  expect(blocks()).toHaveLength(Math.ceil((cols + 6) / 30));
  session.term.resize(120, 24); await flush();
  session.term.scrollToLine(0); await flush();
  expect(under().join("")).toBe(value);
});

it("covers full-screen programs too, and what is written over in place", async () => {
  await setup();
  await write("TOKEN=outside\r\n");
  await write(`${ESC}[?1049h${ESC}[H${ESC}[5;10HSECRET=inside`);
  expect(under()).toEqual(["inside"]);
  await write(`${ESC}[5;1H${ESC}[2Knothing`);
  expect(blocks()).toHaveLength(0);
  await write(`${ESC}[?1049l`);
  expect(under()).toEqual(["outside"]);
});

it("covers a private key's lines while its first line is out of sight", async () => {
  await setup();
  const body = Array.from({ length: 40 }, (_, i) => `${String.fromCharCode(65 + (i % 26))}bcd1234`.repeat(8));
  await write(["-----BEGIN RSA PRIVATE KEY-----", ...body, "c2g=", "-----END RSA PRIVATE KEY-----", ...Array(session.term.rows - 4).fill("text")].join("\r\n"));
  expect(under()).toEqual([...body.slice(38), "c2g="]);
  session.term.scrollToLine(5); await flush();
  expect(under()).toEqual(body.slice(4, 4 + session.term.rows));
});

it("covers a key in a full-screen program that has scrolled past its first line", async () => {
  await setup();
  const body = Array.from({ length: 6 }, (_, i) => `${String.fromCharCode(65 + i)}bcd1234`.repeat(8));
  await write(`${ESC}[?1049h${ESC}[H${[...body, "c2g=", "-----END RSA PRIVATE KEY-----", "(END)"].join("\r\n")}`);
  expect(under()).toEqual([...body, "c2g="]);
  await write(`${ESC}[H${ESC}[2J${body.join("\r\n")}`); // neither its first line nor its last
  expect(under()).toEqual(body);
});

it("goes on where a program broke a long value itself, and stops where the value does", async () => {
  await setup();
  const { cols } = session.term, value = "v".repeat(cols * 2 + 5);
  const broken = `TOKEN=${value} next`.match(new RegExp(`.{1,${cols}}`, "g")) ?? [];
  await write(`${ESC}[?1049h${broken.map((l, i) => `${ESC}[${i + 3};1H${l}`).join("")}${ESC}[9;1HTOKEN=${"w".repeat(10)}${ESC}[10;1Hplain`);
  expect(under().sort()).toEqual([value.slice(0, cols - 6), "v".repeat(cols), "v".repeat(11), "w".repeat(10)].sort());
});

it("keeps its blocks on the old rows until a resized screen is drawn", async () => {
  await setup();
  await write("x\r\nTOKEN=abc\r\n");
  const cell = () => { const st = blocks()[0]?.style, n = (v = "", of = 0) => Math.round((Number.parseFloat(v) / 100) * of * 100) / 100; return [n(st?.top, session.term.rows), n(st?.left, session.term.cols), n(st?.width, session.term.cols)]; };
  expect(cell()).toEqual([1, 6, 3]);
  session.term.resize(50, 10); // nothing has been drawn yet
  expect(cell()).toEqual([1, 6, 3]);
});

it("covers the command kept in sight too, and shows it again when the person stops", async () => {
  await setup({ labsCoverSecrets: true, labsStickyCommand: true });
  const token = `ghp_${"aB3dE6gH9".repeat(4)}`, cmd = `git clone https://${token}@git.example/x`;
  await write(`${ESC}]133;A\u0007$ ${cmd}\r\n${ESC}]7771;cmd;${btoa(cmd)}\u0007${ESC}]133;C\u0007${"line\r\n".repeat(200)}`);
  session.term.scrollToLine(50); session.term.scrollLines(1); await flush();
  const line = () => session.el.querySelector(".sticky-cmd")?.outerHTML ?? "";
  expect(line()).toContain("git clone https://█");
  expect(line()).not.toContain(token);
  session.coverSecrets(false); await flush();
  expect(line()).toContain(token);
});

it("shows one value for 10 seconds when it is pressed, and nothing when it is only rested on", async () => {
  await setup();
  await write("A_TOKEN=one\r\nB_TOKEN=two\r\n");
  const [first] = blocks();
  first?.dispatchEvent(new MouseEvent("mouseenter")); first?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); await flush();
  expect(under()).toEqual(["one", "two"]);
  const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  first?.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(true); // the keyboard stays with the shell
  first?.click();
  expect(under()).toEqual(["two"]);
  await write("more\r\n".repeat(3));
  expect(under()).toEqual(["two"]);
  await flush(9000);
  expect(under()).toEqual(["two"]);
  await flush(1100);
  expect(under().sort()).toEqual(["one", "two"]);
});

it("does not show another value that takes the place of the one that was pressed", async () => {
  await setup();
  await write("A_TOKEN=one");
  blocks()[0]?.click();
  expect(blocks()).toHaveLength(0);
  await write("\rA_TOKEN=new");
  expect(under()).toEqual(["new"]);
  await write("\r\nA_TOKEN=one");
  expect(under()).toEqual(["new", "one"]); // the same value somewhere else
});

it("can be switched off for the session and on again, and starts covered when the lab is turned on in an open pane", async () => {
  await setup({});
  await write("A_TOKEN=one\r\n");
  expect(session.covering).toBe(false);
  expect(session.el.querySelector(".secret-covers")).toBeNull();
  expect(session.el.classList.contains("has-covers")).toBe(false);
  session.apply({ ...settings, labsCoverSecrets: true });
  expect(under()).toEqual(["one"]); // at once, not at the next output
  session.coverSecrets(false);
  expect(session.covering).toBe(false);
  expect(session.el.querySelector(".secret-covers")).toBeNull();
  session.apply({ ...settings, labsCoverSecrets: true, fontSize: 15 }); // another setting changes: still off here
  expect(session.covering).toBe(false);
  session.coverSecrets(true);
  expect(under()).toEqual(["one"]);
  blocks()[0]?.click();
  session.apply(settings);
  expect(session.el.querySelector(".secret-covers")).toBeNull();
  expect(vi.getTimerCount()).toBeLessThan(5);
  session.apply({ ...settings, labsCoverSecrets: true });
  expect(under()).toEqual(["one"]);
});
