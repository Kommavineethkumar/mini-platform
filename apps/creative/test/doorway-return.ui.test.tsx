// @vitest-environment happy-dom
import { applyFrameHidden } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({
  room: vi.fn(),
  write: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    settings: { labsDoorway: true },
    on: () => () => {},
    collab: { room: fx.room, onScope: () => () => {} },
    ui: { setTitle: () => {} },
  },
  liveSession: () => ({ snapshot: () => null, subscribe: () => () => {}, close: () => {} }),
}));

// Keep the separate People panel out of this Session header fixture.
vi.mock("@mini/kit", async (original) => ({ ...(await original<object>()), LivePeople: () => null }));

const bob = { id: "fixture-bob", name: "Bob", role: "editor" as const, hue: 0, session: "old" };
function fixtureRoom(key: string, initial: (typeof bob)[]) {
  const listeners = new Set<() => void>();
  let cached = initial;
  let fresh = initial;
  const empty: never[] = [];
  const arrangement = {};
  const freshPresence = vi.fn(() => fresh);
  const room = {
    scope: { kind: "workspace", key, role: "editor", label: { workspace: key }, capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: false } },
    status: "live",
    readOnly: false,
    capabilities: { canRead: true, canWrite: true, canArrange: true },
    entries: () => empty,
    arrangement: () => arrangement,
    presence: () => cached,
    freshPresence,
    subscribe: (kind: string, listener: () => void) => {
      if (kind === "presence") listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    close: () => {},
    update: fx.write,
  };
  return {
    room, freshPresence,
    setFresh: (next: (typeof bob)[]) => { fresh = next; },
    notify: (next: (typeof bob)[]) => {
      cached = next;
      for (const listener of listeners) listener();
    },
  };
}

const show = async (root: HTMLElement, session = "first") => {
  await act(async () => { render(<Session opening={{ session, title: `Fixture board ${session}`, kind: "brainstorm" }} onBack={() => {}} />, root); });
  await vi.waitFor(() => expect(root.querySelector(".bar .collab-pill")).not.toBeNull());
};
const away = (root: HTMLElement) => root.querySelector(".bar .door-away");
const said = (root: HTMLElement) => root.querySelector(".bar .door-wrap [aria-live=polite]");
const hide = (hidden: boolean) => act(() => { applyFrameHidden(hidden); });

it("reports a peer expiring while Creative was hidden before the normal presence update returns", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const room = fixtureRoom("first", [bob]);
  fx.room.mockReset().mockResolvedValue(room.room);
  fx.write.mockClear();
  try {
    await show(root);
    expect(root.querySelector(".bar .door-stack [aria-label^=Bob]")).not.toBeNull();
    expect(away(root)).toBeNull();
    await hide(true);
    room.setFresh([]);
    await hide(false);
    expect(root.querySelectorAll(".bar .door-away")).toHaveLength(1);
    expect(away(root)?.textContent).toContain("Bob left");
    expect(said(root)?.textContent).toBe(away(root)?.textContent);
    const first = away(root);
    await act(() => { room.notify([]); });
    expect(away(root)).toBe(first);
    expect(said(root)?.textContent).toBe(first?.textContent);
    expect(fx.write).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    await hide(false);
    root.remove();
  }
});

it("does not report an old connection expiring when the same person returned on a fresh connection", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const room = fixtureRoom("first", [bob, { ...bob, session: "fresh" }]);
  fx.room.mockReset().mockResolvedValue(room.room);
  try {
    await show(root);
    expect(root.querySelectorAll(".bar .door-stack [aria-label^=Bob]")).toHaveLength(1);
    await hide(true);
    room.setFresh([{ ...bob, session: "fresh" }]);
    await hide(false);
    expect(away(root)).toBeNull();
    expect(root.querySelectorAll(".bar .door-stack [aria-label^=Bob]")).toHaveLength(1);
  } finally {
    await act(() => render(null, root));
    await hide(false);
    root.remove();
  }
});

it("does not carry a hidden departure into another Creative room", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const first = fixtureRoom("first", [bob]);
  const second = fixtureRoom("second", [{ ...bob, id: "fixture-charlie", name: "Charlie", session: "second" }]);
  fx.room.mockReset().mockResolvedValueOnce(first.room).mockResolvedValueOnce(second.room);
  try {
    await show(root);
    expect(root.querySelectorAll(".bar .door-stack [aria-label^=Bob]")).toHaveLength(1);
    await hide(true);
    first.setFresh([]);
    await act(() => { first.notify([]); });
    await show(root, "second");
    expect(root.querySelectorAll(".bar .door-stack [aria-label^=Charlie]")).toHaveLength(1);
    await hide(false);
    expect(away(root)).toBeNull();
    expect(said(root)?.textContent).not.toContain("Bob");
  } finally {
    await act(() => render(null, root));
    await hide(false);
    root.remove();
  }
});

it("keeps ordinary departure announcements when a room has no fresh presence reader", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const room = fixtureRoom("first", [bob]);
  fx.room.mockReset().mockResolvedValue({ ...room.room, freshPresence: undefined });
  try {
    await show(root);
    expect(root.querySelectorAll(".bar .door-stack [aria-label^=Bob]")).toHaveLength(1);
    await act(() => { room.notify([]); });
    expect(said(root)?.textContent).toContain("Bob left");
    expect(away(root)).toBeNull();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
