// @vitest-environment happy-dom
// The host's first minutes alone (AloneLine.tsx): one line with one press that copies an invite, gone as soon as somebody comes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveSnapshot } from "@mini/sdk";

const fx = vi.hoisted(() => ({ room: undefined as unknown, snap: undefined as unknown, watch: new Set<() => void>(), settings: {} as Record<string, unknown>, kind: "workspace" }));
vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: fx.kind, key: "k", label: { workspace: "Studio" }, capabilities: { canRead: true, canWrite: true, isPersonal: fx.kind === "personal" } }), onScope: () => () => {}, room: async () => fx.room },
      settings: fx.settings, on: () => () => {}, ui: { setTitle: () => {} }, context: { workspace: "acc/ws_1" },
    },
    liveSession: () => ({ snapshot: () => fx.snap, subscribe: (fn: () => void) => { fx.watch.add(fn); return () => { fx.watch.delete(fn); }; }, close() {}, lookAt: vi.fn() }),
  };
});
const { Session } = await import("../src/Session");
const { ALONE, ALONE_MS, aloneNow, INVITE_COPIED, INVITE_NOT_COPIED } = await import("../src/AloneLine");

const person = (id: string, name: string, me: boolean) => ({ id, name, hue: null, me, host: me, hand: null, reaction: null, focus: null });
const me = person("me", "Rico", true), zoe = person("u2", "Zoë", false);
const began = Date.now() - 1000;
const live = (o: Record<string, unknown> = {}) => ({
  state: { title: "Offsite ideas", kind: "brainstorm", host: { id: "me", name: "Rico" }, startedAt: began, endedAt: null, timer: null, spotlight: null }, phase: "live", people: [me], hands: [], bursts: [],
  me: { id: "me", name: "Rico", hand: false, host: true }, hostHere: true, canStart: false, canControl: true, canTakeOver: false, ...o,
}) as unknown as LiveSnapshot;
const by = { id: "me", name: "Rico" };
const room = () => ({
  scope: { kind: fx.kind, key: "k", label: { workspace: "Studio" }, self: by, capabilities: { canRead: true, canWrite: true, isPersonal: fx.kind === "personal" } }, status: "live", readOnly: false, capabilities: { canArrange: true, canRead: true },
  entries: () => [], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {}, subscribe: () => () => {}, get: () => undefined, close: vi.fn(),
  patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
});

let root: HTMLDivElement;
const writeText = vi.fn<(t: string) => Promise<void>>();
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.kind = "workspace"; fx.snap = live(); fx.watch.clear(); for (const k of Object.keys(fx.settings)) delete fx.settings[k];
  writeText.mockReset(); writeText.mockResolvedValue();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
async function open() {
  fx.room = room();
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await vi.waitFor(() => expect(!!root.querySelector(".live-bar")).toBe(true));
  await act(async () => { await Promise.resolve(); });
}
const line = () => root.querySelector<HTMLElement>(".alone-line");
const button = (name: string) => [...(line()?.querySelectorAll("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const becomes = (snap: LiveSnapshot) => act(() => { fx.snap = snap; for (const fn of [...fx.watch]) fn(); });

describe("a host who is alone at the start", () => {
  it("is only the host, alone, and only at the beginning", () => {
    const now = Date.now();
    expect(aloneNow(live(), now)).toBe(true);
    expect(aloneNow(live({ people: [me, zoe] }), now)).toBe(false);
    expect(aloneNow(live({ canControl: false }), now)).toBe(false);
    expect(aloneNow(live({ phase: "idle", state: null }), now)).toBe(false);
    expect(aloneNow(live(), began + ALONE_MS)).toBe(false);
    expect(aloneNow(null, now)).toBe(false);
  });

  it("copies an invite with one press and says what to do with it", async () => {
    await open();
    expect(line()?.querySelector("p")?.textContent).toBe(ALONE);
    await act(async () => { button("Copy invite")?.click(); });
    expect(writeText).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^Join “Offsite ideas” in Creative\. Paste this into Mini's search:\nmini:\/\/open\?.*session=x1/));
    await vi.waitFor(() => expect(line()?.querySelector("p")?.textContent).toBe(INVITE_COPIED));
  });

  it("shows the link to select when nothing could be copied", async () => {
    writeText.mockRejectedValue(new Error("no"));
    await open();
    await act(async () => { button("Copy invite")?.click(); });
    await vi.waitFor(() => expect(line()?.querySelector("p")?.textContent).toContain(INVITE_NOT_COPIED));
    expect(line()?.querySelector("code")?.textContent).toMatch(/^mini:\/\/open\?/);
  });

  it("goes when somebody comes and does not return when they leave, and can be put away", async () => {
    await open();
    await becomes(live({ people: [me, zoe] }));
    expect(!!line()).toBe(false);
    await becomes(live());
    expect(!!line()).toBe(false);
    await act(() => render(null, root));
    await open();
    await act(() => { button("Hide this line")?.click(); });
    expect(!!line()).toBe(false);
  });

  it("is not there on this device alone, nor beside the header's own Invite", async () => {
    fx.kind = "personal";
    await open();
    expect(!!line()).toBe(false);
    await act(() => render(null, root));
    fx.kind = "workspace"; fx.settings.labsInvite = true;
    await open();
    expect(!!root.querySelector(".invite-button")).toBe(true);
    expect(!!line()).toBe(false);
  });
});
