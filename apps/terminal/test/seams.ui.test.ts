// @vitest-environment happy-dom
// Living seams in the Terminal (src/seams.ts): a paste that reaches the shell is reported by kind only, a plain one-line
// paste at a prompt gets a landing token, and the seam's Undo and Take the change erase and swap it with Backspace in that
// shell only, while nothing was typed into it since. The real `LiveSession`, xterm and `PtyLink`; only the WebSocket is fake.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveSession, type LiveHooks } from "../src/live";
import { PtyLink, type LinkSocket } from "../src/ptylink";
import { DEFAULTS, type TermSettings } from "../src/settings";
import {
  createTermLandings, eraseKeys, pasteKind, plainLine, reportPaste, seamSession, termPlace, termSeamRefusal, termSeamUndo,
  termSeamUpdate, type ShellNow, type TermSeamDeps,
} from "../src/seams";

class FakeWs implements LinkSocket {
  binaryType = "blob"; readyState = 0;
  onopen: LinkSocket["onopen"] = null; onclose: LinkSocket["onclose"] = null; onerror: LinkSocket["onerror"] = null; onmessage: LinkSocket["onmessage"] = null;
  sent: unknown[] = [];
  send(d: unknown) { this.sent.push(d); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  recv(s: string) { this.onmessage?.({ data: new TextEncoder().encode(s).buffer }); }
  input(): string { return this.sent.filter((x): x is Uint8Array => x instanceof Uint8Array).map((x) => new TextDecoder().decode(x)).join(""); }
  clear() { this.sent = []; }
}

const flush = () => vi.advanceTimersByTimeAsync(20);

async function setup() {
  const ws = new FakeWs();
  const pasted: { text: string; id: string }[] = [];
  const hooks: LiveHooks = {
    onSelection() {}, onContextMenu() {}, onAskAgent() {}, onCopied() {}, onExit() {}, onFind() {}, onFindStep() {}, onZoom() {},
    onConfirmPaste: () => Promise.resolve(false), onLink() {},
    onPasted: (text, id) => { pasted.push({ text, id }); },
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const settings: TermSettings = { ...DEFAULTS, renderer: "dom", labsTermDrop: true };
  const session = new LiveSession(host, { dark: true, settings, os: "mac", hooks });
  session.show();
  session.bind("7", new PtyLink("ws://host/api/v1/ws/pty/7", () => ws));
  ws.open();
  ws.recv("~/app $ ");
  await flush();
  return { session, ws, pasted };
}

function paste(target: Element, text: string): Event {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { getData: (t: string) => (t === "text/plain" ? text : "") } });
  target.dispatchEvent(e);
  return e;
}

/** The app's part (App.tsx): the session's state for a landing, with the pane in front. */
const nowOf = (s: LiveSession, front = true): ShellNow => ({ front, ...s.seamNow() });

