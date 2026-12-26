// @vitest-environment happy-dom
// The open handoff has a name for Mini (who else has it open, its discussion, handing it on), and Mini can open one here. Voice's own
// view, with a teammate in the same room. What a person has half written is never lost to it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabScope } from "@mini/types";
import type { SharedItem } from "@mini/sdk";
import { emptyVoiceSession } from "@mini/sdk/voice-session";
import type { DebriefPlatform } from "../src/session/debrief";
import type { Host } from "../src/platform/host";
import { PERSONAL, portal, scopeOf } from "./teamRoom";

const frame = vi.hoisted(() => ({ collab: undefined as unknown, kv: new Map<string, unknown>(), shown: [] as unknown[], openers: new Set<(key: string) => unknown>(), waiting: "" }));
vi.mock("@mini/sdk", async (original) => {
  const real = await original<typeof import("@mini/sdk")>();
  const over: Record<string, unknown> = {
    kv: { get: async (k: string) => frame.kv.get(k), set: async (k: string, v: unknown) => { frame.kv.set(k, v); }, delete: async (k: string) => { frame.kv.delete(k); } },
    on: () => () => {}, activities: { onOpen: () => () => {} }, cap: async () => [], invoke: async () => ({ status: "denied" }), activeInterval: () => () => {},
    ui: { setTitle: () => {}, toast: () => {}, toastError: () => {}, openView: () => {} }, context: { workspace: "acct/ws_team" }, view: null,
    shared: {
      did: () => {},
      show: (item: unknown) => { if (JSON.stringify(item) !== JSON.stringify(frame.shown.at(-1) ?? null)) frame.shown.push(item); },
      onOpen: (f: (key: string) => unknown) => { frame.openers.add(f); if (frame.waiting) { const k = frame.waiting; frame.waiting = ""; f(k); } return () => { frame.openers.delete(f); }; },
    },
  };
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k === "collab" ? frame.collab : typeof k === "string" && k in over ? over[k] : Reflect.get(t, k)) }) };
});
vi.mock("../src/ui/useVoice", () => ({ useVoice: () => ({ state: emptyVoiceSession(), status: { state: "up" }, level: { current: 0 }, call: async () => undefined }) }));
vi.mock("../src/platform/mic", () => ({ listInputs: async () => [] }));
const debrief = vi.hoisted(() => ({ stop: undefined as unknown as () => void }));
vi.mock("../src/platform/debrief-host", () => ({ createDebriefPlatform: (): DebriefPlatform => ({
  now: () => 0, newId: () => `d${Math.random().toString(36).slice(2, 9)}`, after: () => () => {}, canRecord: () => true,
  startRecording: async () => ({ stop: async () => ({ durationMs: 1000, peak: 1 }), cancel() {} }), projects: async () => [], members: async () => [], publish: async () => ({ id: "x" }),
  transcribeLocally: () => new Promise<string>((r) => { debrief.stop = () => r("The export runs. Who owns the rota?"); }),
}) as unknown as DebriefPlatform }));
const { Main } = await import("../src/ui/Main");
const { openHandoffTeam } = await import("../src/session/handoffTeam");
await import("../src/ui/Debrief");

