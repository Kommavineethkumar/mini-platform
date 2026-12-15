// @vitest-environment happy-dom
// Doorway: the model (arrivals, waves, ghosts, returns, words) and the stack and people list that draw it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import {
  applyFrameHidden, awaySentence, DOOR, doorSentence, DoorwayPresence, DoorwayStack, doorwayLab, LivePeople, namesList, nextSettle, RollingCount, settleTrack, trackPresence, useDoorway,
  type CollabPeerLike, type LivePersonLike, type LiveSessionLike,
} from "./index";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const peer = (id: string, name: string, extra: Partial<CollabPeerLike> = {}): CollabPeerLike => ({ id, name, role: "member", hue: id.length, ...extra });
const asha = peer("a", "Asha Rao"), ben = peer("b", "Ben Ode"), chen = peer("c", "Chen Li"), dev = peer("d", "Dev Shah");

describe("trackPresence", () => {
  it("unfolds the people already here, a beat apart, and announces nobody", () => {
    const { track, events } = trackPresence(null, [asha, ben, chen], 1000);
    expect(events).toEqual([]);
    expect(track.items.map((i) => [i.key, i.phase, i.delay])).toEqual([["a", "unfold", 0], ["b", "unfold", DOOR.staggerMs], ["c", "unfold", 2 * DOOR.staggerMs]]);
  });

  it("lets a newcomer step in at the end, keeping everyone else's place", () => {
    const t0 = trackPresence(null, [asha, ben], 0).track;
    const { track, events } = trackPresence(t0, [ben, chen, asha], 5000);
    expect(track.items.map((i) => i.key)).toEqual(["a", "b", "c"]);
    expect(track.items[2]).toMatchObject({ phase: "enter", since: 5000, delay: 0 });
    expect(events).toEqual([{ kind: "join", peer: chen }]);
  });

  it("brings arrivals close together in as one wave, even when the room reports them one by one", () => {
    let t = trackPresence(null, [asha], 0).track;
    t = trackPresence(t, [asha, ben], 5000).track;
    t = trackPresence(t, [asha, ben, chen], 5010).track;
    t = trackPresence(t, [asha, ben, chen, dev], 5020).track;
    const starts = t.items.slice(1).map((i) => i.since + i.delay);
    expect(starts).toEqual([5000, 5000 + DOOR.staggerMs, 5000 + 2 * DOOR.staggerMs]);
  });

  it("never makes the last of a big wave wait more than a few beats", () => {
    const many = Array.from({ length: 20 }, (_, i) => peer(`p${i}`, `P ${i}`));
    const { track } = trackPresence(trackPresence(null, [], 0).track, many, 100);
    expect(Math.max(...track.items.map((i) => i.delay))).toBe(DOOR.maxBeats * DOOR.staggerMs);
  });

  it("keeps someone who left as a ghost, then folds them after the grace", () => {
    const t0 = trackPresence(null, [asha, ben], 0).track;
    const { track, events } = trackPresence(t0, [asha], 1000);
    expect(events).toEqual([{ kind: "leave", peer: ben }]);
    expect(track.items.find((i) => i.key === "b")).toMatchObject({ phase: "leaving", since: 1000 });
    expect(nextSettle(track, 1000)).toBeLessThanOrEqual(DOOR.graceMs);
    expect(settleTrack(track, 1000 + DOOR.graceMs).items.map((i) => i.key)).toEqual(["a"]);
  });

  it("treats a return inside the grace as coming back, on the same session or a new one", () => {
    const t0 = trackPresence(null, [peer("a", "Asha", { session: "s1" })], 0).track;
    const gone = trackPresence(t0, [], 1000).track;
    const same = trackPresence(gone, [peer("a", "Asha", { session: "s1" })], 2000);
    expect(same.events.map((e) => e.kind)).toEqual(["back"]);
    expect(same.track.items[0]).toMatchObject({ key: "s1", phase: "back" });
    const fresh = trackPresence(gone, [peer("a", "Asha", { session: "s2" })], 2000);
    expect(fresh.events.map((e) => e.kind)).toEqual(["back"]);
    expect(fresh.track.items).toHaveLength(1);
    expect(fresh.track.items[0]).toMatchObject({ key: "s2", phase: "back" });
  });

  it("settles arrivals into here once their motion has had its time", () => {
    const t = trackPresence(trackPresence(null, [], 0).track, [asha], 100).track;
    expect(settleTrack(t, 100 + DOOR.settleMs - 1)).toBe(t);
    expect(must(settleTrack(t, 100 + DOOR.settleMs).items[0]).phase).toBe("here");
    expect(nextSettle(settleTrack(t, 100 + DOOR.settleMs), 5000)).toBeNull();
  });
});

