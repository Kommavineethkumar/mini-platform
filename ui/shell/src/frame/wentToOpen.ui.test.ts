// @vitest-environment happy-dom
// "Went to" (labs.wentto): a hand-off is remembered when it arrives, the launcher lists it on the found thing, and an app hears only of its own
// items, by a handle the shell opens after a press. What is refused is refused quietly.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IntentHandler } from "@mini/types";
import type { FrameCtx } from "./bridge";

const openView = vi.hoisted(() => vi.fn(() => "x"));
vi.mock("../state/store", async (orig) => ({ ...(await orig<typeof import("../state/store")>()), openView }));
const { appById, apps, contexts } = await import("../state/store");
const { labWentTo } = await import("../state/labSignals");
const { parseAppMessage } = await import("../state/bridgeMsg");
const from = {};
const parse = (data: unknown) => parseAppMessage({ data, source: from, origin: "null" } as never, from);
const { sendIntent } = await import("./IntentChooser");
const { hitBack, onLinkOpen, onLinksOf, wentRows } = await import("./wentToOpen");

const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const editor: IntentHandler = { id: "dev.mini.editor/view:main", appId: "dev.mini.editor", appName: "Editor", title: "Edit", intent: "share.text", kind: "view", view: "main", icon: "/i.svg" };
let handler: IntentHandler = editor, answer: Record<string, unknown> = {};
const frame = (appId: string, itemId: string) => { const post = vi.fn(); return { ctx: { appId, itemId, context: { workspace: "w1" }, win: { postMessage: post } } as unknown as FrameCtx, post }; };
const links = (post: ReturnType<typeof vi.fn>) => post.mock.calls.at(-1)?.[0].links as { handle: string; app: string; kind?: string }[];
const back = { view: "main", params: { noteId: "n1" } };
let t = 1_000_000;
/** The next moment a pane may ask in. */
const later = () => { t += 1000; return t; };

beforeEach(async () => {
  localStorage.clear(); openView.mockClear(); labWentTo.value = true; answer = { ok: true, status: "opened" }; handler = editor;
  apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.editor", "Editor"), app("dev.mini.focus", "Focus")];
  contexts.value = { active: { workspace: "w1" } } as never;
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => ({ ok: true, json: async () => (init.method === "GET" ? { handlers: [handler] } : answer) })));
});
afterEach(() => { vi.unstubAllGlobals(); labWentTo.value = false; apps.value = []; contexts.value = null as never; });
const send = (item?: string) => sendIntent("dev.mini.notes", "share.text", { text: "Call Rosa", back }, false, undefined, item);

describe("an app asking about its own item", () => {
  it("hears which app it went to, and what was made, by a handle that opens it after a press", async () => {
    await send("p1");
    const { ctx, post } = frame("dev.mini.notes", "p1");
    onLinksOf(ctx, { id: "a1", ids: ["n1"] }, later());
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: "links.result", re: "a1", links: [{ handle: expect.any(String), app: "Editor", at: expect.any(Number) }] }), "*");
    expect(JSON.stringify(post.mock.calls)).not.toMatch(/dev\.mini\.editor|n1/);
    const handle = links(post)[0]?.handle ?? "";
    onLinkOpen(ctx, handle, false);
    onLinkOpen(ctx, "11111111-2222-3333-4444-555555555555", true);
    onLinkOpen(frame("dev.mini.focus", "p2").ctx, handle, true);
    expect(openView).not.toHaveBeenCalled();
    onLinkOpen(ctx, handle, true);
    expect(openView).toHaveBeenCalledWith({ appId: "dev.mini.editor", placement: "beside" });
  });

  it("hears nothing of another app's item, of what the launcher sent, of an app that is off, or when it asks in a loop", async () => {
    await send(); // the launcher
    const { ctx, post } = frame("dev.mini.notes", "p3");
    onLinksOf(ctx, { id: "a1", ids: ["n1"] }, later());
    expect(links(post)).toEqual([]);
    await send("p3");
    onLinksOf(ctx, { id: "a2", ids: ["n1"] }, t + 10);
    expect(links(post)).toEqual([]);
    onLinksOf(ctx, { id: "a3", ids: ["n1"] }, later());
    expect(links(post)).toHaveLength(1);
    const other = frame("dev.mini.focus", "p4");
    onLinksOf(other.ctx, { id: "a4", ids: ["n1"] }, later());
    expect(links(other.post)).toEqual([]);
    apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.editor", "Editor", false)];
    onLinksOf(ctx, { id: "a5", ids: ["n1"] }, later());
    expect(links(post)).toEqual([]);
  });

  it("a message that is not one is dropped before it gets here", () => {
    expect(parse({ mini: 1, type: "links.of", id: "a1", ids: ["n1"], from: "dev.mini.files" })).toEqual({ type: "links.of", id: "a1", ids: ["n1"] });
    for (const m of [{ type: "links.of", ids: ["n1"] }, { type: "links.of", id: "a1", ids: [] }, { type: "links.of", id: "a1", ids: [{}] }, { type: "links.open" }, { type: "links.open", handle: "dev.mini.editor/main" }]) expect(parse({ mini: 1, ...m })).toBeNull();
  });
});

describe("the launcher", () => {
  const note = { id: "n", kind: "note", title: "Porto", appId: "dev.mini.notes", ref: "n1", workspace: "w1" } as const;
  it("lists where a found note went, whoever sent it, and opens it beside", async () => {
    handler = { id: "dev.mini.focus/focus.note.create.v1", appId: "dev.mini.focus", appName: "Focus", title: "Keep it", intent: "share.text", kind: "action", action: "focus.note.create.v1", sideEffect: "local", icon: "/i.svg" };
    answer = { ok: true, status: "ok", open: { appId: "dev.mini.focus", view: "main", params: { id: "f1" } } };
    await sendIntent("dev.mini.notes", "share.text", { text: "x", back }, false, undefined, "p1", undefined, undefined, false, true);
    handler = editor; answer = { ok: true, status: "opened" };
    await send();
    const close = vi.fn(), rows = wentRows(note as never, close);
    expect(rows.map((r) => r.title)).toEqual(["Open Editor, where this went", "Open the note in Focus"]);
    rows[1]?.run();
    expect(openView).toHaveBeenCalledWith({ appId: "dev.mini.focus", viewId: "main", params: { id: "f1" }, placement: "beside" });
    rows[0]?.run();
    expect(close).toHaveBeenCalled();
    expect(openView).toHaveBeenCalledWith(expect.objectContaining({ appId: "dev.mini.editor", placement: "beside" }));
    expect(wentRows({ ...note, ref: "n2" } as never, close)).toEqual([]);
    expect(wentRows({ ...note, kind: "file" } as never, close)).toEqual([]);
    labWentTo.value = false;
    expect(wentRows(note as never, close)).toEqual([]);
  });

  it("sends the way back along, so the receiver can say where it is from", () => {
    expect(appById.value.has("dev.mini.notes")).toBe(true);
    expect(hitBack(note as never)).toEqual({ view: "main", params: { noteId: "n1" } });
    expect(hitBack({ ...note, kind: "file" } as never)).toBeNull();
    expect(hitBack({ ...note, appId: "acme.gone" } as never)).toBeNull();
  });
});