const CONTENT = { title: "Friday notes", summary: ["The export runs."], questions: [{ id: "q1", text: "Who owns the rota?" }], tasks: [] };
const KEY = "h~usr_kim~k1";
const host = { platform: { webSpeech: null }, agentInstalled: () => true, refreshAgent: async () => true, speech: async () => ({ listeners: [], speakers: [] }), packs: async () => { throw new Error("none"); } } as unknown as Host;
let root: HTMLElement, net: ReturnType<typeof portal>;
const settled = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (scope: CollabScope) => { const c = net.collab(scope); frame.collab = c; await act(() => render(<Main host={host} settings={{ current: { shortcut: "Mod+Shift+Space" } as never }} />, root)); await settled(); return c; };
const said = () => root.textContent ?? "";
const button = (text: string) => [...document.querySelectorAll<HTMLElement>("button, [role=tab]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").includes(text));
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`no button "${text}" in ${said()}`); b.focus(); await act(() => b.click()); await settled(); };
const write = async (v: string) => { const el = root.querySelector("textarea"); if (!el) throw new Error(`no box in ${said()}`); await act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const teammate = async () => { const t = await openHandoffTeam(net.collab(scopeOf("Kim"))); if (!t) throw new Error("no team"); return t; };
const askFor = async (key: string) => { await act(() => { for (const f of frame.openers) f(key); }); await settled(); };
const named = () => (frame.shown.at(-1) ?? null) as SharedItem | null;

beforeEach(() => { root = document.createElement("div"); document.body.append(root); net = portal(); frame.kv.clear(); frame.shown = []; frame.waiting = ""; });
afterEach(async () => { await act(() => render(null, root)); document.body.textContent = ""; });

it("names a handoff only while it is open and everyone there has it", async () => {
  const kim = await teammate(); await kim.share("k1", CONTENT);
  const c = await show(scopeOf("Sam"));
  await press("Debrief"); expect(named()).toBeNull();
  await press("Friday notes"); expect(named()).toEqual({ key: KEY, title: "Friday notes" });
  await press("All handoffs"); expect(named()).toBeNull();
  // One that waits for a connection is still this person's alone.
  await act(() => net.connect(false)); await settled();
  await write("The train is late."); await press("Make a draft"); await press("Preview what will be shared"); expect(named()).toBeNull();
  await press("Share with the workspace"); await press("Debrief "); expect(named()).toBeNull();
  await act(() => net.connect(true)); await settled();
  expect(named()?.key).toMatch(/^h~usr_sam~/);
  await press("Talk"); expect(named()).toBeNull();
  await press("Debrief"); await press("Friday notes");
  await act(async () => { await kim.stop(KEY); }); await settled(); expect(named()).toBeNull();
  await act(async () => { await kim.share("k1", CONTENT); }); await settled(); expect(named()?.key).toBe(KEY);
  c.setScope(PERSONAL); expect(named()).toBeNull(); // at once, before anything is drawn again
});

it("opens the one Mini asks for, also when it asked before the room was open, and says so when it is gone", async () => {
  const kim = await teammate(); await kim.share("k1", CONTENT);
  frame.waiting = KEY;
  await show(scopeOf("Sam"));
  expect(said()).toContain("Who owns the rota?"); expect(named()?.key).toBe(KEY);
  await askFor("h~usr_kim~other");
  expect(said()).toContain("This handoff is no longer shared."); expect(named()).toBeNull();
  await askFor("nonsense"); expect(said()).toContain("This handoff is no longer shared.");
  await press("All handoffs"); expect(said()).toContain("Friday notes");
});

it("opens over a draft and gives it back as it was", async () => {
  const kim = await teammate(); await kim.share("k1", CONTENT);
  await show(scopeOf("Sam"));
  await press("Debrief"); await write("The train is late. Who has the keys?"); await press("Make a draft");
  const title = () => root.querySelector<HTMLInputElement>(".deb-draft .mini-field input, .deb-draft input");
  await act(() => { const t = title(); if (!t) throw new Error("no title"); t.value = "My half written title"; t.dispatchEvent(new Event("input", { bubbles: true })); });
  await askFor(KEY);
  expect(said()).toContain("Who owns the rota?"); expect(said()).not.toContain("keys");
  await press("Back to your draft");
  expect(title()?.value).toBe("My half written title"); expect([...root.querySelectorAll("textarea")].map((t) => t.value)).toContain("Who has the keys?");
  expect(document.activeElement).toBe(root.querySelector(".deb-draft"));
  await press("Preview what will be shared"); await askFor(KEY); await press("Back to your draft");
  expect(said()).toContain("Exactly what everyone in Design will see");
  expect(net.rows.size).toBe(1);
});

it("waits while the person records, and never hides that", async () => {
  const kim = await teammate(); await kim.share("k1", CONTENT);
  await show(scopeOf("Sam"));
  await press("Debrief"); await press("Record a debrief"); await askFor(KEY);
  expect(said()).toContain("Only this view is recording"); expect(said()).toContain("The handoff you asked for opens when your own is ready."); expect(named()).toBeNull();
  await press("Stop and make a draft"); await act(() => debrief.stop()); await settled();
  expect(said()).toContain("Friday notes"); await press("Back to your draft");
  expect(root.querySelector(".deb-draft")).not.toBeNull();
});

it("asks before it leaves a section with words half written in it", async () => {
  const kim = await teammate(); await kim.share("k1", CONTENT);
  await show(scopeOf("Sam"));
  await press("Voice settings"); await press("Open Words and snippets");
  const box = root.querySelector<HTMLInputElement>('[aria-label="When Voice hears"]'); if (!box) throw new Error(said());
  await act(() => { box.value = "Pria"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await askFor(KEY);
  expect(box.isConnected).toBe(true); expect(box.value).toBe("Pria"); expect(said()).toContain("A handoff is waiting. Opening it clears what you are writing here.");
  await press("Open the handoff");
  expect(said()).toContain("Who owns the rota?"); expect(said()).not.toContain("A handoff is waiting");
});

it("opens it straight away over what is typed on Talk, which is still there afterwards", async () => {
  const kim = await teammate(); await kim.share("k1", CONTENT);
  await show(scopeOf("Sam"));
  await write("Book the lift"); await askFor(KEY);
  expect(said()).toContain("Who owns the rota?"); expect(said()).not.toContain("clears what you are writing");
  await press("Talk"); expect(root.querySelector("textarea")?.value).toBe("Book the lift");
});