describe("words", () => {
  it("names people the short way", () => {
    expect(namesList(["Asha Rao"])).toBe("Asha");
    expect(namesList(["Asha", "Ben"])).toBe("Asha and Ben");
    expect(namesList(["Asha", "Ben", "Chen"])).toBe("Asha, Ben and Chen");
    expect(namesList(["Asha", "Ben", "Chen", "Dev", "Eli"])).toBe("Asha, Ben and 3 others");
  });

  it("says who joined and who left, and nothing for a return", () => {
    expect(doorSentence([{ kind: "join", peer: asha }, { kind: "join", peer: ben }, { kind: "leave", peer: chen }])).toBe("Asha and Ben joined. Chen left.");
    expect(doorSentence([{ kind: "back", peer: asha }])).toBe("");
  });

  it("tells what changed while you were away, net of comings and goings", () => {
    expect(awaySentence([
      { kind: "join", peer: asha }, { kind: "leave", peer: ben }, { kind: "join", peer: chen }, { kind: "leave", peer: chen },
      { kind: "leave", peer: dev }, { kind: "back", peer: dev },
    ])).toBe("While you were away, Asha joined, Ben left and Chen came and went.");
    expect(awaySentence([{ kind: "leave", peer: dev }, { kind: "back", peer: dev }])).toBe("");
  });

  it("reads the Labs switch only from an explicit true", () => {
    expect(doorwayLab({ labsDoorway: true })).toBe(true);
    expect(doorwayLab({ labsDoorway: "true" })).toBe(false);
    expect(doorwayLab(undefined)).toBe(false);
  });
});

