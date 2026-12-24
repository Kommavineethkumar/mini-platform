// @vitest-environment happy-dom
// Labs, Only the lines that match: the panel over a real pane (the real `LiveSession`, xterm and `PtyLink`; the WebSocket is a fake).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const f = vi.hoisted(() => ({ toast: vi.fn<(m: string) => void>(), copied: vi.fn<(t: string) => Promise<void>>(async () => {}) }));
vi.mock("@mini/sdk", () => ({ mini: { ui: { toast: f.toast, toastError: f.toast } } }));
Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: f.copied } });

const { LiveSession } = await import("../src/live");
const { PtyLink } = await import("../src/ptylink");
const { DEFAULTS } = await import("../src/settings");
const { OutputFilter } = await import("../src/OutputFilterPanel");
type Socket = import("../src/ptylink").LinkSocket;

class FakeWs implements Socket {
  binaryType = "blob"; readyState = 0;
  onopen: Socket["onopen"] = null; onclose: Socket["onclose"] = null; onerror: Socket["onerror"] = null; onmessage: Socket["onmessage"] = null;
  send() {}
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); this.onmessage?.({ data: '{"type":"hello","resume":{"start":0,"delta":false}}' }); }
  recv(s: string) { this.onmessage?.({ data: new TextEncoder().encode(s).buffer }); }
}
const osc = (s: string) => `\u001b]${s}\u0007`;
const prompt = `${osc("133;A")}$ `;
const start = (cmd: string) => `${cmd}\r\n${osc(`7771;cmd;${btoa(cmd)}`)}${osc("133;C")}`;
const end = (code = 0) => `${osc(`133;D;${code}`)}${prompt}`;
const logLines = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `${(from + i) % 10 === 0 ? "ERROR" : "info"} step ${from + i}\r\n`).join("");
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

let session: InstanceType<typeof LiveSession>, ws: FakeWs, root: HTMLElement;
const logs = new Set<() => void>();
const closed = vi.fn();
const field = () => { const i = root.querySelector<HTMLInputElement>(".ofil input"); if (!i) throw new Error("no field"); return i; };
const type = (v: string) => act(async () => { const i = field(); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
const key = (k: string) => act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const button = (words: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>(".ofil button")].find((x) => x.textContent === words || x.getAttribute("aria-label") === words); if (!b) throw new Error(`no ${words}`); return b; };
const press = (e: HTMLElement) => act(async () => { e.click(); });
const rows = () => [...root.querySelectorAll(".ofil-row")].map((r) => `${r.querySelector(".ofil-n")?.lastChild?.textContent}: ${r.querySelector("code")?.textContent}`);
const count = () => root.querySelector(".ofil-count")?.textContent;
const note = () => root.querySelector(".ofil-note")?.textContent ?? "";
const y = (text: string) => { const b = session.term.buffer.active; for (let i = 0; i < session.term.rows; i++) if (b.getLine(b.viewportY + i)?.translateToString(true) === text) return i; return -1; };
const feed = async (s: string) => { ws.recv(s); await wait(60); };

async function setup(output: string, done = true, scrollback = 5000) {
  ws = new FakeWs();
  const host = document.createElement("div");
  root = document.createElement("div");
  document.body.append(host, root);
  session = new LiveSession(host, {
    dark: true, os: "mac", cwd: "/w", settings: { ...DEFAULTS, renderer: "dom", labsOutputFilter: true, scrollback },
    hooks: { onSelection() {}, onContextMenu() {}, onAskAgent() {}, onCopied() {}, onExit() {}, onFind() {}, onFindStep() {}, onZoom() {}, onConfirmPaste: async () => true, onLink() {}, onLogChange: () => { for (const x of logs) x(); } },
  });
  session.show();
  session.bind("7", new PtyLink("ws://host/api/v1/ws/pty/7", () => ws));
  ws.open();
  await feed(`${prompt}${start("npm test")}${output}${done ? end(1) : ""}`);
  const lines = (session.term as unknown as { _core: { _bufferService: { scrollLines(n: number): void } } })._core._bufferService;
  vi.spyOn(session.term, "scrollToLine").mockImplementation((n) => lines.scrollLines(n - session.term.buffer.active.viewportY));
  const log = session.log, n = log?.log.last?.n;
  if (!log || n === undefined) throw new Error("no command");
  await act(async () => { render(<OutputFilter session={session} log={log} n={n} rect={{ x: 0, y: 0, w: 1, h: 1 }} onLogs={(fn) => { logs.add(fn); return () => logs.delete(fn); }} onClose={closed} />, root); });
  await wait(20);
}

beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] }); });
afterEach(async () => {
  await act(async () => { render(null, root); });
  expect(logs.size).toBe(0);
  session.dispose();
  vi.useRealTimers();
  document.body.replaceChildren();
  for (const m of [f.toast, f.copied, closed]) m.mockClear();
});

