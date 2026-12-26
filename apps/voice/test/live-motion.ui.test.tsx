// @vitest-environment happy-dom
// A talk goes on by itself, so what is new in it fades in and travels nowhere, and what shows that Mini is recording never goes out.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emptyVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";
import { readSettings } from "../src/core/settings";
import type { Host } from "../src/platform/host";
import { ClosingCountdown, HistoryList } from "../src/ui/LiveBits";
import { Main } from "../src/ui/Main";

const voice = vi.hoisted(() => ({ state: null as unknown as VoiceSessionState }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "local:mine" }, on: () => () => {}, activities: { onOpen: () => () => {} },
  app: async () => null, cap: async () => [], invoke: async () => ({ status: "denied" }),
  kv: { get: async () => undefined, set: async () => undefined },
  ui: { setTitle: () => {}, toastError: () => {}, openView: async () => undefined },
  activeInterval: () => () => {},
} }));
vi.mock("../src/ui/useVoice", () => ({ useVoice: () => ({ state: voice.state, status: { state: "up" }, level: { current: 0 }, call: async () => undefined }) }));
vi.mock("../src/platform/mic", () => ({ listInputs: async () => [] }));

const host = { platform: { webSpeech: null }, agentInstalled: () => true, refreshAgent: async () => true, speech: async () => ({ listeners: [], speakers: [] }), packs: async () => { throw new Error("no packs"); }, browserVoice: false } as unknown as Host;
let root: HTMLElement;
let played: { el: HTMLElement; from: Record<string, unknown> }[] = [];
const animate = HTMLElement.prototype.animate;
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  played = [];
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: unknown) {
    played.push({ el: this, from: (frames as Record<string, unknown>[])[0] ?? {} });
    return { cancel() {}, finish() {}, addEventListener() {}, finished: new Promise(() => {}), onfinish: null, oncancel: null } as unknown as Animation;
  };
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); HTMLElement.prototype.animate = animate; vi.restoreAllMocks(); });
const from = (cls: string) => played.filter((p) => p.el.classList.contains(cls)).map((p) => p.from.opacity);

it("each turn of a talk comes up where the last one stood; the button and the line that says Listening never go out", async () => {
  const turn = async (state: Partial<VoiceSessionState>) => {
    voice.state = { ...emptyVoiceSession(), engineLabel: "On this device", ...state };
    played = [];
    await act(() => render(<Main host={host} settings={{ current: readSettings({}) }} />, root));
    await flush();
  };
  await turn({ phase: "listening", status: "Listening" });
  expect(played.filter((p) => p.el.closest(".talk-card"))).toEqual([]);
  // Words that are still being heard change several times a second: they are simply there.
  await turn({ phase: "listening", status: "Listening", interim: "Add milk" });
  expect(played).toEqual([]);
  await turn({ phase: "thinking", status: "Thinking", heard: "Add milk" });
  expect([from("orb"), from("state-line"), from("quote")]).toEqual([[0.35], [0.35], [0]]);
  await turn({ phase: "answering", status: "Answered", heard: "Add milk", text: "Milk is on the list." });
  expect([from("orb"), from("quote"), from("said")]).toEqual([[0.35], [0], [0]]);
  // Nothing went anywhere: the card's parts were only dimmed.
  expect(played.every((p) => !String(p.from.transform ?? "").includes("translate"))).toBe(true);
});

it("the closing countdown fades in when it comes, and leaves no box behind", async () => {
  const at = async (closesAt: number | null) => act(() => render(<ClosingCountdown closesAt={closesAt} call={vi.fn()} now={() => 0} />, root));
  await at(null);
  await at(10_000);
  expect(played.map((p) => [p.el.classList.contains("closing"), p.from])).toEqual([[true, { opacity: 0 }]]);
  await at(null);
  expect(root.firstElementChild?.childElementCount).toBe(0);
});

it("a request that was just said fades into Recent, and then its answer; older ones are simply there", async () => {
  const row = (id: string, at: number, reply = "", agent = "running") => ({ id, at, text: `Words of ${id}`, agent, reply });
  const list = async (...history: ReturnType<typeof row>[]) => {
    played = [];
    await act(() => render(<HistoryList s={{ ...emptyVoiceSession(), history } as VoiceSessionState} call={vi.fn()} pill={(a) => <i>{a}</i>} onOpenAgent={() => {}} />, root));
  };
  const old = row("old", Date.now() - 3_600_000, "Done.", "done"), older = row("older", Date.now() - 7_200_000, "Done.", "done"), now = Date.now();
  await list(old);
  await list(old, older);
  expect(played).toEqual([]);
  await list(row("new", now), old, older);
  expect(played.map((p) => [p.el.dataset.row, p.from])).toEqual([["new", { opacity: 0 }]]);
  await list(row("new", now, "Milk is on the list.", "done"), old, older);
  expect(played.map((p) => p.el.textContent)).toEqual(["Milk is on the list.", "done"]);
});
