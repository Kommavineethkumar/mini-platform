// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { PairingStatus, RemoteCommand, RemotePendingRequest, RemoteSnapshot } from "../src/protocol";
import { REMOTE_BOOTSTRAP_META } from "../src/protocol";
import { PINS_KEY, PREFS_KEY, RELAY_PREFS_KEY, deviceName } from "../src/model";
import { digestItem, type SayDigest } from "../src/sayland";
import { handItem, phoneLabel } from "../src/remotehand";
import { NOTES, REMOTE as REMOTE_APP, snapshot as fixtureSnapshot } from "./fixtures";

const snapshot = (...args: Parameters<typeof fixtureSnapshot>) => ({ ...fixtureSnapshot(...args), contextBoundActions: true });

// ---------------------------------------------------------------- a fake Mini

const m = vi.hoisted(() => {
  const state = {
    snap: null as unknown as RemoteSnapshot,
    pairing: null as unknown as PairingStatus,
    acts: [] as RemoteCommand[],
    calls: [] as { method: string; path: string; body?: unknown }[],
    listeners: new Map<string, Set<(v: unknown) => void>>(),
    kv: new Map<string, unknown>(),
    missingRemote: false,
    widgetFails: false, widgetData: undefined as unknown,
  };
  const emit = (event: string, v: unknown) => state.listeners.get(event)?.forEach((cb) => cb(v));
  const mini = {
    ready: vi.fn(async () => ({})),
    view: { id: "main", instance: "i1", slot: "pane" },
    settings: {} as Record<string, unknown>,
    context: { workspace: "local:one" },
    hostUrl: "http://127.0.0.1:41733",
    on: vi.fn((event: string, cb: (v: unknown) => void) => {
      if (!state.listeners.has(event)) state.listeners.set(event, new Set());
      state.listeners.get(event)!.add(cb);
      return () => state.listeners.get(event)?.delete(cb);
    }),
    request: vi.fn(async (method: string, path: string, body?: any) => {
      state.calls.push({ method, path, body });
      const notFound = () => Object.assign(new Error("not found"), { status: 404, code: "not_found" });
      if (path.startsWith("/api/v1/remote/") && state.missingRemote) throw notFound();
      if (method === "GET" && path === "/api/v1/remote/state") return structuredClone(state.snap);
      if (method === "GET" && path === "/api/v1/remote/pairing") return structuredClone(state.pairing);
      if (method === "POST" && path === "/api/v1/remote/act") {
        state.acts.push(body);
        if (body.op === "read_widget" && state.widgetFails) return { ok: false, error: { code: "unavailable", message: "The app is not running." } };
        if (body.op === "read_widget" && state.widgetData) return { ok: true, widget: { status: "ok", data: state.widgetData } };
        if (body.op === "read_widget") return { ok: true, widget: { status: "ok", data: { kind: "metric", title: "Pinned notes", value: 7, unit: "notes", caption: "Pinned this week" } } };
        return { ok: true, status: "ok", output: {} };
      }
      if (method === "POST" && path === "/api/v1/remote/pairing/start") {
        const relayUrl = body.mode === "relay" ? body.relayUrl : null;
        const directPairingUrl = "http://192.168.1.8:7420/remote/rs_8f2b#pair=K7QX29MF";
        state.pairing = {
          ...state.pairing, active: true, mode: body.mode, sessionId: "rs_8f2b", pairCode: "K7QX29MF", pairExpiresAt: Date.now() + 600_000,
          pairingUrl: relayUrl ? `${relayUrl}/remote/rs_8f2b#pair=K7QX29MF` : directPairingUrl,
          directPairingUrl, relayUrl, relayConnected: !!relayUrl,
          devices: [{ id: "d1", name: "Mobile Safari", pairedAt: 1, lastSeenAt: Date.now(), via: body.mode }],
        };
        return structuredClone(state.pairing);
      }
      if (method === "POST" && path === "/api/v1/remote/pairing/stop") {
        state.pairing = basePairing();
        return structuredClone(state.pairing);
      }
      if (method === "DELETE" && path.startsWith("/api/v1/remote/pairing/devices/")) {
        state.pairing = { ...state.pairing, devices: state.pairing.devices.filter((d) => !path.endsWith(d.id)) };
        return structuredClone(state.pairing);
      }
      // Fallback host APIs.
      if (path === "/api/v1/apps") return [{ id: "dev.mini.notes", version: "1.0.0", enabled: true, manifest: { name: "Notes", views: [{ id: "main", title: "Notes", slots: ["pane"] }], topbar: { actions: [{ id: "new", title: "New note", icon: "plus", action: "notes.create.v1" }] }, actions: [] } }];
      if (path.startsWith("/api/v1/actions")) return [{ appId: "dev.mini.notes", appName: "Notes", id: "notes.sync.v1", title: "Sync notes", sideEffect: "local", handler: "worker", input: { type: "object", properties: {} } }];
      if (path.startsWith("/api/v1/requests?")) return [{ id: "rq9", kind: "action", summary: "Delete 3 notes", risk: "high", status: "pending", actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" }, createdAt: Date.now(), expiresAt: Date.now() + 60_000, detail: {} }];
      if (path.startsWith("/api/v1/requests/")) return {};
      if (path === "/api/v1/sessions") return [];
      throw notFound();
    }),
    invoke: vi.fn(async () => ({ status: "ok", output: {}, invocation: "i" })),
    activity: { list: vi.fn(async () => []) },
    ui: { openView: vi.fn(), toast: vi.fn() },
    kv: { get: vi.fn(async (k: string) => state.kv.get(k)), set: vi.fn(async (k: string, v: unknown) => { state.kv.set(k, v); }) },
    handle: vi.fn(() => () => {}),
    status: { set: vi.fn(async () => {}), clear: vi.fn(async () => {}) },
  };
  return { state, mini, emit };
});
vi.mock("@mini/sdk", () => ({ mini: m.mini }));

import { GUARD_MS } from "@mini/kit";
import { asksToPair, mount } from "../src/ui/App";
import { PairEntry } from "../src/ui/PairEntry";
import { KEEP_MS } from "../src/ui/TouchBar";
import type { LinkSource } from "../src/client";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const host = document.createElement("div");
document.body.append(host);
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const btn = (text: string) => {
  const b = buttons().find((x) => x.textContent?.replace(/\s+/g, " ").trim() === text) ?? buttons().find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`no button "${text}" in: ${buttons().map((x) => x.textContent?.trim() || x.getAttribute("aria-label")).join(" | ")}`);
  return b;
};
const byLabel = <T extends Element = HTMLElement>(label: string) => {
  const el = document.querySelector<T & Element>(`[aria-label="${label}"]`);
  if (!el) throw new Error(`no element labelled "${label}"`);
  return el as unknown as T;
};
const click = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); }); await flush(); };
/** Past the click-through guard: Allow once waits this long once its request comes into view. */
const guard = () => act(async () => { await new Promise((r) => setTimeout(r, GUARD_MS + 40)); });
const type = async (el: HTMLInputElement, v: string) => { await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const submit = async (form: Element) => { await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await flush(); };
/** An action the bar has no room for, or that needs an item first: it is in More. */
const inMore = async (text: string) => { await click(byLabel("More")); await click(btn(text)); };
const acts = (op: string) => m.state.acts.filter((a) => a.op === op);
const must = <T extends Element = HTMLElement>(sel: string) => {
  const el = host.querySelector<T>(sel);
  if (!el) throw new Error(`nothing matches "${sel}"`);
  return el;
};

function basePairing(): PairingStatus {
  return { active: false, mode: "off", sessionId: null, pairCode: null, pairExpiresAt: null, pairingUrl: null, directPairingUrl: null, relayUrl: null, relayConnected: false, localPortalRunning: false, availablePortals: [], devices: [] };
}

beforeEach(() => {
  m.state.snap = snapshot();
  m.state.pairing = basePairing();
  m.state.acts = [];
  m.state.calls = [];
  m.state.kv.clear();
  m.state.listeners.clear();
  m.state.missingRemote = false;
  m.mini.view.slot = "pane";
  try { localStorage.clear(); } catch { /* ignore */ }
});
afterEach(async () => {
  await act(async () => { render(null, host); });
  document.body.querySelectorAll(".modal-wrap").forEach((x) => x.remove());
  vi.clearAllMocks();
});

async function mountDesktop() {
  await act(async () => { await mount(host, { miniOptions: { debounceMs: 1, pollMs: 50 } }); });
  await flush();
}

// ================================================================ desktop: Touch Bar + Control Deck

describe("desktop Touch Bar and Control Deck", () => {
  it("shows the focused app, its live status and actions, and the deck sections", async () => {
    await mountDesktop();
    expect(host.querySelector(".remote")?.getAttribute("data-layout")).toBe("deck");
    const pill = host.querySelector(".app-pill")!;
    expect(pill.textContent).toContain("Notes");
    // It follows the app in use without a word about it.
    expect(host.querySelector(".follow-toggle")).toBeNull();
    const img = pill.querySelector<HTMLImageElement>("img.app-glyph");
    expect(img?.getAttribute("src")).toMatch(/^data:image\/svg\+xml;utf8,/);
    expect(pill.innerHTML).not.toContain("<path d=\"M4 2h8v12H4z\""); // the app's SVG is never inlined as markup
    const scrub = byLabel("Notes actions");
    expect(scrub.textContent).toContain("Groceries"); // live view subtitle
    expect(scrub.textContent).toContain("New note");
    expect(scrub.textContent).toContain("Sync notes");
    expect(scrub.querySelector(".act.input")?.textContent).toContain("…");
    expect(scrub.textContent).not.toContain("Pinned widget");
    for (const h of ["Actions", "App options", "Top bar and system", "Apps"]) expect(host.textContent).toContain(h);
    // The focused app's widget is read live.
    expect(acts("read_widget")).toEqual([{ op: "read_widget", appId: "dev.mini.notes", widgetId: "pinned" }]);
    expect(host.querySelector(".w-value")?.textContent).toContain("7");
    expect(m.mini.handle).toHaveBeenCalledWith("remote.focus.v1", expect.any(Function));
  });

  it("a card says its figure with the words that belong to it", async () => {
    m.state.widgetData = { kind: "list", title: "Next hour", value: 25, subtitle: "min to go", items: [{ title: "Write the report" }] };
    await mountDesktop();
    expect(host.querySelector(".widget-head")?.textContent).toBe("Next hour25 min to go");
    m.state.widgetData = undefined;
  });

  it("says what the bar is for, and offers a phone in words until one is paired", async () => {
    m.mini.view.slot = "dock";
    const setTitle = vi.fn();
    (m.mini as any).ui.setTitle = setTitle;
    m.state.pairing = { ...m.state.pairing, devices: [] };
    await mountDesktop();
    expect(setTitle).toHaveBeenLastCalledWith("Buttons for Notes");
    expect(byLabel("Connect a phone").textContent).toBe("Connect a phone");
  });

  it("with no other app shows only what can work", async () => {
    m.state.snap = snapshot({ apps: [REMOTE_APP], sessions: [], agentRuns: [], requests: [] });
    await mountDesktop();
    expect(host.textContent).toContain("Add another app to Mini, and its buttons appear here.");
    expect(host.querySelector(".follow-toggle")).toBeNull();
    expect(host.textContent).not.toMatch(/Ask the Agent|Actions/);
    expect(byLabel("What the agent may do").textContent).toBe("Look onlyAsk firstMake changes");
  });

  it("in a narrow pane too, offers to ask the Agent only when it is in Mini", async () => {
    const wide = window.innerWidth;
    try {
      (window as { innerWidth: number }).innerWidth = 320;
      m.state.snap = snapshot({ apps: [NOTES, REMOTE_APP], sessions: [], agentRuns: [], requests: [] });
      await mountDesktop();
      expect(host.querySelector(".mobile")).toBeTruthy();
      expect(host.textContent).not.toContain("Ask the Agent");
      expect(host.querySelector("textarea")).toBeNull();
    } finally { (window as { innerWidth: number }).innerWidth = wide; }
  });

  it("sets what the agent may do with the arrow keys, from one Tab stop", async () => {
    await mountDesktop();
    const choices = () => [...byLabel("What the agent may do").querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(choices().map((c) => c.tabIndex)).toEqual([-1, 0, -1]);
    const press = async (key: string) => { await act(async () => { byLabel("What the agent may do").querySelector('[aria-checked="true"]')!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); }); await flush(); };
    await press("ArrowLeft");
    expect(acts("set_agent_mode")).toEqual([{ op: "set_agent_mode", mode: "read" }]);
    expect(choices().map((c) => c.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
  });

  it("switches the focused app from the App Switcher and back to Follow Active", async () => {
    await mountDesktop();
    await click(host.querySelector(".app-pill")!);
    const panel = byLabel("Choose an app");
    const term = [...panel.querySelectorAll("button")].find((b) => b.textContent?.includes("Terminal"))!;
    await click(term);
    expect(host.querySelector(".app-pill")?.textContent).toContain("Terminal");
    expect(host.querySelector(".follow-toggle")?.getAttribute("aria-pressed")).toBe("false");
    expect(byLabel("Terminal actions").textContent).toContain("New tab");
    await flush();
    expect(m.state.kv.get(PREFS_KEY)).toEqual({ appId: "dev.mini.terminal", followActive: false });
    // remote.focus.v1 (handler "ui") answers with the resolved target.
    const handler = (m.mini.handle.mock.calls as unknown as [string, (i: unknown) => unknown][]).find((c) => c[0] === "remote.focus.v1")![1];
    let out: unknown;
    await act(async () => { out = handler({ followActive: true }); });
    expect(out).toEqual({ focusedAppId: "dev.mini.notes", followActive: true });
    await flush();
    expect(host.querySelector(".app-pill")?.textContent).toContain("Notes");
  });

  it("stays on an app from More, and one tap beside the app pill follows the active app again", async () => {
    await mountDesktop();
    const toggle = () => host.querySelector<HTMLButtonElement>(".follow-toggle");
    expect(toggle()).toBeNull();
    await inMore("Stay on Notes");
    expect(toggle()?.getAttribute("aria-pressed")).toBe("false");
    expect(toggle()?.textContent).toBe("Follow");
    expect(m.state.kv.get(PREFS_KEY)).toEqual({ appId: "dev.mini.notes", followActive: false });
    await click(must(".follow-toggle"));
    expect(toggle()).toBeNull();
    expect(m.state.kv.get(PREFS_KEY)).toMatchObject({ followActive: true });
  });

  it("sends a prompt that the desktop follows, keeps talking to its chat, and can stop following", async () => {
    await mountDesktop();
    const askOut = { ok: true, status: "ok", output: { conversationId: "c_new", runId: "r1", text: "hi" } };
    const real = m.mini.request.getMockImplementation()!;
    m.mini.request.mockImplementation(async (method: string, path: string, body?: any) => {
      if (method === "POST" && path === "/api/v1/remote/act" && body?.op === "invoke_action") { m.state.acts.push(body); return askOut; }
      return real(method, path, body);
    });
    const follow = () => host.querySelector<HTMLButtonElement>(".lo-follow")!;
    expect(follow().getAttribute("aria-pressed")).toBe("true");
    const box = host.querySelector<HTMLTextAreaElement>(".deck-sec textarea")!;
    await type(box as unknown as HTMLInputElement, "Summarize my notes");
    await click(btn("Send"));
    // Following: the desktop brings Agent forward, and the prompt says the desktop should follow its chat.
    expect(acts("focus_app").at(-1)).toMatchObject({ appId: "dev.mini.agent", openIfClosed: true });
    expect(acts("invoke_action").at(-1)).toMatchObject({ action: "agent.ask.v1", input: { prompt: "Summarize my notes" }, follow: true });
    // The next prompt goes on in the chat the first one started, and the desktop is asked to show that chat.
    await type(box as unknown as HTMLInputElement, "And the oldest one?");
    await click(btn("Send"));
    expect(acts("focus_app").at(-1)).toMatchObject({ params: { conversationId: "c_new" } });
    expect(acts("invoke_action").at(-1)).toMatchObject({ input: { prompt: "And the oldest one?", conversationId: "c_new" }, follow: true });
    // Not following: no focus change on the desktop, and the host is told not to switch chats.
    await click(follow());
    expect(follow().getAttribute("aria-pressed")).toBe("false");
    const focusBefore = acts("focus_app").length;
    await type(box as unknown as HTMLInputElement, "One more");
    await click(btn("Send"));
    expect(acts("focus_app").length).toBe(focusBefore);
    expect(acts("invoke_action").at(-1)).toMatchObject({ follow: false });
  });

  it("runs a one-tap quick action with feedback, and a parameterized one through the input sheet", async () => {
    await mountDesktop();
    await click(btn("Sync notes"));
    expect(acts("invoke_action")).toEqual([{ op: "invoke_action", action: "notes.sync.v1", input: {}, context: { workspace: "local:one" } }]);
    expect(host.querySelector(".fb-ok")).toBeTruthy();

    await inMore("Search notes…");
    const sheet = byLabel<HTMLFormElement>("Action: Search notes");
    await submit(sheet);
    expect(sheet.textContent).toContain("Query is required");
    await type(sheet.querySelector<HTMLInputElement>("#f-query")!, "milk");
    await type(sheet.querySelector<HTMLInputElement>("input[type=number]")!, "5");
    await submit(sheet);
    expect(acts("invoke_action").at(-1)).toEqual({ op: "invoke_action", action: "notes.search.v1", input: { query: "milk", limit: 5 }, context: { workspace: "local:one" } });
  });

  it("invalidates an open action sheet when the desktop changes project", async () => {
    const context = { account: "account", org: "org", workspace: "account/team", project: "first" };
    m.state.snap = snapshot({ context });
    await mountDesktop();
    await inMore("Search notes…");
    expect(byLabel("Action: Search notes")).toBeTruthy();

    const next = snapshot({ context: { ...context, project: "second" } });
    await act(async () => { m.emit("remote.state", { type: "remote.state", snapshot: next }); });
    await flush();
    expect(host.querySelector('[aria-label="Action: Search notes"]')).toBeNull();
    expect(host.textContent).toContain("The desktop workspace or project changed");
    expect(acts("invoke_action")).toEqual([]);

    await click(btn("Sync notes"));
    expect(acts("invoke_action").at(-1)).toMatchObject({ context: next.context });
  });

  it("asks before a destructive action and pins actions to the strip", async () => {
    await mountDesktop();
    await click(byLabel("Run Empty trash"));
    const sheet = byLabel<HTMLFormElement>("Action: Empty trash");
    await submit(sheet);
    expect(sheet.textContent).toContain("can't be undone");
    expect(acts("invoke_action")).toEqual([]);
    await click(btn("Yes, run it"));
    expect(acts("invoke_action")).toEqual([{ op: "invoke_action", action: "notes.purge.v1", input: {}, context: { workspace: "local:one" } }]);

    await click(byLabel("Pin Sync notes"));
    await flush();
    expect(m.state.kv.get(PINS_KEY)).toEqual({ "dev.mini.notes": ["notes.sync.v1"] });
    expect(byLabel("Notes actions").querySelector(".act.pin")?.textContent).toContain("Sync notes");
  });

  it("approves a pending request from Needs You", async () => {
    m.state.snap = snapshot({ requests: [{ id: "rq1", kind: "action", appId: "dev.mini.notes", action: "notes.purge.v1", summary: "Agent wants to empty the trash", risk: "high", actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" }, createdAt: Date.now(), expiresAt: Date.now() + 120_000 }] });
    await mountDesktop();
    expect(btn("Needs you").querySelector(".num")?.textContent).toBe("1");
    expect(host.textContent).toContain("Needs you");
    expect(host.textContent).toContain("High risk");
    // Inside Mini as on a phone: Don't allow and Allow once, nothing that lasts (TRUST-SPEC.md 5.11, S7).
    const card = host.querySelector(".deck .req")!;
    expect([...card.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["Don't allow", "Allow once"]);
    expect(card.querySelector(".req-cells")?.textContent).toContain("Can't be undone");
    await guard();
    await click(btn("Allow once"));
    expect(acts("decide_request")).toEqual([{ op: "decide_request", requestId: "rq1", decision: "allow_once" }]);
    expect(host.textContent).not.toContain("Agent wants to empty the trash");
  });

  it("names the app that asks once, also one this device does not list", async () => {
    const asks = (id: string, title: string): RemotePendingRequest => ({ id, kind: "action", appId: "dev.mini.notes", action: "notes.create.v1", summary: "Notes by Acme wants to create a note (Notes)", risk: "medium", actor: { kind: "app", appId: "com.acme.notes", name: "Notes by Acme" }, card: { title, what: { text: "Create a note", source: "mini" } }, createdAt: Date.now(), expiresAt: Date.now() + 120_000 });
    m.state.snap = snapshot({ requests: [asks("rq1", "Create a note"), asks("rq2", "Create 'Plan'")] });
    await mountDesktop();
    expect([...host.querySelectorAll(".deck .req-title")].map((x) => x.textContent)).toEqual(["Notes by Acme wants to create a note (Notes)", "Create 'Plan'Notes by Acme"]);
    expect(host.textContent).not.toContain("com.acme.notes");
  });

  it("answers an agent question with a choice or text", async () => {
    m.state.snap = snapshot({ requests: [{ id: "q1", kind: "question", appId: "dev.mini.agent", summary: "Which branch?", prompt: "Which branch should I deploy?", choices: [{ id: "main", label: "main" }, { id: "dev", label: "dev" }], allowText: true, risk: "low", actor: { kind: "agent", appId: "dev.mini.agent" }, createdAt: Date.now(), expiresAt: Date.now() + 60_000 }] });
    await mountDesktop();
    expect(host.textContent).toContain("Which branch should I deploy?");
    const card = host.querySelector(".deck .req")!;
    await click([...card.querySelectorAll("button")].find((b) => b.textContent === "dev")!);
    expect(acts("decide_request")).toEqual([{ op: "decide_request", requestId: "q1", decision: "answer", answer: { choiceId: "dev" } }]);
  });

  it("controls the agent run and sends a quick ask", async () => {
    m.state.snap = snapshot({ agentRuns: [{ id: "run1", title: "Fix the tests", status: "running", steps: 3 }] }, { activeAppId: "dev.mini.agent" });
    await mountDesktop();
    expect(byLabel("Agent actions").textContent).toContain("Step 3");
    await click(byLabel("Agent actions").querySelector<HTMLButtonElement>(".live button:nth-of-type(2)")!);
    expect(acts("invoke_action")).toEqual([{ op: "invoke_action", action: "agent.run.pause.v1", input: { task: "run1" }, context: { workspace: "local:one" } }]);
    await type(byLabel<HTMLInputElement>("Ask the Agent"), "Summarize my day");
    await submit(byLabel<HTMLFormElement>("Ask the agent"));
    expect(acts("focus_app").at(-1)).toMatchObject({ op: "focus_app", appId: "dev.mini.agent", params: { prompt: "Summarize my day", send: true } });
  });

  it("updates in real time from remote.state events and toggles system controls", async () => {
    await mountDesktop();
    const next = snapshot({}, { activeAppId: "dev.mini.terminal", activities: [{ key: "dev.mini.terminal/p.failed", appId: "dev.mini.terminal", appName: "Terminal", id: "failed", kind: "generic", title: "zsh ended", compact: { text: "Shell ended: 1" }, actions: [{ id: "tab", label: "New tab" }] }] });
    await act(async () => { m.emit("remote.state", { type: "remote.state", snapshot: next }); });
    await flush();
    expect(host.querySelector(".app-pill")?.textContent).toContain("Terminal");
    expect(byLabel("Terminal actions").textContent).toContain("Shell ended: 1");
    await click(byLabel("Top bar: 1 live"));
    await click(byLabel("Top bar").querySelector<HTMLButtonElement>('[aria-pressed="false"]')!);
    expect(acts("set_dnd")).toEqual([{ op: "set_dnd", enabled: true }]);
  });

  it.each(["pairing", "snapshot"])("keeps newer live state while %s is delayed", async (delayed) => {
    let release = () => {};
    const pending = new Promise<void>((resolve) => { release = resolve; });
    m.mini.request.mockImplementationOnce(async () => {
      if (delayed === "snapshot") await pending;
      return m.state.snap;
    }).mockImplementationOnce(async () => {
      if (delayed === "pairing") await pending;
      return basePairing();
    });
    try {
      await mountDesktop();
      if (delayed === "pairing") expect(host.querySelector(".app-pill")?.textContent).toContain("Notes");
      const next = snapshot({}, { activeAppId: "dev.mini.terminal" });
      await act(async () => { m.emit("remote.state", { snapshot: next }); });
      release();
      await flush();
      expect(host.querySelector(".app-pill")?.textContent).toContain("Terminal");
    } finally {
      release();
    }
  });

  async function openPairing() {
    await mountDesktop();
    await click(byLabel("Connect a phone"));
    for (let i = 0; i < 400 && !document.querySelector('[role="dialog"][aria-label="Connect a phone"]'); i++) {
      await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    }
    return document.querySelector('[role="dialog"][aria-label="Connect a phone"]')!;
  }
  const starts = () => m.state.calls.filter(c => c.path === "/api/v1/remote/pairing/start").map(c => c.body);
  const select = async (label: string, value: string) => {
    const el = byLabel<HTMLSelectElement>(label);
    await act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); });
  };

  it("offers Direct Link first on the same LAN and honors pairing options", async () => {
    const modal = await openPairing();
    expect(modal.querySelector("h3")?.textContent).toContain("On the same network");
    expect(modal.textContent).not.toContain("Built-in Relay");
    await select("What this phone may do", "selected_apps");
    await select("Stays connected for", "30");
    const notes = [...modal.querySelectorAll("fieldset label")].find(label => label.textContent === "Notes")!;
    await click(notes.querySelector("input")!);
    await click(btn("Connect on this network"));
    expect(starts()).toEqual([{ mode: "direct", ttlMinutes: 10, scope: "selected_apps", selectedApps: ["dev.mini.notes"], deviceTtlMinutes: 30 }]);
    expect(byLabel<HTMLInputElement>("Link for the phone").value).toBe("http://192.168.1.8:7420/remote/rs_8f2b#pair=K7QX29MF");
    expect(byLabel("QR code to connect a phone")).toBeTruthy();
  });

  it("starts phone pairing only once on fast repeat clicks", async () => {
    await openPairing();
    const start = btn("Connect on this network");
    await act(async () => { start.click(); start.click(); });
    await vi.waitFor(() => expect(btn("Stop sharing")).toBeTruthy());
    expect(starts()).toHaveLength(1);
    await click(btn("Stop sharing"));
    await vi.waitFor(() => expect(btn("Connect on this network")).toBeTruthy());
    await click(btn("Connect on this network"));
    expect(starts()).toHaveLength(2);
  });

  it("retires the old pairing window controls before the close repaint", async () => {
    const dialog = await openPairing();
    const old = btn("Connect on this network");
    const close = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
    expect(close).not.toBeNull();
    await act(async () => { close?.click(); old.click(); });
    expect(starts()).toHaveLength(0);
    await click(byLabel("Connect a phone"));
    await vi.waitFor(() => expect(btn("Connect on this network")).toBeTruthy());
    await click(btn("Connect on this network"));
    expect(starts()).toHaveLength(1);
  });

  it("offers connected portals with phone addresses and shows the selected relay QR and devices", async () => {
    m.state.pairing.localPortalRunning = true;
    m.state.pairing.availablePortals = [
      { id: "local", url: "http://127.0.0.2:7420", status: "connected" },
      { id: "offline", url: "https://offline.example", status: "offline" },
      { id: "lan", url: "http://portal.lan:7420", status: "connected" },
      { id: "remote", url: "https://relay.mini.dev", status: "online" },
    ];
    const modal = await openPairing();
    expect(modal.textContent).not.toContain("Built-in Relay");
    expect([...byLabel<HTMLSelectElement>("Relay portal").options].map(o => o.value)).toEqual(["http://portal.lan:7420", "https://relay.mini.dev"]);
    await select("Relay portal", "https://relay.mini.dev");
    await click(btn("Connect through this portal"));
    expect(starts()).toEqual([{ mode: "relay", relayUrl: "https://relay.mini.dev", ttlMinutes: 10, scope: "full", deviceTtlMinutes: 240, selectedApps: [] }]);
    const qr = byLabel<SVGSVGElement>("QR code to connect a phone");
    expect(qr.tagName.toLowerCase()).toBe("svg");
    expect(qr.querySelector("path")?.getAttribute("d")).toMatch(/^M4 4h7v1h-7z/);
    expect(byLabel<HTMLInputElement>("Link for the phone").value).toBe("https://relay.mini.dev/remote/rs_8f2b#pair=K7QX29MF");
    expect(modal.textContent).toContain("K7QX29MF");
    expect(modal.textContent).toContain("Works from anywhere");
    expect(modal.textContent).toContain("Mobile Safari");
    expect(btn("Get a new code")).toBeTruthy();
    expect(m.mini.status.set).toHaveBeenCalledWith(expect.objectContaining({ icon: "qr", text: "1" }));
    await click(byLabel("Disconnect Mobile Safari"));
    expect(m.state.calls.some((c) => c.method === "DELETE" && c.path === "/api/v1/remote/pairing/devices/d1")).toBe(true);
    expect(modal.textContent).toContain("No phone has connected yet.");
  });

  it("rejects malformed and local-only custom portals before starting a relay", async () => {
    const modal = await openPairing();
    const input = byLabel<HTMLInputElement>("Custom relay URL");
    for (const value of [
      "portal.example", "http://portal.example", "ftp://portal.example", "https:///portal.example", "http://bad host", "https://portal.example:99999",
      "https://portal.example/Mini", "https://user:password@portal.example", "https://portal.example?x=1", "https://portal.example/#fragment",
      "http://foo.localhost.", "http://127.1", "http://0.0.0.0", "http://[::]", "http://[0:0:0:0:0:0:0:1]", "http://[::ffff:127.0.0.2]",
    ]) {
      await type(input, value);
      await submit(input.form!);
      expect(starts(), value).toEqual([]);
      expect(modal.querySelector('[role="alert"]')?.textContent, value).toContain("portal base URL");
    }
  });

  it.each(["https://mini.example:7420", "https://relay.example"])("pairs through custom portal %s", async relayUrl => {
    await openPairing();
    await type(byLabel<HTMLInputElement>("Custom relay URL"), relayUrl);
    await click(btn("Connect through this address"));
    expect(starts()).toEqual([expect.objectContaining({ mode: "relay", relayUrl })]);
    expect(byLabel<HTMLInputElement>("Link for the phone").value).toBe(`${relayUrl}/remote/rs_8f2b#pair=K7QX29MF`);
  });

  it("keeps a valid pairing link available to copy when it is too long for a QR code", async () => {
    const link = `https://relay.example/remote/${"a".repeat(300)}#pair=CODE`;
    Object.assign(m.state.pairing, { active: true, mode: "relay", pairingUrl: link });
    const modal = await openPairing();
    expect(modal.textContent).toContain("too long for a QR code");
    expect(modal.querySelector('[aria-label="QR code to connect a phone"]')).toBeNull();
    expect(byLabel<HTMLInputElement>("Link for the phone").value).toBe(link);
    expect(btn("Copy").disabled).toBe(false);
  });

  it("keeps Stop sharing available when the host returns a local-only link", async () => {
    Object.assign(m.state.pairing, { active: true, mode: "direct", directPairingUrl: "http://localhost:7420/remote/rs#pair=CODE" });
    const modal = await openPairing();
    expect(modal.querySelector('[role="alert"]')?.textContent).toContain("No link for the phone");
    expect(modal.querySelector('[aria-label="QR code to connect a phone"], [aria-label="Link for the phone"]')).toBeNull();
    await click(btn("Stop sharing"));
    expect(btn("Connect on this network")).toBeTruthy();
  });

  it("works as a compact strip in the dock and opens the deck in a window", async () => {
    m.mini.view.slot = "dock";
    m.state.snap = snapshot({ requests: [{ id: "rq2", kind: "action", summary: "Send 2 emails", risk: "medium", actor: { kind: "agent" }, createdAt: Date.now(), expiresAt: Date.now() + 60_000 }] });
    await mountDesktop();
    expect(host.querySelector(".remote")?.getAttribute("data-layout")).toBe("strip");
    expect(host.querySelector(".deck")).toBeNull();
    await guard();
    await click(byLabel("Allow once: Send 2 emails"));
    expect(acts("decide_request")).toEqual([{ op: "decide_request", requestId: "rq2", decision: "allow_once" }]);
    // Opening the deck is a row in the strip's More.
    await click(byLabel("More"));
    expect(byLabel("More").getAttribute("role")).toBe("toolbar");
    await click(btn("Open control deck"));
    expect(m.mini.ui.openView).toHaveBeenCalledWith({ view: "main", slot: "window" });
    // The bar is too low for the code a phone reads: pairing opens the full Remote, which shows it.
    const tall = window.innerHeight;
    window.innerHeight = 160;
    await click(byLabel("Connect a phone"));
    window.innerHeight = tall;
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    const asked = m.mini.ui.openView.mock.calls.at(-1)?.[0];
    expect(asked).toMatchObject({ view: "main", slot: "full-page" });
    expect(asksToPair(asked.params)).toBe(true);
    expect(asksToPair(asked.params, Date.now() + 60_000)).toBe(false);
    // A control's details replace the strip, Touch Bar style.
    await inMore("Search notes…");
    expect(host.querySelector(".tb.sub form.sheet.compact")).toBeTruthy();
  });

  describe("the request the strip's buttons answer", () => {
    const ask = (id: string, createdAt: number, over: object = {}) => ({ id, kind: "action", summary: `Ask ${id}`, risk: "medium" as const, actor: { kind: "agent" }, createdAt, expiresAt: Date.now() + 600_000, ...over });
    // The host sends the newest first.
    const now = async (...requests: ReturnType<typeof ask>[]) => {
      m.state.snap = snapshot({ requests: [...requests].sort((a, b) => b.createdAt - a.createdAt) });
      await act(async () => { m.emit("remote.state", { type: "remote.state", snapshot: m.state.snap }); });
      await flush();
    };
    const allow = () => host.querySelector<HTMLButtonElement>('[aria-label^="Allow once"]');
    const open = async (...requests: ReturnType<typeof ask>[]) => {
      m.mini.view.slot = "dock";
      m.state.snap = snapshot({ requests: [...requests].sort((a, b) => b.createdAt - a.createdAt) });
      await mountDesktop();
    };
    const decided = () => acts("decide_request").map((a) => (a as { requestId: string }).requestId);

    it("stays the same when a newer one arrives", async () => {
      await open(ask("a", 1_000));
      await guard();
      await now(ask("a", 1_000), ask("new", 2_000));
      expect(allow()?.getAttribute("aria-label")).toBe("Allow once: Ask a");
      expect(allow()?.title).toBe("Allow once: Ask a");
      expect(allow()?.disabled).toBe(false);
      await click(allow()!);
      expect(decided()).toEqual(["a"]);
    });

    it("is another only once that one is over, and its Allow once then waits half a second", async () => {
      await open(ask("a", 1_000), ask("b", 2_000));
      await guard();
      await click(allow()!);
      expect(allow()?.getAttribute("aria-label")).toBe("Allow once: Ask b");
      expect(allow()?.disabled).toBe(true);
      expect(host.querySelector<HTMLButtonElement>('[aria-label^="Don\'t allow"]')?.disabled).toBe(false);
      await click(allow()!);
      expect(decided()).toEqual(["a"]);
      await now(ask("c", 3_000));
      expect(allow()?.disabled).toBe(true);
      await guard();
      await click(allow()!);
      expect(decided()).toEqual(["a", "c"]);
    });

    it("keeps its place in the open Needs you row, and a row that moved waits half a second", async () => {
      await open(ask("a", 1_000), ask("b", 2_000));
      await click(btn("Needs you"));
      const rows = () => [...host.querySelectorAll(".req-row")].map((r) => r.getAttribute("aria-label"));
      const allows = () => [...host.querySelectorAll<HTMLButtonElement>('.req-row [aria-label^="Allow once"]')].map((b) => b.disabled);
      await guard();
      await now(ask("a", 1_000), ask("b", 2_000), ask("new", 3_000));
      expect(rows()).toEqual(["Ask a", "Ask b", "Ask new"]);
      expect(allows()).toEqual([false, false, true]);
      await guard();
      await now(ask("b", 2_000), ask("new", 3_000));
      expect(allows()).toEqual([true, true]);
    });
  });

  it("marks a stained request in the strip's Needs you row, named by the Stain hint (Labs Stain)", async () => {
    const HINT = "Carries a value from harbourferries.example";
    m.mini.view.slot = "dock";
    const ask = { id: "rq3", kind: "action", summary: "Send the claim", risk: "medium" as const, actor: { kind: "agent" }, createdAt: Date.now(), expiresAt: Date.now() + 60_000 };
    m.state.snap = snapshot({ requests: [{ ...ask, stainHint: HINT }] });
    await mountDesktop();
    await click(btn("Needs you"));
    const mark = host.querySelector(".req-row .req-stain-mark");
    expect(mark?.getAttribute("role")).toBe("img");
    expect(mark?.getAttribute("aria-label")).toBe(HINT);
    expect(host.querySelector(".req-row")?.getAttribute("aria-label")).toBe(`Send the claim. ${HINT}`);
    expect([...host.querySelectorAll(".req-row button")].map((b) => b.textContent?.trim())).toEqual(["Don't allow", "Allow once"]);
  });

  it.each([true, false])("requires context support for actions on an older Host (missing route: %s)", async (missingRemote) => {
    m.state.missingRemote = missingRemote;
    m.state.snap = fixtureSnapshot();
    await mountDesktop();
    expect(host.querySelector(".app-pill")?.textContent).toContain("Notes");
    await click(btn("Sync notes"));
    expect(host.textContent).toContain("Update Mini and refresh Remote");
    expect(m.mini.invoke).not.toHaveBeenCalled();
    expect(acts("invoke_action")).toEqual([]);
    if (missingRemote) {
      expect(host.textContent).toContain("Delete 3 notes");
      await click(btn("Don't allow"));
      expect(m.state.calls.some((c) => c.method === "POST" && c.path === "/api/v1/requests/rq9/decide" && (c.body as any).decision === "deny")).toBe(true);
    }
    expect(byLabel("Connect a phone")).toBeTruthy();
  });

  it("lets Touch Bar switch between following this computer and the other device, and match this computer's apps, without overwriting host prefs", async () => {
    m.state.kv.set(PREFS_KEY, { appId: "dev.mini.agent", followActive: false });
    m.state.snap = snapshot({
      viewer: { scope: "relay", relaySession: "mrs_1" },
      relayShell: {
        relaySession: "mrs_1",
        activeAppId: "dev.mini.terminal",
        focusedItemId: "rv1",
        openViews: [{ id: "rv1", appId: "dev.mini.terminal", viewId: "main", slot: "pane", title: "Terminal", subtitle: "relay-shell", focused: true }],
        followHostApps: false,
      },
    });
    await mountDesktop();

    // Relay does not inherit Host's pinned app; it follows this computer's active app (Notes on desktop).
    const toggle = () => must<HTMLButtonElement>(".follow-toggle");
    expect(host.querySelector(".app-pill")?.textContent).toContain("Notes");
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    expect(toggle().title).toContain("on this computer");

    // Switch Touch Bar to follow the other device -> follows Relay's active app (Terminal) and saves under remote.prefs.relay.
    await click(host.querySelector(".app-pill")!);
    const panel = byLabel("Choose an app");
    await click([...panel.querySelectorAll("button")].find((b) => b.textContent?.includes("Follow your other device"))!);
    expect(host.querySelector(".app-pill")?.textContent).toContain("Terminal");
    expect(toggle().title).toContain("on your other device");
    expect(byLabel("Terminal actions").textContent).toContain("New tab");
    expect(m.state.kv.get("remote.prefs.relay")).toEqual({ appId: null, followActive: true, followSource: "relay" });
    expect(m.state.kv.get(PREFS_KEY)).toEqual({ appId: "dev.mini.agent", followActive: false });

    // Match this computer's apps (in the app picker) -> sends set_relay_follow command.
    await click(must(".app-pill"));
    await click(btn("Match this computer's apps"));
    expect(acts("set_relay_follow")).toEqual([{ op: "set_relay_follow", enabled: true, relaySession: "mrs_1" }]);

    // The focused app's More: "Open on your other device" sends focus_app scoped to target: "relay".
    await click(byLabel("More for Terminal"));
    await click(btn("Open on your other device"));
    expect(acts("focus_app").at(-1)).toEqual({ op: "focus_app", appId: "dev.mini.terminal", target: "relay", openIfClosed: true });
  });
});

// ================================================================ phone: relay pairing link

class FakeES {
  static all: FakeES[] = [];
  readyState = 0;
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  listeners = new Map<string, ((e: { data: string }) => void)[]>();
  closed = false;
  constructor(readonly url: string) { FakeES.all.push(this); }
  addEventListener(t: string, cb: (e: { data: string }) => void) { this.listeners.set(t, [...(this.listeners.get(t) ?? []), cb]); }
  close() { this.closed = true; this.readyState = 2; }
  open() { this.readyState = 1; this.onopen?.({}); }
  emit(t: string, data: unknown) { (this.listeners.get(t) ?? []).forEach((cb) => cb({ data: JSON.stringify(data) })); }
  fail() { this.onerror?.({}); }
}

function linkEnv(hash: string) {
  const loc = { pathname: "/remote/rs_8f2b", search: "", hash };
  const store = new Map<string, string>();
  const requests: { url: string; method: string; headers: Record<string, string>; body?: any }[] = [];
  let phoneSnap: RemoteSnapshot = snapshot();
  const env = {
    location: loc,
    history: { replaceState: vi.fn((_d: unknown, _u: string, url?: string) => { const [p, h = ""] = (url ?? "").split("#"); loc.pathname = p; loc.hash = h ? `#${h}` : ""; }) },
    storage: [{ getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }],
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    platform: "iPhone",
    document,
    EventSource: FakeES as never,
    fetch: vi.fn(async (url: string, init: RequestInit = {}) => {
      const headers = (init.headers ?? {}) as Record<string, string>;
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ url, method: init.method ?? "GET", headers, body });
      const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });
      const base = "/portal/v1/relay/sessions/rs_8f2b";
      if (url === `${base}/pair`) return body.code === "K7QX29MF" || body.code === "K7QX-29MF" ? json({ clientToken: "tok_1", deviceId: "dev_1", sessionId: "rs_8f2b", expiresAt: Date.now() + 1e9, snapshot: phoneSnap }) : json({ error: { code: "invalid_code", message: "That code is not valid." } }, 400);
      if (headers.Authorization !== "Bearer tok_1") return json({ error: { code: "unauthorized", message: "Not paired" } }, 401);
      if (url === `${base}/state`) return json(phoneSnap);
      if (url === `${base}/command`) return json({ ok: true, status: "ok" });
      return json({}, 404);
    }),
  };
  return { env, loc, store, requests, setSnap: (s: RemoteSnapshot) => { phoneSnap = s; } };
}

describe("phone remote over a relay pairing link", () => {
  let meta: HTMLMetaElement;
  beforeEach(() => {
    FakeES.all = [];
    meta = document.createElement("meta");
    meta.name = REMOTE_BOOTSTRAP_META;
    meta.content = JSON.stringify({ sessionId: "rs_8f2b", apiBase: "/portal/v1/relay/sessions/rs_8f2b", via: "relay" });
    document.head.append(meta);
  });
  afterEach(() => { meta.remove(); });

  it("exchanges a manually entered pairing code at most once before the screen redraws", async () => {
    let finish!: () => void;
    const wait = new Promise<void>(resolve => { finish = resolve; });
    const pair = vi.fn((_code: string) => wait);
    const source = { pair } as unknown as LinkSource;
    await act(() => render(<PairEntry source={source} />, host));
    const first = host.querySelector<HTMLInputElement>(".code-cells input");
    if (!first) throw new Error("Missing pairing code input");
    const fill = () => {
      first.value = "ABCD2345";
      first.dispatchEvent(new Event("input", { bubbles: true }));
    };
    try {
      await act(() => { fill(); fill(); });
      expect(pair.mock.calls).toEqual([["ABCD-2345"]]);
    } finally {
      await act(async () => { finish(); await wait; });
    }
  });

  it("exchanges #pair=CODE, strips it from the URL, streams snapshots and sends commands", async () => {
    const { env, loc, store, requests, setSnap } = linkEnv("#pair=K7QX29MF");
    await act(async () => { await mount(host, { linkEnv: env as never, linkOptions: { backoffMs: 5 } }); });
    await flush();
    const pair = requests.find((r) => r.url.endsWith("/pair"))!;
    expect(pair.body).toEqual({ code: "K7QX29MF", deviceName: "Mobile Safari" });
    expect(env.history.replaceState).toHaveBeenCalledWith(null, "", "/remote/rs_8f2b");
    expect(loc.hash).toBe("");
    expect(JSON.parse(store.get("mini.remote.client.rs_8f2b")!)).toEqual({ clientToken: "tok_1", deviceId: "dev_1", until: expect.any(Number) });
    expect(m.mini.ready).not.toHaveBeenCalled();

    expect(host.querySelector(".remote")?.getAttribute("data-layout")).toBe("mobile");
    const es = FakeES.all.at(-1)!;
    expect(es.url).toBe("/portal/v1/relay/sessions/rs_8f2b/events?token=tok_1");
    await act(async () => { es.open(); });
    expect(host.querySelector(".conn-pill")?.textContent).toContain("Live");
    expect(host.querySelector(".conn-via")?.textContent).toBe("Relay");
    expect(host.querySelector(".m-desk")?.textContent).toContain("Notes");

    // A live snapshot moves the desktop to Terminal and brings a request.
    const next = snapshot({ requests: [{ id: "rq5", kind: "action", summary: "Run deploy script", risk: "medium", actor: { kind: "agent" }, createdAt: Date.now(), expiresAt: Date.now() + 60_000 }] }, { activeAppId: "dev.mini.terminal" });
    await act(async () => { es.emit("snapshot", next); });
    await flush();
    expect(host.querySelector(".m-desk")?.textContent).toContain("Terminal");
    expect(host.querySelector(".m-tabs .m-badge")?.textContent).toBe("1");
    // message fallback
    await act(async () => { es.onmessage?.({ data: JSON.stringify({ type: "snapshot", snapshot: { ...next, requests: [] } }) }); });
    await flush();
    expect(host.querySelector(".m-tabs .m-badge")).toBeNull();

    // A command goes to {apiBase}/command with the client token.
    await click(btn("New tab"));
    const cmd = requests.find((r) => r.url.endsWith("/command") && r.body.op === "invoke_action")!;
    expect(cmd.headers.Authorization).toBe("Bearer tok_1");
    expect(cmd.body).toMatchObject({ op: "invoke_action", action: "terminal.start.v1", input: {} });
    expect(cmd.body.context).toEqual({ workspace: next.context.workspace });
    expect(cmd.body.commandId).toBeTypeOf("string");
    expect(cmd.body.deadline).toBeGreaterThan(Date.now());

    // Dropped stream: reconnecting, resync /state, then a new stream.
    setSnap(snapshot({}, { activeAppId: "dev.mini.agent" }));
    await act(async () => { es.fail(); });
    expect(host.querySelector(".conn-pill")?.getAttribute("data-state")).toBe("reconnecting");
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    await flush();
    expect(es.closed).toBe(true);
    expect(FakeES.all.length).toBe(2);
    expect(host.querySelector(".m-desk")?.textContent).toContain("Agent");
    await act(async () => { FakeES.all[1].open(); });
    expect(host.querySelector(".conn-pill")?.textContent).toContain("Live");
    expect(host.querySelector(".conn-via")?.textContent).toBe("Relay");
  });

  describe("approvals on the phone (TRUST-SPEC.md 5.11)", () => {
    const sendReq = { id: "rq7", kind: "action", appId: "dev.mini.notes", action: "mail.send.v1", summary: "Send the report", risk: "medium" as const, actor: { kind: "agent" as const }, createdAt: Date.now(), expiresAt: Date.now() + 120_000,
      card: { title: "Send the report to ada@studio.example", risk: "high" as const, kind: "send", what: { text: "Send 1 email", source: "mini" as const }, where: { text: "ada@studio.example", source: "mini" as const }, cost: { text: "Free", source: "mini" as const }, undo: { text: "Can't be undone", source: "mini" as const, state: "no" } } };
    let authenticate: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      authenticate = vi.fn(async () => true);
      (globalThis as { miniCompanion?: unknown }).miniCompanion = { authenticate };
    });
    afterEach(() => { delete (globalThis as { miniCompanion?: unknown }).miniCompanion; });

    async function phoneWith(snap: RemoteSnapshot) {
      const env = linkEnv("");
      env.store.set("mini.remote.client.rs_8f2b", JSON.stringify({ clientToken: "tok_1", deviceId: "dev_1" }));
      env.setSnap(snap);
      await act(async () => { await mount(host, { linkEnv: env.env as never }); });
      await flush();
      await click(btn("Needs you"));
      return env;
    }
    const decided = (env: ReturnType<typeof linkEnv>) => env.requests.filter((r) => r.url.endsWith("/command") && r.body.op === "decide_request").map((r) => r.body.decision);
    const cardButtons = () => [...host.querySelectorAll(".m-body .req button")].map((b) => b.textContent?.trim());

    it("offers Allow once and Don't allow only, with the host's four cells stacked", async () => {
      await phoneWith(snapshot({ requests: [sendReq] }));
      expect(cardButtons()).toEqual(["Don't allow", "Allow once"]);
      expect(host.textContent).not.toMatch(/Allow for this task|Always|Allow Task|Allow Always/);
      const cells = [...host.querySelectorAll(".m-body .req-cells dt")].map((d) => d.textContent);
      expect(cells).toEqual(["What", "Where", "Cost", "Undo"]);
      expect(host.querySelector(".m-body .req-cells")?.textContent).toContain("ada@studio.example");
      expect(host.querySelector(".m-body .req")?.textContent).toContain("High risk");
    });

    it("asks for Face ID or a fingerprint on Allow once, and never on Don't allow", async () => {
      const env = await phoneWith(snapshot({ requests: [sendReq, { ...sendReq, id: "rq8" }] }));
      await click(host.querySelectorAll<HTMLButtonElement>(".m-body .req")[0].querySelector("button")!); // Don't allow
      expect(authenticate).not.toHaveBeenCalled();
      expect(decided(env)).toEqual(["deny"]);

      authenticate.mockResolvedValueOnce(false);
      await guard();
      await click(btn("Allow once"));
      expect(authenticate).toHaveBeenCalledTimes(1);
      expect(authenticate.mock.calls[0][0]).toContain("Send the report to ada@studio.example");
      expect(decided(env)).toEqual(["deny"]);
      expect(host.textContent).toContain("Nothing was allowed. It still needs you.");

      await click(btn("Allow once"));
      expect(authenticate).toHaveBeenCalledTimes(2);
      expect(decided(env)).toEqual(["deny", "allow_once"]);
    });

    it("with details off says only that something needs you, and Review asks first", async () => {
      const remote = { ...REMOTE_APP, settingsValues: { ...REMOTE_APP.settingsValues, requestDetails: false } };
      const base = snapshot({ requests: [sendReq] });
      await phoneWith({ ...base, apps: base.apps.map((a) => (a.id === "dev.mini.remote" ? remote : a)) });
      expect(host.querySelector(".m-body .req")?.textContent).toContain("Something needs you in Mini");
      expect(host.textContent).not.toContain("ada@studio.example");
      expect(cardButtons()).toEqual(["Review"]);
      await click(btn("Review"));
      expect(authenticate).toHaveBeenCalledTimes(1);
      expect(cardButtons()).toEqual(["Don't allow", "Allow once"]);
      expect(host.textContent).toContain("ada@studio.example");
    });

    it("shows the Agent ID quietly under the cells, read-only, with the same buttons (Labs)", async () => {
      const SIGNS_IN = "Signs in to tickets with its own agent ID (agent/dev.mini.agent)";
      await phoneWith(snapshot({ requests: [{ ...sendReq, card: { ...sendReq.card, agentId: { text: SIGNS_IN, server: "tickets", agent: "agent/dev.mini.agent" } } }] }));
      const line = host.querySelector(".m-body .req .req-agent-id");
      expect(line?.textContent).toBe(`Agent ID: ${SIGNS_IN}`);
      expect(line?.getAttribute("title")).toBe("agent/dev.mini.agent");
      expect(line?.querySelector("button")).toBeNull();
      expect(cardButtons()).toEqual(["Don't allow", "Allow once"]);
    });

    it("hides the Agent ID with the other details when details are off (Labs)", async () => {
      const remote = { ...REMOTE_APP, settingsValues: { ...REMOTE_APP.settingsValues, requestDetails: false } };
      const base = snapshot({ requests: [{ ...sendReq, card: { ...sendReq.card, agentId: { text: "Signs in to tickets with its own agent ID (agent/dev.mini.agent)", server: "tickets", agent: "agent/dev.mini.agent" } } }] });
      await phoneWith({ ...base, apps: base.apps.map((a) => (a.id === "dev.mini.remote" ? remote : a)) });
      expect(host.querySelector(".m-body .req-agent-id")).toBeNull();
      expect(host.textContent).not.toContain("agent/dev.mini.agent");
      expect(cardButtons()).toEqual(["Review"]);
    });

    it("says a send carries a value a page showed, by site, under the cells, with the same buttons (Labs Stain)", async () => {
      const HINT = "Carries a value from harbourferries.example";
      await phoneWith(snapshot({ requests: [{ ...sendReq, stainHint: HINT }] }));
      const line = host.querySelector(".m-body .req .req-stain");
      expect(line?.textContent).toBe(HINT);
      expect(line?.querySelector(".req-stain-mark")?.getAttribute("aria-hidden")).toBe("true");
      expect(line?.querySelector("button")).toBeNull();
      expect(cardButtons()).toEqual(["Don't allow", "Allow once"]);
      // Without the host's hint (the lab off, or nothing a page showed): no line.
      await phoneWith(snapshot({ requests: [sendReq] }));
      expect(host.querySelector(".m-body .req-stain")).toBeNull();
      expect(cardButtons()).toEqual(["Don't allow", "Allow once"]);
    });

    it("hides the Stain hint with the other details when details are off (Labs Stain)", async () => {
      const remote = { ...REMOTE_APP, settingsValues: { ...REMOTE_APP.settingsValues, requestDetails: false } };
      const base = snapshot({ requests: [{ ...sendReq, stainHint: "Carries a value from harbourferries.example" }] });
      await phoneWith({ ...base, apps: base.apps.map((a) => (a.id === "dev.mini.remote" ? remote : a)) });
      expect(host.querySelector(".m-body .req-stain")).toBeNull();
      expect(host.textContent).not.toContain("harbourferries.example");
      expect(cardButtons()).toEqual(["Review"]);
    });

    it("offers only Don't allow on a blocked card", async () => {
      await phoneWith(snapshot({ requests: [{ ...sendReq, card: { ...sendReq.card, blocked: "Mini won't let anything spend without a stated amount." } }] }));
      expect(cardButtons()).toEqual(["Don't allow"]);
      expect(host.textContent).toContain("without a stated amount");
    });
  });

  it("shows Capture only once your computer publishes its Rooms (labs.sayland), and a capture goes over the link as a core focus", async () => {
    localStorage.clear();
    const env = linkEnv("");
    env.store.set("mini.remote.client.rs_8f2b", JSON.stringify({ clientToken: "tok_1", deviceId: "dev_1" }));
    await act(async () => { await mount(host, { linkEnv: env.env as never }); });
    await flush();
    const tabNames = () => [...host.querySelectorAll(".m-tabs button")].map((b) => b.textContent?.trim());
    expect(tabNames()).not.toContain("Capture");
    const es = FakeES.all.at(-1);
    if (!es) throw new Error("no event stream");
    await act(async () => { es.open(); });
    const rooms: SayDigest = { v: 1, rooms: [{ id: "rm_plan0001", name: "Weekly plan", words: [] }], current: null, results: [] };
    await act(async () => { es.emit("snapshot", snapshot({}, { statusItems: [digestItem(rooms) as never] })); });
    await flush();
    expect(tabNames()).toContain("Capture");
    await click(btn("Apps"));
    expect(host.querySelector(".m-body")?.textContent).not.toContain("Thoughts from your phone");
    await click(btn("Capture"));
    const ta = host.querySelector<HTMLTextAreaElement>(".sl textarea");
    if (!ta) throw new Error("no capture field");
    await act(async () => { ta.value = "Weekly plan: book the venue"; ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(btn("Send to your computer"));
    const cmd = env.requests.find((r) => r.url.endsWith("/command") && r.body.op === "focus_app");
    expect(cmd?.body).toMatchObject({ op: "focus_app", appId: "core", viewId: "sayland", openIfClosed: false, target: "host", params: { sayland: 1, kind: "capture", line: "Book the venue", room: "rm_plan0001", to: "notes" } });
    expect(host.querySelector(".sl-item")?.textContent).toContain("Sent to your computer.");
    // The lab turned off on the Mac: the tab goes even with a capture still on its way, and the capture is kept
    // on the phone, so it is there again (and resent) once the Mac publishes its Rooms again.
    await act(async () => { es.emit("snapshot", snapshot()); });
    await flush();
    expect(tabNames()).not.toContain("Capture");
    expect(host.querySelector(".sl")).toBeNull();
    await act(async () => { es.emit("snapshot", snapshot({}, { statusItems: [digestItem(rooms) as never] })); });
    await flush();
    expect(tabNames()).toContain("Capture");
    await click(btn("Capture"));
    expect(host.querySelector(".sl-item")?.textContent).toContain("Book the venue");
  });

  it("shows Hand only while your computer publishes it (labs.remotehand): the pad's moves and clicks go over the link as a core focus", async () => {
    localStorage.clear();
    const env = linkEnv("");
    env.store.set("mini.remote.client.rs_8f2b", JSON.stringify({ clientToken: "tok_1", deviceId: "dev_1" }));
    await act(async () => { await mount(host, { linkEnv: env.env as never }); });
    await flush();
    const tabNames = () => [...host.querySelectorAll(".m-tabs button")].map((b) => b.textContent?.trim());
    expect(tabNames()).not.toContain("Trackpad");
    const es = FakeES.all.at(-1);
    if (!es) throw new Error("no event stream");
    await act(async () => { es.open(); });
    await act(async () => { es.emit("snapshot", snapshot({}, { statusItems: [handItem({ v: 1, last: null }) as never] })); });
    await flush();
    expect(tabNames()).toContain("Trackpad");
    await click(btn("Apps"));
    expect(host.querySelector(".m-body")?.textContent).not.toContain("Phone trackpad");
    await click(btn("Trackpad"));
    const pad = host.querySelector<HTMLElement>(".rh-pad");
    if (!pad) throw new Error("no pad");
    expect(pad.getAttribute("aria-label")).toContain("Arrow keys move your phone cursor");
    const hands = () => env.requests.filter((r) => r.url.endsWith("/command") && r.body.viewId === "remotehand").map((r) => r.body);
    // Opening the pad shows the cursor on the Mac, labelled with this phone.
    expect(hands()[0]).toMatchObject({ op: "focus_app", appId: "core", viewId: "remotehand", openIfClosed: false, target: "host", params: { hand: 1, kind: "move", x: 0.5, y: 0.5, phone: phoneLabel(deviceName(navigator.userAgent, navigator.platform)) } });
    await act(async () => { pad.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await flush();
    const clickCmd = hands().find((b) => b.params.kind === "click");
    expect(clickCmd?.params).toMatchObject({ hand: 1, kind: "click", x: 0.5, y: 0.5 });
    // The Mac refused it: the phone says so in the Mac's words.
    const last = { pad: clickCmd.params.pad, seq: clickCmd.params.seq, state: "refused", say: "“Allow once” needs your hand on your computer." };
    await act(async () => { es.emit("snapshot", snapshot({}, { statusItems: [handItem({ v: 1, last } as never) as never] })); });
    await flush();
    expect(host.querySelector(".rh-last")?.textContent).toBe("“Allow once” needs your hand on your computer.");
    // Unpair: the cursor is taken away first, then this phone forgets its pairing.
    await click(btn("Disconnect this phone"));
    expect(hands().at(-1)?.params.kind).toBe("leave");
    expect(env.store.has("mini.remote.client.rs_8f2b")).toBe(false);
  });

  it("reuses a saved token, and shows the Connect this phone card when there is none or it was revoked", async () => {
    const saved = linkEnv("");
    saved.store.set("mini.remote.client.rs_8f2b", JSON.stringify({ clientToken: "tok_1", deviceId: "dev_1" }));
    await act(async () => { await mount(host, { linkEnv: saved.env as never }); });
    await flush();
    expect(saved.requests.some((r) => r.url.endsWith("/pair"))).toBe(false);
    expect(saved.requests.find((r) => r.url.endsWith("/state"))?.headers.Authorization).toBe("Bearer tok_1");
    expect(host.querySelector(".mobile")).toBeTruthy();
    await act(async () => { FakeES.all.at(-1)!.emit("revoked", {}); });
    await vi.waitFor(() => expect(byLabel("Connect this phone")).toBeTruthy());
    expect(host.textContent).toContain("This phone was disconnected from Mini. Enter a new code");
    expect(saved.store.has("mini.remote.client.rs_8f2b")).toBe(false);
    await act(async () => { render(null, host); });

    const fresh = linkEnv("");
    await act(async () => { await mount(host, { linkEnv: fresh.env as never }); });
    await flush();
    const card = byLabel<HTMLFormElement>("Connect this phone");
    const cell = () => byLabel<HTMLInputElement>("Character 1 of 8");
    expect(card.querySelector(".conn-pill")).toBeNull();
    expect(card.textContent).toContain("Not connected yet");
    expect((card.querySelector("button[type=submit]") as HTMLButtonElement).disabled).toBe(true);
    await type(cell(), "zzzz-zzzz");
    await flush();
    expect(card.textContent).toContain("That code is not valid.");
    // Mini answered, so the phone is not "Offline"; the boxes are red until the first character of the next attempt, the message stays.
    expect(card.querySelector(".conn-pill")).toBeNull();
    expect(card.textContent).toContain("Not connected yet");
    expect(cell().getAttribute("aria-invalid")).toBe("true");
    expect(fresh.requests.filter((r) => r.url.endsWith("/pair")).at(-1)?.body.code).toBe("ZZZZ-ZZZZ");
    expect(cell().value).toBe("");
    expect(document.activeElement).toBe(cell());
    await type(cell(), "k");
    expect(cell().getAttribute("aria-invalid")).toBeNull();
    expect(card.textContent).toContain("That code is not valid.");
    await type(cell(), "k7qx 29mf");
    await flush();
    expect(fresh.requests.filter((r) => r.url.endsWith("/pair")).at(-1)?.body.code).toBe("K7QX-29MF");
    expect(host.querySelector(".mobile")).toBeTruthy();
    expect(host.textContent).not.toContain("Connect this phone");
  });

  it("shows an explaining banner with Retry whenever the link is not live, and none once it is", async () => {
    const env = linkEnv("#pair=K7QX29MF");
    await act(async () => { await mount(host, { linkEnv: env.env as never }); });
    await flush();
    const es = FakeES.all.at(-1) as FakeES;
    await act(async () => { es.open(); });
    expect(host.querySelector('[data-layout="bleed"]')).toBeNull();
    expect(host.querySelector(".conn-pill")?.getAttribute("data-state")).toBe("live");
    await act(async () => { es.fail(); });
    const banner = host.querySelector('[data-layout="bleed"]');
    expect(banner?.textContent).toMatch(/Reconnecting to your computer\./);
    expect(banner?.querySelector('[aria-live="polite"]')?.textContent).toMatch(/Reconnecting to your computer\./);
  });

  it("shows Offline on the code screen only when Mini could not be reached or the browser is offline", async () => {
    const fresh = linkEnv("");
    const answer = fresh.env.fetch;
    let reachable = false;
    fresh.env.fetch = (async (url: string, init?: RequestInit) => {
      if (!reachable && url.endsWith("/pair")) throw new TypeError("Failed to fetch");
      return answer(url, init);
    }) as never;
    await act(async () => { await mount(host, { linkEnv: fresh.env as never }); });
    await flush();
    const card = byLabel<HTMLFormElement>("Connect this phone");
    expect(card.querySelector(".conn-pill")).toBeNull();
    await type(byLabel<HTMLInputElement>("Character 1 of 8"), "zzzzzzzz");
    await flush();
    expect(card.querySelector(".conn-pill")?.textContent).toContain("Offline");
    expect(card.textContent).toContain("Can't reach your computer.");
    expect(card.textContent).not.toContain("Not connected yet");
    reachable = true;
    await type(byLabel<HTMLInputElement>("Character 1 of 8"), "zzzzzzzz");
    await flush();
    expect(card.querySelector(".conn-pill")).toBeNull();
    expect(card.textContent).toContain("That code is not valid.");
  });

  it("shows Offline on the code screen while the browser itself is offline", async () => {
    const fresh = linkEnv("");
    const online = vi.spyOn(globalThis.navigator, "onLine", "get").mockReturnValue(false);
    await act(async () => { await mount(host, { linkEnv: fresh.env as never }); });
    await flush();
    expect(byLabel("Connect this phone").querySelector(".conn-pill")?.textContent).toContain("Offline");
    online.mockReturnValue(true);
    await act(async () => { globalThis.dispatchEvent(new Event("online")); });
    expect(byLabel("Connect this phone").querySelector(".conn-pill")).toBeNull();
    online.mockRestore();
  });
});

// ================================================================ declutter: moved controls stay reachable

describe("declutter: moved controls stay reachable", () => {
  const withNotes = (over: Partial<RemoteSnapshot["apps"][number]>, snap: Partial<RemoteSnapshot> = {}) =>
    snapshot({ ...snap, apps: fixtureSnapshot().apps.map((a) => (a.id === "dev.mini.notes" ? { ...a, ...over } : a)) });

  it("deck More has Use compact bar and Open in a window, and both still work", async () => {
    await mountDesktop();
    await click(byLabel("More"));
    expect(btn("Open in a window")).toBeTruthy();
    await click(btn("Open in a window"));
    expect(m.mini.ui.openView).toHaveBeenCalledWith({ view: "main", slot: "window" });
    await click(byLabel("More"));
    await click(btn("Use compact bar"));
    expect(host.querySelector(".remote")?.getAttribute("data-layout")).toBe("strip");
  });

  it("strip More opens in place and has Open control deck", async () => {
    m.mini.view.slot = "dock";
    await mountDesktop();
    await click(byLabel("More"));
    const panel = host.querySelector<HTMLElement>('.tb.sub[aria-label="More"]');
    expect(panel).toBeTruthy();
    expect(panel?.textContent).toContain("Open control deck");
  });

  it("shows four actions in the scrubber and lists the rest in More, all of them one press away", async () => {
    const topbarActions = Array.from({ length: 12 }, (_, i) => ({ id: `t${i + 1}`, title: `Act ${i + 1}`, icon: "plus", action: "notes.sync.v1", input: { n: i + 1 } }));
    m.state.snap = withNotes({ topbarActions });
    await mountDesktop();
    const scrub = byLabel("Notes actions");
    expect(scrub.textContent).toContain("Act 4");
    expect(scrub.textContent).not.toContain("Act 5");
    await click(byLabel("More"));
    expect(btn("Act 5")).toBeTruthy();
    expect(buttons().some((b) => b.textContent?.includes("Act 12"))).toBe(false);
    await click(btn("More actions…"));
    await click(btn("Act 12"));
    expect(acts("invoke_action").at(-1)).toMatchObject({ op: "invoke_action", action: "notes.sync.v1", input: { n: 12 } });
  });

  describe("Keep on the bar", () => {
    const search = async () => {
      await inMore("Search notes…");
      const sheet = byLabel<HTMLFormElement>("Action: Search notes");
      await type(sheet.querySelector<HTMLInputElement>("input")!, "milk");
      await submit(sheet);
    };
    const offer = () => host.querySelector<HTMLButtonElement>(".keep-offer");

    it.each(["pane", "dock"])("is offered after an action from More went well, and pins it (%s)", async (slot) => {
      m.mini.view.slot = slot;
      await mountDesktop();
      expect(offer()).toBeNull();
      await search();
      expect(offer()?.textContent).toBe("Keep on the bar");
      expect(offer()?.getAttribute("aria-label")).toBe("Keep on the bar: Search notes");
      expect(host.querySelector(".tb .keep-offer")).toBeTruthy();
      expect(document.activeElement).not.toBe(offer());
      offer()!.focus();
      await click(offer()!);
      expect(offer()).toBeNull();
      expect(m.state.kv.get(PINS_KEY)).toEqual({ "dev.mini.notes": ["notes.search.v1"] });
      expect(byLabel("Notes actions").textContent).toContain("Search notes");
      expect((document.activeElement as HTMLElement).dataset.opens).toBe("act:act:notes.search.v1");
    });

    it("is offered once for an action, and goes when another app comes to the front", async () => {
      await mountDesktop();
      await search();
      expect(offer()).toBeTruthy();
      const to = async (id: string) => { await act(async () => { m.emit("remote.state", { type: "remote.state", snapshot: snapshot({}, { activeAppId: id }) }); }); await flush(); };
      await to("dev.mini.terminal");
      expect(offer()).toBeNull();
      await to("dev.mini.notes");
      expect(offer()).toBeNull();
      await search();
      expect(offer()).toBeNull();
    });

    it("goes after a few seconds, but not while the keyboard is on it", async () => {
      await mountDesktop();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      try {
        await act(async () => { byLabel("More").click(); }); await tick(50);
        await act(async () => { btn("Search notes…").click(); }); await tick(50);
        const sheet = byLabel<HTMLFormElement>("Action: Search notes");
        await type(sheet.querySelector<HTMLInputElement>("input")!, "milk");
        await act(async () => { sheet.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await tick(50);
        offer()!.focus();
        await tick(KEEP_MS + 100);
        expect(offer()).toBeTruthy();
        await act(async () => { byLabel("More").focus(); }); await tick(50);
        expect(offer()).toBeNull();
      } finally { vi.useRealTimers(); }
    });

    it.each([
      ["failed", { ok: false, error: { code: "x", message: "No." } }],
      ["waits for a yes", { ok: true, status: "pending" }],
    ])("is not offered for one that %s", async (_n, answer) => {
      await mountDesktop();
      const real = m.mini.request.getMockImplementation()!;
      m.mini.request.mockImplementation(async (method: string, path: string, body?: any) => (path === "/api/v1/remote/act" ? answer : real(method, path, body)) as never);
      try { await search(); } finally { m.mini.request.mockImplementation(real); }
      expect(host.querySelector(".notice.show")).toBeTruthy();
      expect(offer()).toBeNull();
      // One that did not run comes back with what was typed, and can be sent again. One that waits is on its way.
      const again = host.querySelector<HTMLFormElement>('[aria-label="Action: Search notes"]');
      expect(again?.querySelector<HTMLInputElement>("#f-query")?.value).toBe(_n === "failed" ? "milk" : undefined);
      if (!again) return;
      expect(again.querySelector("[role=alert]")?.textContent).toBe("No. What you typed is still here.");
      await submit(again);
      expect(host.querySelector('[aria-label="Action: Search notes"]')).toBeNull();
      expect(acts("invoke_action").at(-1)).toMatchObject({ action: "notes.search.v1", input: { query: "milk" } });
    });

    it("is not offered where the bar has no place left for a pin", async () => {
      m.state.snap = withNotes({ topbarActions: Array.from({ length: 4 }, (_, i) => ({ id: `t${i}`, title: `Act ${i}`, icon: "plus", action: "notes.sync.v1", input: { n: i } })) });
      await mountDesktop();
      await click(byLabel("More"));
      if (buttons().some((b) => b.textContent === "More actions…")) await click(btn("More actions…"));
      await click(btn("Search notes…"));
      const sheet = byLabel<HTMLFormElement>("Action: Search notes");
      await type(sheet.querySelector<HTMLInputElement>("input")!, "milk");
      await submit(sheet);
      expect(acts("invoke_action")).toHaveLength(1);
      expect(offer()).toBeNull();
    });
  });

  it("hides the alerts pill when nothing is live, and More opens the top bar with Do Not Disturb first", async () => {
    await mountDesktop();
    expect(host.querySelector(".tb-pill.alerts")).toBeNull();
    await click(byLabel("More"));
    await click(btn("Top bar and system"));
    const first = byLabel("Top bar").querySelector("button");
    expect(first?.textContent).toContain("Do Not Disturb");
  });

  it("puts Ask the agent in the focused app's More", async () => {
    await mountDesktop();
    expect(host.querySelector('form[aria-label="Ask the agent"]')).toBeNull();
    await click(byLabel("More for Notes"));
    await click(btn("Ask the agent"));
    expect(byLabel("Ask the agent")).toBeTruthy();
    // The keyboard is in the box, and Escape puts an empty one away; one with words in it stays.
    const box = byLabel<HTMLInputElement>("Ask the Agent");
    const pressEscape = async () => { await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await flush(); };
    expect(document.activeElement).toBe(box);
    await type(box, "Sort them");
    await pressEscape();
    expect(box.isConnected).toBe(true);
    await type(box, "");
    await pressEscape();
    expect(box.isConnected).toBe(false);
    expect(document.activeElement).toBe(byLabel("More for Notes"));
  });

  it("a widget that could not be read can be read again", async () => {
    m.state.widgetFails = true;
    await mountDesktop();
    expect(must(".widget").textContent).toContain("The app is not running.");
    m.state.widgetFails = false;
    await click(btn("Try again"));
    expect(must(".widget").textContent).toContain("7");
    expect(acts("read_widget").at(-1)).toEqual({ op: "read_widget", appId: "dev.mini.notes", widgetId: "pinned", force: true });
  });

  it("folds App options until a value differs, and the stepper still saves", async () => {
    await mountDesktop();
    const fold = () => must<HTMLDetailsElement>("details.app-options");
    expect(fold().open).toBe(false);
    await click(byLabel("Increase Font size"));
    expect(acts("update_app_settings")).toEqual([{ op: "update_app_settings", appId: "dev.mini.notes", patch: { fontSize: 15 } }]);
    // The number can be typed too: kept on Enter, back with Escape, and what is no number changes nothing.
    const box = byLabel<HTMLInputElement>("Font size");
    const key = async (k: string) => { await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await flush(); };
    expect(box.value).toBe("15");
    // A press takes the whole number, so what is typed replaces it.
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    await act(async () => { box.dispatchEvent(down); });
    expect(down.defaultPrevented).toBe(true);
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, 2]);
    await type(box, "20");
    await key("Escape");
    expect(box.value).toBe("15");
    await type(box, "large");
    await key("Enter");
    expect(box.value).toBe("15");
    expect(acts("update_app_settings")).toHaveLength(1);
    await type(box, "20");
    await key("Enter");
    expect(acts("update_app_settings").at(-1)).toEqual({ op: "update_app_settings", appId: "dev.mini.notes", patch: { fontSize: 20 } });
    await act(async () => { render(null, host); });
    m.state.snap = withNotes({ settingsValues: { spellcheck: true, sort: "edited", fontSize: 16 } });
    await mountDesktop();
    expect(fold().open).toBe(true);
  });

  it("drops the deck's app chips; the app pill's switcher still picks an app", async () => {
    await mountDesktop();
    expect(host.querySelector('.deck [aria-label="Apps to control"]')).toBeNull();
    await click(must(".app-pill"));
    const term = [...byLabel("Choose an app").querySelectorAll("button")].find((b) => b.textContent?.includes("Terminal"));
    if (!term) throw new Error("no Terminal in the switcher");
    await click(term);
    expect(host.querySelector(".app-pill")?.textContent).toContain("Terminal");
  });

  it("shows action rows in plain words: no raw id, no external badge, and Can't be undone when destructive", async () => {
    m.state.snap = withNotes({ actions: [...(fixtureSnapshot().apps[0]?.actions ?? []), { id: "notes.share.v1", title: "Share a note", sideEffect: "external", handler: "worker", input: { type: "object", properties: {} } }] });
    await mountDesktop();
    const list = must(".act-list");
    expect(list.textContent).not.toContain("notes.sync.v1");
    expect(list.textContent).not.toMatch(/\bexternal\b/);
    expect(byLabel("Run Share a note").getAttribute("title")).toBe("Reaches outside Mini");
    expect(list.textContent).toContain("Can't be undone");
  });

  describe("on the phone", () => {
    let meta: HTMLMetaElement;
    beforeEach(() => {
      FakeES.all = [];
      meta = document.createElement("meta");
      meta.name = REMOTE_BOOTSTRAP_META;
      meta.content = JSON.stringify({ sessionId: "rs_8f2b", apiBase: "/portal/v1/relay/sessions/rs_8f2b", via: "relay" });
      document.head.append(meta);
    });
    afterEach(() => { meta.remove(); });

    async function phone(snap: RemoteSnapshot) {
      const env = linkEnv("");
      env.store.set("mini.remote.client.rs_8f2b", JSON.stringify({ clientToken: "tok_1", deviceId: "dev_1" }));
      env.setSnap(snap);
      await act(async () => { await mount(host, { linkEnv: env.env as never }); });
      await flush();
      return env;
    }
    const tabNames = () => [...host.querySelectorAll(".m-tabs button")].map((b) => b.textContent?.trim());

    it("keeps what is being written while another tab is looked at", async () => {
      await phone(snapshot());
      const box = () => must("textarea") as unknown as HTMLInputElement;
      await type(box(), "Summarise this for");
      await click(must('.m-tabs button[aria-selected="false"]'));
      expect(host.querySelector("textarea")).toBeNull();
      await click(must(".m-tabs button"));
      expect(box().value).toBe("Summarise this for");
    });

    it("offers Keep on the bar on a line of its own over the bar", async () => {
      await phone(snapshot());
      await inMore("Search notes…");
      const sheet = byLabel<HTMLFormElement>("Action: Search notes");
      await type(sheet.querySelector<HTMLInputElement>("input")!, "milk");
      await submit(sheet);
      expect(must(".keep-row").textContent).toBe("Search notesKeep on the bar");
      await click(must(".keep-offer"));
      expect(host.querySelector(".keep-row")).toBeNull();
      expect(byLabel("Notes actions").textContent).toContain("Search notes");
    });

    it("has no Topbar tab; its strip More opens the top bar with Presenting", async () => {
      await phone(snapshot());
      expect(tabNames()).not.toContain("Topbar");
      await click(byLabel("More"));
      await click(btn("Top bar and system"));
      expect(byLabel("Top bar").textContent).toContain("Presenting");
    });

    it("shows the Needs you tab only when something needs you", async () => {
      await phone(snapshot());
      expect(tabNames().some((t) => t?.startsWith("Needs you"))).toBe(false);
      await act(async () => { render(null, host); });
      await phone(snapshot({ requests: [{ id: "rq7", kind: "action", summary: "Send 2 emails", risk: "medium", actor: { kind: "agent" }, createdAt: Date.now(), expiresAt: Date.now() + 60_000 }] }));
      const tab = [...host.querySelectorAll<HTMLElement>(".m-tabs button")].find((b) => b.textContent?.includes("Needs you"));
      expect(tab?.querySelector(".m-badge")?.textContent).toBe("1");
    });
  });
});

it.each([
  { origin: "relay", hasPeerView: true, status: "Open on your other device · 1 running session on the host computer", heading: "Sessions on the host computer" },
  { origin: "relay", hasPeerView: false, status: "Not open on your other device · 1 running session on the host computer", heading: "Sessions on the host computer" },
  { origin: "host", hasPeerView: true, status: "Open in 2 places · 1 running session", heading: "Sessions" },
] as const)("keeps focused views and session sources clear ($origin, view $hasPeerView)", async ({ origin, hasPeerView, status, heading }) => {
  const appId = "dev.mini.terminal";
  m.state.kv.set(RELAY_PREFS_KEY, { appId: null, followActive: true, followSource: origin });
  const view = (id: string, title: string) => ({ id, appId, viewId: "main", slot: "pane", title, focused: id === "relay-1" || id === "host-v1" });
  m.state.snap = snapshot({
    viewer: { scope: "relay", relaySession: "mrs_test" },
    relayShell: {
      relaySession: "mrs_test",
      activeAppId: appId,
      focusedItemId: hasPeerView ? "relay-1" : null,
      openViews: hasPeerView ? [view("relay-1", "Other-device Terminal")] : [],
      followHostApps: false,
    },
    sessions: [
      { id: "host-active", appId, title: "Desktop shell", kind: "pty", status: "running", startedAt: 1 },
      { id: "host-finished", appId, title: "Finished desktop shell", kind: "pty", status: "done", startedAt: 1 },
    ],
  }, { activeAppId: appId, openViews: [view("host-v1", "Desktop Terminal 1"), view("host-v2", "Desktop Terminal 2")] });
  await mountDesktop();
  await vi.waitFor(() => expect(host.querySelector(".focused-title strong")?.textContent).toBe("Terminal"));
  expect(host.querySelector(".focused-title .muted")?.textContent).toBe(status);
  expect(host.querySelector(".focused .sessions")?.getAttribute("aria-label")).toBe(heading);
  expect([...host.querySelectorAll(".focused .sess-text strong")].map(row => row.textContent)).toEqual(["Desktop shell", "Finished desktop shell"]);
  expect(m.state.acts).toEqual([]);
  expect(m.mini.invoke).not.toHaveBeenCalled();
  expect(m.mini.ui.openView).not.toHaveBeenCalled();
  expect(m.state.calls.filter(call => call.method !== "GET")).toEqual([]);
});