it("lists the output with its numbers, then only the lines that match, marked, as it is typed", async () => {
  await setup("one\r\n\r\nTwo two\r\nthree\r\n");
  expect(document.activeElement).toBe(field());
  expect(root.querySelector("h2")?.textContent).toBe("npm test");
  expect(rows()).toEqual(["1: one", "2: ", "3: Two two", "4: three"]);
  expect(count()).toBe("4 lines");
  await type("tw");
  expect(rows()).toEqual(["3: Two two"]);
  expect([...root.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["Tw", "tw"]);
  expect(count()).toBe("1 of 4 lines");
  await type("none of it");
  expect(root.querySelector(".ofil-none")?.textContent).toBe("No lines match.");
  expect(button("Copy lines").disabled).toBe(true);
});

it("hides the matching lines instead, adds lines around, and copies what is left", async () => {
  await setup(logLines(30));
  await type("error");
  expect(count()).toBe("3 of 30 lines");
  const around = root.querySelector<HTMLSelectElement>(".ofil select");
  if (!around) throw new Error("no choice");
  await act(async () => { around.value = "2"; around.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(rows().slice(0, 6)).toEqual(["8: info step 8", "9: info step 9", "10: ERROR step 10", "11: info step 11", "12: info step 12", "18: info step 18"]);
  expect(root.querySelectorAll(".ofil-row[data-gap]")).toHaveLength(2);
  await press(button("Copy lines"));
  expect(f.copied.mock.calls[0]?.[0].split("\n")).toHaveLength(13);
  expect(f.toast).toHaveBeenLastCalledWith("Copied 13 lines");
  await press(button("Hide matching lines instead"));
  expect(rows()).toHaveLength(27);
  expect(root.querySelector(".ofil select")).toBeNull();
  expect(root.querySelector("mark")).toBeNull();
});

it("covers a secret in the lines, also where the program broke it at the edge, and copies the real text", async () => {
  await setup("", false);
  const { cols } = session.term, first = `TOKEN=${"v".repeat(cols - 6)}`;
  await act(async () => { session.apply({ ...DEFAULTS, renderer: "dom", labsOutputFilter: true, labsCoverSecrets: true }); });
  await feed(`${first}\r\nvvv next\r\nplain\r\n${end()}`); await wait(1100);
  expect(rows()).toEqual([`1: TOKEN=${"█".repeat(cols - 6)}`, "2: ███ next", "3: plain"]);
  await press(button("Copy lines"));
  expect(f.copied).toHaveBeenLastCalledWith(`${first}\nvvv next\nplain`);
});

it("takes a regular expression, says when it is not one, and keeps the list as it was meanwhile", async () => {
  await setup(logLines(30));
  await press(button("Regular expression"));
  await type("step [12]0$");
  expect(rows()).toEqual(["10: ERROR step 10", "20: ERROR step 20"]);
  await type("step [12");
  expect(note()).toBe("This is not a valid regular expression yet.");
  expect(field().getAttribute("aria-invalid")).toBe("true");
  expect(rows()).toHaveLength(2);
  await press(button("Regular expression")); // the same letters as plain text
  expect(note()).toBe("");
  expect(count()).toBe("0 of 30 lines");
});

it("goes to a line with the keyboard, moves aside for the newest ones, and marks it in the terminal", async () => {
  await setup(logLines(300));
  const deco = vi.spyOn(session.term, "registerDecoration");
  await type("error");
  await key("ArrowDown"); await key("ArrowDown");
  expect(root.querySelector('[aria-selected="true"] code')?.textContent).toBe("ERROR step 20");
  expect(field().getAttribute("aria-activedescendant")).toBe(root.querySelector('[aria-selected="true"]')?.id);
  await key("Enter");
  const free = session.term.rows - Math.ceil(session.term.rows * 0.55);
  expect(y("ERROR step 20")).toBeGreaterThanOrEqual(0);
  expect(y("ERROR step 20")).toBeLessThan(free);
  expect(deco).toHaveBeenCalledTimes(1);
  expect(root.querySelector(".ofil")?.hasAttribute("data-high")).toBe(false);
  await key("ArrowUp"); await key("ArrowUp"); await key("ArrowUp"); // stays at the first
  expect(root.querySelector('[aria-selected="true"] code')?.textContent).toBe("ERROR step 10");
  await type("step 300");
  await key("Enter");
  expect(y("ERROR step 300")).toBeGreaterThanOrEqual(session.term.rows - free);
  expect(root.querySelector(".ofil")?.hasAttribute("data-high")).toBe(true);
  expect(closed).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(field());
  await key("Escape");
  expect(closed).toHaveBeenCalledTimes(1);
});

it("closes after going when the pane is too short to see both", async () => {
  await setup(logLines(14));
  await type("step 13");
  await key("Enter");
  expect(closed).toHaveBeenCalledTimes(1);
  expect(y("info step 13")).toBeGreaterThanOrEqual(0);
});

it("still finds a line after more was printed", async () => {
  await setup("one\r\ntwo\r\n");
  await feed(`${start("seq")}${logLines(100)}${end()}`);
  const [line] = [...root.querySelectorAll<HTMLElement>(".ofil-row")].slice(1);
  if (!line) throw new Error("no line");
  await press(line);
  expect(y("two")).toBeGreaterThanOrEqual(0);
});

it("says so when the line has left the terminal, and still lets it be read and copied", async () => {
  await setup(logLines(20), true, 500);
  await feed(`${start("seq")}${logLines(900)}${end()}`);
  expect(rows()).toHaveLength(20);
  await key("Enter");
  expect(f.toast).toHaveBeenLastCalledWith("That line has scrolled out of the terminal");
  session.clear();
  await press(button("Copy lines"));
  expect(f.toast).toHaveBeenLastCalledWith("Copied 20 lines");
});

it("follows a command that is still printing until it ends", async () => {
  await setup(logLines(10), false);
  await type("error");
  expect(count()).toBe("1 of 10 lines");
  await feed(logLines(15, 11));
  await wait(1100);
  expect(count()).toBe("2 of 25 lines");
  await feed(`${logLines(5, 26)}${end()}`);
  expect(count()).toBe("3 of 30 lines");
  await feed(`${start("ls")}ERROR other\r\n`);
  await wait(3000);
  expect(count()).toBe("3 of 30 lines");
});

it("reads again when the pane is resized, so lines that wrap differently are still found", async () => {
  await setup(`${"x".repeat(100)}\r\n`.repeat(40) + logLines(100));
  await act(async () => { session.term.resize(40, 24); });
  await wait(300);
  await type("step 50");
  expect(rows()).toEqual(["90: ERROR step 50"]);
  await key("Enter");
  expect(y("ERROR step 50")).toBeGreaterThanOrEqual(0);
});

it("stays quick on a very long output: only what is in sight is drawn, and older rows are said to be missing", async () => {
  await setup("", false, 100_000);
  await feed(logLines(25_000)); await wait(5000);
  await feed(end()); await wait(200);
  expect(note()).toBe("Only the last 20,000 rows are read.");
  expect(count()).toBe("20,000 lines");
  expect(rows().length).toBeLessThan(60);
  expect(rows()[0]).toBe("5001: info step 5001");
  const from = performance.now();
  await type("step 24990");
  expect(performance.now() - from).toBeLessThan(1000);
  expect(rows()).toEqual(["24990: ERROR step 24990"]);
}, 30_000);

it("does not go anywhere while a full-screen program has the terminal", async () => {
  await setup(logLines(50));
  await feed(`${start("vim")}\u001b[?1049h`);
  await key("Enter");
  expect(f.toast).toHaveBeenLastCalledWith("A full-screen program is using this terminal");
  expect(closed).not.toHaveBeenCalled();
});
