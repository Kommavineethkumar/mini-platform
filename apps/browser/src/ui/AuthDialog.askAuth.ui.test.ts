// @vitest-environment happy-dom
// Labs, Ask from where it asked: a site's sign-in dialog says where it asked from (askAuth.ts, ui/Prompts.tsx AuthDialog). The
// control just used (found by the same look as a download, or the agent's own step on its tab) and the site that asks when it is
// not the page's own. Lines only: the buttons and what the engine is told are unchanged. Never for a proxy or a private tab, and
// nothing with the switch off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";
import type { AuthPrompt } from "../core/prompts";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const wv = { answerAuth: vi.fn(async (..._a: unknown[]) => ({})), answerDialog: vi.fn(async (..._a: unknown[]) => ({})), answerPermission: vi.fn(async (..._a: unknown[]) => ({})) };

vi.mock("../state", () => ({ settings }));
vi.mock("../webview", () => ({ wv }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../signIns", () => ({ signedInThrough: vi.fn() }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn() }, cap: vi.fn(async () => ({})), vault: { list: async () => [] }, on: () => () => {}, handle: () => {},
  },
}));

const { AuthDialog } = await import("./Prompts");
const Live = await import("../live");
const A = await import("../askAuth");
const D = await import("../askDialog");

const tabs: Record<string, { url: string; private?: boolean }> = {
  t1: { url: "https://news.example/today" },
  t2: { url: "https://news.example/today" },
  t9: { url: "https://news.example/today", private: true },
  t0: { url: "about:blank" },
};
let pressed: { name: string } | null = null;
const engine = vi.fn(async (_tabId: string, _a: unknown) => (pressed ? { found: true, kind: "element", name: pressed.name, box: { x: 10, y: 20, w: 80, h: 24 }, vw: 1200, vh: 800 } : { found: false }));
const run = vi.fn(async () => ({ found: false }));
const how = { run, engine, tabOf: (id: string) => tabs[id] };

let now = 10_000;
const auth = (over: Partial<AuthPrompt> = {}): AuthPrompt => ({
  kind: "auth", requestId: `r${now}`, wvId: "w1", tabId: "t1", at: Date.now(), host: "news.example", realm: "Reports", scheme: "basic", isProxy: false, ...over,
});

let root: HTMLElement;
const show = async (p: AuthPrompt) => { await act(async () => { render(h(AuthDialog, { prompt: p }), document.body.appendChild(root)); }); };
const lines = () => [...document.querySelectorAll("[data-auth-from]")].map((el) => [el.getAttribute("data-auth-from"), el.textContent]);
const queue = async (p: AuthPrompt) => { Live.queuePrompt(p); await A.noteAuthQueued(p, how); };

beforeEach(() => {
  root = document.createElement("div");
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  Live.prompts.value = [];
  A.resetAskAuthForTests();
  D.resetAskDialogForTests();
  pressed = null;
  engine.mockClear(); run.mockClear(); wv.answerAuth.mockClear();
  now += 10_000;
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; A.resetAskAuthForTests(); D.resetAskDialogForTests(); Live.prompts.value = []; });

