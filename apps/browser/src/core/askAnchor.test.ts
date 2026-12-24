// @vitest-environment happy-dom
// Labs, Ask from where it asked, second step (core/askAnchor.ts): the page script that finds what asked (the control just used, or
// the one embedded frame from the asking origin) and outlines it, run here in a real DOM; and the pure rules around it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ASK_ATTR, ASK_HELD_EVENTS, ASK_HOLD_KEY, ASK_MARK_ATTR, ASK_RING_TTL_MS, ASK_VEIL_SHADOW, holdsPage, ringKeyOf, anchorLine, clearMarkScript, markClearKey, markGlyph, markKey, markPerms, markScript, readRenewed, renewScript, anchorTip, cardAt, clearScript, engineAnswered, locateScript, markLabel, permissionName, markPermissions, measureScript, normaliseOrigin, permissionIcon, permissionsOfKey, readAnchor, readMeasured, tidyName } from "./askAnchor";
import { runScript } from "./testScript";

const run = (script: string): any => runScript(script);
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const at = (el: Element, b: { x: number; y: number; w: number; h: number }) => {
  (el as any).getBoundingClientRect = () => ({ left: b.x, top: b.y, width: b.w, height: b.h, right: b.x + b.w, bottom: b.y + b.h, x: b.x, y: b.y });
  return el;
};
/** An iframe whose src attribute reads `src` (happy-dom would try to load a real one and log that it can't). */
const iframe = (src: string) => { const f = document.createElement("iframe"); const own = f.getAttribute.bind(f); f.getAttribute = (n: string) => (n === "src" ? src : own(n)); return f; };
const setActivation = (v: { isActive: boolean } | undefined) => Object.defineProperty(navigator, "userActivation", { value: v, configurable: true });

beforeEach(() => {
  (window as any).happyDOM.setURL("https://meet.example.com/room");
  document.body.innerHTML = "";
  setActivation(undefined);
});
afterEach(() => { document.querySelectorAll(`[${ASK_ATTR}],[${ASK_MARK_ATTR}]`).forEach((n) => n.remove()); vi.restoreAllMocks(); });

