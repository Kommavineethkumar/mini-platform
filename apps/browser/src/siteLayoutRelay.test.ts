import { describe, expect, it, vi } from "vitest";
import type { LayoutEditFromApp } from "@mini/types/layoutEdit";
import { PageEditRelay } from "./siteLayoutRelay";
import { slotName, stopScript } from "./siteLayout";
import { runScript } from "./core/testScript";

const setURL = (u: string) => (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(u);
/** The desktop's eval, in this test's document (happy-dom stands in for the page's main world). */
const evalPage = async (s: string) => runScript(`(\n${s}\n)`);
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };

/** A stand-in for the runtime's IIFE: records what it is handed, sends what the test tells it to. */
const FAKE_RUNTIME = `globalThis.miniLayoutEdit={createLayoutEditRuntime:function(o){var w=globalThis.__fake={got:[],send:o.send,destroyed:false};
return {handle:function(m){w.got.push(m);if(m.type==='layoutEdit.select')o.send({type:'layoutEdit.selected',region:null});},destroy:function(){w.destroyed=true;}};}};`;
const fake = () => (globalThis as unknown as { __fake: { got: { type: string; overrides?: unknown }[]; send(m: unknown): void; destroyed: boolean } }).__fake;

function harness(o: { site?: string; source?: string } = {}) {
  const out: LayoutEditFromApp[] = [];
  const ends: string[] = [];
  let tick: (() => void) | null = null;
  let current: string | null = o.site ?? "example.com";
  const relay = new PageEditRelay({
    evalPage, site: o.site ?? "example.com", currentSite: () => current,
    runtimeSource: async () => o.source ?? FAKE_RUNTIME, emit: (m) => out.push(m), onEnd: (r) => ends.push(r),
    nonce: "abcdefghijklmnop1234", setInterval: (fn) => { tick = fn; return 1; }, clearInterval: () => { tick = null; },
  });
  return { relay, out, ends, poll: () => tick?.(), polling: () => !!tick, setCurrent: (s: string | null) => { current = s; } };
}

