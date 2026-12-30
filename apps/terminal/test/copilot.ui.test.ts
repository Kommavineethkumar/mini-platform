// @vitest-environment happy-dom
// Co-pilot terminal in a real pane: the real `LiveSession`, real xterm and the real `PtyLink`; only the WebSocket is a fake,
// and the "shell" is this test echoing what was typed. The ghost appears after the echo, → fills it in as typed keys (never
// Enter), and the pane shows nothing with the Labs switch off, in a full-screen program or at a password prompt.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveSession, type LiveHooks } from "../src/live";
import { PtyLink, type LinkSocket } from "../src/ptylink";
import { DEFAULTS, type TermSettings } from "../src/settings";
import { CopilotOverlay, ghostParts, hintLead, typedMark } from "../src/copilotOverlay";
import { copilotView } from "../src/copilot";

class FakeWs implements LinkSocket {
  binaryType = "blob"; readyState = 0;
  onopen: LinkSocket["onopen"] = null; onclose: LinkSocket["onclose"] = null; onerror: LinkSocket["onerror"] = null; onmessage: LinkSocket["onmessage"] = null;
  sent: unknown[] = [];
  send(d: unknown) { this.sent.push(d); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  drop() { this.readyState = 3; this.onclose?.(); }
  recv(s: string) { this.onmessage?.({ data: new TextEncoder().encode(s).buffer }); }
  input(): string[] { return this.sent.filter((x): x is Uint8Array => x instanceof Uint8Array).map((x) => new TextDecoder().decode(x)); }
}

const flush = () => vi.advanceTimersByTimeAsync(20);
const RIGHT = "\x1b[C";

async function setup(opts: { on?: boolean; history?: string[]; cover?: boolean } = {}) {
  const ws = new FakeWs();
  const open = () => new PtyLink("ws://host/api/v1/ws/pty/7", () => ws);
  const commands: string[] = [];
  const history = opts.history ?? ["git status --short"];
  const hooks: LiveHooks = {
    onSelection() {}, onContextMenu() {}, onAskAgent() {}, onCopied() {}, onExit() {}, onFind() {}, onFindStep() {}, onZoom() {},
    onConfirmPaste: () => Promise.resolve(true), onLink() {},
    onCommand: (line) => { commands.push(line); },
    copilotHistory: () => history,
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const settings: TermSettings = { ...DEFAULTS, renderer: "dom", labsCopilot: opts.on ?? true, labsCoverSecrets: opts.cover ?? false };
  const session = new LiveSession(host, { dark: true, settings, os: "mac", hooks });
  session.show();
  session.bind("7", open());
  ws.open();
  ws.recv("~/app $ ");
  await flush();
  /** Type keys, and let the "shell" echo the printable ones. */
  const type = async (s: string, echo = s) => { session.term.input(s, true); if (echo) ws.recv(echo); await flush(); };
  const ghost = () => host.querySelector(".copilot-ghost")?.textContent ?? null;
  const hint = () => host.querySelector(".copilot-why")?.textContent ?? null;
  return { session, ws, host, type, ghost, hint, commands, settings };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

describe("co-pilot in a live pane", () => {
  it("with secrets covered, does not write one in grey beside the covers", async () => {
    const history = ["gh auth login ghp_abcdefghijklmnopqrstuvwxyz0123456789"];
    const open = await setup({ history });
    await open.type("gh a");
    expect(open.ghost()).toContain("ghp_");
    const covered = await setup({ history, cover: true });
    await covered.type("gh a");
    expect(covered.ghost()).toBeNull();
    const plain = await setup({ cover: true });
    await plain.type("git s");
    expect(plain.ghost()).toBe("tatus --short");
  });
  it("shows a ghost from history after the echo, with what it does", async () => {
    const t = await setup();
    await t.type("git");
    expect(t.session.copilotState).toMatchObject({ typed: "git", ghost: " status --short", source: "history" });
    expect(t.ghost()).toBe(" status --short");
    expect(t.hint()).toContain("From your history:");
    expect(t.hint()).toContain("Shows which files changed");
    t.session.dispose();
  });

  it("→ fills the suggestion in as typed text and never presses Enter; Enter stays the person's", async () => {
    const t = await setup();
    await t.type("git");
    t.session.term.input(RIGHT, true);
    await flush();
    expect(t.ws.input()).toEqual(["git", " status --short"]);
    expect(t.ws.input().join("")).not.toMatch(/[\r\n]/);
    expect(t.commands).toEqual([]);
    t.ws.recv(" status --short"); await flush();
    expect(t.ghost()).toBeNull(); // nothing more to suggest: the overlay is gone
    await t.type("\r", "\r\n~/app $ ");
    expect(t.commands).toEqual(["git status --short"]); // the followed line stayed exact after accepting
    t.session.dispose();
  });

  it("→ without a ghost is the shell's own arrow key", async () => {
    const t = await setup({ history: [] });
    await t.type("frob");
    expect(t.session.copilotState).toBeNull();
    t.session.term.input(RIGHT, true);
    expect(t.ws.input()).toEqual(["frob", RIGHT]);
    t.session.dispose();
  });

  it("marks a destructive suggestion and warns in the line under it", async () => {
    const t = await setup({ history: ["rm -rf dist/old"] });
    await t.type("rm");
    expect(t.ghost()).toBe(" -rf dist/old");
    expect(t.host.querySelector(".copilot-ghost .rk")?.textContent).toBe("-rf");
    expect(t.host.querySelector(".copilot")?.classList.contains("danger")).toBe(true);
    expect(t.hint()).toContain("Check this before Enter:");
    expect(t.hint()).toContain("cannot be undone");
    t.session.dispose();
  });

  it("waits for the echo: nothing is drawn where the screen does not show what was typed", async () => {
    const t = await setup();
    await t.type("git", "");
    expect(t.session.copilotState).toBeNull();
    t.ws.recv("git"); await flush();
    expect(t.session.copilotState).not.toBeNull();
    t.session.dispose();
  });

  it("shows nothing with the Labs switch off, and follows the switch", async () => {
    const t = await setup({ on: false });
    await t.type("git");
    expect(t.session.copilotState).toBeNull();
    expect(t.host.querySelector(".copilot")).toBeNull();
    t.session.term.input(RIGHT, true);
    expect(t.ws.input()).toEqual(["git", RIGHT]);
    t.session.apply({ ...t.settings, labsCopilot: true });
    expect(t.ghost()).toBeNull(); // the arrow already made the line unfollowable
    await t.type("\x15", ""); // Ctrl+U: a fresh line
    t.ws.recv("\r\x1b[K~/app $ "); await flush();
    await t.type("git");
    expect(t.ghost()).toBe(" status --short");
    t.session.apply({ ...t.settings, labsCopilot: false });
    expect(t.host.querySelector(".copilot")).toBeNull();
    t.session.dispose();
  });

  it("shows nothing in a full-screen program, after Tab completion, or at a password prompt", async () => {
    const t = await setup();
    await t.type("git\t", "git");
    expect(t.session.copilotState).toBeNull(); // the shell's completion: the line can't be followed
    await t.type("\x03", "^C\r\n~/app $ ");
    t.ws.recv("\x1b[?1049h"); await flush(); // vim, less: the alternate screen
    await t.type("git");
    expect(t.session.copilotState).toBeNull();
    t.ws.recv("\x1b[?1049l"); await flush();
    t.session.dispose();
    const p = await setup({ history: ["git status"] });
    p.ws.recv("\r\nPassword: "); await flush();
    await p.type("git", "git"); // even if it were echoed
    expect(p.session.copilotState).toBeNull();
    p.session.dispose();
  });

  it("goes away when the pane is hidden", async () => {
    const t = await setup();
    await t.type("git");
    expect(t.ghost()).not.toBeNull();
    t.session.hide();
    expect(t.host.querySelector(".copilot")).toBeNull();
    t.session.dispose();
  });
});

describe("the overlay's pieces", () => {
  const v = copilotView("rm", ["rm -rf dist/old"], { before: "$ rm", after: "", room: 70 })!;
  it("splits the ghost around the risky part", () => {
    expect(ghostParts(v)).toEqual([{ text: " ", risky: false }, { text: "-rf", risky: true }, { text: " dist/old", risky: false }]);
    expect(ghostParts({ ...v, ghost: "" })).toEqual([]);
  });
  it("marks the risky part inside what was typed, in cells before the cursor", () => {
    const typed = copilotView("rm -rf x", [], { before: "$ rm -rf x", after: "", room: 70 })!;
    expect(typedMark(typed, 10)).toEqual({ col: 5, width: 3 });
    expect(typedMark(v, 4)).toBeNull(); // the risky part is in the ghost, not in what was typed
  });
  it("leads with a check for danger and says where a suggestion came from", () => {
    expect(hintLead(v)).toBe("Check this before Enter:");
    expect(hintLead({ ...v, risk: null, source: "catalogue" })).toBe("Suggestion:");
  });
  it("sets every text as text, never as markup", () => {
    const host = document.createElement("div");
    const o = new CopilotOverlay(host);
    const evil = copilotView("ec", ["echo <img src=x onerror=alert(1)>"], { before: "$ ec", after: "", room: 70 })!;
    o.render(evil, { left: 0, top: 0, cellW: 8, cellH: 16, cursorX: 4, cursorY: 0, rows: 24, fontFamily: "monospace", fontSize: 13 });
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector(".copilot-ghost")!.textContent).toBe("ho <img src=x onerror=alert(1)>");
    expect((host.querySelector(".copilot-ghost") as HTMLElement).style.left).toBe("32px");
    expect((host.querySelector(".copilot-why") as HTMLElement).style.top).toBe("16px");
    o.render(null, null);
    expect(host.children.length).toBe(0);
  });
});
