// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InvokeResponse } from "@mini/types";
import { api } from "../api/client";
import { BUILTIN_ACTIONS, DEFAULT_PREFS, LASSO_KEY, type LassoAction } from "./lassoActions";
import {
  AGENT_ASK, clearLassoSelection, closeLasso, holdsLasso, lassoPanelFocused, lassoPrefs, lassoRun, lassoSelection, loadLassoPrefs, openLassoWith, placePanel, resetLassoRun, runLasso,
  saveLassoPrefs, setLassoSelection, toShellRect, type LassoDeps, type LassoSelection,
} from "./lasso";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const act = (id: string) => BUILTIN_ACTIONS.find((a) => a.id === id) as LassoAction;
const sel = (over: Partial<LassoSelection> = {}): LassoSelection => ({ app: "dev.mini.notes", appName: "Notes", kind: "text", text: "Hello brave world", rect: { x: 10, y: 20, w: 100, h: 16 }, url: "https://example.com/a", title: "A page", ...over });
const ok = (output: unknown): InvokeResponse => ({ status: "ok", output, invocation: "i1" });

function deps(over: Partial<LassoDeps> = {}): LassoDeps & { [k in "copy" | "toast" | "openUrl" | "sendIntent" | "invoke" | "agentInstalled"]: ReturnType<typeof vi.fn> } {
  return {
    copy: vi.fn(async () => {}), toast: vi.fn(), openUrl: vi.fn(() => true), sendIntent: vi.fn(async () => ({ ok: true })), words: vi.fn(async () => null),
    invoke: vi.fn(async () => ok({ text: "An answer", conversationId: "c1", status: "done" })), agentInstalled: vi.fn(() => true), timeoutMs: 1000, ...over,
  } as never;
}

beforeEach(() => { closeLasso(); lassoPrefs.value = DEFAULT_PREFS; });
afterEach(() => { vi.useRealTimers(); vi.mocked(api.saveCoreSettings).mockReset().mockResolvedValue({}); vi.mocked(api.coreSettings).mockReset().mockResolvedValue({}); });

describe("toShellRect", () => {
  const frame = { left: 100, top: 50, width: 400, height: 300 };
  it("moves the app's rect into the shell viewport", () => {
    expect(toShellRect(frame, { w: 400, h: 300 }, { x: 10, y: 20, w: 50, h: 16 })).toEqual({ x: 110, y: 70, w: 50, h: 16 });
  });
  it("follows a scale the shell puts on the frame", () => {
    expect(toShellRect({ ...frame, width: 600, height: 450 }, { w: 400, h: 300 }, { x: 10, y: 20, w: 50, h: 16 })).toEqual({ x: 115, y: 80, w: 75, h: 24 });
  });
  it("anchors at the frame's centre top without a rect", () => {
    expect(toShellRect(frame, { w: 400, h: 300 })).toEqual({ x: 300, y: 50, w: 0, h: 0 });
  });
  it("keeps a selection scrolled out of view on the frame's edge", () => {
    const r = toShellRect(frame, { w: 400, h: 300 }, { x: 10, y: -80, w: 50, h: 40 });
    expect(r.y).toBe(50);
    expect(r.h).toBe(0);
  });
});

