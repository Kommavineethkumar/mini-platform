// @vitest-environment happy-dom
// The Today card: what it draws, what a click opens, and what it keeps back while presenting.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { redactWidgetOutput } from "@mini/types/redaction";
import type { AudienceContext } from "@mini/types";
import type { HostApi } from "../src/client";
import type { BriefingInput } from "../src/core/briefing";

let aud: AudienceContext = {};
vi.mock("@mini/sdk", () => ({
  mini: {
    get audience() { return aud; },
    redactWidget: (d: unknown, p: string | undefined, surface = "dashboard") => redactWidgetOutput(d, p, { ...aud, surface: surface as never }),
    on: () => () => {},
    activeInterval: () => () => {},
  },
}));

const { Store } = await import("../src/store");
const { StoreCtx, modal } = await import("../src/ui/ctx");
const { BuiltinView } = await import("../src/ui/builtins");
const { audience } = await import("../src/ui/Redacted");
const { App } = await import("../src/ui/App");

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); aud = {}; audience.value = aud; modal.value = null; });

function host(over: Partial<HostApi> = {}): HostApi {
  return {
    async widgets() { return { decls: [], source: "widgets" }; }, async actions() { return []; },
    async invokeRead() { return {}; }, async invokePerson() { return {}; }, async activity() { return []; },
    async requests() { return { ok: true, requests: [] }; },
    async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
    appIconUrl: () => "", openView: vi.fn(), async askAgent() { return "intent"; }, toast: vi.fn(), ...over,
  };
}
const kv = { async get() { return null; }, async set() {} };
// Local-time dates, so the card reads the same in every time zone.
const at = (h: number, m = 0) => new Date(2026, 0, 5, h, m).getTime();
const data = (): BriefingInput => ({
  now: at(9),
  meetings: { installed: true, privacy: "private", data: { kind: "list", items: [{ id: "m1", title: "Standup with Dana", time: at(10, 30), open: { app: "dev.mini.schedule", view: "main" }, action: { action: "schedule.join", input: { id: "m1" }, label: "Join" } as never }] } },
  requests: { ok: true, requests: [{ id: "q1", kind: "action", summary: "Send the report", risk: "high", createdAt: 1 }] },
  runs: [{ id: "run1", title: "Draft plan", status: "waiting" }],
  bots: { installed: true, privacy: "private", data: { kind: "list", items: [{ id: "b", title: "Inbox triage", badge: "Circuit open", tint: "danger", open: { app: "dev.mini.agent", view: "main", params: { conversationId: "b" } } }], footer: { text: "0 active · 1 needs attention" } } },
  focus: { installed: false },
  due: { installed: true, privacy: "private", data: { kind: "list", items: [{ id: "t", title: "Secret launch", badge: "Fri" }], footer: { text: "1 due in 7 days" } } },
  recipes: { installed: true, error: "Recipes is turned off." },
});
const draw = (s: InstanceType<typeof Store>, d: BriefingInput | undefined = data()) => {
  audience.value = aud;
  render(<StoreCtx.Provider value={s}><BuiltinView inst={{ id: "t", ref: { t: "builtin", id: "today" }, size: "xl" }} id="today" state={{ status: "ok", data: d && { ...d, boardScope: s.boardScope() } }} /></StoreCtx.Provider>, root);
};
const button = (re: RegExp) => [...root.querySelectorAll("button")].find((b) => re.test(b.getAttribute("aria-label") ?? b.textContent ?? "")) as HTMLButtonElement | undefined;
const row = (id: string) => [...root.querySelectorAll(".td-i")].find((li) => li.querySelector(".li-t")?.textContent === id)!;

