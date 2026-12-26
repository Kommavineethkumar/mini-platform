// @vitest-environment happy-dom
// Failure and offline states stay calm: a start that fails gives one plain reason when the cause is known (and only the
// base line when it is not), and a session whose link drops shows a quiet "Reconnecting" pill after a short delay, then
// "Back online" for a moment. Both fade with opacity only, and not at all under either reduced-motion switch.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CollabError, CollabPermissionError, MiniApiError, type CollabStatus } from "@mini/sdk";
import type { CollabRoomState } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { requireFixture } from "./requireFixture";
import { Home, startFailedWhy } from "../src/Home";
import { BACK_ONLINE_MS } from "../src/Reconnecting";
import { OFFLINE_TEXT, Session, SKELETON_DELAY_MS } from "../src/Session";
import type { SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

const fx = vi.hoisted(() => ({ room: undefined as unknown as Promise<unknown> }));
vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
  const snap = {
    state: null, phase: "idle", people: [me], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
    hostHere: false, canStart: true, canControl: false, canTakeOver: false,
  };
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: () => fx.room },
      settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => ({ snapshot: () => snap, subscribe: () => () => {}, close() {}, lookAt: vi.fn() }),
  };
});

const by = { id: "me", name: "Rico" };
function fakeRoom(start: CollabStatus) {
  const entries = [{ id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 1 } }];
  const statuses = new Set<(e: { status: CollabStatus }) => void>();
  const changes = new Set<(e: { status: CollabStatus }) => void>();
  let status = start;
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    get status() { return status; }, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => status === "loading" ? [] : [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: (e: { status: CollabStatus }) => void) {
      const set = event === "status" ? statuses : event === "change" ? changes : null;
      set?.add(cb);
      return () => { set?.delete(cb); };
    },
    setStatus(next: CollabStatus) { status = next; for (const cb of [...statuses, ...changes]) cb({ status }); },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); vi.useFakeTimers(); });
afterEach(async () => {
  await act(() => render(null, root));
  vi.useRealTimers();
  root.remove();
});

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

it("names a known cause in one plain sentence, and nothing for an unknown one", () => {
  const plain = (s: string | null) => s === null || (!/[!_]/.test(s) && !/\d/.test(s) && s.endsWith("."));
  const offline = startFailedWhy(new CollabError("collab_offline", "fetch failed: ECONNRESET"));
  const denied = startFailedWhy(new CollabPermissionError("write", "viewer", "workspace", "role viewer cannot write"));
  const forbidden = startFailedWhy(new MiniApiError("forbidden", "403 forbidden", 403));
  const closed = startFailedWhy(new CollabError("collab_closed", "room closed"));
  const full = startFailedWhy(new CollabError("collab_too_large", "too large"));
  expect(offline).toBe("You seem to be offline.");
  expect(denied).toBe("You do not have access to start a session here.");
  expect(forbidden).toBe(denied);
  expect(closed).toBe("This list cannot take new sessions any more.");
  expect(full).toBe(closed);
  expect(startFailedWhy(new Error("boom"))).toBeNull();
  expect(startFailedWhy(new MiniApiError("internal", "500", 500))).toBeNull();
  const locked = startFailedWhy(new MiniApiError("conflict", "sealed", 409, { lock: "locked", reason: "sealed_locked" }));
  expect(locked).toBe("Mini is locked. Unlock it first.");
  expect(startFailedWhy(new MiniApiError("conflict", "taken", 409))).toBeNull();
  for (const s of [offline, denied, closed, locked]) expect(plain(s)).toBe(true);
});