describe("placePanel", () => {
  const vp = { w: 800, h: 600 }, size = { w: 300, h: 200 };
  it("goes just below the selection", () => {
    expect(placePanel({ x: 100, y: 100, w: 80, h: 16 }, size, vp)).toEqual({ left: 100, top: 124, side: "below" });
  });
  it("flips above when there is no room below", () => {
    expect(placePanel({ x: 100, y: 500, w: 80, h: 16 }, size, vp)).toEqual({ left: 100, top: 292, side: "above" });
  });
  it("is clamped inside the viewport by the margin", () => {
    expect(placePanel({ x: 700, y: 100, w: 80, h: 16 }, size, vp).left).toBe(492);
    expect(placePanel({ x: -50, y: 100, w: 80, h: 16 }, size, vp).left).toBe(8);
  });
  it("goes beside the selection when neither side has room", () => {
    const p = placePanel({ x: 100, y: 10, w: 80, h: 580 }, size, vp);
    expect(p.side).toBe("right");
    expect(p.left).toBe(188);
  });
  it("never covers the selection when any side fits", () => {
    for (const s of [{ x: 0, y: 0, w: 50, h: 20 }, { x: 750, y: 580, w: 50, h: 20 }, { x: 400, y: 300, w: 100, h: 60 }, { x: 20, y: 20, w: 760, h: 560 }, { x: 790, y: 300, w: 10, h: 10 }]) {
      const p = placePanel(s, size, vp);
      if (p.side === "over") continue;
      const hit = p.left < s.x + s.w && s.x < p.left + size.w && p.top < s.y + s.h && s.y < p.top + size.h;
      expect(hit, JSON.stringify(s)).toBe(false);
      expect(p.left).toBeGreaterThanOrEqual(8);
      expect(p.top).toBeGreaterThanOrEqual(8);
      expect(p.left + size.w).toBeLessThanOrEqual(792);
      expect(p.top + size.h).toBeLessThanOrEqual(592);
    }
  });
  it("stays on screen even when it must overlap", () => {
    const p = placePanel({ x: 0, y: 0, w: 800, h: 600 }, size, vp);
    expect(p.side).toBe("over");
    expect(p.top).toBeGreaterThanOrEqual(8);
    expect(p.top + size.h).toBeLessThanOrEqual(592);
  });
});

describe("selection and the hold", () => {
  it("holds while the panel has focus or a run is not idle", () => {
    expect(holdsLasso(false, "idle")).toBe(false);
    expect(holdsLasso(true, "idle")).toBe(true);
    expect(holdsLasso(false, "running")).toBe(true);
    expect(holdsLasso(false, "done")).toBe(true);
    expect(holdsLasso(false, "error")).toBe(true);
  });
  it("clears only the app's own selection", () => {
    setLassoSelection(sel());
    clearLassoSelection("dev.mini.other");
    expect(lassoSelection.value).not.toBeNull();
    clearLassoSelection("dev.mini.notes");
    expect(lassoSelection.value).toBeNull();
  });
  it("clears with no app id", () => {
    setLassoSelection(sel());
    clearLassoSelection();
    expect(lassoSelection.value).toBeNull();
  });
  it("ignores an empty report while the panel has focus", () => {
    setLassoSelection(sel());
    lassoPanelFocused.value = true;
    clearLassoSelection("dev.mini.notes");
    expect(lassoSelection.value).not.toBeNull();
    lassoPanelFocused.value = false;
    clearLassoSelection("dev.mini.notes");
    expect(lassoSelection.value).toBeNull();
  });
  it("ignores an empty report while a run is going, and closeLasso still closes", async () => {
    setLassoSelection(sel());
    const d = deps({ invoke: vi.fn(() => new Promise<InvokeResponse>(() => {})) as never });
    void runLasso(act("summarize"), d);
    expect(lassoRun.value.status).toBe("running");
    clearLassoSelection("dev.mini.notes");
    expect(lassoSelection.value).not.toBeNull();
    closeLasso();
    expect(lassoSelection.value).toBeNull();
    expect(lassoRun.value.status).toBe("idle");
  });
  it("a new selection drops an old answer", async () => {
    setLassoSelection(sel());
    await runLasso(act("summarize"), deps());
    expect(lassoRun.value.status).toBe("done");
    setLassoSelection(sel({ text: "other" }));
    expect(lassoRun.value.status).toBe("idle");
  });
  it("the same selection reported again from a new place keeps the answer", async () => {
    setLassoSelection(sel());
    await runLasso(act("summarize"), deps());
    setLassoSelection(sel({ rect: { x: 10, y: 80, w: 100, h: 16 } }));
    expect(lassoRun.value.status).toBe("done");
    expect(lassoSelection.value?.rect.y).toBe(80);
  });
  it("openLassoWith opens on an image with an idle run", () => {
    openLassoWith(sel({ kind: "image", text: "", image: { mediaType: "image/png", data: "AAAA" } }));
    expect(lassoSelection.value?.kind).toBe("image");
    expect(lassoRun.value.status).toBe("idle");
  });
  it("resetLassoRun goes back to the list but not out of a run", async () => {
    setLassoSelection(sel());
    await runLasso(act("summarize"), deps());
    resetLassoRun();
    expect(lassoRun.value.status).toBe("idle");
  });
});

