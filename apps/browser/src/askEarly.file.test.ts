// Labs, Ask from where it asked, round thirty-nine (askEarly.ts): a file chooser is looked for as it arrives too, with the page's
// own origin from the tab's address, and only for a web page.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "./core/types";
import type { FilePrompt } from "./core/prompts";
import type { AnchorArgs } from "./webview";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
vi.mock("./state", () => ({ settings }));
vi.mock("./webview", () => ({ wv: { answerPermission: vi.fn(async () => ({})) } }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true,
  mini: { kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] }, ui: { toast: vi.fn() }, on: () => () => {}, handle: () => {} },
}));

const E = await import("./askEarly");
const Live = await import("./live");

const element = { kind: "element", box: { x: 100, y: 200, w: 120, h: 32 }, name: "Upload photo", vw: 1000, vh: 600, armed: true };
const fileAsk = (extra: Partial<FilePrompt> = {}): FilePrompt => ({ kind: "file", requestId: "f1", wvId: "wv1", tabId: "t1", multiple: false, accept: [], at: Date.now(), ...extra });
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  E.resetAskEarlyForTests();
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  Live.prompts.value = [];
});

describe("a file chooser, as it arrives", () => {
  it("asks the engine with the page's own origin, without drawing, and keeps the control while the request waits", async () => {
    const engine = vi.fn(async (_t: string, _a: AnchorArgs) => element);
    const run = vi.fn(async () => null);
    const p = fileAsk();
    Live.prompts.value = [p];
    E.noteQueued(p, { run, engine, urlOf: () => "https://photos.example.com/album/1" });
    expect(engine.mock.calls[0]?.[1]).toMatchObject({ origin: "https://photos.example.com", draw: false });
    expect(await E.earlyAnchorOf("f1")).toMatchObject({ kind: "element", name: "Upload photo" });
    Live.prompts.value = [];
    await flush();
    expect(E.earlyAnchorOf("f1")).toBeUndefined();
  });

  it("looks for nothing on a page that is not a web page, or with the switch off", () => {
    const engine = vi.fn(async () => element);
    const run = vi.fn(async () => null);
    const p = fileAsk();
    Live.prompts.value = [p];
    E.noteQueued(p, { run, engine, urlOf: () => "mini://landing" });
    E.noteQueued(fileAsk({ requestId: "f2" }), { run, engine });
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    E.noteQueued(fileAsk({ requestId: "f3" }), { run, engine, urlOf: () => "https://photos.example.com/" });
    expect(engine).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect(E.earlyCount()).toBe(0);
  });

  it("an HTTP sign-in or a page dialog is still never looked for", () => {
    const engine = vi.fn(async () => element);
    const p = { kind: "dialog", requestId: "d1", wvId: "wv1", tabId: "t1", dialog: "alert", message: "hi", defaultText: "", at: Date.now() } as const;
    E.noteQueued(p, { run: vi.fn(async () => null), engine, urlOf: () => "https://photos.example.com/" });
    expect(engine).not.toHaveBeenCalled();
  });
});

describe("pageOriginOf", () => {
  it("is the origin of a web address and nothing otherwise", () => {
    expect(E.pageOriginOf("https://a.example:8443/x?y")).toBe("https://a.example:8443");
    expect(E.pageOriginOf("file:///tmp/x.html")).toBe("");
    expect(E.pageOriginOf(undefined)).toBe("");
  });
});
