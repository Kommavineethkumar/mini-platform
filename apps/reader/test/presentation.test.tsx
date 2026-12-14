// @vitest-environment happy-dom
// The presentation frame: keys, click, the controls and their fade, and fullscreen, with no PDF behind it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { applyMotion } from "@mini/kit";
import { FADE_MS, Presentation } from "../src/view/Presentation";

const host = document.createElement("div");
document.body.append(host);
const onGo = vi.fn();
const onExit = vi.fn();
const draw = (page = 3, pages = 12) => render(
  <Presentation page={page} pages={pages} onGo={onGo} onExit={onExit}><p class="slide">slide <a href="#x">link</a></p></Presentation>, host);
const mount = async (page = 3, pages = 12) => { await act(async () => { draw(page, pages); }); };
const root = () => host.querySelector<HTMLElement>(".present")!;
const controls = () => host.querySelector<HTMLElement>(".present-controls")!;
const exitBtn = () => host.querySelector<HTMLButtonElement>(".present-controls button")!;
const faded = () => controls().hasAttribute("data-faded");
const key = (k: string, init: KeyboardEventInit = {}, on: EventTarget = document.body) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  act(() => { on.dispatchEvent(e); });
  return e;
};
const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const fire = (el: EventTarget, type: string, init: object = {}) => { act(() => { el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init })); }); };

let reduced = false;
beforeEach(() => {
  vi.useFakeTimers();
  reduced = false;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduced && q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  act(() => { render(null, host); });
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  onGo.mockReset();
  onExit.mockReset();
  for (const k of ["fullscreenEnabled", "fullscreenElement", "exitFullscreen"]) delete (document as unknown as Record<string, unknown>)[k];
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).requestFullscreen;
});

describe("keys", () => {
  it("turns forward and back with each key, and to the ends with Home and End", async () => {
    await mount();
    const cases: [string, KeyboardEventInit, number][] = [
      ["ArrowRight", {}, 4], ["ArrowDown", {}, 4], [" ", {}, 4], ["PageDown", {}, 4], ["Enter", {}, 4],
      ["ArrowLeft", {}, 2], ["ArrowUp", {}, 2], [" ", { shiftKey: true }, 2], ["PageUp", {}, 2],
      ["Home", {}, 1], ["End", {}, 12],
    ];
    for (const [k, init, to] of cases) {
      onGo.mockClear();
      const e = key(k, init);
      expect(onGo, `${init.shiftKey ? "Shift+" : ""}${k}`).toHaveBeenCalledExactlyOnceWith(to);
      expect(e.defaultPrevented, k).toBe(true);
    }
  });

  it("does nothing forward on the last page or back on the first", async () => {
    await mount(12);
    for (const k of ["ArrowRight", " ", "End"]) key(k);
    await mount(1);
    for (const k of ["ArrowLeft", "PageUp", "Home"]) key(k);
    expect(onGo).not.toHaveBeenCalled();
  });

  it("does not handle Escape, other keys, chords, or an event already prevented", async () => {
    await mount();
    expect(key("Escape").defaultPrevented).toBe(false);
    expect(key("r").defaultPrevented).toBe(false);
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      expect(key("ArrowRight", init).defaultPrevented).toBe(false);
    }
    const early = (e: Event) => e.preventDefault();
    window.addEventListener("keydown", early, true);
    key("ArrowRight");
    window.removeEventListener("keydown", early, true);
    expect(onGo).not.toHaveBeenCalled();
    expect(onExit).not.toHaveBeenCalled();
  });

  it("does not turn a page while an input method is choosing or committing text", async () => {
    await mount();
    for (const k of ["ArrowRight", "ArrowDown", "Enter", " "]) {
      expect(key(k, { isComposing: true }, root()).defaultPrevented, k).toBe(false);
    }
    const committing = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    Object.defineProperty(committing, "keyCode", { value: 229 });
    act(() => { root().dispatchEvent(committing); });
    expect(committing.defaultPrevented).toBe(false);
    expect(onGo).not.toHaveBeenCalled();
    expect(key("ArrowRight", {}, root()).defaultPrevented).toBe(true);
    expect(onGo).toHaveBeenCalledExactlyOnceWith(4);
  });

  it("lets Enter and Space press the Exit button without turning a page", async () => {
    await mount();
    for (const k of ["Enter", " "]) expect(key(k, {}, exitBtn()).defaultPrevented, k).toBe(false);
    key("Enter", {}, host.querySelector("a")!);
    expect(onGo).not.toHaveBeenCalled();
  });

  it("removes its listener on unmount", async () => {
    await mount();
    act(() => { render(null, host); });
    key("ArrowRight");
    expect(onGo).not.toHaveBeenCalled();
  });
});