async function startFails(e: unknown) {
  const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "ready", update: vi.fn(async () => { throw e; }), remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
  const state = { entries: [], peers: [], status: "ready", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;
  await act(() => render(<Home room={room} state={state} error={null} now={1_800_000_000_000} onOpen={() => {}} />, root));
  const input = root.querySelector("form.new input") as HTMLInputElement;
  await act(() => { input.value = "Plan the launch"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { (root.querySelector("form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  return root.querySelector(".start-failed[role=alert]") as HTMLElement;
}

it("keeps the plain line on Home and adds the reason under it, never the technical message", async () => {
  const known = await startFails(new CollabError("collab_offline", "fetch failed: ECONNRESET"));
  expect(known.querySelector(".start-failed-why")?.textContent).toBe("You seem to be offline.");
  expect(known.textContent).toBe("Could not start. Try again. You seem to be offline.");
  expect(known.textContent).not.toContain("ECONNRESET");
  await act(() => render(null, root));
  const unknown = await startFails(new Error("socket hang up"));
  expect(unknown.textContent).toBe("Could not start. Try again.");
  expect(unknown.querySelector(".start-failed-why")).toBeNull();
});

const pill = () => root.querySelector(".creative-reconnect") as HTMLElement | null;
const said = () => [...root.querySelectorAll(".work [role=status]")].map((s) => s.textContent).join("");
async function openLive() {
  const room = fakeRoom("live");
  fx.room = Promise.resolve(room);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await flush();
  return room;
}

it("shows Reconnecting after a short delay at the top of the board, then Back online for a moment", async () => {
  const room = await openLive();
  expect(pill()?.hasAttribute("data-shown")).toBe(false);
  expect(pill()?.textContent).toBe("");
  await act(() => { room.setStatus("offline"); });
  await flush();
  // The offline line says what happens to changes at once; the pill waits, so a blip shows nothing new.
  expect(root.textContent).toContain(OFFLINE_TEXT);
  await wait(SKELETON_DELAY_MS - 1);
  expect(pill()?.hasAttribute("data-shown")).toBe(false);
  await wait(1);
  expect(pill()?.getAttribute("data-shown")).toBe("true");
  expect(pill()?.textContent).toBe("Reconnecting");
  expect(pill()?.querySelector(".mini-spin")).not.toBeNull();
  expect(pill()?.getAttribute("aria-hidden")).toBe("true");
  expect(pill()?.textContent).not.toContain("!");
  // The cards stay where they are.
  expect(root.querySelector(".card .card-text")?.textContent).toBe("Hack week");

  await act(() => { room.setStatus("live"); });
  expect(pill()?.getAttribute("data-shown")).toBe("true");
  expect(pill()?.textContent).toBe("Back online");
  expect(pill()?.querySelector(".mini-spin")).toBeNull();
  expect(said()).toBe("Back online");
  await wait(BACK_ONLINE_MS - 1);
  expect(pill()?.getAttribute("data-shown")).toBe("true");
  await wait(1);
  // It fades out with its words kept, and nothing is read out again.
  expect(pill()?.hasAttribute("data-shown")).toBe(false);
  expect(pill()?.textContent).toBe("Back online");
  expect(said()).toBe("");
});

it("says in the open Recap when the shared room is offline without calling its contents current", async () => {
  const room = await openLive();
  const recap = root.querySelector("section.recap");
  const open = recap?.querySelector<HTMLButtonElement>(".recap-toggle");
  if (!recap || !open) throw new Error("Missing Recap");
  await act(() => open.click());
  expect(recap.textContent).toContain("Hack week");
  expect(recap.querySelector('[role="note"]')).toBeNull();
  await act(() => room.setStatus("offline"));
  expect(recap.querySelector('[role="note"]')?.textContent).toBe("Offline. This recap may not include teammates’ latest changes.");
  expect(recap.querySelector(".recap-cols")?.textContent).not.toContain("Offline. This recap may not include teammates’ latest changes.");
  expect(recap.textContent).toContain("Hack week");
  await act(() => room.setStatus("live"));
  expect(recap.querySelector('[role="note"]')).toBeNull();
  expect(recap.textContent).toContain("Hack week");
  expect(recap.textContent).not.toMatch(/up to date/i);
  expect(room.update).not.toHaveBeenCalled();
});

it("shows nothing for a drop shorter than the delay", async () => {
  const room = await openLive();
  await act(() => { room.setStatus("offline"); });
  await wait(SKELETON_DELAY_MS - 50);
  await act(() => { room.setStatus("live"); });
  await wait(BACK_ONLINE_MS);
  expect(pill()?.hasAttribute("data-shown")).toBe(false);
  expect(pill()?.textContent).toBe("");
  expect(said()).toBe("");
});

it("fades with opacity only on token timings, and not at all under either reduced-motion switch", () => {
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = requireFixture(css.split("\n").find((l) => l.startsWith(".creative-app .creative-reconnect {")), "reconnect rule");
  expect(rule).toContain("transition: opacity var(--dur-base) var(--ease);");
  expect(rule).not.toMatch(/\d+ms/);
  expect(css).toContain('.creative-app .creative-reconnect[data-shown="true"] { opacity: 1; }');
  const media = css.split("\n").filter((l) => l.startsWith("@media (prefers-reduced-motion: reduce)")).join("\n");
  expect(media).toMatch(/\.creative-app \.creative-reconnect \{ transition: none; animation: none; \}/);
  expect(css).toContain(':root[data-motion="reduced"] .creative-app .creative-reconnect { transition: none; animation: none; }');
});
