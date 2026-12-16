// @vitest-environment happy-dom
// A session while its board loads and while the person is offline: placeholder lanes only for a slow load, and one
// calm offline line at the top that gives way to anything more important.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OFFLINE_TEXT, Session, SKELETON_DELAY_MS } from "../src/Session";
import { requireFixture } from "./requireFixture";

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

type Rename = (title: string, base: string) => Promise<unknown>;
const draw = (rename?: Rename) => act(async () => {
  render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} rename={rename} />, root);
});
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const skeletons = () => root.querySelectorAll(".lane-skel");
const lanes = () => root.querySelector(".lanes");
const statusText = () => [...root.querySelectorAll("main > [role=status].sr-only")].map((s) => s.textContent).join("");
const notices = () => [...root.querySelectorAll(".creative-notice")];

it("shows nothing for a fast load: the board appears without placeholder lanes in between", async () => {
  const room = fakeRoom("loading");
  fx.room = Promise.resolve(room);
  await draw();
  await flush();
  await wait(SKELETON_DELAY_MS - 50);
  expect(skeletons()).toHaveLength(0);
  expect(lanes()?.getAttribute("aria-busy")).toBe("true");
  await act(() => { room.setStatus("live"); });
  await wait(SKELETON_DELAY_MS * 4);
  expect(skeletons()).toHaveLength(0);
  expect(lanes()?.hasAttribute("aria-busy")).toBe(false);
  expect(root.querySelector(".card .card-text")?.textContent).toBe("Hack week");
  expect(statusText()).toBe("");
});

it("shows three placeholder lanes and one hidden status line once loading takes longer than the delay", async () => {
  let open!: (r: unknown) => void;
  fx.room = new Promise((resolve) => { open = resolve; });
  await draw();
  expect(root.textContent).not.toContain("Opening the session");
  expect(root.querySelector(".mini-spinner, .hint")).toBeNull();
  await wait(SKELETON_DELAY_MS - 1);
  expect(skeletons()).toHaveLength(0);
  await wait(1);
  expect(skeletons()).toHaveLength(3);
  expect([...skeletons()].every((s) => s.getAttribute("aria-hidden") === "true")).toBe(true);
  expect(lanes()?.getAttribute("aria-busy")).toBe("true");
  expect(statusText()).toBe("Loading the board");
  expect([...root.querySelectorAll("[role=status]")].filter((s) => s.textContent)).toHaveLength(1);

  // The room opens but its cards are still on the way: the placeholders stay, then give way to the real lanes.
  const room = fakeRoom("loading");
  await act(async () => { open(room); });
  await flush();
  expect(skeletons()).toHaveLength(3);
  await act(() => { room.setStatus("live"); });
  expect(skeletons()).toHaveLength(0);
  expect(lanes()?.hasAttribute("aria-busy")).toBe(false);
  expect(root.querySelectorAll("section.lane")).toHaveLength(3);
  expect(statusText()).toBe("");
});

it("says once, calmly, that the person is offline, with no Try again the room cannot offer, and clears when back", async () => {
  const room = fakeRoom("live");
  fx.room = Promise.resolve(room);
  await draw();
  await flush();
  expect(notices()).toHaveLength(0);
  await act(() => { room.setStatus("offline"); });
  await flush();
  expect(notices()).toHaveLength(1);
  expect(notices()[0]?.textContent).toContain(OFFLINE_TEXT);
  expect(notices()[0]?.textContent).not.toContain("!");
  expect([...requireFixture(notices()[0], "board notice").querySelectorAll("button")].map((b) => b.textContent?.trim())).not.toContain("Try again");
  expect(notices()[0]?.querySelector("[role=alert], [aria-live=assertive]")).toBeNull();
  // The cards stay where they are while offline.
  expect(root.querySelector(".card .card-text")?.textContent).toBe("Hack week");
  await act(() => { room.setStatus("live"); });
  expect(notices()).toHaveLength(0);
});

it("gives way to a failed change while offline, and comes back once that is dismissed", async () => {
  const room = fakeRoom("live");
  fx.room = Promise.resolve(room);
  const rename = vi.fn<Rename>(async () => { throw new Error("The list could not be reached."); });
  await draw(rename);
  await flush();
  await act(() => { room.setStatus("offline"); });
  await flush();
  expect(notices()[0]?.textContent).toContain(OFFLINE_TEXT);

  await act(() => { requireFixture(root.querySelector<HTMLButtonElement>("header.bar h1 .title-button"), "session title button").click(); });
  const input = requireFixture(root.querySelector<HTMLInputElement>("header.bar .title-input"), "title input");
  await act(() => { input.value = "Spring offsite"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { requireFixture(input.form, "title form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await flush();
  expect(notices()).toHaveLength(1);
  expect(notices()[0]?.textContent).toContain("The title was not changed");
  expect(root.textContent).not.toContain(OFFLINE_TEXT);

  await act(() => { requireFixture(requireFixture(notices()[0], "board notice").querySelector<HTMLButtonElement>(".mini-banner-dismiss button"), "notice dismiss button").click(); });
  await flush();
  expect(notices()).toHaveLength(1);
  expect(notices()[0]?.textContent).toContain(OFFLINE_TEXT);
});
