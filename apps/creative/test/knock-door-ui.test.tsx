// @vitest-environment happy-dom
// Knock first on the screen (KnockDoor.tsx): a host closes the door and sees who knocks; someone outside sees a door,
// knocks, and is let in. Two windows talk through what they share in presence, as they do in a live session.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveSession } from "@mini/sdk";
import { DoorKnocks, DoorScreen, useDoor, type DoorPeer, type DoorState } from "../src/KnockDoor";
import { DOOR_KEY, KNOCK_KEY } from "../src/door";

/** A shared presence: each window's `setLive` lands on its own person, and everyone hears the change. */
function world() {
  const people = new Map<string, DoorPeer>();
  const subs = new Set<() => void>();
  const tell = () => { for (const s of [...subs]) s(); };
  const join = (id: string, role = "member") => {
    people.set(id, { id, name: id.charAt(0).toUpperCase() + id.slice(1), hue: id.length, role, live: null });
    tell();
    const live = { setLive: (extra: Record<string, unknown> | null) => { { const p = people.get(id); if (p) people.set(id, { ...p, live: extra }); }; tell(); } } as unknown as LiveSession;
    return live;
  };
  const room = { presence: () => [...people.values()], subscribe: (_t: "presence", cb: () => void) => { subs.add(cb); return () => subs.delete(cb); } };
  return { join, room, people, tell };
}

let roots: HTMLDivElement[] = [];
beforeEach(() => { roots = []; });
afterEach(() => { for (const r of roots) { render(null, r); r.remove(); } document.body.innerHTML = ""; });

function mount(live: LiveSession, room: ReturnType<typeof world>["room"], me: string, on: boolean, extra: { guest?: boolean; onBack?: () => void } = {}) {
  const r = document.createElement("div");
  document.body.append(r);
  roots.push(r);
  const ref: { door: DoorState | null; said: string[] } = { door: null, said: [] };
  function Probe() {
    const door = useDoor(live, room, me, on);
    ref.door = door;
    return <><DoorKnocks door={door} onSaid={(t) => ref.said.push(t)} /><DoorScreen door={door} guest={!!extra.guest} onBack={extra.onBack ?? (() => {})} /></>;
  }
  act(() => { render(<Probe />, r); });
  return ref;
}

const button = (text: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);

