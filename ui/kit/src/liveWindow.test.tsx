// @vitest-environment happy-dom
// LiveWindow: a small window on a live session elsewhere. Its words (busy, quiet, seen some time ago), the cards that just
// arrived, and the window itself: lanes with counts, the newest words in a polite ticker, who is there, and Hop in.
import { describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { agoWords, arrivedIds, LIVE_WINDOW_BUSY_MS, LiveWindow, liveWindowStatus, type LiveWindowProps } from "./index";

const NOW = 10_000_000;
const base: LiveWindowProps = {
  title: "Spring launch", kind: "Brainstorm", icon: "zap",
  lanes: [{ title: "Ideas", count: 2 }, { title: "Shortlist", count: 0 }, { title: "Decided", count: 1 }],
  latest: [{ id: "c1", text: "Launch on a Tuesday", lane: 0 }, { id: "c3", text: "Go with the blue box", lane: 2 }],
  last: NOW - 30_000, here: { count: 2, hues: [1, 5] }, live: true, now: NOW, onHopIn: () => {},
};

describe("words", () => {
  it("says how long ago in plain words", () => {
    expect(agoWords(NOW - 10_000, NOW)).toBe("just now");
    expect(agoWords(NOW - 4 * 60_000, NOW)).toBe("4 min ago");
    expect(agoWords(NOW - 3 * 3600_000, NOW)).toBe("3 h ago");
    expect(agoWords(NOW - 48 * 3600_000, NOW)).toBe("2 days ago");
    expect(agoWords(NOW + 5000, NOW)).toBe("just now");
  });
  it("is busy only while live and a card came in the last two minutes; offline it says when it was seen", () => {
    expect(liveWindowStatus({ live: true, last: NOW - 1000 }, NOW)).toEqual({ text: "Live now", busy: true });
    expect(liveWindowStatus({ live: true, last: NOW - LIVE_WINDOW_BUSY_MS - 60_000 }, NOW)).toEqual({ text: "Live · last card 3 min ago", busy: false });
    expect(liveWindowStatus({ live: true }, NOW)).toEqual({ text: "Live · no cards yet", busy: false });
    expect(liveWindowStatus({ live: false, last: NOW, seenAt: NOW - 5 * 60_000 }, NOW)).toEqual({ text: "Seen 5 min ago", busy: false });
    expect(liveWindowStatus({ live: false }, NOW)).toEqual({ text: "Not open", busy: false });
  });
  it("a card counts as arrived only after the first look", () => {
    expect([...arrivedIds(null, [{ id: "a" }])]).toEqual([]);
    expect([...arrivedIds(new Set(["a"]), [{ id: "a" }, { id: "b" }])]).toEqual(["b"]);
  });
});

describe("LiveWindow", () => {
  const mount = (p: Partial<LiveWindowProps> = {}) => {
    const root = document.createElement("div");
    document.body.append(root);
    const draw = (q: Partial<LiveWindowProps>) => act(() => { render(<LiveWindow {...base} {...q} />, root); });
    draw(p);
    return { root, draw, done: () => { render(null, root); root.remove(); } };
  };

  it("names itself, shows each lane's count, who is there and the newest words; Hop in opens it", () => {
    const hop = vi.fn();
    const w = mount({ onHopIn: hop, last: NOW - 1000 });
    const section = w.root.querySelector("section");
    expect(section?.getAttribute("aria-label")).toBe("Brainstorm: Spring launch");
    expect(section?.dataset.busy).toBe("true");
    expect([...w.root.querySelectorAll(".livewin-lane")].map((l) => l.getAttribute("aria-label"))).toEqual(["Ideas: 2 cards", "Shortlist: 0 cards", "Decided: 1 card"]);
    expect(w.root.querySelector(".livewin-here")?.textContent).toBe("2 here now");
    expect(w.root.querySelectorAll(".livewin-hue")).toHaveLength(2);
    expect(w.root.querySelector(".livewin-ticker")?.getAttribute("aria-live")).toBe("polite");
    expect(w.root.querySelector(".livewin-ticker")?.textContent).toContain("Go with the blue box");
    expect(w.root.querySelector(".livewin-recent")?.textContent).toBe("Launch on a Tuesday");
    const button = w.root.querySelector<HTMLButtonElement>("button.livewin-hop");
    expect(button?.textContent).toBe("Hop in");
    act(() => { button?.click(); });
    expect(hop).toHaveBeenCalledTimes(1);
    w.done();
  });

  it("a card that arrives drops into its lane and slides into the ticker; the first look shows nothing as new", () => {
    const w = mount();
    expect(w.root.querySelector("[data-landed]")).toBeNull();
    expect(w.root.querySelector(".livewin-tick[data-new]")).toBeNull();
    w.draw({ lanes: [{ title: "Ideas", count: 3 }, { title: "Shortlist", count: 0 }, { title: "Decided", count: 1 }], latest: [...base.latest, { id: "c5", text: "Ship a sample", lane: 0 }] });
    expect(w.root.querySelector(".livewin-lane[data-landed]")?.getAttribute("aria-label")).toBe("Ideas: 3 cards");
    expect(w.root.querySelector(".livewin-tick[data-new]")?.textContent).toContain("Ship a sample");
    w.done();
  });

  it("not live: keeps the snapshot, dimmed, says when it was seen and where to go", () => {
    const w = mount({ live: false, seenAt: NOW - 4 * 60_000, offline: "Open Creative to watch it live." });
    expect(w.root.querySelector("section")?.dataset.live).toBe("false");
    expect(w.root.querySelector(".livewin-status")?.textContent).toBe("Seen 4 min ago");
    expect(w.root.querySelector(".livewin-offline")?.textContent).toBe("Open Creative to watch it live.");
    expect(w.root.querySelectorAll(".livewin-lane")).toHaveLength(3);
    w.done();
  });

  it("an empty session says so, and nobody else there shows no people", () => {
    const w = mount({ latest: [], lanes: [{ title: "Agenda", count: 0 }], here: null, last: undefined });
    expect(w.root.querySelector(".livewin-ticker")?.textContent).toBe("Nothing written yet.");
    expect(w.root.querySelector(".livewin-here")).toBeNull();
    w.done();
  });
});