describe("Dashboard Ask the Agent", () => {
  const input = () => root.querySelector<HTMLTextAreaElement>('[aria-label="Ask the Agent, or write something down"]')!;
  const type = (value: string) => act(() => { const el = input(); el.value = value; el.dispatchEvent(new Event("input", { bubbles:true })); });
  const submit = () => input().form!.dispatchEvent(new Event("submit", { bubbles:true, cancelable:true }));
  const mountAsk = async (askAgent: HostApi["askAgent"]) => {
    const s = new Store({ host:host({ askAgent }), kv });
    await s.load();
    await act(() => render(<StoreCtx.Provider value={s}><BuiltinView inst={{ id:"g", ref:{ t:"builtin", id:"greeting" }, size:"xl" }}
      id="greeting" state={{ status:"ok" }} /></StoreCtx.Provider>, root));
    return s;
  };

  it("sends only one request and does not replace a newer draft when the old handoff is cancelled", async () => {
    let finish!: (v: "cancelled") => void;
    const ask = vi.fn(() => new Promise<"cancelled">(resolve => { finish = resolve; }));
    const s = await mountAsk(ask);
    try {
      await type("My first question");
      await act(() => { submit(); submit(); });
      expect(ask.mock.calls).toEqual([["My first question", undefined, true]]);
      await type("My next private question");
      await act(async () => { finish("cancelled"); await Promise.resolve(); });
      expect(input().value).toBe("My next private question");
      expect(ask).toHaveBeenCalledTimes(1);
    } finally { s.dispose(); }
  });

  it("consumes a repeated Enter on a restored Agent draft, without intercepting a fresh press or composition", async () => {
    const ask = vi.fn(async () => "cancelled" as const);
    const s = await mountAsk(ask);
    const key = (key: string, repeat = false, isComposing = false, keyCode = 0) =>
      new KeyboardEvent("keydown", { key, repeat, isComposing, keyCode, bubbles: true, cancelable: true });
    try {
      await type("Keep the original after cancel");
      await act(async () => { submit(); await Promise.resolve(); });
      expect(input().value).toBe("Keep the original after cancel");
      const held = key("Enter", true);
      input().dispatchEvent(held);
      expect(held.defaultPrevented).toBe(true);
      for (const permitted of [key("Enter", false, true), key("Enter", true, true), key("Enter", true, false, 229), key("a", true)]) {
        input().dispatchEvent(permitted);
        expect(permitted.defaultPrevented).toBe(false);
      }
      expect(ask.mock.calls).toEqual([["Keep the original after cancel", undefined, true]]);
      await act(async () => { input().dispatchEvent(key("Enter")); await Promise.resolve(); });
      expect(ask).toHaveBeenCalledTimes(2);
      const newline = new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true });
      input().dispatchEvent(newline);
      expect(newline.defaultPrevented).toBe(false);
    } finally { s.dispose(); }
  });

  it("asks with the actual current field even if Send comes before repaint", async () => {
    const ask = vi.fn(async () => "cancelled" as const);
    const s = await mountAsk(ask);
    try {
      await type("Earlier question");
      await act(async () => {
        const field = input();
        field.value = "Final question";
        field.dispatchEvent(new Event("input", { bubbles: true }));
        submit(); submit();
      });
      expect(ask.mock.calls).toEqual([["Final question", undefined, true]]);
      expect(input().value).toBe("Final question");
    } finally { s.dispose(); }
  });

  it("a suggestion asks at once, and makes way for the places once something is typed", async () => {
    const ask = vi.fn(async () => "intent" as const);
    const s = await mountAsk(ask);
    // Not a new Mini: the Agent was asked before.
    await act(() => { s.noteSetup("asked"); });
    try {
      await act(() => button(/^What needs my attention today/)?.click());
      expect(ask.mock.calls).toEqual([["What needs my attention today?", undefined, true]]);
      await type("Leave this draft here");
      expect(button(/^What needs my attention today/)).toBeUndefined();
      expect(button(/^Note$/)).toBeDefined();
      await type("");
      expect(button(/^What needs my attention today/)).toBeDefined();
    } finally { s.dispose(); }
  });

});