describe("locateScript, in the page", () => {
  it("names the focused button the person just used, outlines it, and the outline goes with clearScript", () => {
    const b = at(document.body.appendChild(Object.assign(document.createElement("button"), { textContent: "  Join   with camera " })), { x: 100, y: 200, w: 120, h: 32 });
    (b as HTMLButtonElement).focus();
    const r = run(locateScript("https://meet.example.com", "r1", { gesture: true, draw: true }));
    expect(r).toMatchObject({ kind: "element", name: "Join with camera", box: { x: 100, y: 200, w: 120, h: 32 } });
    const host = must(document.querySelector(`[${ASK_ATTR}]`));
    expect(host.getAttribute(ASK_ATTR)).toBe("r1");
    expect(host.getAttribute("aria-hidden")).toBe("true");
    expect((host as HTMLElement).style.pointerEvents).toBe("none");
    // Another request's clear leaves it; its own removes it.
    expect(run(clearScript("r2"))).toBe(0);
    expect(run(clearScript("r1"))).toBe(1);
    expect(document.querySelector(`[${ASK_ATTR}]`)).toBeNull();
  });

  it("a control's own text never includes what was typed into a field", () => {
    const pw = at(document.body.appendChild(Object.assign(document.createElement("input"), { type: "password", value: "hunter2" })), { x: 10, y: 10, w: 100, h: 20 });
    (pw as HTMLInputElement).focus();
    const r = run(locateScript("https://meet.example.com", "r1", { gesture: true, draw: false }));
    expect(r.kind).toBe("element");
    expect(r.name).toBe("");
    expect(document.querySelector(`[${ASK_ATTR}]`)).toBeNull(); // draw: false
  });

  it("names nothing for a request that is not fresh, with no recent gesture, or with nothing focused", () => {
    const b = at(document.body.appendChild(Object.assign(document.createElement("button"), { textContent: "Join" })), { x: 1, y: 1, w: 50, h: 20 });
    (b as HTMLButtonElement).focus();
    expect(run(locateScript("https://meet.example.com", "r1", { gesture: false, draw: true })).kind).toBe("none");
    setActivation({ isActive: false });
    expect(run(locateScript("https://meet.example.com", "r1", { gesture: true, draw: true })).kind).toBe("none");
    setActivation({ isActive: true });
    expect(run(locateScript("https://meet.example.com", "r1", { gesture: true, draw: true })).kind).toBe("element");
    (b as HTMLButtonElement).blur();
    expect(run(locateScript("https://meet.example.com", "r2", { gesture: true, draw: true })).kind).toBe("none");
    // Nothing is left outlined by the requests that found nothing (and each run clears earlier outlines).
    expect(document.querySelectorAll(`[${ASK_ATTR}]`)).toHaveLength(0);
  });

  it("an off-screen control is not pointed at", () => {
    const b = at(document.body.appendChild(Object.assign(document.createElement("button"), { textContent: "Join" })), { x: 10, y: 5000, w: 50, h: 20 });
    (b as HTMLButtonElement).focus();
    expect(run(locateScript("https://meet.example.com", "r1", { gesture: true, draw: true })).kind).toBe("none");
  });

  it("another origin asked: points at the one frame that loads from it, even for an old request; two such frames are ambiguous", () => {
    const f = at(document.body.appendChild(iframe("https://ads.example.net/slot")), { x: 600, y: 40, w: 300, h: 250 });
    at(document.body.appendChild(iframe("https://maps.example.org/")), { x: 0, y: 40, w: 300, h: 250 });
    const b = at(document.body.appendChild(Object.assign(document.createElement("button"), { textContent: "Join" })), { x: 1, y: 1, w: 50, h: 20 });
    (b as HTMLButtonElement).focus(); // a focused control of the page is not what another origin's request came from
    const r = run(locateScript("https://ads.example.net/", "r1", { gesture: false, draw: true }));
    expect(r).toMatchObject({ kind: "frame", name: "", box: { x: 600, y: 40 } });
    expect(f.isConnected).toBe(true);
    at(document.body.appendChild(iframe("https://ads.example.net/other")), { x: 0, y: 400, w: 300, h: 250 });
    expect(run(locateScript("https://ads.example.net", "r2", { gesture: true, draw: true })).kind).toBe("none");
  });

  it("an origin that is not a web origin finds nothing", () => {
    expect(run(locateScript("chrome://settings", "r1", { gesture: true, draw: true })).kind).toBe("none");
    expect(normaliseOrigin("https://Meet.Example.com:443/x")).toBe("https://meet.example.com");
    expect(normaliseOrigin("file:///etc")).toBe("");
  });
});

describe("the mark on the page's own button, round thirteen", () => {
  const join = () => {
    const b = at(document.body.appendChild(Object.assign(document.createElement("button"), { textContent: "Join with camera" })), { x: 100, y: 200, w: 120, h: 32 });
    (b as HTMLButtonElement).focus();
    return b;
  };

  it("is measured again where it is now, for the card that comes back, without looking for anything new", () => {
    const b = join();
    const found = must(readAnchor(run(locateScript("https://meet.example.com", "r1", { gesture: true, draw: true }))));
    at(b, { x: 300, y: 50, w: 120, h: 32 });
    const again = readMeasured(run(measureScript("r1")), found);
    expect(again).toMatchObject({ kind: "element", name: "Join with camera", box: { x: 300, y: 50 } });
    expect(run(measureScript("r2"))).toEqual({ kind: "none" });
    expect(document.querySelectorAll(`[${ASK_ATTR}]`).length).toBe(1);
  });

  it("goes when the page navigates, a same-document move included", () => {
    join();
    const found = must(readAnchor(run(locateScript("https://meet.example.com", "r1", { gesture: true, draw: true }))));
    history.pushState({}, "", "/room/next");
    expect(readMeasured(run(measureScript("r1")), found)).toBeNull();
    history.replaceState({}, "", "/room");
    document.querySelectorAll(`[${ASK_ATTR}]`).forEach((n) => n.remove());
    join();
    run(locateScript("https://meet.example.com", "r2", { gesture: true, draw: true }));
    window.dispatchEvent(new Event("pagehide"));
    expect(document.querySelector(`[${ASK_ATTR}]`)).toBeNull();
    join();
    run(locateScript("https://meet.example.com", "r3", { gesture: true, draw: true }));
    window.dispatchEvent(new Event("popstate"));
    expect(document.querySelector(`[${ASK_ATTR}]`)).toBeNull();
  });

  it("goes when the element leaves the page", () => {
    const b = join();
    const found = must(readAnchor(run(locateScript("https://meet.example.com", "r1", { gesture: true, draw: true }))));
    b.remove();
    expect(readMeasured(run(measureScript("r1")), found)).toBeNull();
  });

  it("readMeasured takes only a kept answer", () => {
    const found = { kind: "frame" as const, box: { x: 0, y: 0, w: 10, h: 10 }, name: "", vw: 100, vh: 100 };
    expect(readMeasured({ kind: "element", box: { x: 1, y: 1, w: 5, h: 5 }, vw: 100, vh: 100 }, found)).toBeNull();
    expect(readMeasured({ kind: "kept", box: { x: 1, y: 1, w: 5, h: 5 }, vw: 100, vh: 100 }, found)).toMatchObject({ kind: "frame", box: { x: 1 } });
    expect(readMeasured(null, found)).toBeNull();
  });
});

