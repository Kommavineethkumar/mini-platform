// @vitest-environment happy-dom
// Drop files to paste paths in a real pane: the real `LiveSession`, real xterm and the real `PtyLink`; only the WebSocket is
// a fake. Dragging over shows the cue, a drop hands the paths to the app, and the quoted paths reach the shell through the
// normal paste path: wrapped in bracketed paste when the shell asked for it, asked about when several lines would run, and
// never followed by Enter. With the Labs switch off the pane leaves drags alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveSession, type LiveHooks } from "../src/live";
import { PtyLink, type LinkSocket } from "../src/ptylink";
import { DEFAULTS, type TermSettings } from "../src/settings";
import { dropPlan, shellKind, type Dropped } from "../src/drop";

class FakeWs implements LinkSocket {
  binaryType = "blob"; readyState = 0;
  onopen: LinkSocket["onopen"] = null; onclose: LinkSocket["onclose"] = null; onerror: LinkSocket["onerror"] = null; onmessage: LinkSocket["onmessage"] = null;
  sent: unknown[] = [];
  send(d: unknown) { this.sent.push(d); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  recv(s: string) { this.onmessage?.({ data: new TextEncoder().encode(s).buffer }); }
  input(): string { return this.sent.filter((x): x is Uint8Array => x instanceof Uint8Array).map((x) => new TextDecoder().decode(x)).join(""); }
}

const flush = () => vi.advanceTimersByTimeAsync(20);

interface FakeTransfer { types: string[]; items: { kind: string }[]; files: File[]; dropEffect: string; getData(t: string): string }

function transfer(data: Record<string, string>, files: { name: string; path?: string }[] = []): FakeTransfer & { read: ReturnType<typeof vi.fn> } {
  const read = vi.fn();
  const fs = files.map((f) => Object.assign(Object.create({ text: read, arrayBuffer: read, stream: read, slice: read }), f) as unknown as File);
  return { read, types: [...(fs.length ? ["Files"] : []), ...Object.keys(data)], items: fs.map(() => ({ kind: "file" })), files: fs, dropEffect: "none", getData: (t) => data[t] ?? "" };
}

function fire(target: Element, type: string, dt: FakeTransfer | null, related: EventTarget | null = null): Event {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "dataTransfer", { value: dt });
  Object.defineProperty(e, "relatedTarget", { value: related });
  target.dispatchEvent(e);
  return e;
}