describe("PageEditRelay", () => {
  it("boots the runtime, says ready, relays both ways", async () => {
    setURL("https://example.com/page");
    delete (window as unknown as Record<string, unknown>)[slotName("abcdefghijklmnop1234")];
    const h = harness();
    h.relay.send({ type: "layoutEdit.enter", mode: "ghost", scope: { kind: "all" }, overrides: { "auto:main": { gap: 4 }, "composer": { gap: 1 }, "shell.dock": { hidden: true } } });
    expect(await h.relay.start()).toBe(true);
    await settle();
    expect(h.out[0]).toEqual({ type: "layoutEdit.ready", supported: true });
    // the queued enter went in, cut to the site's auto: regions
    expect(fake().got[0]).toMatchObject({ type: "layoutEdit.enter", overrides: { "auto:main": { gap: 4 } } });
    expect(Object.keys(fake().got[0].overrides as object)).toEqual(["auto:main"]);
    // an answer on the same call
    h.relay.send({ type: "layoutEdit.select" });
    await settle();
    expect(h.out.at(-1)).toEqual({ type: "layoutEdit.selected", region: null });
    // and what the runtime sends by itself comes back on a drain
    fake().send({ type: "layoutEdit.change", id: "auto:main", patch: { gap: 12 } });
    h.poll(); await settle();
    expect(h.out.at(-1)).toEqual({ type: "layoutEdit.change", id: "auto:main", patch: { gap: 12 } });
    h.relay.stop(); await settle();
    expect(fake().destroyed).toBe(true);
    expect((window as unknown as Record<string, unknown>)[slotName("abcdefghijklmnop1234")]).toBeUndefined();
    expect(h.polling()).toBe(false);
  });

  it("takes out the page runtime when the editor closes before its boot reply", async () => {
    setURL("https://example.com/page");
    const nonce = "pendingbootfixture001";
    let reply: () => void = () => {};
    const out: LayoutEditFromApp[] = [];
    const runner = vi.fn(evalPage).mockImplementationOnce(async (script) => {
      const result = await evalPage(script);
      await new Promise<void>(resolve => { reply = resolve; });
      return result;
    });
    const relay = new PageEditRelay({
      evalPage: runner, site: "example.com", currentSite: () => "example.com", runtimeSource: async () => FAKE_RUNTIME,
      emit: (m) => out.push(m), onEnd: () => {}, nonce,
    });
    const start = relay.start();
    try {
      await vi.waitFor(() => expect(fake()?.destroyed).toBe(false));
      const stop = relay.stop();
      reply();
      expect(await start).toBe(false);
      await stop;
      expect(fake().destroyed).toBe(true);
      expect(Object.hasOwn(window, slotName(nonce))).toBe(false);
      expect(out).toEqual([]);
    } finally { reply(); await evalPage(stopScript(nonce)); }
  });

  it("drops what a hostile page stuffs into the queue, keeps the rest", async () => {
    setURL("https://example.com/");
    const h = harness();
    await h.relay.start(); await settle();
    // The page's own script finds the slot (it is in the same world) and forges messages.
    const slot = (window as unknown as Record<string, { d(): unknown[] }>)[slotName("abcdefghijklmnop1234")];
    expect(slot).toBeTruthy();
    for (const m of [
      { type: "layoutEdit.key", combo: "Mod+Shift+E" }, { type: "layoutEdit.change", id: "shell.sidebar", patch: { hidden: true } },
      { type: "layoutEdit.key", combo: "Mod+Shift+L" }, // a page cannot toggle the Look panel either
      { type: "layoutEdit.change", id: "auto:x{}", patch: { gap: 1 } }, { type: "settings.open" }, { type: "layoutEdit.change", id: "auto:main", patch: { gap: 1e9 } },
    ]) fake().send(m);
    h.poll(); await settle();
    const after = h.out.slice(1);
    expect(after).toEqual([{ type: "layoutEdit.change", id: "auto:main", patch: { gap: 200 } }]);
    expect(h.relay.dropped).toBe(5);
    h.relay.stop();
  });

  it("ends when the page is at another site, and hands nothing over from it", async () => {
    setURL("https://example.com/");
    const h = harness();
    await h.relay.start(); await settle();
    fake().send({ type: "layoutEdit.change", id: "auto:main", patch: { gap: 3 } });
    setURL("https://evil.example/");
    h.poll(); await settle();
    expect(h.out).toEqual([{ type: "layoutEdit.ready", supported: true }]);
    expect(h.ends).toEqual(["the page left the site"]);
    expect(h.relay.active).toBe(false);
  });

  it("ends when the Browser's own record of the tab moved on, whatever the page says", async () => {
    setURL("https://example.com/");
    const h = harness();
    await h.relay.start(); await settle();
    h.setCurrent("other.org");
    fake().send({ type: "layoutEdit.change", id: "auto:main", patch: { gap: 3 } });
    h.poll(); await settle();
    expect(h.out.length).toBe(1);
    expect(h.ends.length).toBe(1);
  });

  it("does not start on a page at another site, or without a runtime", async () => {
    setURL("https://evil.example/");
    const a = harness({ source: FAKE_RUNTIME });
    expect(await a.relay.start()).toBe(false);
    expect(a.out).toEqual([]);
    setURL("https://example.com/");
    delete (window as unknown as Record<string, unknown>)[slotName("abcdefghijklmnop1234")];
    delete (globalThis as unknown as Record<string, unknown>).miniLayoutEdit;
    const b = harness({ source: "/* nothing */" });
    expect(await b.relay.start()).toBe(false);
    expect(b.ends.length).toBe(1);
  });

  it("slows down while idle, and ends when the page stops answering", async () => {
    setURL("https://example.com/");
    const intervals: number[] = [];
    let tickFn: (() => void) | null = null;
    let failing = false;
    const ends: string[] = [];
    const relay = new PageEditRelay({
      evalPage: async (s) => { if (failing) throw new Error("asleep"); return evalPage(s); }, site: "example.com", currentSite: () => "example.com",
      runtimeSource: async () => FAKE_RUNTIME, emit: () => {}, onEnd: (r) => ends.push(r), nonce: "qrstuvwxyz0123456789",
      pollMs: 100, idleMs: 700, setInterval: (fn, ms) => { tickFn = fn; intervals.push(ms); return intervals.length; }, clearInterval: () => {},
    });
    expect(await relay.start()).toBe(true);
    for (let i = 0; i < 12; i++) { tickFn!(); await settle(); }
    expect(intervals).toEqual([100, 700]);
    relay.send({ type: "layoutEdit.select" });
    await settle();
    expect(intervals.at(-1)).toBe(100);
    failing = true;
    for (let i = 0; i < 8; i++) { tickFn!(); await settle(); }
    expect(ends).toEqual(["the page stopped answering"]);
    expect(relay.active).toBe(false);
  });
});