describe("round fourteen: held past 65 s, and the mark a yes leaves", () => {
  const join = () => {
    const b = at(document.body.appendChild(Object.assign(document.createElement("button"), { textContent: "Join with camera" })), { x: 100, y: 200, w: 120, h: 32 });
    (b as HTMLButtonElement).focus();
    return b;
  };

  it("an outline lapses after 65 s on its own, but renewing it while the request waits keeps it", () => {
    const base = Date.now();
    const now = vi.spyOn(Date, "now").mockReturnValue(base);
    join();
    const found = must(readAnchor(run(locateScript("https://meet.example.com", "r1", { gesture: true, draw: true }))));
    now.mockReturnValue(base + 60_000);
    expect(run(renewScript("r1"))).toBe(true);
    expect(run(renewScript("r2"))).toBe(false);
    now.mockReturnValue(base + 120_000);
    expect(readMeasured(run(measureScript("r1")), found)).toMatchObject({ kind: "element", name: "Join with camera" });
    // Not renewed again: it goes once 65 s have passed since the last renewal.
    now.mockReturnValue(base + 60_000 + ASK_RING_TTL_MS + 1);
    expect(readMeasured(run(measureScript("r1")), found)).toBeNull();
    expect(run(renewScript("r1"))).toBe(false);
  });

  it("a yes turns the outline into a small mark with one glyph per permission; the outline goes", () => {
    join();
    run(locateScript("https://meet.example.com", "r1", { gesture: true, draw: true }));
    expect(run(markScript("r1", ["camera", "microphone"], { once: false }))).toBe(true);
    expect(document.querySelector(`[${ASK_ATTR}]`)).toBeNull();
    const mark = document.querySelector(`[${ASK_MARK_ATTR}]`) as HTMLElement;
    expect(mark.getAttribute(ASK_MARK_ATTR)).toBe("r1");
    expect(mark.getAttribute("aria-hidden")).toBe("true");
    expect(mark.style.pointerEvents).toBe("none");
    // A same-document move keeps a task's mark; the page going takes it.
    history.pushState({}, "", "/room/2");
    window.dispatchEvent(new Event("hashchange"));
    expect(document.querySelector(`[${ASK_MARK_ATTR}]`)).not.toBeNull();
    expect(run(clearMarkScript("r2"))).toBe(0);
    expect(run(clearMarkScript("r1"))).toBe(1);
    history.replaceState({}, "", "/room");
  });

  it("Allow once: the mark goes when the page navigates, same-document moves included; and when the button leaves", () => {
    join();
    run(locateScript("https://meet.example.com", "r1", { gesture: true, draw: true }));
    run(markScript("r1", ["camera"], { once: true }));
    window.dispatchEvent(new Event("popstate"));
    expect(document.querySelector(`[${ASK_MARK_ATTR}]`)).toBeNull();
    join();
    run(locateScript("https://meet.example.com", "r2", { gesture: true, draw: true }));
    run(markScript("r2", ["camera"], { once: false }));
    window.dispatchEvent(new Event("pagehide"));
    expect(document.querySelector(`[${ASK_MARK_ATTR}]`)).toBeNull();
  });

  it("draws nothing for a frame or when the outline is gone", () => {
    expect(run(markScript("nothing", ["camera"], { once: true }))).toBe(false);
    const f = iframe("https://video.example.net/embed");
    at(document.body.appendChild(f), { x: 10, y: 10, w: 300, h: 200 });
    run(locateScript("https://video.example.net", "r1", { gesture: false, draw: true }));
    expect(run(markScript("r1", ["camera"], { once: true }))).toBe(false);
    expect(document.querySelector(`[${ASK_MARK_ATTR}]`)).toBeNull();
  });

  it("the engine's key and glyphs: cleaned permissions, at most three, and no key past 80 characters", () => {
    expect(markPerms("camera+microphone")).toEqual(["camera", "microphone"]);
    expect(markPerms("Camera+camera+geo_location+x1+notifications")).toEqual(["camera", "geolocation", "x"]);
    expect(markKey("r1", ["camera", "microphone"])).toBe("mark:camera+microphone:r1");
    expect(markKey("r1", [])).toBe("mark:allowed:r1");
    expect(markKey("r".repeat(80), ["camera"])).toBeNull();
    expect(markClearKey("r1")).toBe("mark:r1");
    expect(markGlyph("location")).toBe(markGlyph("geolocation"));
    expect(markGlyph("midi")).toBe(markGlyph("allowed"));
  });

  it("readRenewed takes the engine's renewal as the anchor found earlier, at its box now", () => {
    const found = { kind: "element" as const, box: { x: 0, y: 0, w: 10, h: 10 }, name: "Start video", vw: 100, vh: 100 };
    expect(readRenewed({ kind: "element", box: { x: 5, y: 6, w: 10, h: 10 }, name: "other", vw: 100, vh: 100, renewed: true }, found)).toMatchObject({ name: "Start video", box: { x: 5, y: 6 } });
    expect(readRenewed({ kind: "none", vw: 100, vh: 100 }, found)).toBeNull();
    expect(readRenewed(undefined, found)).toBeNull();
  });
});

