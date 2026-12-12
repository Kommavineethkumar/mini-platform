// @vitest-environment happy-dom
// Labs, Ask from where it asked, round seventy-six: a sign-in from another site says whether a link or form just used leads there
// or an embedded frame from it is on the page (askAuth.ts `lookVia`, core/askAuth.ts `authViaScript`, ui/Prompts.tsx AuthDialog),
// in place of round seventy-four's "It may be a link being opened or a part of this page". A line only: the buttons and what the
// engine is told are unchanged. Never for the page's own site, a private tab or with the switch off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";
import type { AuthPrompt } from "../core/prompts";
import { AUTH_VIA_MARK } from "../core/askAuth";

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
};
let pressed: { name: string } | null = null;
let seen: unknown = null;
const engine = vi.fn(async (_tabId: string, _a: unknown) => (pressed ? { found: true, kind: "element", name: pressed.name, box: { x: 10, y: 20, w: 80, h: 24 }, vw: 1200, vh: 800 } : { found: false }));
const answer = async (_tabId: string, script: string): Promise<unknown> => (script.includes(AUTH_VIA_MARK) ? seen : { found: false });
const run = vi.fn(answer);
const how = { run, engine, tabOf: (id: string) => tabs[id] };
const viaScripts = () => run.mock.calls.filter((c) => c[1].includes(AUTH_VIA_MARK));

let n = 0;
const auth = (over: Partial<AuthPrompt> = {}): AuthPrompt => ({
  kind: "auth", requestId: `v${++n}`, wvId: "w1", tabId: "t1", at: Date.now(), host: "files.example", realm: "Reports", scheme: "basic", isProxy: false, ...over,
});

let root: HTMLElement;
const show = async (p: AuthPrompt) => { await act(async () => { render(h(AuthDialog, { prompt: p }), document.body.appendChild(root)); }); };
const site = () => document.querySelector("[data-auth-from=site]");
const queue = async (p: AuthPrompt) => { Live.queuePrompt(p); await A.noteAuthQueued(p, how); };

beforeEach(() => {
  root = document.createElement("div");
  settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
  Live.prompts.value = [];
  A.resetAskAuthForTests();
  D.resetAskDialogForTests();
  pressed = null;
  seen = null;
  engine.mockClear(); run.mockClear(); run.mockImplementation(answer); wv.answerAuth.mockClear();
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; A.resetAskAuthForTests(); D.resetAskDialogForTests(); Live.prompts.value = []; });

describe("a sign-in from another site on the person's own tab", () => {
  it("says the link just used leads there, looking where the control was found", async () => {
    pressed = { name: "Quarterly figures" };
    seen = { mark: AUTH_VIA_MARK, lead: "link", frames: 0 };
    const p = auth();
    await queue(p);
    await show(p);
    expect(site()?.textContent).toBe("Asked by files.example, where the link you used leads. news.example, the page in this tab, is not the one asking.");
    expect(site()?.getAttribute("data-auth-via")).toBe("link");
    expect(viaScripts()).toHaveLength(1);
    expect(viaScripts()[0]?.[1]).toContain('"files.example"');
    expect(viaScripts()[0]?.[1]).toContain('{"x":50,"y":32}');
  });

  it("says an embedded frame from that site asks", async () => {
    seen = { mark: AUTH_VIA_MARK, lead: "", frames: 1 };
    const p = auth({ host: "login.files.example:443" });
    await queue(p);
    await show(p);
    expect(site()?.textContent).toBe("Asked by an embedded frame from files.example, inside news.example, the page in this tab. A password typed here goes to files.example.");
    expect(viaScripts()[0]?.[1]).toContain('"login.files.example"');
  });

  it("keeps the hedge when the page can't tell or doesn't answer", async () => {
    seen = { mark: AUTH_VIA_MARK, lead: "", frames: 2 };
    const p = auth();
    await queue(p);
    await show(p);
    expect(site()?.textContent).toBe("Asked by files.example, not by news.example, the page in this tab. It may be a link being opened or a part of this page.");
    expect(site()?.hasAttribute("data-auth-via")).toBe(false);
    run.mockImplementationOnce(async () => ({ found: false })).mockImplementationOnce(async () => { throw new Error("no page scripts"); });
    const q = auth();
    await queue(q);
    expect(A.authFroms.value.get(q.requestId)?.via).toBeUndefined();
  });

  it("keeps the buttons and the answer as they were", async () => {
    seen = { mark: AUTH_VIA_MARK, lead: "link", frames: 0 };
    const p = auth();
    await queue(p);
    await show(p);
    const cancel = [...document.querySelectorAll("button")].find((b) => b.textContent === "Cancel");
    await act(async () => { cancel?.click(); });
    expect(wv.answerAuth).toHaveBeenCalledWith("w1", p.requestId, { cancel: true });
  });
});

describe("a sign-in from another site on the agent's tab", () => {
  it("says the link the agent used leads there", async () => {
    D.startAskDialog(() => false);
    D.noteAgentStepStart({ id: "t2" }, "Click", { name: "Download invoice", role: "link" }, Date.now() - 2500);
    D.noteAgentStepEnd("t2", Date.now() - 2000);
    seen = { mark: AUTH_VIA_MARK, lead: "link", frames: 0 };
    const p = auth({ tabId: "t2", agent: true });
    await queue(p);
    await show(p);
    expect(site()?.textContent).toBe("Asked by files.example, where the link the agent used leads. news.example, the page in this tab, is not the one asking.");
    expect(engine).not.toHaveBeenCalled();
    expect(viaScripts()).toHaveLength(1);
  });
});

describe("what never looks", () => {
  it("the page's own site asking", async () => {
    seen = { mark: AUTH_VIA_MARK, lead: "link", frames: 0 };
    const p = auth({ host: "news.example" });
    await queue(p);
    expect(viaScripts()).toHaveLength(0);
  });

  it("a private tab", async () => {
    seen = { mark: AUTH_VIA_MARK, lead: "link", frames: 0 };
    await queue(auth({ tabId: "t9" }));
    expect(run).not.toHaveBeenCalled();
    expect(A.authFroms.value.size).toBe(0);
  });

  it("the switch off, or switched off while the page answers", async () => {
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false };
    seen = { mark: AUTH_VIA_MARK, lead: "link", frames: 0 };
    await queue(auth());
    expect(run).not.toHaveBeenCalled();
    settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: true };
    run.mockImplementation(async (_t: string, script: string) => {
      if (script.includes(AUTH_VIA_MARK)) { settings.value = { ...DEFAULT_SETTINGS, labsAskWhere: false }; return seen; }
      return { found: false };
    });
    const p = auth();
    await queue(p);
    expect(A.authFroms.value.get(p.requestId)?.via).toBeUndefined();
  });

  it("a sign-in answered before the page did", async () => {
    seen = { mark: AUTH_VIA_MARK, lead: "link", frames: 0 };
    const p = auth();
    Live.queuePrompt(p);
    const looking = A.noteAuthQueued(p, how);
    Live.prompts.value = [];
    await looking;
    expect(A.authFroms.value.get(p.requestId)?.via).toBeUndefined();
  });
});
