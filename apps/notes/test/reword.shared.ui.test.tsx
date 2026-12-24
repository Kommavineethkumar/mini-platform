// @vitest-environment happy-dom
// "Reword what you choose" (labs) in a team note: a teammate writes in it meanwhile, over my words or elsewhere; a viewer has no way in.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { showWords } from "./showWords";
import type { CollabRole } from "@mini/types";
import type { MiniCollab } from "@mini/sdk";
import type { Note } from "../src/core";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, toast: vi.fn(), prompts: [] as string[] }));
vi.mock("../src/api", () => ({ api: { list: async () => [], trash: async () => [], search: async () => [], revisions: async () => [] }, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "ws_1", account: "acc_1", org: "org_1" }, get collab() { return mocks.collab; },
    request: async () => ({}), kv: { get: async () => undefined, list: async () => [], set: async () => {}, delete: async () => {} },
    settings: { labsReword: true }, view: { params: {}, slot: "pane" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: mocks.toast, openView: vi.fn() },
    model: { complete: async function* (r: { messages: { content: string }[] }) { mocks.prompts.push(r.messages[0]?.content ?? ""); yield { type: "text", text: "<new>1| the quiet park</new>" }; yield { type: "done", stopReason: "end_turn" }; } },
  },
}));
import { createCollabRoom } from "@mini/sdk";
import { App } from "../src/App";
import { note, noteScope, sharedNotes } from "./shared-portal";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const rooms: { close(): void }[] = [];
afterEach(() => { render(null, host); rooms.splice(0).forEach((r) => { r.close(); }); vi.clearAllMocks(); mocks.prompts = []; });
const PLAN = "Plan\n\n- bread\n\nWe go to the park early";
const tick = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function open(role: CollabRole = "member") {
  const net = sharedNotes();
  net.portal.set("n_a", note("n_a", PLAN));
  const scope = noteScope(role), device = net.device(scope);
  mocks.collab = { scope: () => scope, teamScope: () => scope, onScope: () => () => {}, setMode: () => {}, room: async (name: string, opts: object) => { const r = await createCollabRoom<Note>(device.host, name, { ...opts, presenceMs: 0 }); rooms.push(r); return r; } } as unknown as MiniCollab;
  await act(async () => { render(<App />, host); }); await tick();
  await act(async () => { host.querySelector<HTMLElement>(".item")?.click(); }); await tick();
  return net;
}
const box = () => { const ta = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]'); if (!ta) throw new Error("no text box"); return ta; };
const ask = async () => {
  const ta = box(), i = ta.value.indexOf("the park");
  await act(async () => { ta.focus(); ta.setSelectionRange(i, i + 8); ta.dispatchEvent(new KeyboardEvent("keydown", { key: "j", ctrlKey: true, bubbles: true, cancelable: true })); });
  for (let n = 0; n < 40 && !document.querySelector(".reword-beside"); n++) await tick(25);
};
const press = async (name: string) => { const b = [...document.querySelectorAll<HTMLElement>(".reword-card button, .reword-beside button")].find((x) => x.textContent === name); if (!b) throw new Error(`no ${name}`); await act(async () => { b.click(); }); await tick(); };

it("a teammate's edit elsewhere is kept, and my new words go where the old ones are now", async () => {
  const net = await open(); await ask(); await press("Clearer");
  net.teammate("n_a", (t) => t.replace("- bread", "- bread\n- cheese")); await tick();
  await press("Replace");
  const both = "Plan\n\n- bread\n- cheese\n\nWe go to the quiet park early";
  expect(box().value).toBe(both);
  await vi.waitFor(() => expect(net.text("n_a")).toBe(both), { timeout: 3000 });
});
it("a teammate's edit in my words ends it, and their words stay", async () => {
  const net = await open(); await ask(); await press("Clearer");
  net.teammate("n_a", (t) => t.replace("the park", "the lake")); await tick();
  expect(document.querySelector(".reword-card")).toBeNull();
  expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining("have changed"));
  expect(box().value).toContain("We go to the lake early");
});
it("a viewer is not offered it, and nothing is sent", async () => {
  await open("viewer"); await showWords(host);
  const ta = box();
  await act(async () => { ta.focus(); ta.setSelectionRange(0, 4); ta.dispatchEvent(new KeyboardEvent("keydown", { key: "j", ctrlKey: true, bubbles: true, cancelable: true })); }); await tick(200);
  expect(document.querySelector(".reword-beside, .format-bar")).toBeNull();
  expect(mocks.prompts).toEqual([]);
});
