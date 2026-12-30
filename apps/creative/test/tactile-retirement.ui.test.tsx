// @vitest-environment happy-dom
// A local picture of a fictional card is retired with its display, never a room move.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";

const host = vi.hoisted(() => ({
  settings: { labsTactile: true },
  settingsWatcher: undefined as undefined | ((x: unknown) => void),
  motion: "full" as "full" | "reduced",
  motionWatcher: undefined as undefined | (() => void),
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    get settings() { return host.settings; },
    on(name: string, f: (x: unknown) => void) {
      if (name !== "settings") throw new Error("Unexpected host event");
      host.settingsWatcher = f;
      return () => { host.settingsWatcher = undefined; };
    },
  },
}));
vi.mock("@mini/kit", () => ({
  motionLevel: () => host.motion,
  onMotion: (f: () => void) => { host.motionWatcher = f; return () => { host.motionWatcher = undefined; }; },
  peerHue: () => 0, peerInitials: () => "",
}));

import { drop, holding, letGo, pickUp, useTactile } from "../src/tactile";

const mount = document.createElement("div");
function Board() {
  const root = useRef<HTMLElement>(null);
  // Both stock and candidate receive the real mounted owner's ref; stock ignores it.
  const enabled = (useTactile as (owner: typeof root) => boolean)(root);
  return <main ref={root} class="creative-app" data-full={String(enabled)}><div data-card="c1">Fictional card</div></main>;
}
const full = () => mount.firstElementChild?.getAttribute("data-full");
const pictured = () => mount.querySelector(".tactile-layer");
function start(card = mount.querySelector<HTMLElement>('[data-card="c1"]')) {
  if (!card) throw new Error("No fictional card");
  card.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 50 } as DOMRect);
  expect(pickUp(card, "c1", { clientX: 10, clientY: 10, dataTransfer: { setDragImage: vi.fn() } } as unknown as DragEvent)).toBe(true);
  return card;
}
const enabled = async () => {
  document.body.append(mount);
  await act(() => render(<Board />, mount));
  expect(full()).toBe("true");
};
const switchLab = (on: boolean) => {
  host.settings = { labsTactile: on };
  host.settingsWatcher?.(host.settings);
};
const motion = (pref: "full" | "reduced") => {
  host.motion = pref;
  host.motionWatcher?.();
};
afterEach(() => {
  drop();
  act(() => render(null, mount));
  mount.remove();
  host.settings = { labsTactile: true };
  host.motion = "full";
  vi.restoreAllMocks();
});

it.each(["lab off", "reduced motion"] as const)("retires an existing image on %s and permits another enabled drag", async (mode) => {
  const remove = vi.spyOn(document, "removeEventListener");
  const cancel = vi.spyOn(window, "cancelAnimationFrame");
  await enabled();
  const card = start();
  if (mode === "reduced motion") { letGo(); expect(card.hasAttribute("data-tactile-away")).toBe(true); }
  const before = remove.mock.calls.length, frames = cancel.mock.calls.length;
  await act(() => { if (mode === "lab off") switchLab(false); else motion("reduced"); });
  expect(full()).toBe("false");
  expect(holding()).toBe(false);
  expect(pictured()).toBeNull();
  expect(card.hasAttribute("data-tactile-away")).toBe(false);
  expect(remove.mock.calls.length).toBeGreaterThan(before);
  expect(cancel.mock.calls.length).toBeGreaterThan(frames);
  await act(() => { switchLab(true); motion("full"); });
  expect(full()).toBe("true");
  start();
  expect(holding()).toBe(true);
});

it("retires the old image even when Off and On arrive together", async () => {
  await enabled();
  const card = start();
  await act(() => { switchLab(false); switchLab(true); });
  expect(full()).toBe("true");
  expect(holding()).toBe(false);
  expect(pictured()).toBeNull();
  expect(card.hasAttribute("data-tactile-away")).toBe(false);
  start();
  expect(holding()).toBe(true);
});

it("does not retire a picture held by a different board root", async () => {
  await enabled();
  const other = document.createElement("main");
  other.className = "creative-app";
  const card = document.createElement("div");
  card.dataset.card = "c1";
  other.append(card); document.body.append(other);
  try {
    start(card);
    await act(() => switchLab(false));
    expect(full()).toBe("false");
    expect(holding()).toBe(true);
    expect(other.querySelector(".tactile-layer")).not.toBeNull();
  } finally { drop(); other.remove(); }
});
