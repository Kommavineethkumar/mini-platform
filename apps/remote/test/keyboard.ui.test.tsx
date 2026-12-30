// @vitest-environment happy-dom
// Remote from the keyboard alone, inside Mini: what opens takes focus, holds it where it is modal, closes on Escape and gives it
// back; in the dock's strip, where a control's details replace the bar, focus goes into them and back to the control.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { PocketSheet } from "../src/ui/Pocket";
import { snapshot } from "./fixtures";

const m = vi.hoisted(() => {
  const pairing = { active: false, mode: "off", sessionId: null, pairCode: null, pairExpiresAt: null, pairingUrl: null, directPairingUrl: null, relayUrl: null, relayConnected: false, localPortalRunning: false, availablePortals: [], devices: [] };
  const state = { snap: null as unknown, pairing: pairing as Record<string, unknown>, acts: [] as { op: string }[] };
  const mini = {
    ready: async () => ({}), view: { id: "main", instance: "i1", slot: "pane" }, settings: {}, context: { workspace: "local:one" }, hostUrl: "http://127.0.0.1:41733",
    on: () => () => {},
    request: async (method: string, path: string, body?: { op: string }) => {
      if (path === "/api/v1/remote/state") return structuredClone(state.snap);
      if (path === "/api/v1/remote/act") { if (body) state.acts.push(body); return { ok: true, status: "ok", output: {} }; }
      if (path === "/api/v1/remote/pairing/start") state.pairing = { ...pairing, active: true, mode: "direct", sessionId: "rs", pairCode: "K7QX29MF", pairExpiresAt: Date.now() + 6e5, pairingUrl: "http://192.168.1.8:7420/remote/rs#pair=K7QX29MF", directPairingUrl: "http://192.168.1.8:7420/remote/rs#pair=K7QX29MF" };
      if (method && path.startsWith("/api/v1/remote/pairing")) return structuredClone(state.pairing);
      throw Object.assign(new Error("not found"), { status: 404, code: "not_found" });
    },
    invoke: async () => ({ status: "ok", output: {} }), activity: { list: async () => [] }, ui: { openView() {}, toast() {} },
    kv: { get: async () => undefined, set: async () => {} }, handle: () => () => {}, status: { set: async () => {}, clear: async () => {} },
  };
  return { state, mini, pairing };
});
vi.mock("@mini/sdk", () => ({ mini: m.mini }));
import { mount } from "../src/ui/App";