describe("focus and Exit", () => {
  it("takes focus on mounting, so the keys have somewhere to land", async () => {
    await mount();
    expect(document.activeElement).toBe(root());
  });

  it("leaves when the Exit button is clicked, and turns no page", async () => {
    await mount();
    const exit = exitBtn();
    const slide = host.querySelector(".slide") as Element;
    const arrow = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
    await act(() => {
      exit.click();
      slide.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
      document.body.dispatchEvent(arrow);
      exit.click();
    });
    expect(onGo).not.toHaveBeenCalled();
    expect(arrow.defaultPrevented).toBe(false);
    expect(onExit).toHaveBeenCalledOnce();
  });
});

describe("click", () => {
  it("goes forward on a primary click", async () => {
    await mount();
    fire(host.querySelector(".slide")!, "click", { button: 0 });
    expect(onGo).toHaveBeenCalledExactlyOnceWith(4);
  });

  it("does not on the controls, a link, another button, a selection, or the last page", async () => {
    await mount();
    fire(controls(), "click");
    fire(host.querySelector("a")!, "click");
    fire(host.querySelector(".slide")!, "click", { button: 1 });
    const sel = vi.spyOn(window, "getSelection").mockReturnValue({ isCollapsed: false } as Selection);
    fire(host.querySelector(".slide")!, "click");
    sel.mockRestore();
    expect(onGo).not.toHaveBeenCalled();
    await mount(12);
    fire(host.querySelector(".slide")!, "click");
    expect(onGo).not.toHaveBeenCalled();
  });
});

describe("the indicator", () => {
  it("shows the page, says it, and follows the prop", async () => {
    await mount();
    const shown = () => host.querySelector(".present-page-no")!;
    const said = () => host.querySelector('[role="status"]')!;
    expect(shown().textContent).toBe("3 / 12");
    expect(shown().getAttribute("aria-hidden")).toBe("true");
    expect(said().textContent).toBe("Page 3 of 12");
    expect(said().classList.contains("sr-only")).toBe(true);
    await mount(4);
    expect(shown().textContent).toBe("4 / 12");
    expect(said().textContent).toBe("Page 4 of 12");
    expect(exitBtn().textContent).toBe("Exit");
    expect(exitBtn().getAttribute("aria-keyshortcuts")).toBe("Escape");
  });
});

