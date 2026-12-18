// @vitest-environment happy-dom
// The story so far (trailStory.tsx): "How it got here" at the bottom of a Trail "where" panel. Its order (newest first, a live step on
// top, untimed steps kept in the story's own order), its tints and the line between two apps, relative times (and none where none was
// recorded), the section's toggle and memory, the keyboard inside the panel, what a screen reader gets, motion and the CSS it ships.
import { readFileSync } from "node:fs";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyFrameHidden, keepTrailStoryOpen, setOverlayHold, setOverlayReady, TRAIL_STORY_KEY, TRAIL_STORY_LIST, TRAIL_STORY_TICK_MS, TRAIL_STORY_TITLE,
  trailAgo, TrailStory, trailStoryOpen, trailStoryOrder, TrailWhere, type TrailStoryStep, type TrailWhereRow,
} from "./index";

const NOW = 1_800_000_000_000;
let root: HTMLDivElement;
let tick = 0;
let id = 0;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW + ++tick * 5000);
  root = document.body.appendChild(document.createElement("div"));
  document.documentElement.setAttribute("data-motion", "full");
  document.documentElement.lang = "en";
  localStorage.clear();
  id++;
});
afterEach(() => {
  vi.useRealTimers();
  act(() => { render(null, root); });
  root.remove();
  document.getElementById("mini-overlay-root")?.remove();
  document.documentElement.removeAttribute("data-motion");
  applyFrameHidden(false);
  setOverlayHold(null);
  setOverlayReady(null);
});

