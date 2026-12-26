// @vitest-environment happy-dom
// Live across apps (trailLive.tsx): the line that says people are in the other app's place now, and the hook that asks for it.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { TRAIL_LIVE_EVERY_MS, TrailLive, useTrailLive } from "./index";

describe("TrailLive", () => {
  let host: HTMLDivElement;
  afterEach(() => { render(null, host); host.remove(); });
  const draw = (el: preact.JSX.Element) => { host = document.createElement("div"); document.body.append(host); act(() => render(el, host)); return host; };

  it("is the dot and the words, in the app's tint, with the whole words as its title", () => {
    const el = draw(<TrailLive here={3} />).querySelector(".mini-trail-live");
    expect(el?.getAttribute("data-app")).toBe("creative");
    expect(el?.textContent).toBe("Live in Creative · 3 here");
    expect(el?.getAttribute("title")).toBe("Live in Creative · 3 here");
    // The dot is drawn, not read: the words say it.
    expect(el?.querySelector(".mini-trail-live-dot")?.getAttribute("aria-hidden")).toBe("true");
    // It is not a live region: a count asked every half a minute is read when reached, never announced over the person.
    expect(el?.closest("[aria-live]")).toBeNull();
    expect(el?.getAttribute("role")).toBeNull();
  });

  it("says only the count where the place is already named, and nothing at all without one", () => {
    expect(draw(<TrailLive here={1} short />).textContent).toBe("1 here");
    render(null, host); host.remove();
    for (const n of [0, null, undefined, 2.5, -3]) {
      expect(draw(<TrailLive here={n} />).innerHTML).toBe("");
      render(null, host); host.remove();
    }
    host = document.createElement("div");
  });
});

describe("useTrailLive", () => {
  let host: HTMLDivElement;
  afterEach(() => { render(null, host); host.remove(); vi.useRealTimers(); });

  function setup(answer: (key: string) => number | null | Promise<number | null>, key: string | null = "k1") {
    vi.useFakeTimers();
    let active: ((a: boolean) => void) | null = null;
    const ask = vi.fn(async (k: string) => answer(k));
    const onActive = (cb: (a: boolean) => void) => { active = cb; cb(false); return () => { active = null; }; };
    const seen: (number | null)[] = [];
    let refresh = () => {};
    function Probe({ k }: { k: string | null }) { const l = useTrailLive(k, ask, { onActive }); seen.push(l.here); refresh = l.refresh; return null; }
    host = document.createElement("div");
    act(() => render(<Probe k={key} />, host));
    const flush = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(0); }); };
    return {
      ask, seen, flush, refresh: () => act(() => refresh()), setActive: (a: boolean) => act(() => active?.(a)),
      rerender: (k: string | null) => act(() => render(<Probe k={k} />, host)), unmount: () => act(() => render(null, host)),
    };
  }

  it("asks only while on screen: at once, every 30 s, on focus and on refresh; nothing while hidden", async () => {
    const t = setup(() => 3);
    await t.flush();
    expect(t.ask).not.toHaveBeenCalled();
    expect(t.seen.at(-1)).toBeNull();
    t.setActive(true);
    await t.flush();
    expect(t.ask).toHaveBeenCalledTimes(1);
    expect(t.ask).toHaveBeenLastCalledWith("k1");
    expect(t.seen.at(-1)).toBe(3);
    await act(async () => { await vi.advanceTimersByTimeAsync(TRAIL_LIVE_EVERY_MS); });
    expect(t.ask).toHaveBeenCalledTimes(2);
    // Focus asks again only after a short gap; a refresh (a panel opening) asks at once.
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); window.dispatchEvent(new Event("focus")); });
    expect(t.ask).toHaveBeenCalledTimes(3);
    t.refresh();
    await t.flush();
    expect(t.ask).toHaveBeenCalledTimes(4);
    // Hidden: nothing more is asked, and what was shown goes (nobody confirmed it since).
    t.setActive(false);
    await t.flush();
    expect(t.seen.at(-1)).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(TRAIL_LIVE_EVERY_MS * 3); });
    t.refresh();
    expect(t.ask).toHaveBeenCalledTimes(4);
  });

  it("shows only a confirmed count of one or more; no one, no answer or an error shows nothing, never 'nobody'", async () => {
    let next: number | null | Error = 2;
    const t = setup(() => { if (next instanceof Error) throw next; return next; });
    t.setActive(true);
    await t.flush();
    expect(t.seen.at(-1)).toBe(2);
    for (const n of [0, null, new Error("gone"), 2.5, -1]) {
      next = n as never;
      t.refresh();
      await t.flush();
      expect(t.seen.at(-1)).toBeNull();
    }
    next = 1;
    t.refresh();
    await t.flush();
    expect(t.seen.at(-1)).toBe(1);
  });

  it("drops an answer to an earlier ask, for another key, or after the mark went", async () => {
    const waits: ((n: number) => void)[] = [];
    const t = setup(() => new Promise<number>((resolve) => { waits.push(resolve); }));
    t.setActive(true);
    await t.flush();
    t.refresh();
    await t.flush();
    // The second ask answers first; the first answer, late, is dropped.
    waits[1]?.(4);
    await t.flush();
    expect(t.seen.at(-1)).toBe(4);
    waits[0]?.(9);
    await t.flush();
    expect(t.seen.at(-1)).toBe(4);
    // Another key: the old count never shows against it, and the old key's answer, late, is dropped.
    t.refresh();
    await t.flush();
    t.rerender("k2");
    expect(t.seen.at(-1)).toBeNull();
    t.setActive(true);
    await t.flush();
    expect(t.ask).toHaveBeenLastCalledWith("k2");
    waits[2]?.(7);
    await t.flush();
    expect(t.seen.at(-1)).toBeNull();
    waits[3]?.(5);
    await t.flush();
    expect(t.seen.at(-1)).toBe(5);
    // Gone: an answer after unmount changes nothing, and no timer is left asking.
    t.refresh();
    await t.flush();
    const before = t.ask.mock.calls.length;
    const shown = t.seen.length;
    t.unmount();
    waits.at(-1)?.(6);
    await act(async () => { await vi.advanceTimersByTimeAsync(TRAIL_LIVE_EVERY_MS * 2); });
    expect(t.ask.mock.calls.length).toBe(before);
    expect(t.seen.length).toBe(shown);
  });

  it("asks nothing without a key", async () => {
    const t = setup(() => 3, null);
    t.setActive(true);
    await t.flush();
    expect(t.ask).not.toHaveBeenCalled();
    expect(t.seen.at(-1)).toBeNull();
  });
});

describe("trailLive.css", () => {
  const css = readFileSync("src/trailLive.css", "utf8");
  it("uses kit tokens and the Creative tint, moves only opacity and transform, and never loops", () => {
    expect(css).toContain("--peer-3");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/infinite/);
    for (const kf of css.match(/@keyframes[^{]+\{[\s\S]*?\n\}/g) ?? []) expect(kf.replace(/@keyframes[^{]+/, "")).not.toMatch(/\b(width|height|top|left|margin|padding|border-width)\s*:/);
  });
  it("is still with reduced motion, motion off and in a hidden frame, and keeps its shape in forced colours", () => {
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.mini-trail-live-dot/);
    expect(css).toMatch(/prefers-reduced-motion: reduce/);
    expect(css).toMatch(/:root\[data-motion-off\] \.mini-trail-live-dot/);
    expect(css).toMatch(/:root\[data-frame-hidden\] \.mini-trail-live-dot/);
    expect(css).toMatch(/forced-colors: active[\s\S]*border-color: CanvasText/);
  });
});
