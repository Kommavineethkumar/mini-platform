// Browser pop-outs answer warm deliveries over BroadcastChannel("mini.shell.pops"), which every shell of the origin
// hears. A refusal must be reported only by the shell that sent that delivery, once.
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const peers = new Set<FakeChannel>();
class FakeChannel {
  onmessage?: (ev: { data: unknown }) => void;
  constructor(readonly name: string) { peers.add(this); }
  postMessage(data: unknown) {
    const snapshot = structuredClone(data);
    for (const p of peers) if (p !== this && p.name === this.name) p.onmessage?.({ data: snapshot });
  }
  close() { peers.delete(this); }
}

beforeAll(() => {
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  vi.stubGlobal("window", { location: { search: "" } });
});
afterAll(() => { vi.unstubAllGlobals(); });

it("reports a popup's refusal only in the shell whose delivery it answers, and only once", async () => {
  const pw = await import("./popWindows");
  const refused = vi.fn();
  pw.setWebPopRefusalHandler(refused);
  pw.discoverPopWindows(); // this shell's channel
  // The popup (another window) and an unrelated shell of the same origin, as raw channel ends.
  const popup = new FakeChannel("mini.shell.pops");
  const otherShell = new FakeChannel("mini.shell.pops");
  const delivered: Record<string, unknown>[] = [];
  popup.onmessage = (ev) => { const m = ev.data as Record<string, unknown>; if (m.type === "deliver") delivered.push(m); };
  popup.postMessage({ type: "alive", windowKey: "wk1", appId: "dev.mini.browser", viewId: "main" });

  const live = pw.findPopInstance("wk1", "dev.mini.browser", "main");
  expect(live?.kind).toBe("web");
  const handle = (live as { win: { __MINI_SHELL__?: { popParams?: (p: unknown) => boolean } } }).win;
  expect(handle.__MINI_SHELL__?.popParams?.({ tabId: "t" })).toBe(true);
  expect(delivered).toHaveLength(1);
  const nonce = delivered[0].nonce as string;

  // Another shell's delivery was refused: not ours, so nothing is said here.
  otherShell.postMessage({ type: "delivered", nonce: "d-someone-else", windowKey: "wk1", ok: false });
  expect(refused).not.toHaveBeenCalled();
  // Ours was refused: said once, even if the answer is heard twice.
  popup.postMessage({ type: "delivered", nonce, windowKey: "wk1", ok: false, error: "Could not deliver to this window: too many pending requests." });
  popup.postMessage({ type: "delivered", nonce, windowKey: "wk1", ok: false });
  expect(refused).toHaveBeenCalledTimes(1);
  expect(refused).toHaveBeenCalledWith("Could not deliver to this window: too many pending requests.");
  // An accepted delivery says nothing.
  handle.__MINI_SHELL__!.popParams!({ tabId: "u" });
  popup.postMessage({ type: "delivered", nonce: delivered[1].nonce, windowKey: "wk1", ok: true });
  expect(refused).toHaveBeenCalledTimes(1);
});