const deps = (s: LiveSession, landings: ReturnType<typeof createTermLandings>, front = () => true): TermSeamDeps => ({
  landings,
  now: () => nowOf(s, front()),
  keys: (_id, data) => s.seamKeys(data),
  paste: (_id, text) => s.seamPaste(text),
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

describe("what the Terminal tells the seam", () => {
  it("names the kind only: a lone address is a link, anything else text", () => {
    expect(pasteKind("https://example.com/a?b=1")).toBe("link");
    expect(pasteKind("  http://x.example  ")).toBe("link");
    expect(pasteKind("curl https://example.com")).toBe("text");
    expect(pasteKind("git status")).toBe("text");
    const crossed = vi.fn(() => true);
    reportPaste("git status --short", null, { crossed });
    reportPaste("https://example.com", "tlabc.1", { crossed });
    expect(crossed.mock.calls).toEqual([[{ kind: "text", via: "paste" }], [{ kind: "link", via: "paste", landing: "tlabc.1" }]]);
    expect(JSON.stringify(crossed.mock.calls)).not.toContain("git status");
  });

  it("takes only one plain line back out", () => {
    expect(plainLine("npm run build")).toBe(true);
    expect(plainLine("日本語 ok")).toBe(true);
    expect(plainLine("echo one\necho two")).toBe(false);
    expect(plainLine("echo one\n")).toBe(false);
    expect(plainLine("a\tb")).toBe(false);
    expect(plainLine("é")).toBe(false); // a combining mark: a shell may erase both at once
    expect(plainLine("")).toBe(false);
    expect(plainLine("x".repeat(501))).toBe(false);
    expect(eraseKeys("日本 a")).toBe("\x7f\x7f\x7f\x7f");
  });

  it("a copy names its session, ids only, and only a seam's place is read back as one", () => {
    expect(termPlace("7")).toEqual({ sessionId: "7", seam: true });
    expect(termPlace("a/b")).toBeNull();
    expect(termPlace(null)).toBeNull();
    expect(seamSession({ sessionId: "7", seam: true })).toBe("7");
    expect(seamSession({ sessionId: "7" })).toBeNull();
    expect(seamSession(null)).toBeNull();
  });
});

describe("a live pane", () => {
  it("reports a paste from the clipboard once it reached the shell, and nothing for a drop or a snippet", async () => {
    const t = await setup();
    const e = paste(t.session.el, "ls -la");
    await flush();
    expect(e.defaultPrevented).toBe(true);
    expect(t.ws.input()).toBe("ls -la");
    expect(t.pasted).toEqual([{ text: "ls -la", id: "7" }]);
    await t.session.pasteText("'/tmp/a.txt'"); // a drop's paths
    t.session.type("echo snippet");
    await flush();
    expect(t.pasted).toHaveLength(1);
    t.session.dispose();
  });

  it("a declined several-line paste reaches nothing and is not reported", async () => {
    const t = await setup();
    paste(t.session.el, "echo one\necho two\n");
    await flush();
    expect(t.ws.input()).toBe("");
    expect(t.pasted).toEqual([]);
    t.session.dispose();
  });

  it("Undo erases the paste with Backspace, never Enter, while nothing was typed since", async () => {
    const t = await setup();
    const landings = createTermLandings(20, "abc");
    paste(t.session.el, "rm -rf build");
    await flush();
    const token = landings.land("7", "rm -rf build", nowOf(t.session));
    expect(token).toMatch(/^tlabc\.\d+$/);
    t.ws.clear();
    expect(termSeamUndo(deps(t.session, landings), { landing: token })).toEqual({ ok: true });
    expect(t.ws.input()).toBe("\x7f".repeat(12));
    expect(t.ws.input()).not.toMatch(/[\r\n]/);
    expect(termSeamUndo(deps(t.session, landings), { landing: token })).toEqual({ ok: false, reason: "Terminal no longer knows where that went." });
    t.session.dispose();
  });

  it("leaves it once a key was typed into that shell, or while another shell is in front", async () => {
    const t = await setup();
    const landings = createTermLandings(20, "abc");
    paste(t.session.el, "make test");
    await flush();
    const token = landings.land("7", "make test", nowOf(t.session));
    expect(termSeamUndo(deps(t.session, landings, () => false), { landing: token })).toEqual({ ok: false, reason: "Show the shell it went into in this pane, then try again." });
    t.session.type(" -j4"); // a broadcast from another pane, or a snippet: the line moved
    t.ws.clear();
    expect(termSeamUndo(deps(t.session, landings), { landing: token })).toEqual({ ok: false, reason: "It was changed since, so Terminal left it as it is." });
    expect(t.ws.input()).toBe("");
    t.session.dispose();
  });

  it("gives no token in a full-screen program, at a password prompt or for a broadcast", async () => {
    const t = await setup();
    const landings = createTermLandings(20, "abc");
    expect(landings.land("7", "x", nowOf(t.session), true)).toBeNull();
    t.ws.recv("\r\nPassword: "); await flush();
    expect(landings.land("7", "hunter2", nowOf(t.session))).toBeNull();
    t.ws.recv("\r\n\x1b[?1049h"); await flush();
    expect(t.session.seamNow().fullscreen).toBe(true);
    expect(landings.land("7", ":wq", nowOf(t.session))).toBeNull();
    t.session.dispose();
  });

  it("Take the change swaps in one line, bracketed when the shell asked, and Undo then takes the new one out", async () => {
    const t = await setup();
    t.ws.recv("\x1b[?2004h"); await flush();
    const landings = createTermLandings(20, "abc");
    paste(t.session.el, "git push");
    await flush();
    const token = landings.land("7", "git push", nowOf(t.session));
    t.ws.clear();
    const d = deps(t.session, landings);
    expect(termSeamUpdate(d, { landing: token, text: "echo one\necho two" })).toEqual({ ok: false, reason: "Terminal takes a change of one plain line only, so it left it as it is." });
    expect(t.ws.input()).toBe("");
    expect(termSeamUpdate(d, { landing: token, text: "git push --dry-run\n" })).toEqual({ ok: true });
    expect(t.ws.input()).toBe(`${"\x7f".repeat(8)}\x1b[200~git push --dry-run\x1b[201~`);
    t.ws.clear();
    expect(termSeamUndo(d, { landing: token })).toEqual({ ok: true });
    expect(t.ws.input()).toBe("\x7f".repeat(18));
    t.session.dispose();
  });

  it("refuses after the shell ended or its link was replaced", () => {
    const l = { session: "7", text: "x", sent: 3, link: 1 };
    const now: ShellNow = { front: true, accepting: true, fullscreen: false, running: false, secret: false, sent: 3, link: 1 };
    expect(termSeamRefusal(l, now)).toBeNull();
    expect(termSeamRefusal(l, null)).toBe("That shell session has ended, so Terminal left it as it is.");
    expect(termSeamRefusal(l, { ...now, accepting: false })).toBe("That shell is not connected now, so Terminal left it as it is.");
    expect(termSeamRefusal(l, { ...now, link: 2 })).toBe("It was changed since, so Terminal left it as it is.");
    expect(termSeamRefusal(l, { ...now, running: true })).toBe("It was changed since, so Terminal left it as it is.");
  });

  it("keeps at most its cap of landings, oldest first out", () => {
    const landings = createTermLandings(2, "abc");
    const now: ShellNow = { front: true, accepting: true, fullscreen: false, running: false, secret: false, sent: 1, link: 1 };
    const a = landings.land("7", "a", now), b = landings.land("7", "b", now), c = landings.land("7", "c", now);
    expect(landings.get(a)).toBeUndefined();
    expect(landings.get(b)?.text).toBe("b");
    expect(landings.get(c)?.text).toBe("c");
    expect(landings.size).toBe(2);
  });
});