async function setup(opts: { on?: boolean; confirm?: boolean } = {}) {
  const ws = new FakeWs();
  const drops: { d: Dropped; id: string }[] = [];
  const asked: string[] = [];
  const hooks: LiveHooks = {
    onSelection() {}, onContextMenu() {}, onAskAgent() {}, onCopied() {}, onExit() {}, onFind() {}, onFindStep() {}, onZoom() {},
    onConfirmPaste: (text) => { asked.push(text); return Promise.resolve(opts.confirm ?? false); }, onLink() {},
    onDropped: (d, id) => { drops.push({ d, id }); },
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const settings: TermSettings = { ...DEFAULTS, renderer: "dom", labsTermDrop: opts.on ?? true };
  const session = new LiveSession(host, { dark: true, settings, os: "mac", hooks });
  session.show();
  session.bind("7", new PtyLink("ws://host/api/v1/ws/pty/7", () => ws));
  ws.open();
  ws.recv("~/app $ ");
  await flush();
  /** The app's part (App.tsx `dropInto`): plan for the session's shell, paste through the normal path. */
  const pasteDrop = async (d: Dropped, shell = "/bin/zsh") => {
    const plan = dropPlan(d, shellKind(shell, "mac"));
    const ok = plan.text ? await session.pasteText(plan.text) : false;
    await flush();
    return { ok, plan };
  };
  const canvas = () => session.el.querySelector(".xterm-screen") ?? session.el;
  const first = (): Dropped => { const d = drops[0]?.d; if (!d) throw new Error("nothing was dropped"); return d; };
  return { session, ws, host, drops, asked, settings, pasteDrop, canvas, first };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

describe("dropping files on a live pane", () => {
  it("shows the cue while a file is dragged over and takes it away when the drag leaves", async () => {
    const t = await setup();
    const dt = transfer({}, [{ name: "release notes.txt", path: "/Users/sam/Docs/release notes.txt" }]);
    const over = fire(t.canvas(), "dragover", dt);
    expect(over.defaultPrevented).toBe(true);
    expect(dt.dropEffect).toBe("copy");
    expect(t.session.dropCueLabel).toBe("Drop to paste path");
    expect(t.session.el.querySelector(".drop-cue")?.getAttribute("aria-hidden")).toBe("true");
    fire(t.canvas(), "dragleave", dt, t.session.el); // moving inside the pane keeps it
    expect(t.session.dropCueLabel).toBe("Drop to paste path");
    fire(t.canvas(), "dragleave", dt, document.body);
    expect(t.session.dropCueLabel).toBeNull();
    fire(t.canvas(), "dragover", transfer({}, [{ name: "a" }, { name: "b" }]));
    expect(t.session.dropCueLabel).toBe("Drop to paste paths");
    t.session.dispose();
  });

  it("clears the hover cue when a pane hides and returns without another drag event", async () => {
    const t = await setup();
    const hover: FakeTransfer = { types: ["Files"], items: [], files: [], dropEffect: "none", getData: vi.fn(() => "") };
    try {
      // Control: regular leave clears the cue, with no drop or transfer data read.
      fire(t.canvas(), "dragover", hover);
      expect(t.session.dropCueLabel).toBe("Drop to paste path");
      fire(t.canvas(), "dragleave", hover, document.body);
      expect(t.session.dropCueLabel).toBeNull();

      // Hiding the pane interrupts the hover without delivering a Leave or Drop to its element.
      fire(t.canvas(), "dragover", hover);
      expect(t.session.dropCueLabel).toBe("Drop to paste path");
      t.session.hide();
      expect(t.session.shown).toBe(false);
      t.session.show();
      await flush();
      expect(t.session.shown).toBe(true);
      expect(hover.getData).not.toHaveBeenCalled();
      expect(t.drops).toEqual([]);
      expect(t.ws.input()).toBe("");
      expect(t.session.dropCueLabel).toBeNull();

      // A new hover still shows the cue until it leaves normally.
      fire(t.canvas(), "dragover", hover);
      expect(t.session.dropCueLabel).toBe("Drop to paste path");
      fire(t.canvas(), "dragleave", hover, document.body);
      expect(t.session.dropCueLabel).toBeNull();
    } finally {
      t.session.dispose();
    }
  });

  it("a drop hands the paths to the app without reading the files, and the quoted paths go in without Enter", async () => {
    const t = await setup();
    const dt = transfer({}, [{ name: "release notes.txt", path: "/Users/sam/Docs/release notes.txt" }, { name: "a.txt", path: "/tmp/a.txt" }]);
    fire(t.canvas(), "dragover", dt);
    const drop = fire(t.canvas(), "drop", dt);
    expect(drop.defaultPrevented).toBe(true);
    expect(t.session.dropCueLabel).toBeNull();
    expect(t.drops).toEqual([{ d: { paths: ["/Users/sam/Docs/release notes.txt", "/tmp/a.txt"], skipped: 0, text: null }, id: "7" }]);
    expect(dt.read).not.toHaveBeenCalled();
    const r = await t.pasteDrop(t.first());
    expect(r.ok).toBe(true);
    expect(t.ws.input()).toBe("'/Users/sam/Docs/release notes.txt' /tmp/a.txt");
    expect(t.ws.input()).not.toMatch(/[\r\n]/);
    t.session.dispose();
  });

  it("goes through bracketed paste when the shell turned it on", async () => {
    const t = await setup();
    t.ws.recv("\x1b[?2004h"); await flush();
    await t.pasteDrop({ paths: ["/Users/sam/Café/日本語 file.txt"], skipped: 0, text: null });
    expect(t.ws.input()).toBe("\x1b[200~'/Users/sam/Café/日本語 file.txt'\x1b[201~");
    t.session.dispose();
  });

  it("quotes for the session's own shell", async () => {
    const t = await setup();
    await t.pasteDrop({ paths: ["/tmp/it's here"], skipped: 0, text: null }, "/opt/homebrew/bin/fish");
    expect(t.ws.input()).toBe("'/tmp/it\\'s here'");
    t.session.dispose();
  });

  it("dropped text keeps the paste safety: several lines are asked about first", async () => {
    const t = await setup({ confirm: false });
    const dt = transfer({ "text/plain": "echo one\necho two\n" });
    expect(fire(t.canvas(), "dragover", dt).defaultPrevented).toBe(true);
    expect(t.session.dropCueLabel).toBe("Drop to paste text");
    fire(t.canvas(), "drop", dt);
    const d = t.first();
    expect(d).toEqual({ paths: [], skipped: 0, text: "echo one\necho two\n" });
    const r = await t.pasteDrop(d);
    expect(t.asked).toEqual(["echo one\necho two\n"]);
    expect(r.ok).toBe(false);
    expect(t.ws.input()).toBe(""); // declined: nothing reached the shell
    t.session.dispose();
  });

  it("a file the engine gives no path for pastes nothing", async () => {
    const t = await setup();
    const dt = transfer({}, [{ name: "photo.png" }]);
    fire(t.canvas(), "drop", dt);
    const r = await t.pasteDrop(t.first());
    expect(r.plan).toEqual({ text: null, note: "Nothing pasted: that has no file path on this computer" });
    expect(t.ws.input()).toBe("");
    expect(dt.read).not.toHaveBeenCalled();
    t.session.dispose();
  });

  it("with the Labs switch off, drags are left alone; turning it off takes the cue away", async () => {
    const t = await setup({ on: false });
    const dt = transfer({}, [{ name: "a.txt", path: "/tmp/a.txt" }]);
    expect(fire(t.canvas(), "dragover", dt).defaultPrevented).toBe(false);
    expect(t.session.dropCueLabel).toBeNull();
    expect(fire(t.canvas(), "drop", dt).defaultPrevented).toBe(false);
    expect(t.drops).toEqual([]);
    t.session.apply({ ...t.settings, labsTermDrop: true });
    fire(t.canvas(), "dragover", dt);
    expect(t.session.dropCueLabel).toBe("Drop to paste path");
    t.session.apply({ ...t.settings, labsTermDrop: false });
    expect(t.session.dropCueLabel).toBeNull();
    t.session.dispose();
  });

  it("ignores drags that carry nothing to paste, such as a pane from the desk", async () => {
    const t = await setup();
    const dt = transfer({ "application/x-mini-desk-pane": "{}" });
    expect(fire(t.canvas(), "dragover", dt).defaultPrevented).toBe(false);
    expect(fire(t.canvas(), "drop", dt).defaultPrevented).toBe(false);
    expect(t.drops).toEqual([]);
    t.session.dispose();
  });

  it("stops listening once disposed", async () => {
    const t = await setup();
    const el = t.session.el;
    t.session.dispose();
    const dt = transfer({}, [{ name: "a.txt", path: "/tmp/a.txt" }]);
    expect(fire(el, "dragover", dt).defaultPrevented).toBe(false);
    fire(el, "drop", dt);
    expect(t.drops).toEqual([]);
    expect(t.session.accepting).toBe(false);
  });
});
