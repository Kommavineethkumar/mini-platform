// @vitest-environment happy-dom
// The shell socket's `events.sub` (crates/mini-host/src/ws.rs) and binary `webview.frame`s on it (`?frames=binary`):
// the socket leaves out only the high-rate types neither the shell nor any frame here reads, and a binary frame goes
// only to its page's app, transferred to the last recipient.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SHELL_UNREAD_TYPES, forwardHostBinary, forwardHostEvent, markReady, registerFrame, shellEventTopics, shellTopics, wireFramePage } from "./bridge";

const HOST = "http://127.0.0.1:7410";
const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
const say = (source: Window, data: unknown) => { window.dispatchEvent(new MessageEvent("message", { data, source: source as unknown as MessageEventSource, origin: "null" })); };
const flush = () => new Promise<void>((r) => queueMicrotask(r));

const regs: { unregister(): void }[] = [];
function frame(appId = "dev.test.app", itemId = "i1") {
  const win = fakeWin();
  const r = registerFrame({
    itemId, appId, win, hostOrigin: HOST,
    handler(msg) {
      if (msg.type === "events.sub") r.ctx.eventSubs = new Set(msg.types);
      if (msg.type === "hello") r.ctx.eventSubs.clear();
    },
  });
  regs.push(r);
  return { ...r, win, sub: (...types: string[]) => say(win, { mini: 1, type: "events.sub", types }) };
}
afterEach(() => { for (const r of regs.splice(0)) r.unregister(); vi.restoreAllMocks(); });

function wireFrame(id: string): ArrayBuffer {
  const idBytes = new TextEncoder().encode(id);
  const b = new Uint8Array(36 + idBytes.length + 2);
  b.set([0x4d, 0x57, 0x46, 0x31, 1, 0, idBytes.length, 0]);
  b.set(idBytes, 36);
  return b.buffer;
}

describe("shell event topics", () => {
  it("leaves out the unread types until a frame subscribes to one, and keeps everything for a frame that wants all", () => {
    expect(shellEventTopics()).toEqual({ types: ["*"], except: [...SHELL_UNREAD_TYPES] });
    const a = frame("dev.a", "a");
    a.sub("storage.changed", "apps.changed");
    expect(shellEventTopics().except).not.toContain("storage.changed");
    expect(shellEventTopics().except).toContain("webview.frame");
    // A frame subscribed to frames needs its pages' `webview.event`s too: they name a page's app.
    const b = frame("dev.b", "b");
    b.sub("webview.frame");
    expect(shellEventTopics().except).toEqual(SHELL_UNREAD_TYPES.filter((t) => !["storage.changed", "webview.frame", "webview.event"].includes(t)));
    b.sub("*");
    expect(shellEventTopics()).toEqual({ types: ["*"] });
    b.unregister();
    a.unregister();
    expect(shellEventTopics()).toEqual({ types: ["*"], except: [...SHELL_UNREAD_TYPES] });
  });

  it("tells watchers once per task, only when the topics changed: subscribe, reload, removal", async () => {
    const watcher = vi.fn();
    const stop = shellTopics.watch(watcher);
    const a = frame();
    a.sub("app.event");
    a.sub("app.event", "toast");
    await flush();
    expect(watcher).toHaveBeenCalledTimes(1);
    a.sub("toast", "app.event");
    await flush();
    expect(watcher).toHaveBeenCalledTimes(1);
    say(a.win, { mini: 1, type: "hello" }); // a new document starts with no subscriptions
    await flush();
    expect(watcher).toHaveBeenCalledTimes(2);
    a.sub("*");
    await flush();
    a.unregister();
    await flush();
    expect(watcher).toHaveBeenCalledTimes(4);
    stop();
  });

  it("names no type the shell's own code reads (those must keep reaching the shell)", () => {
    // engine.progress is read on Settings' own socket (pages/settings/engineLive.ts), which asks for no topics.
    const allowed = new Map([["engine.progress", ["pages/settings/engine.tsx", "pages/settings/engineLive.ts"]]]);
    const root = join(__dirname, "..");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) { if (n !== "tests") walk(p); }
        else if (/\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) && !p.endsWith(join("frame", "bridge.ts"))) files.push(p);
      }
    };
    walk(root);
    const readers: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      const rel = f.slice(root.length + 1);
      for (const t of SHELL_UNREAD_TYPES) if (src.includes(`"${t}"`) && !allowed.get(t)?.includes(rel)) readers.push(`${rel}: ${t}`);
    }
    expect(readers).toEqual([]);
  });
});

describe("binary frames from the shell socket", () => {
  it("reads the page id from the MWF1 header", () => {
    expect(wireFramePage(wireFrame("page-7"))).toBe("page-7");
    expect(wireFramePage(new Uint8Array(40).buffer)).toBeNull();
    expect(wireFramePage(new Uint8Array(3).buffer)).toBeNull();
  });

  it("sends a frame only to its page's app's subscribed, ready frames, transferring the buffer to the last of them", () => {
    const one = frame("dev.mini.browser", "one");
    const two = frame("dev.mini.browser", "two");
    const unsubscribed = frame("dev.mini.browser", "three");
    const otherApp = frame("dev.other", "four");
    for (const f of [one, two, unsubscribed, otherApp]) markReady(f.ctx);
    one.sub("webview.frame");
    two.sub("webview.frame");
    otherApp.sub("webview.frame");

    // Unknown page: nobody gets it.
    forwardHostBinary(wireFrame("p1"));
    expect(one.win.postMessage).not.toHaveBeenCalled();

    forwardHostEvent({ type: "webview.event", at: 1, id: "p1", appId: "dev.mini.browser", event: "loaded" });
    const buf = wireFrame("p1");
    forwardHostBinary(buf);
    const [m1, , t1] = one.win.postMessage.mock.calls.at(-1) ?? [];
    const [m2, , t2] = two.win.postMessage.mock.calls.at(-1) ?? [];
    expect(m1).toMatchObject({ mini: 1, type: "host.frame" });
    expect(new Uint8Array(m1.data)).toEqual(new Uint8Array(buf));
    expect(m1.data).not.toBe(buf);
    expect(t1).toEqual([m1.data]);
    expect(m2.data).toBe(buf);
    expect(t2).toEqual([buf]);
    expect(unsubscribed.win.postMessage).not.toHaveBeenCalled();
    expect(otherApp.win.postMessage.mock.calls.some(([m]) => m.type === "host.frame")).toBe(false);
  });
});