describe("the rules", () => {
  it("engineAnswered: something found, or nothing found on a page that was remembering presses", () => {
    expect(engineAnswered({ kind: "element", box: { x: 1, y: 1, w: 9, h: 9 }, vw: 9, vh: 9, armed: true })).toBe(true);
    expect(engineAnswered({ kind: "frame", vw: 9, vh: 9, armed: false })).toBe(true);
    expect(engineAnswered({ kind: "none", vw: 9, vh: 9, armed: true })).toBe(true);
    expect(engineAnswered({ kind: "none", vw: 9, vh: 9, armed: false })).toBe(false);
    expect(engineAnswered(null)).toBe(false);
    expect(engineAnswered("element")).toBe(false);
  });

  it("readAnchor accepts only a well-formed box on screen, and tidies the name", () => {
    expect(readAnchor(null)).toBeNull();
    expect(readAnchor({ kind: "none", vw: 800, vh: 600 })).toBeNull();
    expect(readAnchor({ kind: "element", box: { x: 1, y: 1, w: 0, h: 10 }, vw: 800, vh: 600 })).toBeNull();
    expect(readAnchor({ kind: "element", box: { x: 900, y: 1, w: 10, h: 10 }, vw: 800, vh: 600 })).toBeNull();
    expect(readAnchor({ kind: "element", box: { x: "1", y: 1, w: 10, h: 10 }, vw: 800, vh: 600 })).toBeNull();
    expect(readAnchor({ kind: "frame", box: { x: 1, y: 1, w: 10, h: 10 }, name: "ignored", vw: 800, vh: 600 })).toEqual({ kind: "frame", box: { x: 1, y: 1, w: 10, h: 10 }, name: "", vw: 800, vh: 600 });
    expect(readAnchor({ kind: "element", box: { x: 1, y: 1, w: 10, h: 10 }, name: "Join‮ now", vw: 800, vh: 600 })?.name).toBe("Join now");
  });

  it("tidyName folds space and control characters and cuts on a word", () => {
    expect(tidyName("a\n\tb")).toBe("a b");
    expect(tidyName("Join the design review with your camera and microphone switched on right now please", 40)).toBe("Join the design review with your…");
  });

  it("the pointer sits above the middle of what asked, scaled to the page area and kept inside it", () => {
    const a = { kind: "element" as const, box: { x: 100, y: 10, w: 100, h: 20 }, name: "", vw: 1000, vh: 600 };
    expect(anchorTip(a, { left: 50, width: 1000 })).toBe(200);
    expect(anchorTip(a, { left: 50, width: 500 })).toBe(125); // zoomed out to half
    expect(anchorTip({ ...a, box: { x: -40, y: 10, w: 50, h: 20 } }, { left: 0, width: 1000 })).toBe(16);
    expect(anchorTip({ ...a, box: { x: 990, y: 10, w: 10, h: 20 } }, { left: 0, width: 1000 })).toBe(984);
    expect(anchorTip(a, { left: 0, width: 0 })).toBeNull();
  });

  it("the card starts so its pointer can reach the tip, staying inside the frame", () => {
    expect(cardAt(200, 1000, 440)).toEqual({ left: 172, tip: 28 });
    expect(cardAt(20, 1000, 440)).toEqual({ left: 12, tip: 14 });
    expect(cardAt(950, 1000, 440)).toEqual({ left: 548, tip: 402 });
    expect(cardAt(100, 300, 440)).toEqual({ left: 12, tip: 88 }); // narrower than the card
  });

  it("the card's line says what was used, by whom, or that the frame is outlined", () => {
    const a = { kind: "element" as const, box: { x: 1, y: 1, w: 1, h: 1 }, name: "Join with camera", vw: 10, vh: 10 };
    expect(anchorLine(a, "you")).toBe("Asked right after you used “Join with camera”, outlined on the page.");
    expect(anchorLine({ ...a, name: "" }, "the agent")).toBe("Asked right after the agent used the control outlined on the page.");
    expect(anchorLine({ ...a, kind: "frame" }, "you")).toBe("The frame is outlined on the page.");
  });

  it("the address mark lists each allowed permission once, at most three, in words", () => {
    expect(markPermissions(["camera+microphone", "camera", "geolocation", "notifications"])).toEqual(["camera", "microphone", "geolocation"]);
    expect(markLabel(["camera", "microphone"])).toBe("Camera and microphone allowed for this task. Site information");
    expect(markLabel(["geolocation"])).toBe("Location allowed for this task. Site information");
    expect(["geolocation", "Geolocation", "clipboard-read", "display-capture", "idle-detection"].map(permissionName)).toEqual(["Location", "Location", "Clipboard", "Screen sharing", "Idle detection"]);
    expect(permissionIcon("camera")).toBe("eye");
    expect(permissionIcon("something-new")).toBe("shield");
    expect(permissionsOfKey("camera+microphone")).toEqual(["camera", "microphone"]);
  });
});