describe("a site's sign-in on the person's own tab", () => {
  it("keeps the spoken line in the dialog, empty until there is something to say", async () => {
    await show(auth());
    const line = document.querySelector('.br-dialog-status[role="status"]');
    expect(line).not.toBeNull();
    expect(line?.childNodes.length).toBe(0); // styles.css gives an empty one no row
  });

  it("names the control just used, looked for without drawing", async () => {
    pressed = { name: "Open report" };
    const p = auth();
    await queue(p);
    await show(p);
    expect(lines()).toEqual([["control", "Asked right after you used “Open report”."]]);
    expect(engine).toHaveBeenCalledWith("t1", expect.objectContaining({ origin: "https://news.example", draw: false }));
  });

  it("says another site asks, before and after the look", async () => {
    pressed = { name: "Quarterly figures" };
    let release = () => {};
    const held = new Promise<void>((r) => { release = r; });
    const slow = { ...how, engine: async (tabId: string, a: unknown) => { await held; return engine(tabId, a); } };
    const p = auth({ host: "files.example.com:8443" });
    Live.queuePrompt(p);
    const looking = A.noteAuthQueued(p, slow as typeof how);
    await show(p);
    expect(lines()).toEqual([["site", "Asked by example.com, not by news.example, the page in this tab. It may be a link being opened or a part of this page."]]);
    release();
    await act(async () => { await looking; });
    expect(lines().map((l) => l[0])).toEqual(["control", "site"]);
    expect(lines()[0]?.[1]).toBe("Asked right after you used “Quarterly figures”.");
  });

  it("says nothing when the page's own site asks and nothing was pressed", async () => {
    const p = auth();
    await queue(p);
    await show(p);
    expect(lines()).toEqual([]);
  });

  it("keeps the buttons and the answer as they were", async () => {
    pressed = { name: "Open report" };
    const p = auth({ host: "files.example" });
    await queue(p);
    await show(p);
    const cancel = [...document.querySelectorAll("button")].find((b) => b.textContent === "Cancel");
    await act(async () => { cancel?.click(); });
    expect(wv.answerAuth).toHaveBeenCalledWith("w1", p.requestId, { cancel: true });
  });

  it("looks at nothing on a page that is not on the web", async () => {
    const p = auth({ tabId: "t0", host: "files.example" });
    await queue(p);
    expect(engine).not.toHaveBeenCalled();
    await show(p);
    expect(lines()).toEqual([]);
  });
});

describe("a site's sign-in on the agent's tab", () => {
  it("names the agent's own step without looking at the page", async () => {
    D.startAskDialog(() => false);
    D.noteAgentStepStart({ id: "t2" }, "Click", { name: "Download invoice", role: "link" }, Date.now() - 2500);
    D.noteAgentStepEnd("t2", Date.now() - 2000);
    const p = auth({ tabId: "t2", agent: true });
    await queue(p);
    await show(p);
    expect(lines()).toEqual([["control", "Asked right after the agent used “Download invoice”."]]);
    expect(engine).not.toHaveBeenCalled();
  });

  it("names the agent when the look finds what it pressed", async () => {
    pressed = { name: "Export" };
    const p = auth({ tabId: "t2", agent: true });
    await queue(p);
    await show(p);
    expect(lines()).toEqual([["control", "Asked right after the agent used “Export”."]]);
  });
});

describe("what is never shown or kept", () => {
  it("gives a proxy's sign-in nothing", async () => {
    pressed = { name: "Open report" };
    const p = auth({ host: "proxy.corp.example", isProxy: true });
    await queue(p);
    await show(p);
    expect(lines()).toEqual([]);
    expect(engine).not.toHaveBeenCalled();
  });

  it("gives a private tab nothing", async () => {
    pressed = { name: "Open report" };
    const p = auth({ tabId: "t9", host: "files.example" });
    await queue(p);
    expect(A.authFroms.value.size).toBe(0);
    expect(engine).not.toHaveBeenCalled();
  });

  it("shows nothing with the switch off", async () => {
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    pressed = { name: "Open report" };
    const p = auth({ host: "files.example" });
    await queue(p);
    await show(p);
    expect(lines()).toEqual([]);
    expect(engine).not.toHaveBeenCalled();
  });

  it("forgets the lines when the sign-in leaves the queue or the switch goes off", async () => {
    A.startAskAuth(how);
    pressed = { name: "Open report" };
    const p = auth({ host: "files.example" });
    Live.queuePrompt(p);
    await vi.waitFor(() => expect(A.authFroms.value.get(p.requestId)?.control).toBeTruthy());
    Live.prompts.value = [];
    expect(A.authFroms.value.size).toBe(0);
    const q = auth({ requestId: "r-next", host: "files.example" });
    Live.queuePrompt(q);
    await vi.waitFor(() => expect(A.authFroms.value.has("r-next")).toBe(true));
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    expect(A.authFroms.value.size).toBe(0);
  });

  it("keeps nothing found after the sign-in was answered", async () => {
    pressed = { name: "Open report" };
    const p = auth();
    Live.queuePrompt(p);
    const looking = A.noteAuthQueued(p, how);
    Live.prompts.value = [];
    await looking;
    expect(A.authFroms.value.size).toBe(0);
  });
});