describe("drawn", () => {
  let root: HTMLElement;
  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => setTimeout(() => f(performance.now()), 16) as unknown as number);
    vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  });
  afterEach(() => {
    act(() => { render(null, root); });
    root.remove();
    applyFrameHidden(false);
    document.documentElement.removeAttribute("data-motion");
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const chips = () => [...root.querySelectorAll(".door-stack > li")].map((li) => `${li.querySelector(".peer-chip")?.getAttribute("aria-label") ?? li.textContent}:${(li as HTMLElement).dataset.door ?? ""}`);
  const said = () => root.querySelector('[role="status"]')?.textContent ?? "";

  it("draws arrivals, ghosts and announcements, and folds a ghost after the grace", () => {
    act(() => { render(<DoorwayPresence peers={[asha]} />, root); });
    expect(chips()).toEqual(["Asha Rao (member):unfold"]);
    act(() => { render(<DoorwayPresence peers={[asha, ben]} />, root); });
    expect(chips()).toEqual(["Asha Rao (member):unfold", "Ben Ode (member):enter"]);
    expect(root.querySelector('[data-door="enter"] .door-bloom')).not.toBeNull();
    expect(said()).toBe("Ben joined.");
    act(() => { render(<DoorwayPresence peers={[ben]} />, root); });
    const ghost = must(root.querySelector('[data-door="leaving"]'));
    expect(ghost.getAttribute("aria-hidden")).toBe("true");
    expect(must(ghost.querySelector(".peer-chip")).getAttribute("title")).toBe("Asha Rao left");
    expect(said()).toBe("Asha left.");
    // Each settle is scheduled by the render the one before it causes.
    for (let i = 0; i < 8; i++) act(() => { vi.advanceTimersByTime(1000); });
    expect(chips()).toEqual(["Ben Ode (member):here"]);
  });

  it("folds people past the limit into a +N that counts only people still here", () => {
    act(() => { render(<DoorwayPresence peers={[asha, ben, chen, dev]} max={2} />, root); });
    expect(must(root.querySelector(".presence-more")).getAttribute("aria-label")).toBe("2 more people, show everyone here");
    act(() => { render(<DoorwayPresence peers={[asha, ben, chen]} max={2} />, root); });
    expect(must(root.querySelector(".presence-more")).getAttribute("aria-label")).toBe("1 more person, show everyone here");
  });

  it("keeps what happened while hidden, then tells it and replays the arrivals", () => {
    act(() => { render(<DoorwayPresence peers={[asha]} />, root); });
    act(() => { applyFrameHidden(true); });
    act(() => { render(<DoorwayPresence peers={[asha, ben, chen]} />, root); });
    expect(said()).toBe("");
    act(() => { vi.advanceTimersByTime(DOOR.settleMs + 500); });
    act(() => { applyFrameHidden(false); });
    expect(said()).toBe("While you were away, Ben and Chen joined.");
    expect(must(root.querySelector(".door-away")).textContent).toBe("While you were away, Ben and Chen joined.");
    expect(chips().slice(1)).toEqual(["Ben Ode (member):enter", "Chen Li (member):enter"]);
    act(() => { vi.advanceTimersByTime(6100); });
    expect(root.querySelector(".door-away")).toBeNull();
  });

  function RoomStack({ peers, source }: { peers: CollabPeerLike[]; source: { freshPresence(): CollabPeerLike[] } }) {
    return <DoorwayStack door={useDoorway(peers, { returnSource: source })} />;
  }

  it("coalesces expiry on return with hidden arrivals, without announcing the expiry twice", () => {
    const source = { freshPresence: () => [ben, chen] };
    const show = (peers: CollabPeerLike[]) => act(() => render(<RoomStack peers={peers} source={source} />, root));
    source.freshPresence = () => [asha, ben];
    show([asha, ben]);
    act(() => { applyFrameHidden(true); });
    show([asha, ben, chen]);
    expect(said()).toBe("");
    // Asha timed out while the SDK's peer timers were parked. Ben and Chen are still current.
    source.freshPresence = () => [ben, chen];
    act(() => { applyFrameHidden(false); });
    const text = "While you were away, Chen joined and Asha left.";
    expect(said()).toBe(text);
    expect(root.querySelector(".door-away")?.textContent).toBe(text);
    // A subsequent live update can still include the old peer until the SDK's timer runs.
    show([asha, ben, chen]);
    show([ben, chen]);
    expect(said()).toBe(text);
    expect(chips().filter(c => c.startsWith("Asha"))).toEqual(["Asha Rao (member):leaving"]);
    expect(chips().some(c => c.startsWith("Ben Ode (member):leaving"))).toBe(false);
  });

  it("never carries a hidden arrival into the next room's summary", () => {
    const first = { freshPresence: () => [asha, ben] };
    const next = { freshPresence: () => [chen] };
    act(() => { render(<RoomStack peers={[asha]} source={first} />, root); });
    act(() => { applyFrameHidden(true); });
    act(() => { render(<RoomStack peers={[asha, ben]} source={first} />, root); });
    act(() => { render(<RoomStack peers={[chen]} source={next} />, root); });
    act(() => { applyFrameHidden(false); });
    expect(said()).toBe("");
    expect(root.querySelector(".door-away")).toBeNull();
    expect(chips()).toEqual(["Chen Li (member):unfold"]);
  });

  it("moves nothing under reduced motion, and still announces", () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    act(() => { render(<DoorwayPresence peers={[asha]} />, root); });
    act(() => { render(<DoorwayPresence peers={[asha, ben]} />, root); });
    const li = must(root.querySelectorAll<HTMLElement>(".door-stack > li")[1]);
    expect(li.style.getPropertyValue("translate")).toBe("");
    expect(li.style.getPropertyValue("scale")).toBe("");
    expect(li.style.opacity).toBe("");
    expect(said()).toBe("Ben joined.");
  });

  it("rolls a count up when it grows and down when it shrinks", () => {
    act(() => { render(<RollingCount value={2} />, root); });
    expect(must(root.querySelector(".door-roll")).hasAttribute("data-dir")).toBe(false);
    act(() => { render(<RollingCount value={3} />, root); });
    expect(must(root.querySelector(".door-roll")).getAttribute("data-dir")).toBe("up");
    expect(must(root.querySelector(".door-roll-was")).textContent).toBe("2");
    act(() => { render(<RollingCount value={1} />, root); });
    expect(must(root.querySelector(".door-roll")).getAttribute("data-dir")).toBe("down");
  });

  it("gives the live-session list a doorway only when asked", () => {
    let people: LivePersonLike[] = [{ id: "a", name: "Asha", hue: 1, me: false, host: true, hand: null, reaction: null, focus: null }];
    const subs = new Set<() => void>();
    const session = {
      snapshot: () => ({ phase: "live", people, canControl: false }),
      subscribe: (f: () => void) => { subs.add(f); return () => subs.delete(f); },
      passHost: async () => ({ ok: true }),
    } as unknown as LiveSessionLike;
    act(() => { render(<LivePeople session={session} />, root); });
    expect(must(root.querySelector(".live-people > li")).hasAttribute("data-door")).toBe(false);
    act(() => { render(<LivePeople session={session} doorway />, root); });
    people = [...people, { id: "b", name: "Ben", hue: 2, me: false, host: false, hand: null, reaction: null, focus: null }];
    act(() => { for (const f of subs) f(); });
    act(() => { vi.advanceTimersByTime(10); });
    people = [must(people[1])];
    act(() => { for (const f of subs) f(); });
    const rows = [...root.querySelectorAll<HTMLElement>(".live-people > li")];
    expect(rows.map((r) => [must(r.querySelector(".live-person-name")).textContent, r.dataset.door])).toEqual([["Asha", "leaving"], ["Ben", "enter"]]);
    expect(must(rows[0]).textContent).toContain("left");
    expect(must(rows[0]).getAttribute("aria-hidden")).toBe("true");
  });
});