describe("round twenty-six: the page behind the card waits under a veil", () => {
  it("the outline carries the veil, so it is drawn, renewed and goes with the outline, and it ignores the pointer", () => {
    const script = locateScript("https://meet.example.com", "r1", { gesture: true, draw: true });
    expect(script).toContain(ASK_VEIL_SHADOW);
    expect(script).toMatch(/box-shadow:0 0 0 4px rgba\(10,132,255,\.28\),0 0 0 \d+px rgba\(12,14,20,\.22\);pointer-events:none/);
    // The outline (and so the veil) goes with clearScript, as before.
    const b = at(document.body.appendChild(Object.assign(document.createElement("button"), { textContent: "Join with camera" })), { x: 10, y: 20, w: 100, h: 30 });
    (b as HTMLButtonElement).focus();
    expect(run(script).kind).toBe("element");
    expect(document.querySelectorAll(`[${ASK_ATTR}]`).length).toBe(1);
    run(clearScript("r1"));
    expect(document.querySelectorAll(`[${ASK_ATTR}]`).length).toBe(0);
  });

  it("the mark a yes leaves has no veil", () => {
    expect(markScript("r1", ["camera"], { once: true })).not.toContain(ASK_VEIL_SHADOW);
  });

  it("the engine's page layer draws the same veil with its outline", () => {
    const agent = readFileSync(join(__dirname, "..", "..", "..", "..", "assets", "automation", "page-agent.js"), "utf8");
    const draw = agent.slice(agent.indexOf("function askDraw("), agent.indexOf("function anchor("));
    expect(draw).toContain(ASK_VEIL_SHADOW);
    const mark = agent.slice(agent.indexOf("function askMark("), agent.indexOf("function askDraw("));
    expect(mark).not.toContain(ASK_VEIL_SHADOW);
  });
});