const MIN = 60_000;
const steps = (o: { onOpen?: () => void; now?: number } = {}): TrailStoryStep[] => {
  const now = o.now ?? Date.now();
  return [
    { key: "made", app: "builder", text: "App made in Builder · Tally", at: now - 3 * MIN, rank: 1, action: { text: "Open", label: "Open Tally in Builder", onPress: o.onOpen ?? (() => {}) } },
    { key: "review", app: "creative", text: "Sketch sent to Creative for review", rank: 0 },
    { key: "talk", app: "creative", text: "Differences sent to Creative to talk over", note: "Creative review not confirmed", at: now - 20_000, rank: 2,
      action: { text: "Open", label: "Open the talk about the differences in Creative", onPress: () => {} } },
  ];
};
const rows: TrailWhereRow[] = [
  { key: "app", place: "app", app: "builder", name: "Tally", state: "Made from this frame", action: { text: "Open", label: "Open Tally in Builder", onPress: () => {} } },
  { key: "talk", place: "talk", app: "creative", name: "Talk about the differences", state: "3 of 5 cards done", action: { text: "Open", label: "Open the talk", onPress: () => {} } },
];
const flush = async () => { await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); }); };
async function draw(list: TrailStoryStep[] = steps(), o: { panel?: string } = {}) {
  await act(async () => { render(h(TrailWhere, { title: "Where this frame went", rows, x: 0, y: 0, onClose: () => {}, story: { id: o.panel ?? `p${id}`, steps: list } }), root); });
  await flush();
}
const toggle = () => document.querySelector<HTMLButtonElement>(".mini-trail-story-toggle");
const stepEls = () => [...document.querySelectorAll<HTMLElement>(".mini-trail-story-step")];
const press = async (el: HTMLElement | null | undefined) => { await act(async () => { el?.click(); }); };
const key = (k: string) =>
  act(() => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

describe("trailStoryOrder", () => {
  it("puts the newest first, by the times recorded", () => {
    const s = trailStoryOrder([{ k: "a", rank: 0, at: 10 }, { k: "b", rank: 1, at: 30 }, { k: "c", rank: 2, at: 20 }]);
    expect(s.map((x) => x.k)).toEqual(["b", "c", "a"]);
  });

  it("keeps an untimed step where the story puts it, after the timed steps before it", () => {
    const s = trailStoryOrder([{ k: "sent", rank: 0, at: 10 }, { k: "review", rank: 1 }, { k: "made", rank: 2, at: 50 }, { k: "talk", rank: 3 }]);
    expect(s.map((x) => x.k)).toEqual(["talk", "made", "review", "sent"]);
    // With no time before it, it is the oldest.
    expect(trailStoryOrder([{ k: "made", rank: 1, at: 5 }, { k: "first", rank: 0 }]).map((x) => x.k)).toEqual(["made", "first"]);
  });

  it("goes by rank when nothing has a time, and puts a live step on top", () => {
    const s = trailStoryOrder([{ k: "a", rank: 0 }, { k: "now", rank: -1, live: true }, { k: "b", rank: 1 }]);
    expect(s.map((x) => x.k)).toEqual(["now", "b", "a"]);
  });

  it("does not change what it is given", () => {
    const list = [{ rank: 1 }, { rank: 0 }];
    trailStoryOrder(list);
    expect(list.map((x) => x.rank)).toEqual([1, 0]);
  });
});

describe("trailAgo", () => {
  it("says just now under a minute, and for a clock that runs a little fast", () => {
    expect(trailAgo(NOW - 59_000, NOW, "en")).toBe("Just now");
    expect(trailAgo(NOW + 5000, NOW, "en")).toBe("Just now");
  });

  it("uses Intl.RelativeTimeFormat for the rest, its first letter raised", () => {
    expect(trailAgo(NOW - 5 * MIN, NOW, "en")).toBe("5 minutes ago");
    expect(trailAgo(NOW - 3 * 60 * MIN, NOW, "en")).toBe("3 hours ago");
    expect(trailAgo(NOW - 26 * 60 * MIN, NOW, "en")).toBe("Yesterday");
    expect(trailAgo(NOW - 3 * 24 * 60 * MIN, NOW, "en")).toBe("3 days ago");
    expect(trailAgo(NOW - 400 * 24 * 60 * MIN, NOW, "en")).toBe("Last year");
    expect(trailAgo(NOW - 5 * MIN, NOW, "de")).toBe("Vor 5 Minuten");
  });

  it("says nothing for no time", () => {
    expect(trailAgo(undefined, NOW, "en")).toBe("");
    expect(trailAgo(Number.NaN, NOW, "en")).toBe("");
  });
});

describe("TrailStory: the section", () => {
  it("is collapsed by default, one quiet toggle at the bottom of the panel", async () => {
    await draw();
    expect(toggle()?.textContent).toBe(TRAIL_STORY_TITLE);
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    expect(stepEls()).toHaveLength(0);
    // After the rows, inside the same panel.
    const box = document.querySelector(".mini-trail-where");
    expect(box?.lastElementChild?.classList.contains("mini-trail-story")).toBe(true);
  });

  it("shows nothing for a story of one step: the row above already says it", async () => {
    await draw(steps().slice(0, 1));
    expect(toggle()).toBeNull();
  });

  it("opens, and remembers open or closed on this device, per panel", async () => {
    await draw(steps(), { panel: "frame" });
    await press(toggle());
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
    expect(stepEls()).toHaveLength(3);
    expect(trailStoryOpen("frame")).toBe(true);
    expect(JSON.parse(localStorage.getItem(TRAIL_STORY_KEY) ?? "{}")).toEqual({ frame: true });
    expect(trailStoryOpen("app")).toBe(false);
    act(() => { render(null, root); });
    await draw(steps(), { panel: "frame" });
    expect(stepEls()).toHaveLength(3);
    await press(toggle());
    expect(trailStoryOpen("frame")).toBe(false);
    expect(localStorage.getItem(TRAIL_STORY_KEY)).toBe("{}");
    keepTrailStoryOpen("frame", false);
  });

  it("draws the steps newest first, the newest as the current step", async () => {
    await draw();
    await press(toggle());
    expect(stepEls().map((s) => s.querySelector(".mini-trail-story-text")?.textContent)).toEqual([
      "Differences sent to Creative to talk over", "App made in Builder · Tally", "Sketch sent to Creative for review",
    ]);
    expect(stepEls().map((s) => s.hasAttribute("data-current"))).toEqual([true, false, false]);
    expect(stepEls()[0]?.getAttribute("aria-current")).toBe("step");
    expect(stepEls()[1]?.hasAttribute("aria-current")).toBe(false);
  });

  it("tints each node by its app, and runs the line between two apps from one tint into the other", async () => {
    await draw();
    await press(toggle());
    expect(stepEls().map((s) => s.dataset.app)).toEqual(["creative", "builder", "creative"]);
    // Each line goes down to the older step: it names that step's app, and marks a hand-off between two apps.
    expect(stepEls().map((s) => s.dataset.line ?? null)).toEqual(["builder", "creative", null]);
    expect(stepEls().map((s) => s.hasAttribute("data-handoff"))).toEqual([true, true, false]);
    expect(stepEls().map((s) => !!s.querySelector(".mini-trail-story-line"))).toEqual([true, true, false]);
    // Within one app: a line, but no hand-off.
    act(() => { render(null, root); });
    await draw([{ key: "a", app: "canvas", text: "One", rank: 0 }, { key: "b", app: "canvas", text: "Two", rank: 1 }]);
    expect(stepEls()[0]?.dataset.line).toBe("canvas");
    expect(stepEls()[0]?.hasAttribute("data-handoff")).toBe(false);
  });

  it("gives a relative time only where one was recorded, with the whole date in its title", async () => {
    await draw();
    await press(toggle());
    const [talk, made, review] = stepEls();
    expect(talk?.querySelector(".mini-trail-story-meta")?.textContent).toBe("Creative review not confirmed · Just now");
    expect(made?.querySelector("time")?.textContent).toBe("3 minutes ago");
    expect(made?.querySelector("time")?.getAttribute("datetime")).toBe(new Date(Date.now() - 3 * MIN).toISOString());
    expect(made?.querySelector("time")?.getAttribute("title")).toBeTruthy();
    // No time recorded: no time, and no empty meta line.
    expect(review?.querySelector("time")).toBeNull();
    expect(review?.querySelector(".mini-trail-story-meta")).toBeNull();
  });

  it("reads the times again at most once a minute while open, and not while the frame is hidden", async () => {
    const at = Date.now();
    await draw([{ key: "a", app: "canvas", text: "One", rank: 0, at: at - 30_000 }, { key: "b", app: "builder", text: "Two", rank: 1, at: at - 10_000 }]);
    await press(toggle());
    expect(stepEls()[0]?.querySelector("time")?.textContent).toBe("Just now");
    // The clock moves with the timers: nothing is read again before the minute is up.
    await act(async () => { vi.advanceTimersByTime(TRAIL_STORY_TICK_MS - 1000); });
    expect(stepEls()[0]?.querySelector("time")?.textContent).toBe("Just now");
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(stepEls()[0]?.querySelector("time")?.textContent).toBe("1 minute ago");
    act(() => { applyFrameHidden(true); });
    await act(async () => { vi.advanceTimersByTime(10 * TRAIL_STORY_TICK_MS); });
    expect(stepEls()[0]?.querySelector("time")?.textContent).toBe("1 minute ago");
    act(() => { applyFrameHidden(false); });
    expect(stepEls()[0]?.querySelector("time")?.textContent).toBe("11 minutes ago");
  });

  it("cuts a long sentence to one line, the whole of it in its tooltip", async () => {
    const long = "Sent from the spring launch board for the whole design team, with every frame from the last three months, to Builder";
    await draw([{ key: "a", app: "canvas", text: long, rank: 0 }, { key: "b", app: "builder", text: "Two", rank: 1 }]);
    await press(toggle());
    const t = stepEls()[1]?.querySelector(".mini-trail-story-text");
    expect(t?.classList.contains("ell")).toBe(true);
    expect(t?.getAttribute("title")).toBe(long);
  });

  it("opens a step's place through its own action, read out whole", async () => {
    const onOpen = vi.fn();
    await draw(steps({ onOpen }));
    await press(toggle());
    const open = stepEls()[1]?.querySelector<HTMLButtonElement>(".mini-trail-story-act");
    expect([open?.textContent, open?.getAttribute("aria-label"), open?.getAttribute("title")]).toEqual(["Open", "Open Tally in Builder", "Open Tally in Builder"]);
    await press(open);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(stepEls()[2]?.querySelector("button")).toBeNull();
  });

  it("puts a live step on top as the current one", async () => {
    await draw([...steps(), { key: "live", app: "creative", text: "Live in Creative · 3 here", note: "Talk about the differences", rank: 9, live: true }]);
    await press(toggle());
    expect(stepEls()[0]?.dataset.live).toBe("");
    expect(stepEls()[0]?.getAttribute("aria-current")).toBe("step");
  });
});

describe("TrailStory: screen readers", () => {
  it("is an ordered list named for which way it runs, its pictures hidden, each step its whole sentence, note and time", async () => {
    await draw();
    expect(toggle()?.getAttribute("aria-controls")).toBeNull();
    await press(toggle());
    const list = document.querySelector("ol.mini-trail-story-list");
    expect(list?.getAttribute("aria-label")).toBe(TRAIL_STORY_LIST);
    expect(toggle()?.getAttribute("aria-controls")).toBe(list?.id);
    for (const s of stepEls()) expect(s.querySelector(".mini-trail-story-rail")?.getAttribute("aria-hidden")).toBe("true");
    expect(document.querySelector(".mini-trail-story-chev")?.getAttribute("aria-hidden")).toBe("true");
    expect(stepEls()[0]?.textContent).toContain("Differences sent to Creative to talk over");
    expect(stepEls()[0]?.textContent).toContain("Creative review not confirmed · Just now");
  });
});

describe("TrailStory: the keyboard", () => {
  it("the toggle and each step with a way back join Up, Down, Home and End; a step with nothing to open is not a stop", async () => {
    await draw();
    const rowActs = [...document.querySelectorAll<HTMLButtonElement>(".mini-trail-where-act")];
    expect(document.activeElement).toBe(rowActs[0]);
    key("ArrowDown");
    key("ArrowDown");
    expect(document.activeElement).toBe(toggle());
    key("Enter");
    await press(toggle());
    const [talk, made] = [...document.querySelectorAll<HTMLButtonElement>(".mini-trail-story-act")];
    key("ArrowDown");
    expect(document.activeElement).toBe(talk);
    key("ArrowDown");
    expect(document.activeElement).toBe(made);
    // The oldest step has nothing to open: Down wraps to the first row.
    key("ArrowDown");
    expect(document.activeElement).toBe(rowActs[0]);
    key("End");
    expect(document.activeElement).toBe(made);
    key("ArrowUp");
    expect(document.activeElement).toBe(talk);
    key("Home");
    expect(document.activeElement).toBe(rowActs[0]);
  });
});

describe("TrailStory: motion", () => {
  it("opened with the panel, the steps arrive after the rows; opened by a press, at once", async () => {
    keepTrailStoryOpen(`p${id}`, true);
    await draw();
    expect(toggle()?.style.getPropertyValue("--trail-where-i")).toBe("2");
    expect(stepEls().map((s) => s.style.getPropertyValue("--trail-story-i"))).toEqual(["3", "4", "5"]);
    await press(toggle());
    await press(toggle());
    expect(stepEls().map((s) => s.style.getPropertyValue("--trail-story-i"))).toEqual(["0", "1", "2"]);
  });

  it("holds still with reduced motion, motion off or in a hidden frame (the panel's data-still)", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    await draw();
    expect(document.querySelector(".mini-trail-where")?.hasAttribute("data-still")).toBe(true);
    act(() => { render(null, root); });
    document.documentElement.setAttribute("data-motion", "full");
    applyFrameHidden(true);
    await draw();
    expect(document.querySelector(".mini-trail-where")?.hasAttribute("data-still")).toBe(true);
  });

  it("is drawn alone too (no panel), with the same markup", async () => {
    await act(async () => { render(h(TrailStory, { id: "alone", steps: steps() }), root); });
    expect(toggle()).not.toBeNull();
  });
});