describe("the fade", () => {
  it("hides the controls at 2.5 s and not at 2.4 s", async () => {
    await mount();
    await tick(FADE_MS - 100);
    expect(faded()).toBe(false);
    await tick(100);
    expect(faded()).toBe(true);
  });

  it("comes back, and the wait restarts, on a pointer move, a press and a handled key", async () => {
    await mount();
    await tick(FADE_MS);
    expect(faded()).toBe(true);
    const pokes = [() => fire(root(), "pointermove"), () => fire(root(), "pointerdown"), () => { key("ArrowRight"); }];
    for (const poke of pokes) {
      poke();
      expect(faded()).toBe(false);
      await tick(FADE_MS - 100);
      expect(faded()).toBe(false);
      await tick(100);
      expect(faded()).toBe(true);
    }
  });

  it("restarts the wait when poked while the controls are still shown", async () => {
    await mount();
    await tick(FADE_MS - 100);
    expect(faded()).toBe(false);
    fire(root(), "pointermove");
    await tick(FADE_MS - 50);
    expect(faded()).toBe(false);
    await tick(50);
    expect(faded()).toBe(true);
  });

  it("stays while the pointer is over the controls or focus is in them, then goes", async () => {
    await mount();
    fire(controls(), "pointerenter");
    await tick(FADE_MS * 2);
    expect(faded()).toBe(false);
    fire(controls(), "pointerleave");
    await tick(FADE_MS);
    expect(faded()).toBe(true);
    fire(root(), "pointermove");
    act(() => { exitBtn().focus(); });
    await tick(FADE_MS * 2);
    expect(faded()).toBe(false);
    act(() => { exitBtn().blur(); });
    await tick(FADE_MS);
    expect(faded()).toBe(true);
  });

  it("shows when focus arrives in faded controls", async () => {
    await mount();
    await tick(FADE_MS);
    expect(faded()).toBe(true);
    act(() => { exitBtn().focus(); });
    expect(faded()).toBe(false);
  });

  it("never fades under reduced motion", async () => {
    reduced = true;
    await mount();
    await tick(FADE_MS * 4);
    expect(faded()).toBe(false);
  });

  it.each([
    ["reduced", false, false],
    ["off", false, false],
    ["full", true, true],
    ["system", true, false],
    ["system", false, true],
  ] as const)("honors the effective Mini motion preference for Presentation controls: %s / OS reduced %s", async (preference, osReduced, shouldFade) => {
    reduced = osReduced;
    applyMotion(preference);
    try {
      await mount();
      await tick(FADE_MS);
      expect(faded()).toBe(shouldFade);
      expect(onGo).not.toHaveBeenCalled();
      expect(onExit).not.toHaveBeenCalled();
    } finally { applyMotion("system"); }
  });

  it("clears its timer on unmount", async () => {
    await mount();
    act(() => { render(null, host); });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("fullscreen", () => {
  const stub = (enabled: boolean, request?: () => unknown) => {
    Object.defineProperty(document, "fullscreenEnabled", { value: enabled, configurable: true });
    const spy = request ? vi.fn(request) : undefined;
    if (spy) Object.defineProperty(HTMLElement.prototype, "requestFullscreen", { value: spy, configurable: true, writable: true });
    return spy;
  };
  const current = (el: Element | null) => Object.defineProperty(document, "fullscreenElement", { value: el, configurable: true });
  const changed = () => act(() => { document.dispatchEvent(new Event("fullscreenchange")); });
  const unhandled = vi.fn();
  beforeEach(() => { unhandled.mockReset(); process.on("unhandledRejection", unhandled); });
  afterEach(() => { process.off("unhandledRejection", unhandled); });

  it("asks once, on the root, when enabled", async () => {
    const req = stub(true, () => Promise.resolve())!;
    await mount();
    expect(req).toHaveBeenCalledOnce();
    expect(req.mock.contexts[0]).toBe(root());
  });

  const settle = async () => { vi.useRealTimers(); await new Promise((r) => setTimeout(r, 10)); vi.useFakeTimers(); };

  it("keeps presenting when the request is rejected", async () => {
    const denied = Promise.reject(new Error("denied"));
    const caught = vi.spyOn(denied, "catch");
    stub(true, () => denied);
    await mount();
    await settle();
    expect(caught).toHaveBeenCalledOnce();
    expect(unhandled).not.toHaveBeenCalled();
    expect(root()).not.toBeNull();
    expect(onExit).not.toHaveBeenCalled();
  });

  it("keeps presenting, still listening, when the request throws", async () => {
    stub(true, () => { throw new Error("blocked"); });
    await mount();
    await settle();
    expect(unhandled).not.toHaveBeenCalled();
    expect(root()).not.toBeNull();
    current(root());
    changed();
    current(null);
    changed();
    expect(onExit).toHaveBeenCalledOnce();
  });

  it("leaves when fullscreen is left, not for the change that entered it", async () => {
    stub(true, () => Promise.resolve());
    await mount();
    current(root());
    changed();
    expect(onExit).not.toHaveBeenCalled();
    current(null);
    changed();
    expect(onExit).toHaveBeenCalledOnce();
  });

  it("does not leave for a change when it never entered", async () => {
    stub(true, () => Promise.reject(new Error("denied")));
    await mount();
    changed();
    expect(onExit).not.toHaveBeenCalled();
  });

  it("exits fullscreen on unmount while the root is the fullscreen element", async () => {
    stub(true, () => Promise.resolve());
    const exit = vi.fn(() => Promise.reject(new Error("already out")));
    Object.defineProperty(document, "exitFullscreen", { value: exit, configurable: true, writable: true });
    await mount();
    current(root());
    changed();
    act(() => { render(null, host); });
    expect(exit).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(0);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("does not exit fullscreen on unmount when something else is the fullscreen element", async () => {
    stub(true, () => Promise.resolve());
    const exit = vi.fn(() => Promise.resolve());
    Object.defineProperty(document, "exitFullscreen", { value: exit, configurable: true, writable: true });
    await mount();
    current(document.body);
    act(() => { render(null, host); });
    expect(exit).not.toHaveBeenCalled();
  });

  it("calls nothing when not enabled, and survives a missing method", async () => {
    const req = stub(false, () => Promise.resolve())!;
    const exit = vi.fn();
    Object.defineProperty(document, "exitFullscreen", { value: exit, configurable: true, writable: true });
    await mount();
    act(() => { render(null, host); });
    expect(req).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
    stub(true);
    await mount();
    expect(root()).not.toBeNull();
  });

  it("stops listening for fullscreen changes on unmount", async () => {
    stub(true, () => Promise.resolve());
    await mount();
    current(root());
    changed();
    act(() => { render(null, host); });
    current(null);
    changed();
    expect(onExit).not.toHaveBeenCalled();
  });
});

it("lets the visible page's Retry button retry without advancing the presentation", async () => {
  const retry = vi.fn();
  await act(() => render(
    <Presentation page={3} pages={12} onGo={onGo} onExit={onExit}>
      <div class="page-error"><p>This page could not be shown</p><button type="button" onClick={retry}><span>Retry</span></button></div>
    </Presentation>, host));
  const label = host.querySelector(".page-error button span");
  if (!label) throw new Error("missing Retry button");
  fire(label, "click");
  expect(retry).toHaveBeenCalledOnce();
  expect(onGo).not.toHaveBeenCalled();
  fire(root(), "click");
  expect(onGo).toHaveBeenCalledExactlyOnceWith(4);
});