describe("prefs", () => {
  it("starts at the defaults and reads the saved ones", async () => {
    expect(lassoPrefs.value).toEqual(DEFAULT_PREFS);
    vi.mocked(api.coreSettings).mockResolvedValue({ [LASSO_KEY]: { enabled: false, answer: "agent" } });
    await loadLassoPrefs();
    expect(lassoPrefs.value.enabled).toBe(false);
    expect(lassoPrefs.value.answer).toBe("agent");
  });
  it("keeps the defaults when there is nothing to read (not signed in)", async () => {
    vi.mocked(api.coreSettings).mockRejectedValue(new Error("no token"));
    await loadLassoPrefs();
    expect(lassoPrefs.value).toEqual(DEFAULT_PREFS);
  });
  it("saves under its own key only", async () => {
    await saveLassoPrefs({ ...DEFAULT_PREFS, enabled: false });
    expect(lassoPrefs.value.enabled).toBe(false);
    const patch = vi.mocked(api.saveCoreSettings).mock.calls[0]?.[0] as Record<string, unknown>;
    expect(Object.keys(patch)).toEqual([LASSO_KEY]);
    expect((patch[LASSO_KEY] as { enabled: boolean }).enabled).toBe(false);
  });
  it("puts the earlier prefs back when saving fails", async () => {
    vi.mocked(api.saveCoreSettings).mockRejectedValue(new Error("offline"));
    await saveLassoPrefs({ ...DEFAULT_PREFS, enabled: false });
    expect(lassoPrefs.value.enabled).toBe(true);
  });
});