describe("round twenty-nine: the page waits for the answer, its pointer input held", () => {
  /** The closed shadow roots the scripts make, kept so the test can look inside (the page can't). */
  let roots: ShadowRoot[] = [];
  beforeEach(() => {
    roots = [];
    const own = HTMLElement.prototype.attachShadow;
    vi.spyOn(HTMLElement.prototype, "attachShadow").mockImplementation(function (this: HTMLElement, init: ShadowRootInit) { const r = own.call(this, init); roots.push(r); return r; });
    Object.defineProperty(window, "innerWidth", { value: 1000, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });
  });
  const panes = () => [...must(roots.at(-1)).querySelectorAll<HTMLElement>("[data-hold]")];
  const px = (p: HTMLElement) => [p.style.left, p.style.top, p.style.width, p.style.height].map((v) => Number.parseFloat(v));
  const button = () => {
    const b = at(document.body.appendChild(Object.assign(document.createElement("button"), { textContent: "Join with camera" })), { x: 100, y: 200, w: 120, h: 32 });
    (b as HTMLButtonElement).focus();
    return b as HTMLButtonElement;
  };

  it("four clear panes cover the page around what asked; what asked stays clear", () => {
    button();
    const r = run(locateScript("https://meet.example.com", "r1", { gesture: true, draw: true, hold: true }));
    expect(r).toMatchObject({ kind: "element", held: true });
    const ps = panes();
    expect(ps).toHaveLength(4);
    for (const p of ps) expect(p.style.pointerEvents).toBe("auto");
    // Around the outline (4 px outside the button): above, below, left of and right of it, to the window's edges.
    expect(ps.map(px)).toEqual([[0, 0, 1000, 196], [0, 236, 1000, 364], [0, 196, 96, 40], [224, 196, 776, 40]]);
    // The host still ignores the pointer, so only the panes take it.
    expect((must(document.querySelector(`[${ASK_ATTR}]`)) as HTMLElement).style.pointerEvents).toBe("none");
  });

  it("a press on the held page goes no further and pulses the outline once; a press on what asked reaches the page", () => {
    const b = button();
    const animate = vi.fn();
    (HTMLElement.prototype as { animate?: unknown }).animate = animate;
    try {
      run(locateScript("https://meet.example.com", "r1", { gesture: true, draw: true, hold: true }));
      const seen: string[] = [];
      for (const t of ["pointerdown", "mousedown", "click", "contextmenu"]) document.addEventListener(t, () => seen.push(t));
      const pane = must(panes()[0]);
      const down = new PointerEvent("pointerdown", { bubbles: true, composed: true, cancelable: true });
      pane.dispatchEvent(down);
      const click = new MouseEvent("click", { bubbles: true, composed: true, cancelable: true });
      pane.dispatchEvent(click);
      pane.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, composed: true, cancelable: true }));
      expect(seen).toEqual([]);
      expect(down.defaultPrevented).toBe(true);
      expect(click.defaultPrevented).toBe(true);
      expect(animate).toHaveBeenCalledTimes(1);
      b.click();
      expect(seen).toEqual(["click"]);
    } finally { delete (HTMLElement.prototype as { animate?: unknown }).animate; }
  });

  it("no pulse under reduced motion, and the wheel is never held", () => {
    button();
    const animate = vi.fn();
    (HTMLElement.prototype as { animate?: unknown }).animate = animate;
    const mm = vi.fn(() => ({ matches: true }));
    Object.defineProperty(window, "matchMedia", { value: mm, configurable: true });
    try {
      run(locateScript("https://meet.example.com", "r1", { gesture: true, draw: true, hold: true }));
      must(panes()[0]).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true, cancelable: true }));
      expect(animate).not.toHaveBeenCalled();
      const wheel = new WheelEvent("wheel", { bubbles: true, composed: true, cancelable: true });
      let reached = false;
      document.addEventListener("wheel", () => { reached = true; });
      must(panes()[0]).dispatchEvent(wheel);
      expect(reached).toBe(true);
      expect(wheel.defaultPrevented).toBe(false);
      expect(ASK_HELD_EVENTS).not.toContain("wheel");
    } finally { delete (HTMLElement.prototype as { animate?: unknown }).animate; delete (window as { matchMedia?: unknown }).matchMedia; }
  });

  it("goes exactly with the outline, and the mark a yes leaves holds nothing", () => {
    button();
    run(locateScript("https://meet.example.com", "r1", { gesture: true, draw: true, hold: true }));
    expect(panes()).toHaveLength(4);
    run(clearScript("r1"));
    expect(document.querySelector(`[${ASK_ATTR}]`)).toBeNull();
    run(locateScript("https://meet.example.com", "r2", { gesture: true, draw: true, hold: true }));
    expect(run(markScript("r2", ["camera"], { once: true }))).toBe(true);
    expect(document.querySelector(`[${ASK_ATTR}]`)).toBeNull();
    expect(must(roots.at(-1)).querySelectorAll("[data-hold]")).toHaveLength(0);
  });

  it("holds nothing without the option, without drawing, or with nothing found", () => {
    button();
    expect(run(locateScript("https://meet.example.com", "r1", { gesture: true, draw: true })).held).toBe(false);
    expect(panes()).toHaveLength(0);
    expect(run(locateScript("https://meet.example.com", "r2", { gesture: true, draw: false, hold: true })).held).toBe(false);
    expect(run(locateScript("https://meet.example.com", "r3", { gesture: false, draw: true, hold: true })).kind).toBe("none");
  });

  it("an embedded frame that asked stays clear while the page around it is held", () => {
    document.body.appendChild(at(iframe("https://video.example.net/embed"), { x: 500, y: 100, w: 300, h: 200 }));
    expect(run(locateScript("https://video.example.net", "r1", { gesture: false, draw: true, hold: true }))).toMatchObject({ kind: "frame", held: true });
    expect(panes().map(px)[3]).toEqual([804, 96, 196, 208]);
  });

  it("the rules: only the person's own tab is held, and the engine is told by the outline's key", () => {
    expect(holdsPage({})).toBe(true);
    expect(holdsPage({ agent: false })).toBe(true);
    expect(holdsPage({ agent: true })).toBe(false);
    expect(ringKeyOf("r1", true)).toBe("hold:r1");
    expect(ringKeyOf("r1", false)).toBe("r1");
    expect(markKey(ringKeyOf("r1", true), ["camera"])).toBe("mark:camera:hold:r1");
    expect(markClearKey(ringKeyOf("r1", true))).toBe("mark:hold:r1");
  });

  it("the engine's page layer holds the same events for an outline whose key starts with the same prefix", () => {
    const agent = readFileSync(join(__dirname, "..", "..", "..", "..", "assets", "automation", "page-agent.js"), "utf8");
    expect(agent).toContain(`var ASK_HOLD_KEY = '${ASK_HOLD_KEY}';`);
    expect(agent).toContain(`var ASK_HELD_EVENTS = [${ASK_HELD_EVENTS.map((e) => `'${e}'`).join(", ")}];`);
    const draw = agent.slice(agent.indexOf("function askDraw("), agent.indexOf("function anchor("));
    expect(draw).toContain("key.indexOf(ASK_HOLD_KEY) === 0");
    const mark = agent.slice(agent.indexOf("function askMark("), agent.indexOf("function askDraw("));
    expect(mark).not.toContain("pointer-events:auto");
  });
});