const host = document.createElement("div");
document.body.append(host);
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const open = async (slot: string) => { m.mini.view.slot = slot; await act(async () => { await mount(host, { miniOptions: { debounceMs: 1, pollMs: 50 } } as never); }); await flush(); };
const must = (sel: string) => { const el = document.querySelector<HTMLElement>(sel); if (!el) throw new Error(`nothing matches ${sel}`); return el; };
const button = (text: string, from: ParentNode = document) => { const b = [...from.querySelectorAll<HTMLElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent ?? "").trim().startsWith(text)); if (!b) throw new Error(`no button ${text}`); return b; };
const press = async (b: HTMLElement) => { act(() => b.focus()); await act(async () => b.click()); await flush(); };
const pressEscape = async () => { await act(async () => { (document.activeElement ?? document).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await flush(); };
const inside = (sel: string) => must(sel).contains(document.activeElement);

beforeEach(() => { m.state.snap = { ...snapshot(), contextBoundActions: true }; m.state.pairing = { ...m.pairing }; m.state.acts = []; localStorage.clear(); });
afterEach(async () => { await act(async () => { render(null, host); }); });

it("opens the pairing dialog on its first choice, stays in it as sharing starts, and gives focus back on Escape", async () => {
  await open("pane");
  const opener = must(".tb-btn.pair");
  await press(opener);
  await vi.waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("What this phone may do"));
  await press(button("Connect on this network"));
  await vi.waitFor(() => expect(document.querySelector(".pair-live")).not.toBeNull());
  expect(inside(".pair-live")).toBe(true);
  await pressEscape();
  expect(document.querySelector('[aria-label="Connect a phone"][role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(must(".tb-btn.pair"));
});

it("comes back to a half-filled form on what was typed, not on the button that throws it away", async () => {
  await open("pane");
  const field = () => must(".sheet-modal .sheet-fields :is(input, textarea, select)") as HTMLInputElement;
  const name = needsMore().textContent;
  await press(needsMore());
  await act(async () => { field().value = "Ask Ben for"; field().dispatchEvent(new Event("input", { bubbles: true })); });
  await pressEscape();
  await press(needsMore());
  expect(needsMore().textContent).toBe(name);
  expect(field().value).toBe("Ask Ben for");
  expect(document.activeElement).toBe(field());
  // Started over on purpose, the button goes and the first field is next.
  await press(button("Start over"));
  expect(field().value).toBe("");
  expect(document.activeElement).toBe(field());
});

const needsMore = () => {
  const b = [...document.querySelectorAll<HTMLElement>(".tb-scrub .act.input")][0];
  if (!b) throw new Error("no action that asks for details");
  return b;
};

it("moves focus into an action's sheet and back to the action on Escape, without running it", async () => {
  await open("pane");
  const name = needsMore().textContent;
  await press(needsMore());
  expect(inside(".sheet-modal")).toBe(true);
  await pressEscape();
  expect(document.querySelector(".sheet-modal")).toBeNull();
  expect(document.activeElement?.textContent).toBe(name);
  expect(m.state.acts.some((a) => a.op === "invoke_action")).toBe(false);
});

it("gives focus back to the app button when its panel closes", async () => {
  await open("pane");
  await press(must(".app-pill"));
  expect(inside(".panel")).toBe(true);
  await pressEscape();
  expect(document.activeElement).toBe(must(".app-pill"));
});

it("in the dock's strip, goes into what replaced the bar and back to the button it came from", async () => {
  await open("dock");
  await press(must(".app-pill"));
  expect(inside(".tb.sub .tb-scrub")).toBe(true);
  await pressEscape();
  expect(document.activeElement).toBe(must(".app-pill"));
  const name = needsMore().textContent;
  await press(needsMore());
  expect(inside(".tb.sub form")).toBe(true);
  await pressEscape();
  expect(document.activeElement?.textContent).toBe(name);
});

it("keeps Tab in the command search over the page", async () => {
  const rects = vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList);
  try {
    await act(async () => { render(<><button type="button">Behind</button><PocketSheet appName="Notes" commands={[]} feedback={{}} onRun={() => {}} onClose={() => {}} /></>, host); });
    const last = button("Close");
    act(() => last.focus());
    const e = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    act(() => { last.dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(must(".pocket-field"));
  } finally { rects.mockRestore(); }
});

const arrow = (key: string, more: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }); act(() => { document.activeElement?.dispatchEvent(e); }); return e; };

it("walks the whole bar with the arrow keys, and leaves a chord with Alt alone", async () => {
  await open("pane");
  const items = [...must('[role="toolbar"]').querySelectorAll<HTMLElement>("button:not([disabled])")];
  act(() => must(".app-pill").focus());
  arrow("ArrowRight");
  expect(document.activeElement).toBe(items[1]);
  expect(arrow("ArrowLeft", { altKey: true }).defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(items[1]);
  arrow("End");
  expect(document.activeElement).toBe(items.at(-1));
  expect(items.at(-1)?.closest(".tb-right")).not.toBeNull();
  arrow("Home");
  expect(document.activeElement).toBe(must(".app-pill"));
});

it("walks the app picker as one Tab stop, and Show all goes on to the first app it shows", async () => {
  const snap = m.state.snap as ReturnType<typeof snapshot>;
  const like = snap.apps[0];
  m.state.snap = { ...snap, apps: [...snap.apps, ...Array.from({ length: 12 }, (_, i) => ({ ...like, id: `com.example.app${i}`, name: `Extra ${i}` }))] };
  await open("pane");
  await press(must(".app-pill"));
  const chips = () => [...must(".switcher").querySelectorAll<HTMLElement>("button")];
  expect(chips().filter((c) => c.tabIndex === 0)).toHaveLength(1);
  act(() => chips()[0]?.focus());
  arrow("ArrowRight");
  expect(document.activeElement).toBe(chips()[1]);
  expect(chips().filter((c) => c.tabIndex === 0)).toEqual([chips()[1]]);
  const before = chips().length - 1; // the last one is Show all
  await press(chips()[before] as HTMLElement);
  expect(chips().length).toBeGreaterThan(before + 1);
  expect(document.activeElement).toBe(chips()[before]);
});

const ask = (id: string, over = {}) => ({ id, kind: "question", appId: "dev.mini.agent", summary: `Ask ${id}`, risk: "low", actor: { kind: "agent" }, createdAt: Date.now(), expiresAt: Date.now() + 6e5, ...over });
for (const slot of ["pane", "dock"]) it(`keeps the keyboard in Needs you after a request is answered (${slot})`, async () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  m.state.snap = { ...snapshot(), requests: [ask("r1", { choices: [{ id: "y", label: "Yes one" }] }), ask("r2", { choices: [{ id: "y", label: "Yes two" }] })] };
  await open(slot);
  await press(must(".tb-pill.needs"));
  const yes = button("Yes one", must(slot === "dock" ? ".tb.sub" : ".panel"));
  act(() => yes.focus());
  m.state.snap = { ...(m.state.snap as object), requests: [(m.state.snap as { requests: unknown[] }).requests[1]] };
  await act(async () => yes.click());
  await vi.waitFor(() => expect([...document.querySelectorAll("button")].some((b) => b.textContent?.includes("Yes one"))).toBe(false));
  await flush();
  expect(document.activeElement).toBe(slot === "dock" ? must(".tb.sub .close") : must(".panel"));
  vi.restoreAllMocks();
});

it("keeps the keyboard in the deck's Needs you when a request there is answered, and in the deck after the last one", async () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const all = [ask("r1", { choices: [{ id: "y", label: "Yes one" }] }), ask("r2", { choices: [{ id: "y", label: "Yes two" }] })];
  m.state.snap = { ...snapshot(), requests: all };
  await open("pane");
  for (const [i, label] of ["Yes one", "Yes two"].entries()) {
    const yes = button(label, must(".deck"));
    act(() => yes.focus());
    m.state.snap = { ...(m.state.snap as object), requests: all.slice(i + 1) };
    await act(async () => yes.click());
    await vi.waitFor(() => expect(yes.isConnected).toBe(false));
    await flush();
    expect(document.activeElement).toBe(i === 0 ? must(".deck .req").closest("section") : must(".deck"));
  }
  vi.restoreAllMocks();
});

it("lets the arrows move the caret in an answer typed in the strip", async () => {
  m.state.snap = { ...snapshot(), requests: [ask("r1")] };
  await open("dock");
  await press(must(".tb-pill.needs"));
  const field = must('.tb.sub input[aria-label="Your answer"]');
  act(() => field.focus());
  await act(async () => { (field as HTMLInputElement).value = "Main"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(arrow("ArrowLeft").defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(field);
});

it("goes on to Cancel, not to nothing, when Enter in a field of the strip brings the question", async () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const snap = m.state.snap as ReturnType<typeof snapshot>;
  m.state.snap = { ...snap, apps: snap.apps.map((a) => (a.id === "dev.mini.notes" ? { ...a, topbarActions: [], actions: [
    { id: "notes.send.v1", title: "Send a note", sideEffect: "external", handler: "worker", input: { type: "object", properties: { to: { type: "string" } }, required: ["to"] } }] } : a)) };
  await open("dock");
  await press(needsMore());
  const field = must(".tb.sub form input") as HTMLInputElement;
  act(() => field.focus());
  await act(async () => { field.value = "Sam"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { must(".tb.sub form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(document.querySelector(".sheet-confirm")).not.toBeNull();
  expect(document.activeElement).toBe(button("Cancel", must(".tb.sub")));
  expect(m.state.acts.some((a) => a.op === "invoke_action")).toBe(false);
  await pressEscape();
  expect(document.querySelector(".tb.sub")).toBeNull();
  vi.restoreAllMocks();
});

it("says that an action went well, which the bar shows only as a tick, and nothing of the sort when it waits for approval", async () => {
  await open("pane");
  const said = () => must(".remote > p[role=status]").textContent;
  expect(said()).toBe("");
  await press(button("Sync notes"));
  expect(said()).toBe("Done.");
  const real = m.mini.request;
  m.mini.request = async (method, path, body) => (path === "/api/v1/remote/act" ? { ok: true, status: "pending", output: {} } : real(method, path, body));
  try {
    await press(button("Sync notes"));
    expect(must(".remote > .notice").textContent).toContain("Waiting for approval");
    expect(said()).toBe("");
  } finally { m.mini.request = real; }
});