describe("Today card", () => {
  it("draws seven labelled lines with a status badge each", async () => {
    const s = new Store({ host: host(), kv }); await s.load();
    draw(s);
    expect([...root.querySelectorAll(".td-i .li-t")].map((e) => e.textContent)).toEqual(["Meetings", "Requests", "Agent runs", "Bots", "Focus", "Due soon", "Next routines"]);
    expect(root.querySelector('[role="status"]')?.textContent).toBe("3 things need you");
    expect(row("Requests").textContent).toContain("1 waiting");
    expect(row("Meetings").textContent).toContain("Next: Standup with Dana, 10:30");
    expect(row("Focus").getAttribute("data-state")).toBe("missing");
    expect(row("Focus").textContent).toContain("Focus is not installed");
    expect(row("Next routines").textContent).toContain("Recipes is turned off.");
    expect(row("Next routines").textContent).toContain("Unavailable");
    expect(root.textContent).toContain("Inbox triage");
    s.dispose();
  });

  it("keeps a quiet line quiet: no Clear badge, and none on an idle line", async () => {
    const s = new Store({ host: host(), kv }); await s.load();
    draw(s, { ...data(), requests: { ok: true, requests: [] } });
    const badges = (label: string) => row(label).querySelector(".td-row")?.childElementCount;
    expect(row("Requests").textContent).not.toContain("Clear");
    expect(badges("Requests")).toBe(1);
    for (const li of root.querySelectorAll('.td-i[data-state="idle"]')) expect(li.querySelector(".td-row")?.childElementCount).toBe(1);
    expect(badges("Meetings")).toBe(2); // a line with news keeps its badge
    s.dispose();
  });

  it("opens things, and never offers to approve or deny", async () => {
    const h = host(); const s = new Store({ host: h, kv }); await s.load();
    draw(s);
    expect([...root.querySelectorAll("button")].some((b) => /approve|deny/i.test(`${b.textContent} ${b.getAttribute("aria-label")}`))).toBe(false);
    await act(() => { button(/^Send the report/)!.click(); });
    expect(h.openView).toHaveBeenLastCalledWith({ app: "core", view: "requests", params: { request: "q1" } });
    await act(() => { button(/^Draft plan/)!.click(); });
    expect(h.openView).toHaveBeenLastCalledWith({ app: "dev.mini.agent", view: "run", params: { runId: "run1" } });
    await act(() => { button(/^Focus:/)!.click(); });
    expect(h.openView).toHaveBeenLastCalledWith({ app: "core", view: "library" });
    await act(() => { button(/^Bots:/)!.click(); });
    expect(h.openView).toHaveBeenLastCalledWith({ app: "dev.mini.agent", view: "main" });
    await act(() => { button(/^Meetings:/)?.click(); });
    expect(h.openView).toHaveBeenLastCalledWith({ app: "dev.mini.schedule", view: "main" });
    await act(() => { button(/^Standup with Dana/)?.click(); });
    expect(h.openView).toHaveBeenLastCalledWith({ app: "dev.mini.schedule", view: "main" });
    expect([...root.querySelectorAll("button")].some((b) => /join/i.test(`${b.textContent} ${b.getAttribute("aria-label")}`))).toBe(false);
    s.dispose();
  });

  it("keeps private things back while presenting, but still counts requests", async () => {
    const s = new Store({ host: host(), kv }); await s.load();
    aud = { presenting: true };
    draw(s);
    const text = root.textContent ?? "";
    for (const secret of ["Secret launch", "Inbox triage", "Send the report", "Draft plan", "Standup with Dana", "10:30"]) expect(text).not.toContain(secret);
    expect(row("Due soon").getAttribute("data-state")).toBe("hidden");
    expect(row("Meetings").getAttribute("data-state")).toBe("hidden");
    expect(row("Meetings").textContent).toContain("Hidden while someone else may be looking");
    expect(row("Bots").textContent).toContain("Hidden");
    expect(row("Requests").textContent).toContain("1 waiting");
    s.dispose();
  });

  it("draws nothing before its data arrives, and a calm card when nothing is installed", async () => {
    const s = new Store({ host: host(), kv }); await s.load();
    render(<StoreCtx.Provider value={s}><BuiltinView inst={{ id: "t", ref: { t: "builtin", id: "today" }, size: "xl" }} id="today" state={{ status: "loading" }} /></StoreCtx.Provider>, root);
    expect(root.textContent).toBe("");
    draw(s, { requests: { ok: true, requests: [] }, runs: null, bots: { installed: false }, focus: { installed: false }, due: { installed: false }, recipes: { installed: false }, meetings: { installed: false } });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("You're all caught up");
    expect(root.querySelectorAll('.td-i[data-state="missing"]').length).toBe(6);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    s.dispose();
  });
});

describe("Layouts dialog", () => {
  const text = (re: RegExp) => [...document.querySelectorAll("button")].find((b) => re.test(b.getAttribute("aria-label") ?? "") || re.test(b.textContent?.trim() ?? "")) as HTMLButtonElement | undefined;
  const press = (re: RegExp) => { const b = text(re); if (!b) throw new Error(`no button ${re}`); b.click(); };
  it("switches to a preset and adds the briefing cards from edit mode", async () => {
    const s = new Store({ host: host(), kv }); await s.load();
    render(<App store={s} />, root);
    expect(text(/^Layouts$/)).toBeUndefined();
    await act(() => { text(/^Edit$/)!.click(); });
    // Layouts lives in the Editing bar's More menu.
    expect(text(/^Layouts/)).toBeUndefined();
    await act(() => press(/^More$/));
    await act(() => press(/^Layouts…$/));
    await vi.waitFor(() => { expect(document.body.textContent).toContain("Your day in one place, with Needs you"); }, { timeout: 8000 }); // the dialogs are a chunk of their own, loaded on first use
    expect(text(/^Use the Today layout$/)).toBeTruthy();
    await act(() => { text(/^Use the Minimal layout$/)!.click(); });
    expect(modal.value).toBeNull();
    expect(s.doc.value!.items.map((i) => (i.ref as { id: string }).id)).toEqual(["greeting", "needs-you", "clock"]);
    await act(() => press(/^More$/));
    await act(() => press(/^Layouts…$/));
    await act(() => { text(/^Add Today and Bots$/)!.click(); });
    expect((s.doc.value!.items[0].ref as { id: string }).id).toBe("today");
    expect(s.toastText.value).toContain("Added Today.");
    s.dispose();
  });
});

