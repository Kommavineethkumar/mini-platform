// @vitest-environment happy-dom
// One shell shown by two Terminals of different sizes: it has the size of the one the person looks at. Real `LiveSession`, xterm and `PtyLink`.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type LiveHooks, LiveSession } from "../src/live";
import { type LinkSocket, PtyLink } from "../src/ptylink";
import { DEFAULTS } from "../src/settings";

const flush = () => vi.advanceTimersByTimeAsync(50);
const open: LiveSession[] = [];
/** What the host was told last, by any of them. */
let size: { cols: number; rows: number } | null = null;
beforeEach(() => { vi.useFakeTimers(); size = null; });
afterEach(() => { for (const s of open.splice(0)) s.dispose(); vi.useRealTimers(); });

async function shown(cols: number, looking = true) {
  const ws: LinkSocket = { binaryType: "", readyState: 0, onopen: null, onclose: null, onerror: null, onmessage: null, close() {}, send: (d) => { if (typeof d === "string" && d.includes("resize")) size = JSON.parse(d); } };
  const hooks: LiveHooks = {
    onSelection() {}, onContextMenu() {}, onAskAgent() {}, onCopied() {}, onExit() {}, onFind() {}, onFindStep() {}, onZoom() {},
    onConfirmPaste: () => Promise.resolve(false), onLink() {},
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const s = new LiveSession(host, { dark: true, settings: { ...DEFAULTS, renderer: "dom" }, os: "linux", hooks, cwd: "/w" });
  open.push(s);
  if (looking) s.show(false);
  s.term.resize(cols, 24);
  s.bind("7", new PtyLink("ws://host/api/v1/ws/pty/7", () => ws));
  ws.readyState = 1; ws.onopen?.({});
  await flush();
  return s;
}

it("goes back to the size of the pane that shows again, and of the one that takes the keyboard", async () => {
  const wide = await shown(120);
  expect(size?.cols).toBe(120);
  wide.hide();
  const narrow = await shown(60);
  expect(size?.cols).toBe(60);
  wide.show(false); await flush();
  expect(size?.cols).toBe(120);
  narrow.term.textarea?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  expect(size?.cols).toBe(60);
});

it("is not made small by a Terminal that is out of sight", async () => {
  await shown(120);
  await shown(80, false);
  expect(size?.cols).toBe(120);
});

it("says its size on the link that comes after a lost one", async () => {
  const s = await shown(120), sent: string[] = [];
  const next: LinkSocket = { binaryType: "", readyState: 0, onopen: null, onclose: null, onerror: null, onmessage: null, close() {}, send: (d) => { if (typeof d === "string") sent.push(d); } };
  s.reattach(new PtyLink("ws://host/api/v1/ws/pty/7", () => next));
  s.term.resize(100, 30);
  next.readyState = 1; next.onopen?.({});
  await flush();
  expect(JSON.parse(sent.at(-1) ?? "{}")).toMatchObject({ cols: 100, rows: 30 });
});
