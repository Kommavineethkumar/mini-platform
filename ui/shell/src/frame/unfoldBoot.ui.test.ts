// @vitest-environment happy-dom
// Unfold (Labs): index.html's opening player, run as the page runs it, before the bundle. It reads the switch's copy in
// localStorage, plays once a launch, never in auxiliary windows, and leaves the page as it found it when done or skipped.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "index.html"), "utf8");
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "").find((s) => s.includes("__MINI_UNFOLD__"));

function boot(search = "") {
  history.replaceState(null, "", `/${search}`);
  if (!script) throw new Error("no unfold script in index.html");
  new Function(script)();
}
const shown = () => document.getElementById("mini-unfold");

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = "";
  delete (window as { __MINI_UNFOLD__?: unknown }).__MINI_UNFOLD__;
  delete (window as { __MINI_UNFOLD_DOCK__?: unknown }).__MINI_UNFOLD_DOCK__;
});
afterEach(() => { vi.useRealTimers(); });

describe("the opening in index.html", () => {
  it("does nothing while the switch is off, but offers the player", () => {
    boot();
    expect(shown()).toBeNull();
    expect(typeof (window as { __MINI_UNFOLD__?: unknown }).__MINI_UNFOLD__).toBe("function");
  });

  it("plays once a launch while on, with its geometry, the six petals and the eyes", () => {
    localStorage.setItem("mini.unfold", "1");
    boot();
    const el = shown();
    expect(el).not.toBeNull();
    expect(el?.getAttribute("aria-hidden")).toBe("true");
    expect(el?.hasAttribute("data-wait")).toBe(true);
    expect(el?.querySelectorAll(".uf-p").length).toBe(6);
    expect(el?.querySelectorAll(".uf-eyes b").length).toBe(2);
    expect(el?.querySelector(".uf-sheet")).not.toBeNull();
    for (const k of ["cx", "cy", "dx", "dy", "s", "w", "h", "far", "r"]) expect(el?.style.getPropertyValue(`--uf-${k}`)).toMatch(/^-?\d+px$/);
    expect(Number.parseInt(el?.style.getPropertyValue("--uf-dy") ?? "0", 10)).toBeGreaterThan(0); // it rises from below
    expect(sessionStorage.getItem("mini.unfold.played")).toBe("1");
    el?.remove();
    boot(); // a reload of the same window
    expect(shown()).toBeNull();
  });

  it("leaves the opening to the desktop when it flew from the Dock this start, and plays after an old mark", () => {
    localStorage.setItem("mini.unfold", "1");
    (window as { __MINI_UNFOLD_DOCK__?: unknown }).__MINI_UNFOLD_DOCK__ = { at: Date.now() - 400 };
    boot();
    expect(shown()).toBeNull();
    expect(sessionStorage.getItem("mini.unfold.played")).toBe("1"); // a reload does not play it either
    sessionStorage.clear();
    (window as { __MINI_UNFOLD_DOCK__?: unknown }).__MINI_UNFOLD_DOCK__ = { at: Date.now() - 60000 };
    boot();
    expect(shown()).not.toBeNull();
  });

  it("starts its clock on the first drawn frames and clears itself", () => {
    localStorage.setItem("mini.unfold", "1");
    boot();
    vi.advanceTimersByTime(100); // happy-dom's animation frames run on timers
    expect(shown()?.hasAttribute("data-wait")).toBe(false);
    vi.advanceTimersByTime(1600);
    expect(shown()).toBeNull();
  });

  it("ends early on a key or a click", () => {
    localStorage.setItem("mini.unfold", "1");
    boot();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    expect(shown()?.hasAttribute("data-skip")).toBe(true);
    vi.advanceTimersByTime(250);
    expect(shown()).toBeNull();
  });

  it("is calm with reduced motion and absent with motion off", () => {
    localStorage.setItem("mini.unfold", "1");
    localStorage.setItem("mini.motion", JSON.stringify("reduced"));
    boot();
    expect(shown()?.classList.contains("calm")).toBe(true);
    shown()?.remove();
    sessionStorage.clear();
    localStorage.setItem("mini.motion", JSON.stringify("off"));
    boot();
    expect(shown()).toBeNull();
  });

  it.each(["?pop=1", "?palette=1", "?runtime=a", "?preview=1", "?menubar=1", "?island=1"])("never plays in a %s window", (q) => {
    localStorage.setItem("mini.unfold", "1");
    boot(q);
    expect(shown()).toBeNull();
    expect(sessionStorage.getItem("mini.unfold.played")).toBeNull();
  });

  it("the player plays on request, once at a time", () => {
    boot();
    const play = (window as unknown as { __MINI_UNFOLD__: () => boolean }).__MINI_UNFOLD__;
    expect(play()).toBe(true);
    expect(play()).toBe(false);
    expect(shown()).not.toBeNull();
  });
});
