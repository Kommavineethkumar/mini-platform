// Kin in Notes (sidebar.html#kin, "Kin crosses apps"): the shell's word on the switch, which note a followed link names, and
// how the hand-off to the Browser answers. Pure parts; the view is in kinLinks.ui.test.tsx.
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", () => ({ mini: { on: () => () => {}, intents: { send: vi.fn() }, ui: { toastError: vi.fn() } } }));
import { KIN_COMMAND, isWebLink, kinLab, kinRowOf, openFromNote, watchKin } from "../src/kinLinks";
import type { Note } from "../src/core";

const note = (id: string, extra: Partial<Note> = {}): Note => ({ id, text: `${id}\nbody`, pinned: true, createdAt: 1, updatedAt: 1_000, ...extra });

afterEach(() => { kinLab.set(false); });

describe("the shell's word on Kin", () => {
  it("follows labs.kin and nothing else", () => {
    let cb: ((c: { name: string; args?: unknown }) => void) | undefined;
    const off = watchKin({ on: ((_ev: string, fn: typeof cb) => { cb = fn; return () => { cb = undefined; }; }) as never });
    const seen: boolean[] = [];
    const unsub = kinLab.subscribe((v) => seen.push(v));
    cb?.({ name: "baton.state", args: { on: true } });
    expect(kinLab.on).toBe(false);
    cb?.({ name: KIN_COMMAND, args: { on: true } });
    expect(kinLab.on).toBe(true);
    cb?.({ name: KIN_COMMAND, args: { on: "yes" } }); // only a real true turns it on
    expect(kinLab.on).toBe(false);
    expect(seen).toEqual([true, false]);
    unsub(); off();
    expect(cb).toBeUndefined();
  });
});

describe("which note a link names", () => {
  it("a pinned note that has a sidebar row names itself", () => {
    expect(kinRowOf("a", [note("a"), note("b", { pinned: false })])).toBe("a");
  });

  it("an unpinned note, a note in Trash or one missing names nothing", () => {
    const notes = [note("a", { pinned: false }), note("t", { trashedAt: 5 }), note("p")];
    expect(kinRowOf("a", notes)).toBeUndefined();
    expect(kinRowOf("t", notes)).toBeUndefined();
    expect(kinRowOf("gone", notes)).toBeUndefined();
  });

  it("a pinned note past the fifty the sidebar lists names nothing, since it has no row", () => {
    const many = Array.from({ length: 51 }, (_, i) => note(`n${i}`, { updatedAt: 10_000 - i }));
    expect(kinRowOf("n49", many)).toBe("n49");
    expect(kinRowOf("n50", many)).toBeUndefined();
  });

  it("only web links go to the Browser; mail links open as before", () => {
    expect(isWebLink("https://docs.example/ring")).toBe(true);
    expect(isWebLink("HTTP://x.example")).toBe(true);
    expect(isWebLink("mailto:sam@example.com")).toBe(false);
  });
});

describe("the hand-off", () => {
  const deps = () => ({ send: vi.fn(), openPlain: vi.fn(), say: vi.fn() });

  it("sends open.url with the url and the note's row, ids only", async () => {
    const d = deps(); d.send.mockResolvedValue({ ok: true, handler: "dev.mini.browser", status: "ok" });
    await openFromNote("https://docs.example/ring", "n_1", d);
    expect(d.send).toHaveBeenCalledWith({ intent: "open.url", data: { url: "https://docs.example/ring", kinFrom: "n_1" } });
    expect(d.openPlain).not.toHaveBeenCalled();
    expect(d.say).not.toHaveBeenCalled();
  });

  it("with no app to take it, opens as a plain link would", async () => {
    const d = deps(); d.send.mockResolvedValue({ ok: false, handler: null, status: "none", error: { code: "not_found", message: "No installed app handles this." } });
    await openFromNote("https://docs.example/ring", "n_1", d);
    expect(d.openPlain).toHaveBeenCalledWith("https://docs.example/ring");
    expect(d.say).not.toHaveBeenCalled();
  });

  it("a cancelled chooser opens nothing; another refusal is said in one line", async () => {
    const d = deps(); d.send.mockResolvedValue({ ok: false, handler: null, status: "cancelled" });
    await openFromNote("https://docs.example/ring", "n_1", d);
    expect(d.openPlain).not.toHaveBeenCalled();
    expect(d.say).not.toHaveBeenCalled();
    d.send.mockResolvedValue({ ok: false, handler: null, status: "denied", error: { code: "denied", message: "Opening links is turned off." } });
    await openFromNote("https://docs.example/ring", "n_1", d);
    expect(d.openPlain).not.toHaveBeenCalled();
    expect(d.say).toHaveBeenCalledWith("Opening links is turned off.");
  });
});