describe("runLasso", () => {
  beforeEach(() => setLassoSelection(sel()));

  it("copy: writes the text, toasts and closes", async () => {
    const d = deps();
    await runLasso(act("copy"), d);
    expect(d.copy).toHaveBeenCalledWith("Hello brave world");
    expect(d.toast).toHaveBeenCalledWith("Copied", expect.anything());
    expect(lassoSelection.value).toBeNull();
  });
  it("copy of an image says there is nothing to copy and stays", async () => {
    setLassoSelection(sel({ kind: "image", text: "", image: { mediaType: "image/png", data: "AAAA" } }));
    const d = deps();
    await runLasso(act("copy"), d);
    expect(d.copy).not.toHaveBeenCalled();
    expect(lassoSelection.value).not.toBeNull();
  });
  it("copy that fails shows the problem in the panel", async () => {
    const d = deps({ copy: vi.fn(async () => { throw new Error("denied"); }) });
    await runLasso(act("copy"), d);
    expect(lassoRun.value.status).toBe("error");
  });
  it("url: opens the filled address and closes", async () => {
    const d = deps();
    await runLasso(act("search"), d);
    expect(d.openUrl).toHaveBeenCalledWith("https://duckduckgo.com/?q=Hello%20brave%20world");
    expect(lassoSelection.value).toBeNull();
  });
  it("url that cannot be built toasts and stays", async () => {
    const bad: LassoAction = { ...act("search"), id: "bad", builtin: false, run: { kind: "url", template: "javascript:{text}" } };
    const d = deps();
    await runLasso(bad, d);
    expect(d.openUrl).not.toHaveBeenCalled();
    expect(d.toast).toHaveBeenCalled();
    expect(lassoSelection.value).not.toBeNull();
  });
  const jot: LassoAction = { id: "jot", label: "Jot", icon: "note", enabled: true, on: "text", run: { kind: "intent", intent: "create.note" } };
  it("Save to Notes opens Notes' sheet as the app the selection came from, citing the page and the app", async () => {
    const d = deps();
    await runLasso(act("save-note"), d);
    expect(d.sendIntent).toHaveBeenCalledWith("dev.mini.notes", "share.text", { text: "Hello brave world", title: "A page", sourceTitle: "A page", url: "https://example.com/a", app: "Notes" }, "dev.mini.notes/view:capture");
    expect(lassoSelection.value).toBeNull();
  });
  it("Send to… always asks which app, with the words and where they came from", async () => {
    const d = deps();
    await runLasso(act("send-to"), d);
    expect(d.sendIntent).toHaveBeenCalledExactlyOnceWith("dev.mini.notes", "share.text", { text: "Hello brave world", title: "A page", sourceTitle: "A page", url: "https://example.com/a", app: "Notes" }, undefined, undefined, undefined, true);
    expect(lassoSelection.value).toBeNull();
  });
  it("Send to… sends the words as their app keeps them, with the way back, and the plain ones when it has nothing to say", async () => {
    setLassoSelection(sel({ item: "n1" }));
    const own = { text: "- [ ] Hello **brave** world", title: "Trip", back: { view: "main", params: { noteId: "a" } } };
    const d = deps({ words: vi.fn(async () => own) });
    await runLasso(act("send-to"), d);
    expect(d.words).toHaveBeenCalledExactlyOnceWith("n1", "dev.mini.notes");
    expect(d.sendIntent).toHaveBeenCalledExactlyOnceWith("dev.mini.notes", "share.text", { ...own, url: "https://example.com/a", app: "Notes" }, undefined, "n1", undefined, true);
    setLassoSelection(sel({ item: "n1" }));
    const quiet = deps({ words: vi.fn(async () => { throw new Error("gone"); }) });
    await runLasso(act("send-to"), quiet);
    expect(quiet.sendIntent.mock.calls[0]?.[2]).toMatchObject({ text: "Hello brave world", title: "A page" });
  });
  it("Save to Notes hands over the words alone and the place in the PDF, when the app says where they are", async () => {
    setLassoSelection(sel({ item: "r1", app: "dev.mini.reader", appName: "Reader", url: undefined, title: undefined }));
    const d = deps({ words: vi.fn(async () => ({ text: "> Hello\n\n[Vents, p. 12]", title: "Vents, p. 12", plain: "Hello", source: { kind: "document" as const, path: "papers/vents.pdf", page: 14, title: "Vents" } })) });
    await runLasso(act("save-note"), d);
    expect(d.sendIntent.mock.calls[0]?.slice(0, 4)).toEqual(["dev.mini.reader", "share.text", { text: "Hello", title: "Vents", sourceTitle: "Vents", app: "Reader", path: "papers/vents.pdf", page: 14 }, "dev.mini.notes/view:capture"]);
  });
  it("asks no app for its words before a row that hands them over is pressed, and sends nothing when the card was closed meanwhile", async () => {
    setLassoSelection(sel({ item: "n1" }));
    const d = deps({ words: vi.fn(async () => { closeLasso(); return null; }) });
    await runLasso(act("copy"), d);
    expect(d.words).not.toHaveBeenCalled();
    setLassoSelection(sel({ item: "n1" }));
    d.sendIntent.mockClear();
    await runLasso(act("send-to"), d);
    expect(d.sendIntent).not.toHaveBeenCalled();
  });
  it("Save to Notes never makes a title up from the text", async () => {
    setLassoSelection(sel({ url: undefined, title: undefined }));
    const d = deps();
    await runLasso(act("save-note"), d);
    expect(d.sendIntent).toHaveBeenCalledWith("dev.mini.notes", "share.text", { text: "Hello brave world", app: "Notes" }, "dev.mini.notes/view:capture");
  });
  it("intent: create.note (a shortcut of the person's own) delivers with text, title and url, as before", async () => {
    const d = deps();
    await runLasso(jot, d);
    expect(d.sendIntent).toHaveBeenCalledWith("dev.mini.notes", "create.note", { text: "Hello brave world", title: "A page", url: "https://example.com/a" }, undefined);
    expect(lassoSelection.value).toBeNull();
  });
  it("intent: a page-less selection gets a title from its text and no url", async () => {
    setLassoSelection(sel({ url: undefined, title: undefined }));
    const d = deps();
    await runLasso(jot, d);
    expect(d.sendIntent).toHaveBeenCalledWith("dev.mini.notes", "create.note", { text: "Hello brave world", title: "Hello brave world" }, undefined);
  });
  it("intent: passes a named handler through", async () => {
    const d = deps();
    await runLasso({ ...act("save-note"), run: { kind: "intent", intent: "create.note", handler: "h1" } }, d);
    expect(d.sendIntent.mock.calls[0]?.[3]).toBe("h1");
  });
  it("action: invokes with the filled input and shows done", async () => {
    const a: LassoAction = { id: "x", label: "Make task", icon: "star", enabled: true, on: "any", run: { kind: "action", action: "tasks.create.v1", input: '{"title":"{text}"}' } };
    const d = deps({ invoke: vi.fn(async () => ok({})) as never });
    await runLasso(a, d);
    expect(d.invoke).toHaveBeenCalledWith({ action: "tasks.create.v1", input: { title: "Hello brave world" } });
    expect(lassoRun.value).toMatchObject({ status: "done", label: "Make task" });
  });
  it("action: input that is not JSON shows an error and calls nothing", async () => {
    const a: LassoAction = { id: "x", label: "Bad", icon: "star", enabled: true, on: "any", run: { kind: "action", action: "tasks.create.v1", input: "not json" } };
    const d = deps();
    await runLasso(a, d);
    expect(d.invoke).not.toHaveBeenCalled();
    expect(lassoRun.value.status).toBe("error");
  });
  it("action: denied and pending say so", async () => {
    const a: LassoAction = { id: "x", label: "Do", icon: "star", enabled: true, on: "any", run: { kind: "action", action: "a.b.v1", input: "{}" } };
    await runLasso(a, deps({ invoke: vi.fn(async () => ({ status: "denied", error: { code: "denied_by_rule", message: "Not allowed" }, invocation: "i" })) as never }));
    expect(lassoRun.value).toMatchObject({ status: "error", error: "Not allowed" });
    resetLassoRun();
    await runLasso(a, deps({ invoke: vi.fn(async () => ({ status: "pending", request: "r", expiresAt: 1, invocation: "i" })) as never }));
    expect(lassoRun.value.status).toBe("done");
    expect(lassoRun.value.answer).toMatch(/approval/);
  });
  it("prompt in the panel: asks the Agent and shows the answer with its conversation", async () => {
    const d = deps();
    await runLasso(act("summarize"), d);
    expect(d.invoke).toHaveBeenCalledTimes(1);
    const req = d.invoke.mock.calls[0]?.[0] as { action: string; input: { prompt: string } };
    expect(req.action).toBe(AGENT_ASK);
    expect(req.input.prompt).toContain("Hello brave world");
    expect(d.sendIntent).not.toHaveBeenCalled();
    expect(lassoRun.value).toEqual({ status: "done", label: "Summarize", answer: "An answer", conversationId: "c1" });
    expect(lassoSelection.value).not.toBeNull();
  });
  it("prompt with answer: agent hands off through ask.agent and closes", async () => {
    const d = deps();
    await runLasso(act("ask-agent"), d);
    expect(d.invoke).not.toHaveBeenCalled();
    expect(d.sendIntent).toHaveBeenCalledWith("dev.mini.notes", "ask.agent", { prompt: expect.stringContaining("Hello brave world") });
    expect(lassoSelection.value).toBeNull();
  });
  it("the action's own answer mode beats the default, and the default applies otherwise", async () => {
    lassoPrefs.value = { ...DEFAULT_PREFS, answer: "agent" };
    const d = deps();
    await runLasso(act("summarize"), d);
    expect(d.sendIntent).toHaveBeenCalledTimes(1);
    setLassoSelection(sel());
    const d2 = deps();
    await runLasso({ ...act("summarize"), run: { kind: "prompt", template: "{text}", answer: "panel" } }, d2);
    expect(d2.invoke).toHaveBeenCalledTimes(1);
    expect(d2.sendIntent).not.toHaveBeenCalled();
  });
  it("typed text follows the default answer mode and carries the selection", async () => {
    const d = deps();
    await runLasso({ typed: "what is this?" }, d);
    const req = d.invoke.mock.calls[0]?.[0] as { input: { prompt: string } };
    expect(req.input.prompt).toContain("what is this?");
    expect(req.input.prompt).toContain("Hello brave world");
    expect(lassoRun.value.label).toBe("Ask");
    closeLasso();
    setLassoSelection(sel());
    lassoPrefs.value = { ...DEFAULT_PREFS, answer: "agent" };
    const d2 = deps();
    await runLasso({ typed: "hi" }, d2);
    expect(d2.sendIntent.mock.calls[0]?.[1]).toBe("ask.agent");
  });
  it("an image always goes to the Agent app, as an attachment (agent.ask.v1 takes none)", async () => {
    setLassoSelection(sel({ kind: "image", text: "", image: { mediaType: "image/png", data: "AAAA" } }));
    const d = deps();
    await runLasso(act("explain"), d);
    expect(d.invoke).not.toHaveBeenCalled();
    const data = d.sendIntent.mock.calls[0]?.[2] as { attachments: unknown[] };
    expect(data.attachments).toEqual([{ kind: "image", title: "Selected region", mediaType: "image/png", data: "AAAA" }]);
  });
  it("says so when the Agent app is not installed", async () => {
    const d = deps({ agentInstalled: vi.fn(() => false) });
    await runLasso(act("summarize"), d);
    expect(d.invoke).not.toHaveBeenCalled();
    expect(lassoRun.value.status).toBe("error");
    expect(lassoRun.value.error).toMatch(/not installed/);
  });
  it("shows a failure, a stopped run, an empty answer and a pending approval as plain messages", async () => {
    const cases: [InvokeResponse | Error, RegExp][] = [
      [new Error("Network down"), /Network down/],
      [{ status: "denied", error: { code: "denied_by_rule", message: "Not allowed" }, invocation: "i" } as InvokeResponse, /Not allowed/],
      [ok({ text: "Ran out of steps", status: "error" }), /Ran out of steps/],
      [ok({ text: "  ", status: "done" }), /no answer/],
      [{ status: "pending", request: "r", expiresAt: 1, invocation: "i" }, /approval/],
    ];
    for (const [r, re] of cases) {
      closeLasso();
      setLassoSelection(sel());
      await runLasso(act("summarize"), deps({ invoke: vi.fn(async () => { if (r instanceof Error) throw r; return r; }) as never }));
      expect(lassoRun.value.status).toBe("error");
      expect(lassoRun.value.error).toMatch(re);
    }
  });
  it("times out", async () => {
    vi.useFakeTimers();
    const d = deps({ invoke: vi.fn(() => new Promise<InvokeResponse>(() => {})) as never, timeoutMs: 5000 });
    const p = runLasso(act("summarize"), d);
    expect(lassoRun.value.status).toBe("running");
    await vi.advanceTimersByTimeAsync(5000);
    await p;
    expect(lassoRun.value.status).toBe("error");
    expect(lassoRun.value.error).toMatch(/too long/);
  });
  it("ignores a second run while one is running", async () => {
    let release: (r: InvokeResponse) => void = () => {};
    const d = deps({ invoke: vi.fn(() => new Promise<InvokeResponse>((res) => { release = res; })) as never });
    const first = runLasso(act("summarize"), d);
    await runLasso(act("explain"), d);
    expect(d.invoke).toHaveBeenCalledTimes(1);
    release(ok({ text: "A", conversationId: "c", status: "done" }));
    await first;
    expect(lassoRun.value.answer).toBe("A");
  });
  it("closing mid-run abandons the display and later results do not throw or reopen anything", async () => {
    let release: (r: InvokeResponse) => void = () => {};
    const d = deps({ invoke: vi.fn(() => new Promise<InvokeResponse>((res) => { release = res; })) as never });
    const p = runLasso(act("summarize"), d);
    closeLasso();
    release(ok({ text: "late", status: "done" }));
    await expect(p).resolves.toBeUndefined();
    expect(lassoRun.value.status).toBe("idle");
    expect(lassoSelection.value).toBeNull();
  });
  it("a late failure after closing is swallowed too", async () => {
    let fail: (e: Error) => void = () => {};
    const d = deps({ invoke: vi.fn(() => new Promise<InvokeResponse>((_, rej) => { fail = rej; })) as never });
    const p = runLasso(act("summarize"), d);
    closeLasso();
    fail(new Error("boom"));
    await expect(p).resolves.toBeUndefined();
    expect(lassoRun.value.status).toBe("idle");
  });
  it("does nothing without a selection", async () => {
    closeLasso();
    const d = deps();
    await runLasso(act("copy"), d);
    expect(d.copy).not.toHaveBeenCalled();
  });
});