describe("trailStory.css", () => {
  const css = readFileSync("src/trailStory.css", "utf8");
  const body = css.replace(/\/\*[\s\S]*?\*\//g, "");
  it("uses kit tokens only: no raw colours, sizes in type or spacing, or times", () => {
    expect(body).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    expect(body).not.toMatch(/\d+(\.\d+)?m?s\b/);
    expect(body).not.toMatch(/(font-size|padding|margin|gap):[^;]*\d+px/);
  });
  it("tints by app with the Trail's hues, and draws the line as a gradient between two tints", () => {
    for (const [app, peer] of [["canvas", "--peer-6"], ["creative", "--peer-3"], ["builder", "--peer-1"]]) {
      expect(body).toContain(`[data-app="${app}"] { --trail-story-tint: var(${peer}`);
      expect(body).toContain(`[data-line="${app}"] { --trail-story-to: var(${peer}`);
    }
    expect(body).toMatch(/\.mini-trail-story-line \{[^}]*linear-gradient\(to bottom, var\(--trail-story-tint\), var\(--trail-story-to\)\)/);
  });
  it("animates only opacity and transform, and holds still with reduced motion, motion off and in a hidden frame", () => {
    expect(body).toMatch(/@keyframes mini-trail-story-draw \{ from \{ transform: scaleY\(0\) \} to \{ transform: none \} \}/);
    for (const s of [':root[data-motion="reduced"]', ":root[data-motion-off]", ":root[data-frame-hidden]", "@media (prefers-reduced-motion: reduce)"]) expect(body).toContain(s);
    expect(body).toContain('.mini-trail-where:not([data-still]) .mini-trail-story-step');
  });
  it("draws nodes in CanvasText and lines in GrayText in forced colours", () => {
    expect(body).toMatch(/@media \(forced-colors: active\)[\s\S]*\.mini-trail-story-node \{ border-color: CanvasText; \}[\s\S]*\.mini-trail-story-line \{[^}]*GrayText/);
  });
});
