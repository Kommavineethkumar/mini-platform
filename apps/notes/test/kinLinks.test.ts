// Kin in Notes (sidebar.html#kin, "Kin crosses apps"): the shell's word on the switch, which note a followed link names, and
// how the hand-off to the Browser answers. Pure parts; the view is in kinLinks.ui.test.tsx.
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", () => ({ mini: { on: () => () => {}, intents: { send: vi.fn() }, ui: { toastError: vi.fn() } } }));
import { KIN_COMMAND, isWebLink, kinLab, kinRowOf, openFromNote, watchKin, webLinkAt } from "../src/kinLinks";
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

describe("the link under the caret in the write view", () => {
  const at = (text: string, needle: string, d = 0) => text.indexOf(needle) + d;

  it("finds a bare address anywhere on it, its ends included", () => {
    const t = "Queue notes\nsee https://docs.example/fsync now";
    expect(webLinkAt(t, at(t, "https"))).toBe("https://docs.example/fsync");
    expect(webLinkAt(t, at(t, "fsync", 2))).toBe("https://docs.example/fsync");
    expect(webLinkAt(t, at(t, " now"))).toBe("https://docs.example/fsync");
    expect(webLinkAt(t, at(t, "now", 1))).toBeUndefined();
    expect(webLinkAt(t, at(t, "see"))).toBeUndefined();
    expect(webLinkAt(t, 2)).toBeUndefined();
  });

  it("leaves off the punctuation that ends the sentence, and a closing paren only when unbalanced", () => {
    expect(webLinkAt("go to https://a.example/x.", 10)).toBe("https://a.example/x");
    expect(webLinkAt("(see https://a.example/x)!", 8)).toBe("https://a.example/x");
    expect(webLinkAt("it's https://a.example/x', ok", 8)).toBe("https://a.example/x");
    expect(webLinkAt("https://en.example/wiki/Foo_(bar);", 3)).toBe("https://en.example/wiki/Foo_(bar)");
    expect(webLinkAt("https://a.example/x?", 3)).toBe("https://a.example/x");
  });

  it("leaves square-bracket prose outside the address but keeps balanced brackets in it", () => {
    const url = "https://notes.invalid/draft";
    const bracketed = `See ([${url}]).`;
    expect(webLinkAt(bracketed, at(bracketed, "draft", 1))).toBe(url);
    expect(webLinkAt(bracketed, at(bracketed, "]") + 1)).toBeUndefined();
    const balanced = "https://notes.invalid/draft?tag[note]";
    expect(webLinkAt(`See [${balanced}].`, 10)).toBe(balanced);
  });

  it("a [label](url) answers its url, on the label or the address", () => {
    const t = "See [ring buffers](https://docs.example/ring) and more";
    expect(webLinkAt(t, at(t, "ring buffers", 3))).toBe("https://docs.example/ring");
    expect(webLinkAt(t, at(t, "docs", 1))).toBe("https://docs.example/ring");
    expect(webLinkAt(t, at(t, "["))).toBe("https://docs.example/ring");
    expect(webLinkAt(t, at(t, " and") + 1)).toBeUndefined();
    expect(webLinkAt("[x](https://a.example/c)d", 25)).toBeUndefined();
  });

  it("mail links and other schemes answer nothing", () => {
    expect(webLinkAt("Mail [Sam](mailto:sam@example.com).", 7)).toBeUndefined();
    expect(webLinkAt("Mail [Sam](mailto:sam@example.com).", 15)).toBeUndefined();
    expect(webLinkAt("ftp://a.example/x and file:///etc", 4)).toBeUndefined();
    expect(webLinkAt("mailto:sam@example.com", 4)).toBeUndefined();
  });

  it("stays on the caret's own line and answers nothing out of range", () => {
    const t = "https://a.example/one\nplain";
    expect(webLinkAt(t, at(t, "plain"))).toBeUndefined();
    expect(webLinkAt(t, -1)).toBeUndefined();
    expect(webLinkAt(t, t.length + 1)).toBeUndefined();
    expect(webLinkAt("", 0)).toBeUndefined();
  });
});