describe("Today briefing summary after individual source checks", () => {
  const runAction = "agent.runs.list.v1";
  const focusAction = "focus.widget.active.v1";
  const checks = [
    { fail: runAction, label: "Agent runs", request: false, summary: "Couldn’t check everything" },
    { fail: focusAction, label: "Focus", request: false, summary: "Couldn’t check everything" },
    { fail: null, label: null, request: false, summary: "You're all caught up" },
    { fail: focusAction, label: "Focus", request: true, summary: "1 thing needs you" },
  ];

  it.each(checks)("announces $summary with source failure $fail and a waiting request: $request", async ({ fail, label, request, summary }) => {
    const invokeRead = vi.fn(async (action: string, _input: unknown) => {
      if (action === fail) throw new Error("Could not read this source.");
      if (action === runAction) return { runs: [] };
      if (action === focusAction) return { kind: "markdown", markdown: "Focus · Idle" };
      throw new Error(`Unexpected source read: ${action}`);
    });
    const invokePerson = vi.fn(async () => ({}));
    const openView = vi.fn();
    const requests = vi.fn(async (): ReturnType<HostApi["requests"]> => ({
      ok: true, requests: request ? [{ id: "r1", kind: "action", summary: "Review sample", risk: "low", createdAt: 1 }] : [],
    }));
    const h = host({
      async widgets() {
        return { source: "widgets", decls: [
          { appId: "dev.mini.agent", appName: "Agent", id: "runs", title: "Runs", action: "agent.widget.runs.v1", sizes: ["m"], defaultSize: "m", refreshSec: 60 },
          { appId: "dev.mini.focus", appName: "Focus", id: "active", title: "Focus", action: focusAction, sizes: ["m"], defaultSize: "m", refreshSec: 60 },
        ] };
      },
      requests, invokeRead, invokePerson, openView,
    });
    const set = vi.fn(async () => {});
    const pane = { v: 1, customs: {}, edited: true, seeded: [], items: [{ id: "clock", ref: { t: "builtin", id: "clock" }, size: "s" }] };
    let now = at(9);
    const store = new Store({ host: h, kv: { async get(key) { return key === "dashboard.v1" ? pane : null; }, set }, now: () => now });
    try {
      await store.load();
      now += 3_000;
      invokeRead.mockClear(); requests.mockClear();
      const input = await store.loadBuiltin("today") as BriefingInput;
      await act(() => draw(store, input));
      expect(invokeRead.mock.calls).toHaveLength(2);
      expect(invokeRead.mock.calls).toEqual(expect.arrayContaining([[runAction, { limit: 20 }], [focusAction, {}]]));
      expect(requests).toHaveBeenCalledTimes(1);
      expect(row("Focus").getAttribute("data-state")).toBe(fail === focusAction ? "error" : "idle");
      expect(row("Agent runs").getAttribute("data-state")).toBe(fail === runAction ? "error" : "idle");
      if (label) {
        const item = row(label);
        const target = item.querySelector("button");
        expect(target?.getAttribute("aria-label")).toBe(`${label}: Could not read this source.`);
        target?.click();
        expect(openView.mock.calls).toEqual([[{ app: label === "Focus" ? "dev.mini.focus" : "dev.mini.agent", view: "main", params: undefined }]]);
      } else expect(openView).not.toHaveBeenCalled();
      expect(invokeRead).toHaveBeenCalledTimes(2);
      expect(requests).toHaveBeenCalledTimes(1);
      expect(invokePerson).not.toHaveBeenCalled();
      expect(set).not.toHaveBeenCalled();
      expect(root.querySelector('[role="status"]')?.textContent).toBe(summary);
    } finally {
      store.dispose();
    }
  });
});