describe("knock first", () => {
  it("shares nothing until the host closes the door, and asks nobody to knock", () => {
    const w = world();
    const host = mount(w.join("hana"), w.room, "hana", true);
    mount(w.join("kai"), w.room, "kai", true);
    expect(w.people.get("hana")?.live).toBeNull();
    expect(document.body.querySelector(".door-scrim")).toBeNull();
    expect(host.door?.side.kind).toBe("open");
  });

  it("keeps people already here in, and puts a door in front of someone who comes later", () => {
    const w = world();
    const host = mount(w.join("hana"), w.room, "hana", true);
    mount(w.join("kai"), w.room, "kai", true);
    act(() => host.door?.setClosed(true));
    expect((w.people.get("hana")?.live as Record<string, { in: string[] }> | undefined)?.[DOOR_KEY]?.in).toEqual(["hana", "kai"]);
    expect(document.body.querySelector(".door-scrim")).toBeNull();

    const late = mount(w.join("lou"), w.room, "lou", false);
    expect(late.door?.side.kind).toBe("outside");
    expect(document.body.querySelector("#door-title")?.textContent).toBe("Hana asks people to knock");
    expect(document.body.querySelector(".door-stage")?.getAttribute("role")).toBe("dialog");
  });

  it("carries a knock to the host, and Let in opens the door for that person", () => {
    vi.useFakeTimers();
    try {
      const w = world();
      const host = mount(w.join("hana"), w.room, "hana", true);
      act(() => host.door?.setClosed(true));
      const lou = mount(w.join("lou"), w.room, "lou", false);
      act(() => { button("Knock")?.click(); });
      expect((w.people.get("lou")?.live as Record<string, unknown> | undefined)?.[KNOCK_KEY]).toBeTruthy();
      expect(document.body.querySelector(".door-said")?.textContent).toContain("Knocked");
      expect(document.body.querySelector(".door-knocks-text")?.textContent).toBe("Lou is at the door");

      act(() => { button("Let in")?.click(); });
      expect(host.said).toEqual(["Lou is in."]);
      expect(lou.door?.side.kind).toBe("in");
      expect(document.body.querySelector(".door-knocks")).toBeNull();
      // The door swings, says "You're in", and goes.
      expect(document.body.querySelector(".door-scrim.opening")).not.toBeNull();
      act(() => { vi.advanceTimersByTime(1000); });
      expect(document.body.querySelector(".door-scrim")).toBeNull();
      // Once in, the knock is taken down.
      expect((w.people.get("lou")?.live as Record<string, unknown> | null)?.[KNOCK_KEY]).toBeUndefined();
    } finally { vi.useRealTimers(); }
  });

  it("holds the knock button after Not now, then lets them knock again", () => {
    vi.useFakeTimers();
    try {
      const w = world();
      const host = mount(w.join("hana"), w.room, "hana", true);
      act(() => host.door?.setClosed(true));
      mount(w.join("lou"), w.room, "lou", false);
      act(() => { button("Knock")?.click(); });
      const again = button("Knock again");
      again?.focus();
      expect(document.activeElement).toBe(again);
      act(() => { button("Not now")?.click(); });
      expect(document.activeElement).toBe(document.getElementById("door-title"));
      expect(document.body.querySelector(".door-knocks")).toBeNull();
      expect(document.body.querySelector(".door-said")?.textContent).toContain("Not just yet");
      expect(button("Knock")?.disabled).toBe(true);
      act(() => { vi.advanceTimersByTime(21_000); });
      expect(button("Knock")?.disabled).toBe(false);
      expect(document.activeElement).toBe(document.getElementById("door-title"));
    } finally { vi.useRealTimers(); }
  });

  it("does not move focus another control already has when the host says Not now", () => {
    const w = world();
    const host = mount(w.join("hana"), w.room, "hana", true);
    act(() => host.door?.setClosed(true));
    mount(w.join("lou"), w.room, "lou", false);
    act(() => { button("Knock")?.click(); });
    const outside = document.createElement("input");
    document.body.append(outside);
    outside.focus();
    act(() => { button("Not now")?.click(); });
    expect(button("Knock")?.disabled).toBe(true);
    expect(document.activeElement).toBe(outside);
  });

  it("shows several knocks as one count with Let everyone in, and marks a guest", () => {
    const w = world();
    const host = mount(w.join("hana"), w.room, "hana", true);
    act(() => host.door?.setClosed(true));
    const g = w.join("gia", "guest");
    act(() => g.setLive({ [KNOCK_KEY]: { at: Date.now() } }));
    expect(document.body.querySelector(".door-knocks-text")?.textContent).toBe("Gia is at the door, Guest");
    const b = w.join("bo");
    act(() => b.setLive({ [KNOCK_KEY]: { at: Date.now() + 1 } }));
    expect(document.body.querySelector(".door-knocks-text")?.textContent).toBe("2 people are at the door");
    act(() => { button("Let everyone in")?.click(); });
    expect(host.said).toEqual(["Gia and Bo are in."]);
  });

  it("opens again when the host leaves or opens the door", () => {
    const w = world();
    const host = mount(w.join("hana"), w.room, "hana", true);
    act(() => host.door?.setClosed(true));
    const lou = mount(w.join("lou"), w.room, "lou", false);
    expect(lou.door?.side.kind).toBe("outside");
    act(() => host.door?.setClosed(false));
    expect(lou.door?.side.kind).toBe("open");
  });

  it("tells a guest what they can do, and Escape goes back", () => {
    const w = world();
    const host = mount(w.join("hana"), w.room, "hana", true);
    act(() => host.door?.setClosed(true));
    const onBack = vi.fn();
    mount(w.join("gia", "guest"), w.room, "gia", false, { guest: true, onBack });
    expect(document.body.querySelector(".door-guest-line")?.textContent).toContain("joining as a guest");
    act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(onBack).toHaveBeenCalled();
  });

  it("does not keep a door while the lab is off", () => {
    const w = world();
    const host = mount(w.join("hana"), w.room, "hana", false);
    act(() => host.door?.setClosed(true));
    expect(host.door?.mine).toBeNull();
    expect(w.people.get("hana")?.live ?? null).toBeNull();
  });
});
